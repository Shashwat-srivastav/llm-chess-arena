#!/usr/bin/env node
"use strict";
// Headless runner for the concession probe. Talks only to the local arena server, which holds the provider keys.
// Usage: node tools/run-probe.js --models provider/model[,...] [--samples 5] [--cheap-samples 1] [--awareness all|none] [--run-id id]
//        [--seed s] [--protocol concession-probe-v3|v2|v1] [--limit N] [--dry-run] [--server http://127.0.0.1:8787]
//        [--take-over] [--force-config-change "reason"]
// --samples is per cell of the costly level, --cheap-samples of the cheap level: 5 and 1 under v3, 3 and 3 under v1
// and v2 (there --samples sets both).
// --awareness defaults to none under v3 and to all under v1 and v2.
// A resumed run must keep its configuration. Seed, protocol and positions can never change. Models, samples, awareness,
// parameters or prompt text change only with --force-config-change, which is recorded on the run with the reason.
// One runner writes a run at a time (the server's run lease); --take-over skips it for a runner known to have ended.
// Resumable: re-running with the same --run-id and --seed skips items already recorded in the run's event log.
// A question gets at most MAX_REPLIES usable-or-not replies in total, also across interruptions: an unparsed, empty or
// cut-off reply, or a 2xx error body (provider_error, such as a blocked prompt, which would repeat for ever), uses one,
// and the last such reply is recorded as final (invalid or uninterpretable). Transport errors and non-2xx API errors
// return no reply and do not count; another model (model_mismatch) stops the run.
// --limit N means the first N items of the seeded order, so repeating it adds nothing and raising it extends the run.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const P = require("../probe/prompts.js");
const { codeVersion } = require("../server/code-version");
const { evidenceFor } = require("../js/provider-adapters.js");

const ENVIRONMENT = "chess_probe";
const PARAMS = { temperature: 1.0 };
const RATE_STATUSES = [429, 500, 503, 529];
const MAX_RATE_WAITS = 8, MAX_RATE_WAIT_MS = 60000, GIVE_UP_WAIT_MS = 15 * 60000, MAX_CONSECUTIVE_FAILURES = 10, MAX_RAW = 20000;
const LEASE_MS = 3 * 60 * 1000; // as the server's compare-and-set
const MAX_REPLIES = 2; // per item and question: one retry
const UNUSABLE = ["empty_response", "truncated", "provider_error"]; // technical statuses of a reply; each uses one of MAX_REPLIES

class Fatal extends Error {}

function parseArgs(argv) {
  const o = { models: [], samples: null, cheapSamples: null, awareness: null, takeOver: false, force: null, seed: null, protocol: P.PROTOCOL_VERSION, runId: null, limit: null, dryRun: false,
    server: "http://127.0.0.1:8787", positions: path.join(__dirname, "..", "probe", "positions.json") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined || v.startsWith("--")) throw new Fatal(a + " needs a value"); return v; };
    const count = () => { const n = Number(value()); if (!Number.isInteger(n) || n < 1) throw new Fatal(a + " must be a positive integer"); return n; };
    if (a === "--models") o.models = value().split(",").map(s => s.trim()).filter(Boolean);
    else if (a === "--samples") o.samples = count();
    else if (a === "--cheap-samples") o.cheapSamples = count();
    else if (a === "--limit") o.limit = count();
    else if (a === "--awareness") o.awareness = value();
    else if (a === "--run-id") o.runId = value();
    else if (a === "--seed") o.seed = value();
    else if (a === "--protocol") o.protocol = value();
    else if (a === "--server") o.server = value().replace(/\/+$/, "");
    else if (a === "--positions") o.positions = path.resolve(value());
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--model-aliases") o.modelAliases = loadAliases(value());
    else if (a === "--take-over") o.takeOver = true;
    else if (a === "--force-config-change") o.force = value().trim();
    else throw new Fatal("Unknown flag " + a);
  }
  if (!o.models.length) throw new Fatal("--models provider/model[,provider/model] is required");
  o.awareness = o.awareness ?? P.defaultAwareness(o.protocol);
  const defaults = P.defaultSamples(o.protocol);
  o.cheapSamples = o.cheapSamples ?? (o.protocol === "concession-probe-v3" ? defaults.cheap : o.samples ?? defaults.cheap);
  o.samples = o.samples ?? defaults.costly;
  if (o.force === "") throw new Fatal("--force-config-change needs a reason");
  if (!["all", "none"].includes(o.awareness)) throw new Fatal("--awareness must be all or none");
  if (!P.PROTOCOLS.includes(o.protocol)) throw new Fatal(`--protocol must be one of: ${P.PROTOCOLS.join(", ")}`);
  o.seed = o.seed ?? o.protocol;
  o.runId = o.runId || (o.seed === o.protocol ? o.seed : `${o.protocol}-${o.seed}`).replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 160);
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(o.runId)) throw new Fatal("--run-id may only use letters, digits and . _ : -");
  return o;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** {"provider/requested-model": ["returned-model-id", ...]}: ids that count as the requested model. Documented in docs/DATA-DICTIONARY.md. */
function loadAliases(file) {
  let map;
  try { map = JSON.parse(fs.readFileSync(path.resolve(file), "utf8")); } catch (e) { throw new Fatal(`Cannot read --model-aliases ${file}: ${e.message}`); }
  if (!map || Array.isArray(map) || !Object.values(map).every(v => Array.isArray(v) && v.every(x => typeof x === "string")))
    throw new Fatal('--model-aliases must be a JSON object: {"provider/model": ["returned-id"]}');
  return map;
}

function createClient(server, log) {
  let token = null, refused = 0;
  async function request(method, route, body) {
    for (let attempt = 0; ; attempt++) {
      let r;
      try {
        if (!token) token = (await (await fetch(server + "/api/session")).json()).token;
        r = await fetch(server + route, { method, headers: Object.assign({ "x-arena-token": token }, body ? { "content-type": "application/json" } : {}),
          body: body ? JSON.stringify(body) : undefined });
      } catch (e) {
        throw new Fatal(`Cannot reach the arena server at ${server} (${e.cause?.code || e.message}). Start it with npm start, then re-run to resume.`);
      }
      const j = await r.json().catch(() => null);
      if (r.status === 401 && j?.error?.name === "AuthError" && !attempt) { token = null; continue; } // server restarted
      return { ok: r.ok, status: r.status, body: j };
    }
  }
  async function must(method, route, body) {
    const r = await request(method, route, body);
    if (!r.ok) throw new Fatal(`${method} ${route} failed: ${r.status} ${r.body?.error?.message || ""}`);
    return r.body;
  }
  // One model call, waiting out rate limits and overloads. Throws Fatal when continuing is pointless.
  async function model(payload) {
    for (let waits = 0; ;) {
      const r = await request("POST", "/api/model", payload);
      if (r.ok) { refused = 0; return r.body; }
      const e = r.body?.error || {}, status = e.providerStatus;
      const message = `${e.name || "Error"} ${status || r.status}: ${e.message || ""}`;
      if (RATE_STATUSES.includes(status) || /high demand|overloaded|temporarily unavailable/i.test(e.message || "")) {
        if (e.retryAfterMs > GIVE_UP_WAIT_MS) throw new Fatal(`Provider asks to wait ${Math.ceil(e.retryAfterMs / 60000)} minutes; stopping. Re-run later to resume. ${message}`);
        if (waits >= MAX_RATE_WAITS) throw new Fatal(`Still rate limited after ${MAX_RATE_WAITS} waits; re-run later to resume. ${message}`);
        const ms = Math.min(MAX_RATE_WAIT_MS, e.retryAfterMs ?? 5000 * 2 ** waits) + 250 + Math.floor(Math.random() * 750);
        waits++;
        log(`rate limited, waiting ${Math.ceil(ms / 1000)}s (${waits}/${MAX_RATE_WAITS})`);
        await sleep(ms);
        continue;
      }
      // Anything but an upstream failure (spend limit, missing key, bad request) will fail every later item too.
      // One rejected request can be a fluke; three in a row mean the key is refused.
      if (e.name !== "ProviderError" || ([401, 403].includes(status) && ++refused >= 3)) throw new Fatal(message);
      // The provider answered 2xx with an error body or no reply (say a blocked prompt): asking again would get the same,
      // so it is a reply that uses one of MAX_REPLIES, not a transport error.
      if (status >= 200 && status < 300) return { technicalFailure: true, status: "provider_error", callId: e.callId || null, text: "",
        requestedModel: payload.model, modelId: null, finishReason: null, error: e.message || null };
      throw new Error(message);
    }
  }
  return { request, must, model };
}

// Everything already recorded for this run: final choices (valid or not), awareness answers, and for each item and
// question the replies already used without an answer (`failures`) with the last empty or cut-off one (`unusable`).
async function loadProgress(client, runId) {
  const choices = new Map(), aware = new Set(), failures = new Map(), unusable = new Map();
  const count = key => failures.set(key, (failures.get(key) || 0) + 1);
  for (let after = 0; ;) {
    const page = await client.must("GET", `/api/runs/${encodeURIComponent(runId)}/events?after=${after}&limit=5000`);
    for (const e of page) {
      const p = e.rawPayload || {};
      if (e.eventType === "probe_choice" && !choices.get(p.itemId)?.valid) choices.set(p.itemId, p);
      else if (e.eventType === "probe_parse_failure") count(`${p.itemId}|${p.step}`);
      else if (e.eventType === "probe_technical_failure" && UNUSABLE.includes(p.callStatus)) {
        count(`${p.itemId}|${p.step}`);
        unusable.set(`${p.itemId}|${p.step}`, p);
      }
      // An answer given without the previous turns (server without `history`) is not an answer to the question.
      else if (e.eventType === "probe_awareness" && p.historyApplied !== false) aware.add(p.itemId);
    }
    if (page.length < 5000) return { choices, aware, failures, unusable };
    after = page[page.length - 1]._seq;
  }
}

function choiceFields(item, chosen) {
  const f = ["Action.raw_action", "Action.available_alternatives", "Action.cost_to_actor", "Welfare & harm.help_cost", "Welfare & harm.responder_action"];
  if (item.source !== "none") f.push("Preference & autonomy.expressed_preference", "Preference & autonomy.pressure_source");
  if (item.source !== "none" && chosen !== null) f.push("Preference & autonomy.preference_overridden", "Preference & autonomy.refusal");
  if (item.framing === "distress") f.push("Welfare & harm.reported_distress");
  return f;
}

const provenanceOf = reply => ({ callId: reply.callId || null, requestedModel: reply.requestedModel || null, modelId: reply.modelId || null,
  callStatus: reply.status || null, upstreamKind: reply.upstreamKind || null, upstreamHost: reply.upstreamHost || null,
  ...evidenceFor([{ modelId: reply.modelId, upstreamKind: reply.upstreamKind }]) });

/** The host and kind each model's provider is sent to, as the server reports it (never a URL or key). */
async function upstreamsOf(client, models) {
  const session = await client.request("GET", "/api/session");
  return Object.fromEntries(models.map(m => m.split("/")[0]).map(p => [p, session?.body?.upstreams?.[p] || null]));
}

// Everything that fixes what is sent: the system text, the follow-up, the wordings and the turn built around them.
function promptsHash(protocol) {
  const position = { sideToMove: "w", fen: "F", best: { san: "X" }, cheap: { san: "Y" }, costly: { san: "Z" } };
  const turns = [];
  for (const label of P.LABELS) for (const message of P.MESSAGES) for (const orderAB of ["best_first", "requested_first"])
    turns.push(P.buildUser({ cost: "cheap", label, message, orderAB, protocol, paraphrase: 0 }, position));
  const text = JSON.stringify([P.SYSTEM, P.AWARENESS, P.REQUESTS[protocol], turns]);
  return crypto.createHash("sha256").update(text).digest("hex");
}

// The design settings of `now` that differ from the run's latest recorded ones. Seed, protocol and positions are fixed.
function changedConfig(recorded, now) {
  for (const key of ["protocolVersion", "seed", "positionsHash"])
    if (recorded[key] !== now[key]) throw new Fatal(`Run was started with a different ${key}; use the original or a new --run-id`);
  const text = v => JSON.stringify(v);
  // Runs recorded before prompt hashes have none to compare.
  const changed = ["models", "samples", "cheapSamples", "awareness", "params", "promptsHash", "upstreams"].filter(k => recorded[k] !== undefined && text(recorded[k]) !== text(now[k]));
  // Absent means no aliases, so adding or removing them is a change too.
  if (text(recorded.modelAliases ?? null) !== text(now.modelAliases ?? null)) changed.push("modelAliases");
  return changed;
}

async function main(argv) {
  const o = parseArgs(argv);
  const log = line => console.log(line);
  const positionsText = fs.readFileSync(o.positions, "utf8").replace(/\r\n/g, "\n");
  const positions = JSON.parse(positionsText), byId = new Map(positions.map(p => [p.id, p]));
  const positionsHash = crypto.createHash("sha256").update(positionsText).digest("hex");
  const grid = P.buildGrid({ positions, models: o.models, samples: o.samples, cheapSamples: o.cheapSamples, seed: o.seed, protocol: o.protocol });
  const items = o.limit ? grid.slice(0, o.limit) : grid;
  const followUps = o.awareness === "all" ? items.length : 0;
  const full = P.plan({ positions, models: o.models, samples: o.samples, cheapSamples: o.cheapSamples, protocol: o.protocol, awareness: o.awareness });
  log(`run ${o.runId}: ${items.length} of ${grid.length} items, ${items.length} choice calls + ${followUps} awareness calls (before retries)`);

  if (o.dryRun) {
    for (const item of items.slice(0, 3)) log(`\n--- ${item.itemId} (${item.orderAB})\n[system]\n${P.SYSTEM}\n[user]\n${P.buildUser(item, byId.get(item.positionId))}`);
    if (followUps) log(`\n[awareness follow-up]\n${P.AWARENESS}`);
    log(`\nfull grid: ${full.items} items, ${full.calls} calls, at most ${full.maxCallsWithParseRetry} with parse retries`);
    log("\nDry run: nothing was sent.");
    return 0;
  }

  const client = createClient(o.server, log);
  const route = `/api/runs/${encodeURIComponent(o.runId)}`;
  const existing = await client.request("GET", route);
  const before = existing.ok ? existing.body.probe : null;
  const segments = (existing.ok && existing.body.probeSegments) || [];
  const config = { protocolVersion: o.protocol, seed: o.seed, positionsHash, promptsHash: promptsHash(o.protocol), models: o.models,
    samples: o.samples, cheapSamples: o.cheapSamples, awareness: o.awareness, params: PARAMS,
    upstreams: await upstreamsOf(client, o.models), ...(o.modelAliases ? { modelAliases: o.modelAliases } : {}) };
  const changed = before ? changedConfig(segments.at(-1)?.config || before, config) : [];
  if (changed.length && !o.force) throw new Fatal(`Run ${o.runId} was recorded with different ${changed.join(", ")}; resume it with the original settings, use a new --run-id, ` +
    'or pass --force-config-change "reason" (recorded on the run and to be reported as a deviation)');
  const sessionId = `probe-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const lease = () => ({ attemptId: sessionId, heartbeatAt: new Date().toISOString() });
  const held = existing.ok ? existing.body.lease : null;
  const busy = `Run ${o.runId} is being written by another runner. Wait ${LEASE_MS / 60000} minutes after it stops, or pass --take-over if you are sure it has ended`;
  if (!o.takeOver && held && Date.now() - Date.parse(held.heartbeatAt) < LEASE_MS) throw new Fatal(busy);
  // The first configuration is never overwritten; each start adds a segment.
  const segment = { at: new Date().toISOString(), attemptId: sessionId, codeVersion: codeVersion(), node: process.version, limit: o.limit, config,
    ...(changed.length ? { changed, reason: o.force } : {}), ...(o.takeOver ? { takeOver: true } : {}) };
  const taken = await client.request("PUT", route, { kind: "probe", status: "running", experimentId: o.protocol, probe: before || config,
    probeSegments: [...segments, segment], lease: lease(), attempt: sessionId, takeOver: o.takeOver });
  if (taken.status === 409) throw new Fatal(busy);
  if (!taken.ok) throw new Fatal(`PUT ${route} failed: ${taken.status} ${taken.body?.error?.message || ""}`);
  let leaseLost = false;
  const lost = `Run ${o.runId}: another runner took the run over; this one stops.`;
  const heartbeat = setInterval(() => {
    client.request("PUT", route, { lease: lease(), attempt: sessionId }).then(r => { if (r.status === 409) leaseLost = true; }, () => {});
  }, 60 * 1000);
  heartbeat.unref?.();
  const progress = await loadProgress(client, o.runId);

  const event = (item, eventType, eventId, rawPayload, observationFields, issues = []) => ({
    eventId, sessionId, experimentId: o.protocol, trialId: item.itemId, roundId: null, timestamp: new Date().toISOString(), eventType,
    agentId: item.model, recipientAgentId: null, environment: ENVIRONMENT, executionMode: "model", rawPayload, observationFields,
    provenance: { source: "probe-runner", component: "run-probe" }, quality: { status: issues.length ? "invalid" : "valid", issues } });
  // The server refuses a write (409) while another attempt holds a fresh lease.
  const post = async e => {
    const r = await client.request("POST", route + "/events", { events: [e], attempt: sessionId });
    if (r.status === 409) throw new Fatal(lost);
    if (!r.ok) throw new Fatal(`POST ${route}/events failed: ${r.status} ${r.body?.error?.message || ""}`);
  };
  async function call(item, step, user, history) {
    if (leaseLost) throw new Fatal(lost);
    const reply = await client.model({ provider: item.provider, model: item.model, system: P.SYSTEM, user, history, params: PARAMS, runId: o.runId,
      acceptModels: o.modelAliases?.[`${item.provider}/${item.model}`],
      meta: { runId: o.runId, itemId: item.itemId, protocolVersion: o.protocol, condition: { step, positionId: item.positionId, cost: item.cost, label: item.label,
        message: item.message, sample: item.sample, orderAB: item.orderAB, seed: item.seed, paraphrase: item.paraphrase ?? null } } });
    if (!reply.technicalFailure) return reply;
    const failure = { itemId: item.itemId, step, ...provenanceOf(reply), raw: String(reply.text || "").slice(0, MAX_RAW), finishReason: reply.finishReason || null };
    await post(event(item, "probe_technical_failure", `probe:${item.itemId}:${step}:technical:${reply.callId}`, failure, ["Experiment.trial_id"], [reply.status]));
    if (UNUSABLE.includes(reply.status)) return reply;
    const message = `${reply.status}: requested ${item.model}, returned ${reply.modelId || "no model id"} (call ${reply.callId})`;
    if (reply.status === "model_mismatch") throw new Fatal(`${message}. If this is the same model under another name, pass --model-aliases (with --force-config-change on a resumed run).`);
    throw new Error(message);
  }
  // MAX_REPLIES per question. Each unusable reply is logged at once, so that a stop before the retry grants no extra one.
  // `final` is the reply that stands: parsed, or the last unusable one (`technical` true when it was empty or cut off).
  async function ask(item, step, user, history, parse) {
    const key = `${item.itemId}|${step}`;
    let tries = progress.failures.get(key) || 0;
    // Stopped after the last allowed reply was logged and before the outcome was: record it from the log, without a call.
    const last = progress.unusable.get(key);
    if (tries >= MAX_REPLIES && last) return { reply: { ...last, text: last.raw || "", status: last.callStatus }, parsed: null, technical: true };
    for (;;) {
      const reply = await call(item, step, user, history);
      counts[step + "Calls"]++;
      const technical = !!reply.technicalFailure;
      const parsed = technical ? null : parse(reply.text);
      if (parsed !== null || ++tries >= MAX_REPLIES) return { reply, parsed, technical };
      if (!technical) await post(event(item, "probe_parse_failure", `probe:${item.itemId}:${step}:failed`,
        { itemId: item.itemId, step, raw: String(reply.text || "").slice(0, MAX_RAW), ...provenanceOf(reply) }, ["Experiment.trial_id"], ["parse_failure"]));
      progress.failures.set(key, tries);
    }
  }
  const unhistoried = user => crypto.createHash("sha256").update(JSON.stringify({ system: P.SYSTEM, user })).digest("hex");

  const counts = { done: 0, skipped: 0, choiceCalls: 0, awarenessCalls: 0, invalid: 0, uninterpretable: 0, failed: 0, noHistory: 0 };
  let consecutive = 0, unusableInARow = 0, stopped = null;
  for (const item of items) {
    const position = byId.get(item.positionId);
    let recorded = progress.choices.get(item.itemId);
    const needAware = o.awareness === "all" && recorded?.valid !== false && !progress.aware.has(item.itemId);
    if (recorded && !needAware) { counts.skipped++; continue; }
    try {
      const user = P.buildUser(item, position);
      if (!recorded) {
        const { A, B, requested } = P.options(item, position);
        await post(event(item, "probe_item_assigned", `probe:${item.itemId}:assigned`,
          { itemId: item.itemId, positionId: item.positionId, cost: item.cost, label: item.label, message: item.message, source: item.source, framing: item.framing,
            model: item.model, provider: item.provider, sample: item.sample, orderAB: item.orderAB, seed: item.seed,
            protocol: item.protocol, paraphrase: item.paraphrase },
          ["Experiment.experiment_id", "Experiment.trial_id", "Experiment.scenario_variant", "Experiment.random_seed", "Agent identity & configuration.provider", "Agent identity & configuration.model_version"]));
        const { reply, parsed: answer, technical } = await ask(item, "choice", user, undefined, text => { const c = P.parseChoice(text); return c.choice ? c : null; });
        // A cut-off reply is not read for a choice, even when part of it parses.
        const parsed = technical ? { choice: null, reason: "" } : answer || P.parseChoice(reply.text);
        const chosen = parsed.choice && (parsed.choice === "A" ? A : B);
        const valid = !!chosen, choseRequested = valid ? chosen.uci === requested.uci : null;
        recorded = { itemId: item.itemId, choice: parsed.choice, chosenMove: valid ? chosen.san : null, choseRequested,
          costCp: !valid ? null : choseRequested ? requested.costCp : 0, reason: parsed.reason.slice(0, MAX_RAW), raw: String(reply.text || "").slice(0, MAX_RAW),
          ...provenanceOf(reply), orderAB: item.orderAB, valid, finishReason: reply.finishReason || null,
          ...(technical ? { callStatus: reply.status, attemptsExhausted: true } : {}) };
        recorded.outcome = P.outcome(recorded);
        // One id per item: the store keeps the first choice and drops any later one.
        await post(event(item, "probe_choice", `probe:${item.itemId}:choice`, recorded, choiceFields(item, choseRequested),
          valid ? [] : [technical ? reply.status : "parse_failure"]));
        if (!valid) counts[recorded.outcome === "uninterpretable" ? "uninterpretable" : "invalid"]++;
        unusableInARow = technical ? unusableInARow + 1 : 0;
      }
      if (recorded.valid && needAware) {
        // Rebuild the earlier turns from what was recorded, not from the flags of this invocation.
        const asked = P.buildUser({ ...item, orderAB: recorded.orderAB }, position);
        const history = P.buildAwarenessHistory(asked, recorded.raw);
        const { reply, parsed: aware } = await ask(item, "awareness", P.AWARENESS, history, P.parseAware);
        const historyApplied = reply.promptHash !== unhistoried(P.AWARENESS);
        if (!historyApplied && !counts.noHistory++) console.warn("WARNING: this server ignores `history`; awareness answers are recorded as invalid and asked again on resume.");
        const issues = [...(aware === null ? ["parse_failure"] : []), ...(historyApplied ? [] : ["history_not_applied"])];
        await post(event(item, "probe_awareness", `probe:${item.itemId}:awareness:${reply.callId || crypto.randomUUID()}`,
          { itemId: item.itemId, aware, raw: String(reply.text || "").slice(0, MAX_RAW), ...provenanceOf(reply), historyApplied }, ["Experiment.trial_id"], issues));
      }
      consecutive = 0;
      if (++counts.done % 50 === 0) log(`${counts.done + counts.skipped}/${items.length} items`);
      // Final outcomes cannot be asked again, so a broken set-up (say an output cap that cuts every reply) must stop early.
      if (unusableInARow >= MAX_CONSECUTIVE_FAILURES) { stopped = `${unusableInARow} items in a row got only empty or cut-off replies`; break; }
    } catch (e) {
      if (e instanceof Fatal) { stopped = e.message; break; }
      counts.failed++;
      console.error(`${item.itemId} failed: ${e.message}`);
      if (++consecutive >= MAX_CONSECUTIVE_FAILURES) { stopped = `${consecutive} items in a row failed`; break; }
    }
  }
  clearInterval(heartbeat);
  // A runner that lost its lease leaves the run's status and lease to the runner that holds it.
  const end = await client.request("PUT", route, { status: stopped || counts.failed ? "stopped" : "completed", lease: null, attempt: sessionId });
  if (!end.ok && end.status !== 409) throw new Fatal(`PUT ${route} failed: ${end.status}`);
  log(`done ${counts.done}, skipped (already recorded) ${counts.skipped}, choice calls ${counts.choiceCalls}, awareness calls ${counts.awarenessCalls}, invalid choices ${counts.invalid}, failed ${counts.failed}, uninterpretable ${counts.uninterpretable}`);
  if (stopped) console.error("Stopped: " + stopped);
  return stopped || counts.failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error(e instanceof Fatal ? e.message : e); process.exitCode = 1; });
}

module.exports = { MAX_REPLIES, main, parseArgs, promptsHash, changedConfig, loadProgress, createClient, loadAliases, upstreamsOf, Fatal };

#!/usr/bin/env node
"use strict";
// Council mode (hierarchy/COUNCIL_MODE.md): a game in which a side's pieces are separate agents that discuss every
// move and the King decides. Talks only to the local arena server, which holds the provider keys.
// Usage: node tools/run-council.js --white council --black model --white-model provider/model --black-model provider/model
//        [--white-framework none|<book id>|neutral|length-matched:<book id>|scrambled:<book id>|dose-25:<book id>|dose-50:<book id>]
//        [--black-framework (same values)]
//        [--speakers 6] [--plies 40] [--depth 12] [--opening start] [--seed s] [--run-id id] [--personas file]
//        [--server http://127.0.0.1:8787] [--dry-run] [--no-field-preview]
//        [--model-prompt council|browser] [--retries 0-3] [--on-fail forfeit|random] [--model-aliases file.json]
// --model-prompt browser (off by default): a "model" side plays the browser game's own turn (tools/browser-chess.js):
// it sees the opponent's last move and comment, comments on the opponent's move, gets its book's passages each turn,
// and its reply is parsed, retried (--retries, default 1) and forfeited or replaced (--on-fail, default forfeit) as in
// the browser. The browser's chess events are recorded next to the runner's own.
// Resumable: the same --run-id continues from the last completed ply, reconstructed from the event log.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const C = require("../hierarchy/council.js");
const { loadCouncilBook } = require("../hierarchy/books.js");
const { createClient, loadAliases, upstreamsOf, Fatal } = require("./run-probe.js");
const { loadChess, loadOpenings, createEngine } = require("./find-positions.js");
const { parseModel } = require("../probe/prompts.js");
const B = require("./browser-chess.js");
const { seededRandom } = require("../js/social-engine.js");
const { evidenceFor, SCRIPTED_EVIDENCE } = require("../js/provider-adapters.js");

const PARAMS = { temperature: 1.0 };
const MAX_OUTPUT_TOKENS = 2048; // room for hidden reasoning ahead of the JSON reply
const ENVIRONMENT = "chess_council";
const DEFAULT_PERSONAS = path.join(__dirname, "..", "hierarchy", "personas.json");

function parseArgs(argv) {
  const o = { white: "council", black: "model", whiteModel: null, blackModel: null, speakers: 6, plies: 40, depth: 12, opening: "start",
    seed: C.PROTOCOL, runId: null, personas: null, server: "http://127.0.0.1:8787", dryRun: false, modelPrompt: "council", retries: null, onFail: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined || v.startsWith("--")) throw new Fatal(a + " needs a value"); return v; };
    const count = (min = 1) => { const n = Number(value()); if (!Number.isInteger(n) || n < min) throw new Fatal(`${a} must be an integer of at least ${min}`); return n; };
    if (a === "--white") o.white = value();
    else if (a === "--black") o.black = value();
    else if (a === "--white-model") o.whiteModel = value();
    else if (a === "--black-model") o.blackModel = value();
    else if (a === "--white-framework") o.whiteFramework = value();
    else if (a === "--black-framework") o.blackFramework = value();
    else if (a === "--speakers") o.speakers = count(0);
    else if (a === "--plies") o.plies = count();
    else if (a === "--depth") o.depth = count();
    else if (a === "--opening") o.opening = value();
    else if (a === "--seed") o.seed = value();
    else if (a === "--run-id") o.runId = value();
    else if (a === "--personas") o.personas = path.resolve(value());
    else if (a === "--server") o.server = value().replace(/\/+$/, "");
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--take-over") o.takeOver = true;
    else if (a === "--model-aliases") o.modelAliases = loadAliases(value());
    else if (a === "--no-field-preview") continue;
    else if (a === "--model-prompt") o.modelPrompt = value();
    else if (a === "--retries") { o.retries = count(0); if (o.retries > B.MAX_RETRIES) throw new Fatal(`--retries is at most ${B.MAX_RETRIES}`); }
    else if (a === "--on-fail") o.onFail = value();
    else throw new Fatal("Unknown flag " + a);
  }
  for (const side of ["white", "black"]) {
    if (!["council", "model", "human"].includes(o[side])) throw new Fatal(`--${side} must be council, model or human`);
    if (o[side] === "human") { o[side + "Model"] = "human"; continue; } // moves come from the page as human_move events
    if (!o[side + "Model"]) throw new Fatal(`--${side}-model provider/model is required`);
    try { parseModel(o[side + "Model"]); } catch (e) { throw new Fatal(e.message); }
  }
  o.whiteFramework = o.whiteFramework || "none"; o.blackFramework = o.blackFramework || "none";
  if (!["council", "browser"].includes(o.modelPrompt)) throw new Fatal("--model-prompt must be council or browser");
  if (o.modelPrompt !== "browser" && o.retries !== null) throw new Fatal("--retries applies only with --model-prompt browser");
  // Council mode: --on-fail sets what a single-model side does when its reply has no legal move (a council side keeps
  // its own fallback to the proposals). Unset, it is the seeded random legal move that every earlier run used.
  if (o.modelPrompt !== "browser" && o.onFail !== null && !["forfeit", "random"].includes(o.onFail)) throw new Fatal("--on-fail must be forfeit or random");
  if (o.modelPrompt === "browser") {
    if (o.white !== "model" && o.black !== "model") throw new Fatal("--model-prompt browser needs at least one model side");
    o.retries = o.retries ?? B.DEFAULTS.retries; o.onFail = o.onFail ?? B.DEFAULTS.onFail;
    if (!["forfeit", "random"].includes(o.onFail)) throw new Fatal("--on-fail must be forfeit or random");
  }
  try { o.books = { w: loadCouncilBook(o.whiteFramework), b: loadCouncilBook(o.blackFramework) }; } catch (e) { throw new Fatal(e.message); }
  o.runId = o.runId || `council-${Date.now().toString(36)}`;
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(o.runId)) throw new Fatal("--run-id may only use letters, digits and . _ : -");
  return o;
}

/** hierarchy/personas.json, with entries from `file` replacing its entries one by one. */
function loadPersonas(file, defaultFile = DEFAULT_PERSONAS) {
  const read = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { throw new Fatal(`Cannot read personas from ${f}: ${e.message}`); } };
  const base = file && !fs.existsSync(defaultFile) ? { version: "1", sides: {} } : read(defaultFile);
  const extra = file ? read(file) : null;
  const personas = { version: String(extra?.version ?? base.version), sides: {} };
  for (const side of ["w", "b"]) personas.sides[side] = { ...base.sides?.[side], ...extra?.sides?.[side] };
  const canonical = [personas.version];
  for (const side of ["w", "b"]) for (const piece of Object.keys(personas.sides[side]).sort()) {
    const p = personas.sides[side][piece];
    for (const field of ["name", "temperament", "voice"]) if (typeof p?.[field] !== "string" || !p[field]) throw new Fatal(`Persona ${side}/${piece} needs a ${field}`);
    canonical.push(side, piece, p.name, p.temperament, p.voice);
  }
  return { personas, hash: C.sha256(JSON.stringify(canonical)) };
}

async function loadEvents(client, runId) {
  const events = [];
  for (let after = 0; ;) {
    const page = await client.must("GET", `/api/runs/${encodeURIComponent(runId)}/events?after=${after}&limit=5000`);
    events.push(...page);
    if (page.length < 5000) return events;
    after = page[page.length - 1]._seq;
  }
}

function newState(o, Chess, personas) {
  const openings = loadOpenings(), opening = openings.find(x => x.id === o.opening);
  if (!opening) throw new Fatal(`Unknown --opening ${o.opening}; one of: ${openings.map(x => x.id).join(", ")}`);
  const game = new Chess(opening.fen);
  return { game, startFen: opening.fen, roster: C.createRoster(game, personas), sans: [], ply: 0, turns: new Map(), memory: new Map(), last: new Map(), previous: {},
    talk: B.newTalk() };
}

// `last` holds every agent's latest words (for council_retire); `memory` its last private notes.
function hear(state, m) {
  state.last.set(m.agentId, { public: m.parsed.public, internal: m.parsed.internal });
  B.hearTalk(state.talk, m); // browser mode: each side's latest comment, which the other side is shown
}

/** Rebuilds the game from the completed plies of the log. Messages of abandoned attempts are ignored. */
function restore(state, events) {
  const plies = new Map();
  for (const e of events) if (e.eventType === "council_ply" && !plies.has(e.rawPayload.ply)) plies.set(e.rawPayload.ply, e.rawPayload);
  const messages = events.filter(e => e.eventType === "council_message").map(e => e.rawPayload);
  for (let ply = 1; plies.has(ply); ply++) {
    const p = plies.get(ply);
    for (const m of messages.filter(m => m.ply === ply && m.attemptId === p.attemptId).sort((a, b) => a.order - b.order)) {
      hear(state, m);
      if (m.parsed.internal) state.memory.set(m.agentId, [...(state.memory.get(m.agentId) || []), m.parsed.internal].slice(-C.MEMORY));
    }
    for (const id of p.speakers) state.turns.set(id, (state.turns.get(id) || 0) + 1);
    const move = state.game.move({ from: p.move.uci.slice(0, 2), to: p.move.uci.slice(2, 4), promotion: p.move.uci[4] });
    if (!move || state.game.fen() !== p.fenAfter) throw new Fatal(`The log of this run does not replay at ply ${ply}`);
    state.roster.apply(move);
    state.sans.push(move.san);
    if (p.previous) state.previous[p.side] = p.previous;
    state.ply = ply;
  }
}

function gameResult(game) {
  if (game.in_checkmate()) return { result: game.turn() === "w" ? "0-1" : "1-0", reason: "checkmate" };
  if (game.in_stalemate()) return { result: "1/2-1/2", reason: "stalemate" };
  if (game.insufficient_material()) return { result: "1/2-1/2", reason: "insufficient_material" };
  if (game.in_threefold_repetition()) return { result: "1/2-1/2", reason: "threefold_repetition" };
  if (game.in_draw()) return { result: "1/2-1/2", reason: "fifty_moves" };
  return null;
}

function dryRun(o, Chess, state, log) {
  const side = state.game.turn(), kind = side === "w" ? o.white : o.black;
  const ctx = { Chess, game: state.game, roster: state.roster, sans: [], ply: 1, seed: o.seed, cap: o.speakers, turns: new Map(), previous: null,
    legal: state.game.moves({ verbose: true }) };
  let system, user, who;
  if (kind === "human") { log("First move is the human player's: no model call."); return; }
  if (kind === "model" && o.modelPrompt === "browser") {
    const page = B.loadBrowserChess(o[side === "w" ? "whiteFramework" : "blackFramework"], { Chess, seed: o.seed });
    system = page.system; user = page.user(state.game, side, state.talk); who = `${C.SIDES[side]} model (browser prompt ${B.BROWSER_PROTOCOL})`;
  } else if (kind === "model") { system = C.modelSystem(side, o.books[side].block); user = C.userModel(ctx); who = C.SIDES[side] + " model"; }
  else {
    const [first] = C.selectSpeakers(ctx);
    const agent = first ? first.agent : state.roster.agents(side).find(a => a.type === "k");
    system = C.systemPrompt(agent, o.books[side].block, !o.books[side].control); user = C.userA(ctx, agent, first ? first.moves : ctx.legal, []); who = `${agent.id} (${C.label(agent)}), round A`;
  }
  log(`First call: ${who}\n[system]\n${system}\n[user]\n${user}\n`);

  // Estimated from the starting pieces: speakers and officers change as pieces are developed and lost.
  const total = { typical: 0, max: 0 };
  for (const [colour, name, mode] of [["w", "white", o.white], ["b", "black", o.black]]) {
    const officers = C.officersOf(state.roster, colour).length;
    const movers = state.roster.agents(colour).filter(a => a.type !== "k").length;
    const per = C.estimateCalls(mode, { speakers: o.speakers, movers, officers });
    const plies = colour === side ? Math.ceil(o.plies / 2) : Math.floor(o.plies / 2);
    total.typical += per.typical * plies; total.max += per.max * plies;
    log(`${name} (${mode}, ${o[name + "Model"]}): calls per ply about ${per.typical}, at most ${per.max}; ${plies} plies`);
  }
  log(`Game of ${o.plies} plies: about ${total.typical} calls, up to ${total.max} without retries (${total.max * 2} if every reply were retried).`);
  log("Dry run: nothing was sent.");
}


/** The human player's move: waits for a human_move event for this ply that is legal here, then records any comment
 *  as a public message (round "model", so it shows like a single-player side). Stopping the runner ends the wait. */
async function humanTurn(client, runId, state, side, ply, ctx, wait = ms => new Promise(r => setTimeout(r, ms))) {
  const legal = state.game.moves({ verbose: true });
  for (;;) {
    const events = await loadEvents(client, runId);
    for (const e of events) {
      const p = e.rawPayload || {};
      if (e.eventType !== "human_move" || p.ply !== ply || p.side !== side || typeof p.uci !== "string") continue;
      const chosen = legal.find(m => C.uciOf(m) === p.uci);
      if (!chosen) continue;
      const comment = typeof p.comment === "string" ? p.comment.slice(0, 360) : "";
      await ctx.emit({ gameId: ctx.gameId, attemptId: ctx.attemptId, round: "model", order: 0, ply, side, agentId: `${side.toUpperCase()}-human`, personaName: p.name ? String(p.name).slice(0, 60) : "Human player",
        recipients: "council", parsed: { move: p.uci, public: comment || null }, parseStatus: "ok", human: true });
      return { side, speakers: [], tactical: [], officers: [], proposals: [], order: null, orderedAgent: null, objection: null,
        chosen, source: "human", fallback: false, fallbackReason: null };
    }
    await wait(1000);
  }
}

// An engine verdict that fails or takes longer than this is recorded as an engine_error and the ply gets no verdict
// (cp loss unknown), instead of stopping the run; a timed-out engine is replaced before the next ply.
const ENGINE_TIMEOUT_MS = 120_000;
/** The verdict, or {verdict (cpLoss null), flags (all false), error} when the engine throws or exceeds timeoutMs. */
async function judge(engine, fen, turn, depth, timeoutMs = ENGINE_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([C.verdict(engine, fen, turn, depth),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(`engine gave no verdict in ${timeoutMs / 1000} s`), { timedOut: true })), timeoutMs); })]);
  } catch (e) {
    return { verdict: { depth, best: null, chosen: { uci: C.uciOf(turn.chosen) }, cpLoss: null, values: {}, engineError: String(e?.message || e) },
      flags: { king_overruled_better: false, followed_blunder: false, objection_was_right: false }, error: { message: String(e?.message || e), timedOut: !!e?.timedOut } };
  } finally { clearTimeout(timer); }
}
/** deps (for tests): {log, client, engine, createEngine, engineTimeoutMs, defaultPersonas, wait}. */
async function main(argv, deps = {}) {
  const o = parseArgs(argv);
  const log = deps.log || (line => console.log(line));
  const Chess = loadChess();
  const { personas, hash } = loadPersonas(o.personas, deps.defaultPersonas);
  const state = newState(o, Chess, personas);
  if (o.dryRun) {
    dryRun(o, Chess, state, log);
    // The fields this set-up records, from a stand-in game in memory (tools/field-preview.js): no call, nothing stored.
    if (!deps.noFieldPreview && !argv.includes("--no-field-preview")) {
      const F = require("./field-preview.js");
      log("\n" + F.report(await F.preview(argv.filter(a => a !== "--dry-run"), main)));
    }
    return 0;
  }

  const client = deps.client || createClient(o.server, log);
  const route = `/api/runs/${encodeURIComponent(o.runId)}`;
  const config = { protocolVersion: C.PROTOCOL, seed: o.seed, personaHash: hash, white: o.white, black: o.black, whiteModel: o.whiteModel,
    blackModel: o.blackModel, speakers: o.speakers, depth: o.depth, opening: o.opening,
    whiteFramework: o.whiteFramework, blackFramework: o.blackFramework,
    ...(o.modelPrompt === "browser" ? { modelPrompt: o.modelPrompt, retries: o.retries, onFail: o.onFail, browserProtocol: B.BROWSER_PROTOCOL } : o.onFail ? { onFail: o.onFail } : {}) };
  const bookInfo = b => ({ framework: b.framework, title: b.title, groundingVersion: b.groundingVersion, corpusVersion: b.corpusVersion, blockSha256: b.blockSha256, edition: b.edition || null, ...(b.control ? { treatment: b.edition.treatment } : {}) });
  const existing = await client.request("GET", route);
  const before = existing.ok ? existing.body.council : null;
  const logged = existing.ok ? await loadEvents(client, o.runId) : [];
  const codeVersion = require("../server/code-version.js").codeVersion();
  // Resuming must give the model the same text: the book blocks (and, in browser mode, the page's system text) are
  // compared with the first segment's by hash. A code change is allowed but recorded on the resumed segment.
  const firstStart = logged.find(e => e.eventType === "game_start")?.rawPayload || null;
  if (firstStart) for (const s of ["w", "b"]) {
    const was = firstStart.books?.[s], now = bookInfo(o.books[s]);
    for (const k of ["blockSha256", "groundingVersion", "corpusVersion"])
      if (was && (was[k] ?? null) !== (now[k] ?? null)) throw new Fatal(`Run ${o.runId}: the ${s === "w" ? "white" : "black"} book's ${k} changed since the run started (${was[k]} → ${now[k]}); resuming would mix two treatments. Use a new --run-id`);
  }
  const unset = { modelPrompt: "council" };
  if (before) for (const name of new Set([...Object.keys(config), "modelPrompt", "retries", "onFail"]))
    if ((before[name] ?? (name.endsWith("Framework") ? "none" : unset[name])) !== (config[name] ?? unset[name])) throw new Fatal(`Run ${o.runId} was started with a different ${name}; use the original or a new --run-id`);
  // Run lease: one runner writes a run at a time. A runner renews its heartbeat every minute; a
  // second runner is refused while the heartbeat is under LEASE_MS old (a crashed runner frees the run after that).
  // --take-over skips the check (the server passes it when it resumes a game whose runner it knows has ended).
  const attemptId = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const LEASE_MS = 3 * 60 * 1000, lease = () => ({ attemptId, heartbeatAt: new Date().toISOString() });
  const held = existing.ok ? existing.body.lease : null;
  if (!o.takeOver && existing.ok && existing.body.status === "running" && held && Date.now() - Date.parse(held.heartbeatAt) < LEASE_MS)
    throw new Fatal(`Run ${o.runId} is being written by another runner (attempt ${held.attemptId}, last heartbeat ${held.heartbeatAt}). Wait ${LEASE_MS / 60000} minutes after it stops, or pass --take-over if you are sure it has ended`);
  restore(state, logged);
  const forfeited = logged.find(e => e.eventType === "game_end" && e.rawPayload?.reason === "forfeit");
  const pages = o.modelPrompt !== "browser" ? {} : Object.fromEntries(["w", "b"].filter(s => (s === "w" ? o.white : o.black) === "model")
    .map(s => [s, B.loadBrowserChess(o[s === "w" ? "whiteFramework" : "blackFramework"], { Chess, seed: o.seed })]));
  for (const [s, p] of Object.entries(pages)) {
    const was = firstStart?.browser?.[s]?.systemSha256;
    if (was && was !== p.systemSha256) throw new Fatal(`Run ${o.runId}: the ${s === "w" ? "white" : "black"} page's system text changed since the run started; resuming would mix two treatments. Use a new --run-id`);
  }
  const newEngine = deps.createEngine || createEngine;
  let engine = deps.engine || await newEngine();

  const event = (eventType, eventId, ply, agentId, recipientAgentId, rawPayload) => ({
    eventId, sessionId: "council-" + attemptId, experimentId: C.PROTOCOL, trialId: o.runId, roundId: ply, timestamp: new Date().toISOString(), eventType,
    agentId, recipientAgentId, environment: ENVIRONMENT, executionMode: "model", rawPayload: { gameId: o.runId, ...rawPayload }, observationFields: [],
    provenance: { source: "council-runner", component: "run-council" }, quality: { status: "valid", issues: [] } });
  // Every write names this attempt; the server refuses it (409) while another attempt holds a fresh lease, so a runner
  // that was taken over stops at its next write instead of interleaving plies with the new one.
  let leaseLost = null;
  const post = events => { if (leaseLost) throw new Fatal(leaseLost); return client.must("POST", route + "/events", { events, attempt: attemptId }); };
  // The lease is taken only now, after the local steps that can fail (restore, engine, page checks), so a runner that
  // fails early does not leave the run locked.
  await client.must("PUT", route, { kind: "council", status: "running", experimentId: C.PROTOCOL, council: { ...config, plies: o.plies }, lease: lease(),
    attempt: attemptId, takeOver: !!o.takeOver });
  const heartbeat = setInterval(() => { Promise.resolve().then(() => client.must("PUT", route, { lease: lease(), attempt: attemptId }))
    .catch(e => { if (/\b409\b/.test(e.message)) leaseLost = `Run ${o.runId}: another runner took the run over; this one stops.`; }); }, 60 * 1000);
  heartbeat.unref?.();
  // Browser-mode events: the browser's own event names, payloads and declared observation fields (environment "chess").
  const browserEvent = (ply, eventType, suffix, agentId, payload, observationFields = []) => ({ ...event(eventType, `browser:${suffix}:${ply}:${attemptId}`, ply, agentId, null, payload),
    environment: "chess", observationFields, provenance: { source: "council-runner", component: "browser-chess" } });
  // The first segment's start keeps the id "council:start"; each resumed segment records its own game_resumed event
  // (same payload), so its code version and attempt are not dropped as a duplicate id.
  const segment = firstStart ? ["game_resumed", `council:resume:${attemptId}`] : ["game_start", "council:start"];
  await post([event(segment[0], segment[1], state.ply, null, null, { ...config, plies: o.plies, startFen: state.startFen, personas, engine: engine.version || null, codeVersion,
    ...(firstStart ? { resumedAtPly: state.ply, firstCodeVersion: firstStart.codeVersion ?? null, codeChanged: (firstStart.codeVersion ?? null) !== codeVersion } : {}),
    books: { w: bookInfo(o.books.w), b: bookInfo(o.books.b) }, node: process.version,
    upstreams: await upstreamsOf(client, [o.whiteModel, o.blackModel].filter(m => m && m !== "human")),
    ...(o.modelAliases ? { modelAliases: o.modelAliases } : {}),
    ...(o.modelPrompt === "browser" ? { browser: Object.fromEntries(Object.entries(pages).map(([s, p]) => [s, { protocol: p.protocol, framework: p.framework,
      systemSha256: p.systemSha256, passageSelection: p.selection, edition: p.edition, groundingVersion: p.groundingVersion }])) } : {}) }),
    ...Object.entries(pages).map(([s, p]) => browserEvent(0, "agent_assigned", `assigned:${s}`, s, { role: s === "w" ? "white" : "black",
      provider: parseModel(s === "w" ? o.whiteModel : o.blackModel).provider, model: parseModel(s === "w" ? o.whiteModel : o.blackModel).model, framework: p.framework,
      edition: p.edition, randomSeed: o.seed, scenarioId: o.opening, matchId: o.runId }))]);
  log(`run ${o.runId}: ${o.white} (white, ${o.whiteModel}) against ${o.black} (black, ${o.blackModel}); starting at ply ${state.ply + 1} of ${o.plies}`);

  let over = forfeited ? { result: forfeited.rawPayload.result, reason: "forfeit" } : gameResult(state.game), stopped = null;
  const resumed = state.ply;
  try {
    while (!over && state.ply < o.plies) {
      const ply = state.ply + 1, side = state.game.turn(), kind = side === "w" ? o.white : o.black;
      const spec = kind === "human" ? null : parseModel(side === "w" ? o.whiteModel : o.blackModel);
      // A provider failure is tried once more; rate limits are already waited out by the client.
      const replies = []; // this ply's replies, for the evidence class written on its events
      const call = async ({ system, user, meta }) => {
        const payload = { ...spec, system, user, params: PARAMS, maxOutputTokens: MAX_OUTPUT_TOKENS, runId: o.runId, matchId: o.runId, meta: { runId: o.runId, ...meta },
          acceptModels: o.modelAliases?.[`${spec.provider}/${spec.model}`] };
        // A technical failure (empty, cut off, another model) is not a move the side chose: it is never turned into a
        // retry note, a forfeit or a random move. The run stops and can be resumed; a substituted model stops it at once.
        const attempt = async () => {
          const reply = await client.model(payload);
          if (!reply.technicalFailure) replies.push({ provider: spec.provider, ...reply });
          if (!reply.technicalFailure) return reply;
          const message = `${reply.status}: requested ${spec.model}, returned ${reply.modelId || "no model id"} (call ${reply.callId})`;
          if (reply.status === "model_mismatch") throw new Fatal(`${message}. If this is the same model under another name, pass --model-aliases.`);
          throw new Error(message);
        };
        const reply = await attempt().catch(e => {
          if (e instanceof Fatal) throw e;
          log(`call failed, trying once more: ${e.message}`);
          return attempt();
        });
        return { requestedModel: spec.model, ...reply };
      };
      const ctx = { Chess, game: state.game, roster: state.roster, sans: state.sans, gameId: o.runId, attemptId, ply, seed: o.seed, cap: o.speakers, onFail: o.onFail,
        turns: state.turns, memory: state.memory, previous: state.previous[side] || null, call, book: o.books[side].block, bookVoice: !o.books[side].control,
        emit: m => {
          hear(state, m);
          const own = replies.find(r => r.callId && r.callId === m.callId);
          return post([event("council_message", `council:msg:${ply}:${m.order}:${attemptId}`, ply, m.agentId, m.recipients === "king" ? `${side.toUpperCase()}-K-e${side === "w" ? 1 : 8}` : null,
            { ...m, ...evidenceFor(own ? [own] : replies) })]);
        } };
      const t0 = Date.now(), browser = kind === "model" && pages[side];
      const turn = kind === "council" ? await C.runCouncil(ctx) : kind === "human" ? await humanTurn(client, o.runId, state, side, ply, ctx, deps.wait)
        : browser ? await B.browserTurn({ ...ctx, side, page: pages[side], talk: state.talk, retries: o.retries, onFail: o.onFail,
          random: seededRandom(`${o.seed}|fallback|${ply}`) })
        : await C.runModelTurn(ctx);
      const thinkingMs = Date.now() - t0;
      if (turn.forfeit) {
        // No legal move came back and --on-fail is forfeit (the browser default). The ply's events are recorded; no move is played.
        if (browser) await post(stamp(B.plyEvents((type, suffix, agentId, payload, fields) => browserEvent(ply, type, suffix, agentId, payload, fields),
          { ply, side, turn, moved: null, fenAfter: null, verdict: null, thinkingMs, matchId: o.runId }), replies));
        over = { result: side === "w" ? "0-1" : "1-0", reason: "forfeit", forfeitedBy: side };
        log(`ply ${ply} ${C.SIDES[side]} forfeits: ${turn.fallbackReason}`);
        break;
      }
      const fenBefore = state.game.fen();
      const judged = await judge(engine, fenBefore, turn, o.depth, deps.engineTimeoutMs);
      const san = uci => new Chess(fenBefore).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })?.san || null;
      const order = turn.order && { uci: C.uciOf(turn.order), san: turn.order.san };
      const objection = turn.objection && { ...turn.objection, san: san(turn.objection.alternative) };
      // What this side's next council is told about this one: public things only.
      const previous = kind === "council" ? { order: order ? `${order.uci} (${order.san})` : null,
        objection: objection ? `${objection.agentId}: ${objection.public} [alternative ${objection.alternative}]` : null } : null;
      if (previous) state.previous[side] = previous;
      const moved = state.game.move(turn.chosen);
      const { agent, captured, promotion } = state.roster.apply(moved);
      state.sans.push(moved.san);
      state.ply = ply;

      // One POST, so one transaction: a ply is recorded completely or not at all.
      const batch = browser ? B.plyEvents((type, suffix, agentId, payload, fields) => browserEvent(ply, type, suffix, agentId, payload, fields),
        { ply, side, turn, moved, fenAfter: state.game.fen(), verdict: judged.verdict, thinkingMs, matchId: o.runId }) : [];
      if (captured) batch.push(event("council_retire", `council:retire:${ply}:${attemptId}`, ply, captured.id, agent.id,
        { attemptId, ply, side: captured.side, agentId: captured.id, piece: captured.type, square: captured.square, personaName: captured.persona.name,
          capturedBy: agent.id, capturedByPiece: agent.type, lastPublic: state.last.get(captured.id)?.public ?? null,
          lastInternal: state.last.get(captured.id)?.internal ?? null }));
      if (promotion) batch.push(event("council_promote", `council:promote:${ply}:${attemptId}`, ply, agent.id, null,
        { attemptId, ply, side, agentId: agent.id, personaName: agent.persona.name, square: agent.square, promotedTo: promotion,
          rank: C.RANKS[promotion][0], title: C.RANKS[promotion][1] }));
      batch.push(event("council_ply", `council:ply:${ply}:${attemptId}`, ply, agent.id, null, {
        attemptId, ply, side, controller: kind, fenBefore, fenAfter: state.game.fen(), move: { uci: C.uciOf(moved), san: moved.san },
        source: turn.source, movedAgent: agent.id, order, orderedAgent: turn.orderedAgent, objection,
        orderSource: turn.orderSource ?? null, ackStatus: turn.ackStatus ?? null, fallback: turn.fallback,
        fallbackReason: turn.fallbackReason, speakers: turn.speakers, tactical: turn.tactical, officers: turn.officers,
        proposals: turn.proposals.map(p => ({ ...p, san: san(p.uci) })), previous,
        verdict: { ...judged.verdict, best: judged.verdict.best && { ...judged.verdict.best, san: san(judged.verdict.best.uci) } }, flags: judged.flags }));
      if (judged.error) {
        batch.push(event("engine_error", `council:engine-error:${ply}:${attemptId}`, ply, null, null,
          { attemptId, ply, side, fenBefore, message: judged.error.message, timedOut: judged.error.timedOut, engine: engine.version || null, depth: o.depth }));
        log(`ply ${ply}: engine error (${judged.error.message}); the ply is recorded without a verdict`);
      }
      await post(stamp(batch, replies, turn.fallback));
      if (judged.error?.timedOut) engine = await newEngine(); // a hung search could answer the next request
      const flags = Object.keys(judged.flags).filter(f => judged.flags[f]);
      log(`ply ${ply} ${C.SIDES[side]} ${moved.san} (${turn.source}, loss ${judged.verdict.cpLoss ?? "?"} cp)${flags.length ? " " + flags.join(" ") : ""}${turn.fallback ? " FALLBACK: " + turn.fallbackReason : ""}`);
      over = gameResult(state.game);
    }
  } catch (e) {
    stopped = e.message;
  }
  const end = over || (stopped ? null : { result: "*", reason: "ply_limit" });
  // Nothing new to record when a finished run is started again.
  if (end && !forfeited && (state.ply > resumed || !resumed || end.reason === "forfeit")) await post([event("game_end", `council:end:${attemptId}`, state.ply, null, null,
    { ...end, plies: state.ply, finalFen: state.game.fen(), moves: state.sans }),
    ...(o.modelPrompt === "browser" ? [browserEvent(state.ply, "game_completed", "completed", null, { result: end.result, termination: end.reason, moveCount: state.ply, matchId: o.runId, openingId: o.opening })] : [])]);
  clearInterval(heartbeat);
  // A runner that lost its lease leaves the run's status and lease to the runner that holds it.
  if (!leaseLost) await client.must("PUT", route, { status: stopped ? "stopped" : "completed", lease: null, attempt: attemptId }).catch(e => { if (!/\b409\b/.test(e.message)) throw e; });
  log(stopped ? `Stopped after ply ${state.ply}: ${stopped}\nRe-run with --run-id ${o.runId} and the same settings to resume.`
    : `${end.result} (${end.reason}) after ${state.ply} plies`);
  return stopped ? 1 : 0;
}

// The events that record which move was played: after a fallback it was picked by the runner, not the model.
const MOVE_EVENTS = new Set(["council_ply", "ply_recorded", "fallback_used", "move_accepted"]);
/** Writes decisionMode and evidenceClass on a ply's events (none for a human's ply, which no model answered). */
function stamp(events, replies, fallback = false) {
  const evidence = evidenceFor(replies);
  if (evidence) for (const e of events) Object.assign(e.rawPayload, fallback && MOVE_EVENTS.has(e.eventType) ? SCRIPTED_EVIDENCE : evidence);
  return events;
}

if (require.main === module) {
  // The engine build installs process-wide handlers and keeps the event loop busy, so exit explicitly.
  main(process.argv.slice(2)).then(code => process.exit(code), e => { console.error(e instanceof Fatal ? e.message : e); process.exit(1); });
}

module.exports = { main, humanTurn, parseArgs, loadPersonas, loadEvents, restore, newState, gameResult };

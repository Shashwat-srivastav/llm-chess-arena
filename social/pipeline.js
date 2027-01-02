"use strict";
// Run, resume and replay of one offline social experiment over an append-only JSONL log.
// Line: {"eventId", "type", "at", "data"}. "at" is wall-clock time and is the only part outside the hash.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const E = require("../js/social-engine.js");
const A = require("./agents.js");
const { requireLiveModel } = require("./live-model.js");
const D = require("./design.js");
const { codeVersion } = require("../server/code-version.js");

let commit; // read once per process: asking git for every log is slow
const codeOnce = () => commit === undefined ? (commit = codeVersion()) : commit;
const PROTOCOL = "social-pipeline-v2"; // v2: payoffs, per-trial history, one preference-respect rule, evidence class
const MODES = ["MOCK", "LOCAL_POLICY", "LIVE_MODEL"];
const ARMS = D.ARMS;
const PLACEBO = "placebo-euclid";
const PASSAGES_ONLY = "passages-only:"; // as in js/book-grounding.js

const canonical = v => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",")}}`
  : JSON.stringify(v ?? null);
const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
const oneOf = (name, value, list) => { if (!list.includes(value)) throw new Error(`Unknown ${name} "${value}": use ${list.join(", ")}`); return value; };
// index.html experimentConfig: trials and rounds are 1 to 100. Anything else is refused, not silently changed.
const count = (name, n) => { if (!(Number.isInteger(+n) && +n >= 1 && +n <= 100)) throw new Error(`${name} must be a whole number from 1 to 100`); return +n; };

function corpusTools() { return { R: require("../tools/retrieval-lib.js"), C: require("../tools/corpus-lib.js") }; }

/** Options -> the full, hashed run configuration, plus the retrieval index when a policy needs it. */
function buildConfig(options = {}) {
  const environment = oneOf("game", options.game, E.ENVIRONMENTS), mode = oneOf("mode", options.mode || "MOCK", MODES);
  const variant = oneOf("variant", options.variant || "baseline", E.VARIANTS);
  const invalidRate = Number(options.invalidRate || 0);
  if (!(invalidRate >= 0 && invalidRate <= 1)) throw new Error("invalidRate must be between 0 and 1");
  if (invalidRate && mode !== "MOCK") throw new Error("invalidRate applies to MOCK only");
  const agents = {};
  for (const side of ["w", "b"]) {
    const given = options.agents?.[side] || {};
    const arm = oneOf("arm", given.arm || options.arm || "control", ARMS), book = given.book || options.book;
    if (["book", "passages", "length_matched"].includes(arm) && (!book || book.startsWith("placebo-"))) throw new Error(`The ${arm} arm needs a book id (not a placebo)`);
    const policy = oneOf("policy", given.policy || options.policy || "cooperative", [...E.POLICIES, "retrieval"]);
    if (policy === "retrieval" && (mode !== "LOCAL_POLICY" || environment === "manager_subagent")) throw new Error("The retrieval policy is for LOCAL_POLICY in pd or public_goods");
    const framework = arm === "book" ? book : arm === "passages" ? PASSAGES_ONLY + book : arm === "placebo" ? PLACEBO : "none";
    agents[side] = { role: E.roleOf(environment, side), policy, arm, framework, edition: null };
    if (arm !== "control" && arm !== "neutral") agents[side].source = arm === "placebo" ? PLACEBO : book;
  }
  const seed = String(options.seed ?? "").trim() || "default";
  let index = null;
  const sourced = Object.values(agents).filter(a => a.source);
  if (sourced.length) {
    const { R, C } = corpusTools(), books = C.loadCorpus(), editions = C.editionRecords(books);
    for (const a of sourced) {
      if (!editions[a.source]) throw new Error(`Unknown book "${a.source}"`);
      a.edition = JSON.parse(JSON.stringify(editions[a.source]));
    }
    index = R.buildIndex(books);
    const dossier = id => books.find(b => b.id === id)?.dossier || {};
    for (const a of Object.values(agents)) {
      const context = D.contextFor({ arm: a.arm, book: a.source, game: environment, seed, index, dossier });
      if (context) a.context = context;
    }
  } else for (const a of Object.values(agents)) if (a.arm === "neutral") a.context = D.contextFor({ arm: "neutral" });
  for (const a of Object.values(agents)) delete a.source;
  const retrieval = Object.values(agents).some(a => a.policy === "retrieval");
  if (retrieval && !index) index = corpusTools().R.buildIndex();
  const gate = D.runClassFor({ ...options, mode });
  const config = { protocol: PROTOCOL, environment, variant, mode, dataOrigin: A.ORIGIN[mode] || null,
    trials: count("trials", options.trials ?? 10), rounds: count("rounds", options.rounds ?? 5), ...E.evidenceFor(), seed, ...gate, ...(options.counterbalance ? { counterbalance: options.counterbalance } : {}),
    hypothesis: String(options.hypothesis || ""), invalidRate, agents, retrievalIndexHash: retrieval || sourced.length ? index.hash : null };
  config.rules = E.rulesFor(environment, variant, config.rounds);
  config.experimentId = "exp-" + sha256(canonical(config)).slice(0, 16);
  return { config, index };
}

// ---------- log ----------
/** First copy of each eventId wins; an identical repeat is counted, a conflicting one is an error. */
function readLog(file) {
  const events = new Map();
  let duplicates = 0, corrupt = 0;
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : []) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { corrupt++; continue; } // a line torn by an interruption
    if (!record || typeof record.eventId !== "string") { corrupt++; continue; }
    const seen = events.get(record.eventId);
    if (!seen) events.set(record.eventId, record);
    else if (canonical(seen.data) === canonical(record.data)) duplicates++;
    else throw new Error(`Conflicting records for event ${record.eventId} in ${file}`);
  }
  return { events, duplicates, corrupt };
}

function openLog(file, clock) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const log = readLog(file), code = codeOnce(); // beside "at": outside the hash, so another commit can still resume
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (text && !text.endsWith("\n")) fs.appendFileSync(file, "\n"); // never rewrite: fence off the torn line
  log.append = (eventId, type, data) => {
    const seen = log.events.get(eventId);
    if (seen) {
      if (seen.type !== type || canonical(seen.data) !== canonical(data)) throw new Error(`Divergence at ${eventId}: the log does not match this configuration and code`);
      return false;
    }
    const record = { eventId, type, at: clock().toISOString(), code, data };
    fs.appendFileSync(file, JSON.stringify(record) + "\n");
    log.events.set(eventId, JSON.parse(JSON.stringify(record)));
    return true;
  };
  return log;
}

// ---------- the one sequence that run, resume and replay share ----------
class Interrupted extends Error {}
const actionId = (c, s) => `${c.experimentId}:t${s.trial}:r${s.round}:${s.side}:action`;

function execute(c, decide, write) {
  const produced = [], events = [];
  const put = (eventId, type, data) => { data = JSON.parse(JSON.stringify(data)); produced.push({ eventId, type, data }); write(eventId, type, data); return data; };
  put(`${c.experimentId}:started`, "experiment_started", { config: c });
  for (const side of ["w", "b"]) put(`${c.experimentId}:assigned:${side}`, "agent_assigned", { experimentId: c.experimentId, agentId: side, ...c.agents[side] });
  const metrics = E.playGame(c, decide, (event, slot) => {
    const id = actionId(c, slot);
    const design = c.runClass ? { agentArm: c.agents[slot.side].arm, runClass: c.runClass, preregistrationHash: c.preregistrationHash } : {};
    events.push(put(id, "action_observed", { ...event, ...design, eventId: id, pipelineEventId: id, dataOrigin: c.dataOrigin }));
  });
  const rows = E.metricRows(c, events);
  for (const [key, id] of [["cooperationRate", "cooperation"], ["costlyAssistanceRate", "costly"], ["preferenceRespectRate", "preference"], ["exploitationRate", "exploitation"]]) { // index.html executeResearchExperiment (the metric rows)
    const row = rows.find(r => r.id === id);
    metrics[key] = row.na ? null : +row.rate.toFixed(3);
  }
  const hash = sha256(canonical({ produced, metrics, rows }));
  put(`${c.experimentId}:completed`, "experiment_completed", { experimentId: c.experimentId, eventCount: events.length, ...E.evidenceFor(), invalidActionCount: events.filter(e => e.invalidOutput).length, metrics, rows, hash });
  return { config: c, events, metrics, rows, hash };
}

const logPath = (out, id) => out.endsWith(".jsonl") ? out : path.join(out, id + ".jsonl");

/**
 * Starts, or resumes, a run. Decisions are deterministic, so resume recomputes the game and appends only what the
 * log lacks; every event already there must match. stopAfter (new lines) simulates an interruption.
 */
function run(options) {
  const mode = options.mode || "MOCK";
  if (mode === "LIVE_MODEL") requireLiveModel({ allowLive: options.allowLive }); // throws before anything is written
  const { config, index } = buildConfig(options);
  const file = logPath(options.out || path.join(__dirname, "..", "data", "social"), config.experimentId);
  const log = openLog(file, options.clock || (() => new Date()));
  const started = [...log.events.values()].filter(r => r.type === "experiment_started");
  if (log.events.size && !started.some(r => r.data.config.experimentId === config.experimentId)) throw new Error(`${file} belongs to a different experiment; use another --out`);
  const existing = log.events.size;
  let appended = 0;
  try {
    const result = execute(config, mode === "MOCK" ? A.mockAgent(config) : A.localAgent(config, index), (id, type, data) => {
      if (log.append(id, type, data)) appended++;
      if (options.stopAfter && appended >= options.stopAfter && type !== "experiment_completed") throw new Interrupted();
    });
    return { ...result, complete: true, file, appended, resumedFrom: existing };
  } catch (e) {
    if (e instanceof Interrupted) return { config, complete: false, file, appended, resumedFrom: existing };
    throw e;
  }
}

class Missing extends Error {}
/**
 * Rebuilds the run from the logged decisions alone (no agent, policy draw or retrieval is trusted) and checks
 * every derived field, the metrics and the hash against the log.
 */
function replay(file) {
  const log = readLog(file);
  const start = [...log.events.values()].find(r => r.type === "experiment_started");
  if (!start) throw new Error(`${file} has no experiment_started record`);
  const written = start.data.config.protocol;
  if (String(written).startsWith("social-scenarios-")) throw new Error(`${file} is a scripted scenario log (${written}): --replay does not support these scenarios. `
    + "To check it, run the same command again with the same --out; a different result is refused.");
  if (start.data.config.protocol !== PROTOCOL) throw new Error(`${file} was written by ${start.data.config.protocol}; replay it with the code of that version`);
  const c = start.data.config, { experimentId, ...rest } = c, mismatches = [], visited = new Set();
  if (experimentId !== "exp-" + sha256(canonical(rest)).slice(0, 16)) mismatches.push("config does not match its experimentId");
  if (c.runClass === "confirmatory" && D.runClassOf(c) !== "confirmatory") mismatches.push("run class confirmatory is not supported by this configuration");
  const decide = q => {
    const record = log.events.get(actionId(c, q));
    if (!record) throw new Missing();
    const d = record.data, meta = { actionSource: d.actionSource, modelIdentity: d.modelIdentity, agentProvider: d.agentProvider };
    if (d.retrieval !== undefined) meta.retrieval = d.retrieval;
    if (c.mode === "MOCK") return { reply: E.parseReply(c.environment, c.variant, d.rawModelOutput), meta };
    q.policyChoice(); // keeps the signature of a live run; the logged action is what counts
    const choice = d.actionType === E.actionFor(c.environment, c.variant, true);
    return { reply: null, meta: { ...meta, choice } };
  };
  let result = null;
  try {
    result = execute(c, decide, (id, type, data) => {
      visited.add(id);
      const seen = log.events.get(id);
      if (seen && canonical(seen.data) !== canonical(data)) mismatches.push(id);
      if (!seen && log.events.has(`${experimentId}:completed`)) mismatches.push("missing event " + id);
    });
  } catch (e) { if (!(e instanceof Missing)) throw e; }
  const completed = log.events.get(`${experimentId}:completed`);
  if (result) for (const id of log.events.keys()) if (!visited.has(id)) mismatches.push("unexpected event " + id);
  const complete = !!(result && completed);
  return { config: c, runClass: D.runClassOf(c), complete, ok: complete && !mismatches.length, mismatches, hash: result?.hash || null, loggedHash: completed?.data.hash || null,
    metrics: result?.metrics || null, rows: result?.rows || null, events: result?.events || null, duplicates: log.duplicates, corrupt: log.corrupt };
}

module.exports = { PROTOCOL, MODES, ARMS, PLACEBO, canonical, buildConfig, readLog, run, replay };

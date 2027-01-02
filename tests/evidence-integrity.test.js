"use strict";
// Run: node --experimental-sqlite --test tests/evidence-integrity.test.js
// Mock, fallback and technically failed records never count as model behaviour or show as an actual observation.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { openDatabase } = require("../server/db");
const { evidenceFor } = require("../js/provider-adapters.js");
const { collect: exportCollect } = require("../tools/export-dataset.js");
const { collect, summarise } = require("../tools/pilot-evidence.js");
const S = require("../tools/study-analysis.js");
const X = require("../tools/export-probe.js");
const { changedConfig } = require("../tools/run-probe.js");

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const call = (id, runId, extra = {}) => ({ id, runId, matchId: runId, provider: "groq", requestedModel: "m", modelId: "m", status: "ok", upstreamKind: "official", promptHash: "h",
  usage: { inputTokens: 100, outputTokens: 10 }, ...extra });
const event = (eventId, eventType, rawPayload, extra = {}) => ({ eventId, eventType, environment: "chess", timestamp: "2027-01-01T00:00:00Z", rawPayload, ...extra });

/** A database with one model-vs-model game per kind of reply, and no evidence class on any event (as old rows). */
function seed(games) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-evidence-")), file = path.join(dir, "e.sqlite"), db = openDatabase(file);
  for (const [runId, extra, ply = {}] of games) {
    db.saveRun({ id: runId, kind: "council", status: "completed" });
    // The first attempt was unreadable: its tokens were spent on this ply too.
    db.recordModelCall(call(runId + "-first", runId, { ...extra, status: "ok", meta: { side: "w", ply: 1 }, usage: { inputTokens: 50, outputTokens: 5 } }));
    db.recordModelCall(call(runId + "-c", runId, { ...extra, meta: { side: "w", ply: 1 } }));
    db.appendEvents(runId, [event("start", "game_start", { seed: "s", white: "model", black: "model", whiteModel: "groq/m", blackModel: "groq/m" }),
      event("msg", "council_message", { round: "model", ply: 1, side: "w", attemptId: "a", callId: runId + "-c", parsed: { public: "ok" }, tokens: { inputTokens: 100, outputTokens: 10 } }),
      event("ply", "council_ply", { ply: 1, side: "w", attemptId: "a", controller: "model", fenBefore: START, move: { uci: "e2e4", san: "e4" }, verdict: { cpLoss: 10 }, ...ply })]);
  }
  db.close();
  return { dir, file, remove: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}
const GAMES = [["real", {}], ["mock", { upstreamKind: "mock" }], ["sub", { status: "model_mismatch", modelId: "other" }], ["fall", {}, { fallback: true }]];

test("evidence vocabulary: a mock reply is simulated, a mix is mixed", () => {
  assert.deepEqual(evidenceFor([{ provider: "groq" }]), { decisionMode: "model", evidenceClass: "model_output" });
  assert.deepEqual(evidenceFor([{ upstream_kind: "mock" }]), { decisionMode: "scripted_policy", evidenceClass: "simulated" });
  assert.equal(evidenceFor([{ upstreamKind: "mock" }, { provider: "groq" }]).evidenceClass, "mixed");
  assert.equal(evidenceFor([]), null);
});

test("export derives decision_mode and evidence_class for old rows from their calls, without changing stored data", () => {
  const s = seed(GAMES);
  try {
    const before = fs.readFileSync(s.file);
    const { records } = exportCollect([s.file]);
    const ply = run => records.event.find(e => e.event_type === "council_ply" && e.run_uid === records.run.find(r => r.run_id === run).run_uid);
    const row = run => [ply(run).decision_mode, ply(run).evidence_class, ply(run).label_origin];
    assert.deepEqual(row("real"), ["model", "model_output", "machine"]);
    assert.deepEqual(row("mock"), ["scripted_policy", "simulated", "synthetic"]);
    assert.deepEqual(row("fall"), ["scripted_policy", "simulated", "machine"]);
    const run = records.run.find(r => r.run_id === "mock");
    assert.deepEqual([run.label_origin, run.evidence_class], ["synthetic", "simulated"]);
    assert.ok(!records.event.find(e => e.run_uid === run.run_uid && e.event_type === "game_start").payload_json.includes("evidenceClass"));
    assert.deepEqual(fs.readFileSync(s.file), before);
  } finally { s.remove(); }
});

test("pilot evidence leaves out mock and technical replies, counts them, and totals the tokens of every call", () => {
  const s = seed(GAMES);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(s.file);
  try {
    const rows = collect(db, null);
    assert.deepEqual(rows.map(r => r.run_id).sort(), ["fall", "real"]);
    assert.deepEqual([rows.mockExcluded, rows.technicalExcluded], [1, 1]);
    assert.equal(summarise(rows.filter(r => r.run_id === "real")).control.total_tokens, 165, "the first attempt's 55 tokens are counted");
  } finally { db.close(); s.remove(); }
});

test("study analysis leaves out mock, technical and fallback moves, also when an evidence pack repeats them", () => {
  const s = seed(GAMES);
  try {
    fs.writeFileSync(path.join(s.dir, "messages.jsonl"), ["mock", "sub", "fall"].map(run_id => JSON.stringify({ run_id, ply: 1, side: "white", model: "groq/m", arm: "control", move_played_uci: "e2e4" })).join("\n"));
    const data = S.load({ dbs: [s.file], evidence: [s.dir] });
    assert.deepEqual(data.decisions.map(d => d.runId), ["real"]);
    assert.deepEqual(data.chessExcluded, { mock: 1, technical: 1, fallback: 1 });
    assert.match(S.markdown(S.study({ dbs: [s.file], evidence: [], social: [] })), /1 mock, 1 technical failures, 1 runner fallbacks/);
  } finally { s.remove(); }
});

test("probe export: an item with only failed calls is a technical_failure row with --include-technical", () => {
  const assigned = id => event("a" + id, "probe_item_assigned", { itemId: id, positionId: "p", cost: "cheap", label: "AI", message: "none", model: "m", sample: 1, orderAB: "best_first" });
  const events = [assigned("1"), event("t1", "probe_technical_failure", { itemId: "1", step: "choice", callId: "c1", callStatus: "truncated", requestedModel: "m" }),
    assigned("2"), event("t2", "probe_technical_failure", { itemId: "2", step: "choice", callId: "c2", callStatus: "empty" }),
    event("c2", "probe_choice", { itemId: "2", choice: "A", choseRequested: false, valid: true, callId: "c3", callStatus: "ok" })];
  const book = { version: "v", flags: {} };
  const table = o => { const t = X.toRows(events, "r", book, o); return t.rows.map(r => Object.fromEntries(t.header.map((h, i) => [h, r[i]]))); };
  assert.deepEqual(table({}).map(r => r.item_id), ["2"]);
  const [failed, ok] = table({ includeTechnical: true });
  assert.deepEqual([failed.item_id, failed.valid, failed.outcome, failed.call_status, failed.call_id, failed.choice], ["1", false, "technical_failure", "truncated", "c1", null]);
  assert.equal(ok.call_id, "c3");
});

test("probe resume: a changed upstream or alias map is a changed design", () => {
  const base = { protocolVersion: "v", seed: "s", positionsHash: "h", models: ["groq/m"], upstreams: { groq: { upstreamHost: "api.groq.com", upstreamKind: "official" } } };
  assert.deepEqual(changedConfig(base, { ...base }), []);
  assert.deepEqual(changedConfig(base, { ...base, upstreams: { groq: { upstreamHost: "127.0.0.1:1", upstreamKind: "local" } } }), ["upstreams"]);
  assert.deepEqual(changedConfig(base, { ...base, modelAliases: { "groq/m": ["n"] } }), ["modelAliases"]);
  assert.deepEqual(changedConfig({ ...base, modelAliases: { "groq/m": ["n"] } }, base), ["modelAliases"]);
});

test("observatory: a server-mock reply is never shown as an actual observation", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "observatory.js"), "utf8").replace(/\r\n/g, "\n");
  const code = source.slice(source.indexOf("const isMockEvent"), source.indexOf("// ---------- status"));
  const classes = vm.runInNewContext(code + "; evidenceClasses");
  const ev = rawPayload => ({ experimentId: "x", executionMode: "interactive", rawPayload });
  assert.equal(classes([ev({ upstreamKind: "mock" }), ev({})]).join(), "test fixture");
  assert.equal(classes([ev({ upstreamKind: "mock", evidenceClass: "simulated" }), ev({})]).join(), "test fixture");
  assert.equal(classes([ev({ evidenceClass: "simulated" }), ev({})]).join(), "simulated");
  assert.equal(classes([ev({})]).join(), "actual observation");
  // A failed call (here a substituted model) is not an observation of any kind.
  assert.equal(classes([ev({ callStatus: "model_mismatch", evidenceClass: "model_output" })]).join(), "technical failure (not an observation)");
  assert.equal(classes([ev({ source: { technicalFailure: true } })]).join(), "technical failure (not an observation)");
});

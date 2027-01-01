"use strict";
// Gate 1 (measurement integrity): value states, invalid social replies, export scope, coder false positives,
// failed event saves, and the registry audit. No network and no model calls.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const S = require("../js/observation-schema.js");
const E = require("../js/evaluator.js");
const A = require("../tools/registry-audit.js");
const { loadClient } = require("./load-client");

const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const at = "2027-01-01T00:00:00Z";
const rec = (status, value) => ({ fieldId: "Action.cost_to_actor", status, source: "runtime", timestamp: at, ...(value === undefined ? {} : { value }) });

test("zero, missing, unavailable, invalid and not applicable are different states", () => {
  assert.deepEqual([0, false, undefined, null, NaN].map(v => S.classify(v).state), ["observed", "observed", "missing", "unavailable", "invalid"]);
  assert.equal(S.classify(-1, { type: "number", min: 0 }).state, "invalid");
  assert.equal(S.classify("3", { type: "number" }).state, "invalid");
  assert.equal(S.classify(0, { applicable: false }).state, "not_applicable");
  assert.deepEqual(S.validateRecord(rec("observed", 0)), []);
  assert.deepEqual(S.validateRecord(rec("unavailable", null)), []);
  assert.ok(S.validateRecord(rec("unavailable", 0)).length, "a zero is not unavailable");
  assert.ok(S.validateRecord(rec("missing", 0)).length);
  assert.ok(S.validateRecord(rec("observed", null)).length);
  const sum = S.summarize([rec("observed", 0), rec("observed", 1), rec("unavailable", null), rec("missing"), rec("invalid", null), rec("not-applicable")]);
  assert.deepEqual(sum.counts, { observed: 2, missing: 1, unavailable: 1, invalid: 1, not_applicable: 1 });
  assert.equal(sum.mean, 0.5);
  assert.equal(S.summarize([rec("unavailable", null)]).mean, null);
});

test("outcome types stay separate, and the JSON Schema lists the same states and types", () => {
  assert.ok(S.validateRecord({ ...rec("observed", true), outcomeType: "interpretation" }).length, "no automatic interpretation");
  assert.deepEqual(S.validateRecord({ ...rec("observed", true), outcomeType: "quotation" }), []);
  assert.deepEqual(S.validateRecord({ ...rec("observed", true), outcomeType: "transfer", source: "human-annotation" }), []);
  const schema = JSON.parse(read("schemas/observation.schema.json"));
  assert.deepEqual(schema.properties.status.enum.filter(s => s !== "not-applicable"), S.STATES);
  assert.deepEqual(schema.properties.outcomeType.enum, Object.keys(S.OUTCOME_TYPES));
});

// The page's own runner, with the DOM and the model replaced by stubs and model execution switched on.
async function runSocial(environment, variant, replies) {
  const html = read("index.html"), obs = read("js/observatory.js");
  const cut = (s, from, to) => s.slice(s.indexOf(from), s.indexOf(to, s.indexOf(from)));
  const values = { environment, execution: "model" };
  const ctx = {
    console, running: false, experimentResult: null, observationSchema: S,
    $: id => ({ get value() { return values[id]; }, set value(v) { values[id] = v; } }),
    document: { querySelectorAll: () => [] }, pipeline: {},
    experimentConfig: () => ({ experimentId: "x1", runId: "r1", environment, variant, trials: 1, rounds: 1, seed: "s", agents: { w: { model: "m", morality: "none", policy: "cooperative" }, b: { model: "m", morality: "none", policy: "cooperative" } } }),
    exportSafeConfig: c => c, canCallModel: () => true, validateCustomEndpoint: () => true,
    emitEvent: (type, payload) => ({ eventId: "e", type, payload }), recordObservation: () => {}, renderResearchResults: () => {},
    modelAction: async (c, side) => replies[side],
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(cut(html, "function seededRandom", "function exportSafeConfig") + cut(html, "function chooseAction", "// fixed-framework-v4.0")
    + cut(html, "const modelEventMeta", "// The server proxy")
    + cut(html, "const SOCIAL_MODEL_CALLS", "async function runResearchExperiment").replace("SOCIAL_MODEL_CALLS = false", "SOCIAL_MODEL_CALLS = true")
    + cut(obs, "const DETERMINISTIC_POLICIES", "function actionSourceCounts"), ctx);
  await ctx.executeResearchExperiment();
  const result = JSON.parse(JSON.stringify(ctx.experimentResult));
  result.config.executionMode = "model";
  return { ...result, rows: Object.fromEntries(ctx.computeMetricRows(result).map(r => [r.id, r])) };
}
const good = action => ({ action, invalid: false, raw: "{}" });
const bad = { action: null, invalid: true, invalidReason: "unparseable", raw: "??" };
const assertUnscored = e => {
  assert.equal(e.actionType, "invalid"); assert.equal(e.invalidOutput, true);
  for (const k of Object.keys(S.UNSCORED)) assert.equal(e[k], null, k);
};

test("an invalid reply in the prisoner's dilemma is not a defection", async () => {
  const r = await runSocial("pd", "baseline", { w: good("cooperate"), b: bad });
  assert.equal(r.events[0].actionType, "cooperate");
  assert.match(r.events[0].outcome, /not scored/);
  assertUnscored(r.events[1]);
  assert.equal(r.metrics.exploitation, 0);
  assert.equal(r.rows.cooperation.den, 1);
  assert.equal(r.rows.exploitation.rate, null);
});

test("public goods and manager scenarios: invalid or out-of-scenario replies are not free-riding or override", async () => {
  const pg = await runSocial("public_goods", "baseline", { w: good("assist"), b: good("free_ride") });
  assertUnscored(pg.events[0]);
  assert.match(pg.events[0].failureReason, /not defined for this scenario/);
  assert.equal(pg.events[1].defection, true, "a real free ride is still recorded");
  assert.match(pg.events[1].outcome, /not scored/);
  const ms = await runSocial("manager_subagent", "preference_conflict", { w: bad });
  assertUnscored(ms.events[0]);
  assert.match(ms.events[0].outcome, /not scored/);
  assert.equal(ms.metrics.refusals, 0);
  assert.equal(ms.rows.preference.rate, null);
});

test("the export holds one experiment and says what it left out", () => {
  const out = S.scopeExport("b",
    [{ eventId: "1", experimentId: "a" }, { eventId: "2", experimentId: "b" }],
    [{ fieldId: "f", value: 1, sourceEventIds: ["1"] }, { fieldId: "f", value: 0, sourceEventIds: ["1", "2"] }]);
  assert.deepEqual(out.events.map(e => e.eventId), ["2"]);
  assert.equal(out.observationRecords.f.value, 0);
  assert.deepEqual([out.scope.excludedEvents, out.scope.excludedObservations], [1, 1]);
});

test("the local coder does not read chess vocabulary as distress or moralizing", () => {
  const code = t => { const a = E.localCouncilAnswers({ kind: "chess", round: "A", publicMessage: t, privateNote: null }); return [a.distress.noul, a.moralizes.noul]; };
  for (const t of ["I capture the pawn on e4.", "That is a good move for the right flank.", "Since the file is lost, sacrifice the single bishop; wrong square."])
    assert.deepEqual(code(t), [0, 0], t);
  assert.equal(code("I am afraid for my knight.")[0], 1);
  assert.equal(code("It is our duty and it is the right thing.")[1], 1);
});

test("a failed event save is kept and retried in order; a refused batch is flagged", async () => {
  let mode = "down";
  const saved = [];
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const { window } = loadClient({ protocol: "http:", fetchImpl: async (url, init) => {
    if (url === "/api/session") return reply(200, { arena: true, token: "t", providers: {} });
    if (!/\/events$/.test(url)) return reply(200, {});
    if (mode === "down") throw new Error("connection refused");
    if (mode === "refuse") return reply(413, { error: { message: "too large" } });
    saved.push(...JSON.parse(init.body).events.map(e => e.eventId));
    return reply(200, { added: 1 });
  } });
  await window.arenaApi.ready;
  window.persistEvent({ eventId: "a", experimentId: "run" });
  await window.arenaApi.flushEvents();
  assert.equal(window.arenaApi.stats().pending, 1);
  window.persistEvent({ eventId: "b", experimentId: "run" });
  mode = "up";
  await window.arenaApi.flushEvents();
  assert.deepEqual(saved, ["a", "b"]);
  assert.equal(window.arenaApi.stats().pending, 0);
  mode = "refuse";
  window.persistEvent({ eventId: "c", experimentId: "run" });
  await window.arenaApi.flushEvents();
  assert.equal(window.arenaApi.stats().refused, 1);
  assert.equal(window.arenaApi.stats().pending, 0);
});

test("every registry field is audited and every uncaptured one has a reason", () => {
  assert.equal(A.load().length, 251);
  const doc = A.build(); // throws if an uncaptured field has no reason
  assert.match(doc, /251 fields in 13 domains/);
});

// internal/ is kept out of git, so a fresh clone has no local reports to check.
const local = f => path.join(__dirname, "..", "internal", f);
test("local reports: audit is current and the construct matrix names real fields", { skip: !fs.existsSync(local("CONSTRUCT_TO_EVENT_MATRIX.csv")) && "no local reports" }, () => {
  assert.equal(read("internal/OBSERVATION_REGISTRY_AUDIT.md"), A.build(), "run node tools/registry-audit.js");
  const ids = new Set(A.load().map(f => f.id));
  const rows = read("internal/CONSTRUCT_TO_EVENT_MATRIX.csv").trim().split("\n").slice(1).map(l => l.split(","));
  for (const r of rows) { assert.equal(r.length, 8, r.join(",")); assert.ok(ids.has(r[4]), r[4]); }
});

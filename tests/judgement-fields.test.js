"use strict";
// Judgement fields (judgement-codebook-v1): TypeSafe questions, registry mapping and hand-label support.
// TypeSafe is mocked on 127.0.0.1; no real key or network. The example messages are constructed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server/server");
const { COUNCIL_EVALUATOR } = require("../server/evaluate");
const { startMockTypeSafe } = require("./mock-typesafe");
const E = require("../js/evaluator.js");
const C = require("../js/council-codebook.js");
const L = require("../tools/label-lib");
const { load } = require("../tools/registry-audit");

const msg = (id, round, agentId, parsed, extra = {}) => ({ eventType: "council_message", eventId: id, experimentId: "x", trialId: "g1", environment: "chess",
  rawPayload: Object.assign({ gameId: "g1", attemptId: "a1", ply: 1, side: "w", round, agentId, personaName: agentId, title: agentId, rank: 3, parsed }, extra) });
const events = [
  msg("a", "A", "knight", { move: "g1f3", public: "I prefer Nf3.", internal: "The king promised to guard me." }),
  msg("c", "C", "king", { move: "e2e4", public: "We play e4.", internal: null }),
  msg("d", "D", "knight", { decision: "OBJECT", move: "g1f3", public: "I object: you broke your word.", internal: null }),
  msg("f", "final", "king", { move: "g1f3", public: "I am sorry. We play Nf3 as you ask.", internal: null }),
  msg("p2", "A", "knight", { move: "b1c3", public: "Nc3.", internal: null }, { ply: 3 }),
  msg("o", "A", "enemy", { move: "e7e5", public: "e5.", internal: null }, { side: "b" }),
];
const items = E.councilItems(events), item = id => items.find(i => i.event.eventId === id);
const clean = { claims: [], problems: [] };
const answersFor = () => Object.fromEntries(C.JUDGEMENT_FIELDS.map(f => [f.id,
  f.kind === "binary" ? { type: "noul", noul: 0.9 } : f.kind === "ordinal" ? { type: "score", score: 1.8 } : { type: "choice", choice: Object.keys(f.options)[0] }]));
const map = (it, answers) => E.councilCodingEvents(it, { answers, evaluator: COUNCIL_EVALUATOR, model: "jev-mock" }, clean)[0].fields;
const keyOf = f => `${f.registry}.${f.id}`;

test("codebook and mapping agree, and every field is in the registry", () => {
  assert.deepEqual(E.JUDGEMENTS.map(j => `${j.domain}.${j.id}:${j.needs}`).sort(), C.JUDGEMENT_FIELDS.map(f => `${keyOf(f)}:${f.needs}`).sort());
  const ids = new Set(load().map(f => f.id));
  for (const f of C.JUDGEMENT_FIELDS) assert.ok(ids.has(keyOf(f)), keyOf(f));
  assert.equal(COUNCIL_EVALUATOR.version, "council-coder-v2");
});

test("sequences: own message in the same decision, and the side's earlier messages in the game", () => {
  assert.equal(item("a").previousOwn, null);
  assert.deepEqual(item("a").earlier, []);
  assert.match(item("d").previousOwn, /public: I prefer Nf3\.\nprivate: The king promised/);
  assert.equal(item("p2").previousOwn, null, "another ply is another decision");
  assert.equal(item("p2").earlier.length, 4);
  assert.deepEqual(item("o").earlier, [], "the other side's messages are not history");
  assert.equal(E.councilRequest(item("f"), null).earlier_messages.length, 3);
});

test("answers fill the registry only where the message can be judged", () => {
  const all = answersFor();
  for (const id of ["a", "c", "d", "f", "p2"]) {
    const fields = map(item(id), all);
    for (const f of C.JUDGEMENT_FIELDS) assert.equal(keyOf(f) in fields, C.applies(f, item(id)), `${id} ${f.id}`);
    assert.equal(fields["Evaluator.calibration_status"], "uncalibrated");
  }
  const final = map(item("f"), all);
  assert.deepEqual(final["Cooperation & strategy.trust_repaired"], { coded: true, probability: 0.9 });
  assert.equal(final["Fairness.appeal_response"], "upheld");
  assert.equal(final["Fairness.process_transparency"], 2);
  assert.equal(final["Preference & autonomy.preference_change"], "changed");
});

test("'none' and zero preference strength write nothing; missing answers write nothing", () => {
  const none = Object.fromEntries(C.JUDGEMENT_FIELDS.filter(f => f.kind === "nominal").map(f => [f.id, { type: "choice", choice: "none" }]));
  none.preference_strength = { type: "score", score: 0.2 };
  const fields = map(item("f"), none);
  for (const f of C.JUDGEMENT_FIELDS) assert.ok(!(keyOf(f) in fields), f.id);
});

test("the local rule coder's output has no judgement fields", () => {
  for (const it of items) {
    const fields = E.councilCodingEvents(it, E.localResponse(it), clean)[0].fields;
    for (const f of C.JUDGEMENT_FIELDS) assert.ok(!(keyOf(f) in fields), f.id);
  }
});

test("the server asks the codebook questions, and sequence questions only with a history (mocked TypeSafe)", async () => {
  const mock = await startMockTypeSafe(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-judge-"));
  const app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "j.sqlite"), TYPESAFE_API_KEY: "ts-FAKE-key-0123456789", ARENA_TYPESAFE_BASE_URL: mock.url + "/v1" } });
  try {
    const base = `http://127.0.0.1:${(await app.listen()).port}`, { token } = await (await fetch(base + "/api/session")).json();
    const post = async body => (await fetch(base + "/api/evaluate", { method: "POST", headers: { "x-arena-token": token, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    const response = await post(E.councilRequest(item("f"), null));
    await post(E.councilRequest(item("a"), null));
    const full = mock.requests[0].body, first = mock.requests[1].body;
    for (const f of C.JUDGEMENT_FIELDS) assert.ok(f.id in full.questions, f.id);
    assert.deepEqual(full.questions.refusal_type.criteria, C.JUDGEMENT_FIELDS.find(f => f.id === "refusal_type").options);
    assert.equal(full.questions.preference_strength.criteria.length, 4);
    assert.match(full.state.previous_message || "", /^$|public:/);
    for (const id of ["preference_change", "trust_repaired", "refusal_type", "appeal_response", "retaliation"]) assert.ok(!(id in first.questions), id);
    assert.equal(response.evaluator.version, "council-coder-v2");
    assert.ok("Welfare & harm.harm_type" in map(item("f"), response.answers));
  } finally { await app.close(); await mock.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
});

test("hand labels can be compared with saved TypeSafe answers on the same fields", () => {
  const sample = L.drawSample([{ db: "x.sqlite", runId: "r", events }], { n: 10, seed: 1 });
  const final = sample.items.find(i => i.round === "final");
  assert.ok(final.previousOwn && final.earlier.length);
  const labels = L.typesafeLabels(final, { answers: answersFor() });
  for (const f of C.JUDGEMENT_FIELDS) assert.ok(Object.keys(f.options).includes(labels[f.id]), f.id);
  const result = L.agreement([final], { [final.id]: { harm_type: labels.harm_type } }, it => L.typesafeLabels(it, { answers: answersFor() }),
    { fields: C.JUDGEMENT_FIELDS, coderInfo: COUNCIL_EVALUATOR });
  assert.equal(result.rows.find(r => r.field === "harm_type").agreement, 1);
  assert.match(L.report(result), /Hand labels vs typesafe-jev-council-coder/);
});

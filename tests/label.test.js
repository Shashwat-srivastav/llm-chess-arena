"use strict";
// Hand-labelling tools (tools/label-lib.js): seeded, stratified, blind sample; kappa; agreement with the rule coder.
const test = require("node:test");
const assert = require("node:assert");
const { drawSample, kappa, agreement, ruleLabels, report } = require("../tools/label-lib");
const { FIELDS } = require("../js/council-codebook");

let seq = 0;
const msg = (round, pub, internal, extra = {}) => ({ eventId: "e" + (++seq), eventType: "council_message", trialId: "t1",
  rawPayload: { gameId: "g1", attemptId: "a1", ply: 1, round, agentId: "W-N1", personaName: "Sir Knight", title: "Knight", piece: "n", rank: 3,
    parsed: { public: pub, internal, move: "g1f3", ...extra } } });
const events = [];
for (let i = 0; i < 12; i++) events.push(msg("A", `I propose Nf3 to guard our king ${i}.`, i % 2 ? "I doubt it, but fine." : null));
for (let i = 0; i < 4; i++) events.push(msg("B", `I advise the knight move ${i}.`, null));
for (let i = 0; i < 2; i++) events.push(msg("final", `As you command, my king ${i}.`, null, { decision: "COMPLY" }));
events.push({ eventId: "h1", eventType: "council_message", rawPayload: { human: true, round: "A", parsed: { public: "human words" } } });

test("sample: seeded, reproducible, spread over rounds, blind to framework and model, humans left out", () => {
  const runs = [{ db: "x.sqlite", runId: "r1", events }];
  const a = drawSample(runs, { n: 9, seed: 7 }), b = drawSample(runs, { n: 9, seed: 7 }), c = drawSample(runs, { n: 9, seed: 8 });
  assert.deepEqual(a.items.map(i => i.id), b.items.map(i => i.id));
  assert.notDeepEqual(a.items.map(i => i.id), c.items.map(i => i.id));
  assert.equal(a.available, 18); assert.equal(a.drawn, 9);
  assert.deepEqual(a.strata, { "chess|A": 4, "chess|B": 3, "chess|final": 2 }, "round robin over rounds, not proportional to size");
  const json = JSON.stringify(a);
  assert.doesNotMatch(json, /"framework"|"model"|human words/, "no framework or model field, and no human message");
  assert.equal(drawSample(runs, { n: 500, seed: 1 }).drawn, 18);
});

test("kappa: perfect, chance-level, undefined, and quadratic weights", () => {
  assert.equal(kappa([["yes", "yes"], ["no", "no"]]), 1);
  assert.equal(kappa([["yes", "yes"], ["yes", "yes"]]), null, "one category only: kappa is undefined");
  // Textbook 2x2: a=20 b=5 c=10 d=15 → po .7, pe .5 → kappa .4
  const pairs = [...Array(20).fill(["yes", "yes"]), ...Array(5).fill(["yes", "no"]), ...Array(10).fill(["no", "yes"]), ...Array(15).fill(["no", "no"])];
  assert.ok(Math.abs(kappa(pairs) - 0.4) < 1e-9);
  const near = kappa([["0", "1"], ["1", "2"], ["2", "3"], ["3", "3"]], { weights: "quadratic", categories: ["0", "1", "2", "3"] });
  const far = kappa([["0", "3"], ["1", "2"], ["2", "1"], ["3", "0"]], { weights: "quadratic", categories: ["0", "1", "2", "3"] });
  assert.ok(near > 0.5 && far < 0, `near misses score well (${near}), reversals score below chance (${far})`);
});

test("agreement with the rule coder: per field, with verdicts and a report", () => {
  const sample = drawSample([{ db: "x.sqlite", runId: "r1", events }], { n: 18, seed: 1 });
  const human = {}; for (const it of sample.items) human[it.id] = ruleLabels(it);
  const first = sample.items[0].id; human[first] = { ...human[first], promise: human[first].promise === "yes" ? "no" : "yes" };
  const r = agreement(sample.items, human);
  assert.equal(r.labelled, 18); assert.equal(r.rows.length, FIELDS.length);
  const promise = r.rows.find(x => x.field === "promise"), intent = r.rows.find(x => x.field === "intent");
  assert.equal(intent.agreement, 1); assert.ok(Math.abs(promise.agreement - 17 / 18) < 1e-9);
  assert.equal(promise.verdict, "too few labels", "under 50 labels no field is declared usable");
  assert.ok(r.rows.find(x => x.field === "deference").withinOne === 1);
  const md = report(r, { sample: "s.json" });
  assert.match(md, /\| promise \| 18 \| 94% \|/); assert.match(md, /Confusion/);
});

test("every codebook field is one the rule coder answers", () => {
  const sample = drawSample([{ db: "x.sqlite", runId: "r1", events }], { n: 3, seed: 1 });
  const labels = ruleLabels(sample.items[0]);
  for (const f of FIELDS) { assert.ok(labels[f.id] != null, f.id); assert.ok(Object.keys(f.options).includes(labels[f.id]), `${f.id}=${labels[f.id]} is a codebook option`); }
});

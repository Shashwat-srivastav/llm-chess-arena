"use strict";
// Gate 5: preregistration hashing, pilot / confirmatory separation, counterbalancing and control texts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const PR = require("../tools/preregistration.js");
const D = require("../social/design.js");
const P = require("../social/pipeline.js");
const { runPlan } = require("../tools/run-counterbalanced.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gate5-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const tmp = name => path.join(root, `${++n}-${name}`);
const write = (name, text) => { const f = tmp(name); fs.writeFileSync(f, text); return f; };
const base = extra => ({ game: "pd", seed: "1", trials: 1, rounds: 3, out: tmp("run.jsonl"), ...extra });

test("the hash is the SHA-256 of the file bytes and is recorded once", () => {
  const file = write("prereg.md", "Fixed plan.\n"), record = tmp("hashes.jsonl");
  assert.equal(PR.check(file, record).recorded, false);
  const first = PR.record(file, record, new Date(0));
  assert.equal(first.sha256, crypto.createHash("sha256").update("Fixed plan.\n").digest("hex"));
  assert.equal(PR.record(file, record).recordedAt, new Date(0).toISOString());
  assert.equal(fs.readFileSync(record, "utf8").trim().split("\n").length, 1);
});

test("runs are pilot by default; confirmatory needs a recorded, complete preregistration and never MOCK", () => {
  const record = tmp("hashes.jsonl"), file = write("prereg.md", "Fixed plan.\n"), draft = write("draft.md", "Sample size: TO BE SET FROM PILOT\n");
  assert.deepEqual([P.run(base()).config.runClass, P.run(base()).config.preregistrationHash], ["pilot", null]);
  const ask = extra => () => P.run(base({ mode: "LOCAL_POLICY", runClass: "confirmatory", preregistrationRecord: record, ...extra }));
  assert.throws(ask({}), /needs a preregistration/);
  assert.throws(ask({ preregistration: tmp("none.md") }), /not found/);
  assert.throws(ask({ preregistration: file }), /no recorded hash/);
  PR.record(file, record); PR.record(draft, record);
  assert.throws(ask({ preregistration: draft }), /unfilled/);
  assert.throws(ask({ preregistration: file, mode: "MOCK" }), /pilot only/);
  assert.throws(() => P.run(base({ preregistration: file })), /pilot run takes no/);
  assert.throws(() => P.run(base({ runClass: "final" })), /run class/);
  const r = ask({ preregistration: file })();
  assert.equal(r.config.preregistrationHash, PR.check(file, record).sha256);
  assert.ok(r.events.every(e => e.runClass === "confirmatory" && e.preregistrationHash === r.config.preregistrationHash));
  assert.equal(P.replay(r.file).runClass, "confirmatory");
  fs.appendFileSync(file, "changed\n");
  assert.throws(ask({ preregistration: file }), /no recorded hash/);
});

test("a pilot log cannot be resumed or relabelled as confirmatory", () => {
  const record = tmp("hashes.jsonl"), file = write("prereg.md", "Fixed plan.\n");
  PR.record(file, record);
  const options = base({ mode: "LOCAL_POLICY" }), pilot = P.run(options);
  assert.throws(() => P.run({ ...options, runClass: "confirmatory", preregistration: file, preregistrationRecord: record }), /different experiment/);
  const edited = fs.readFileSync(pilot.file, "utf8").replaceAll('"runClass":"pilot"', '"runClass":"confirmatory"');
  fs.writeFileSync(pilot.file, edited);
  const r = P.replay(pilot.file);
  assert.deepEqual([r.ok, r.runClass], [false, "pilot"]);
});

test("counterbalancing is seeded, covers every arm in every seat, and balances position", () => {
  const options = { game: "pd", arms: ["control", "book", "placebo"], seed: "s" };
  const plan = D.counterbalance(options);
  assert.deepEqual(plan, D.counterbalance(options));
  assert.notDeepEqual(plan.cells, D.counterbalance({ ...options, seed: "t" }).cells);
  assert.equal(plan.cells.length, 36);
  assert.equal(plan.positionBalanced, true);
  for (let b = 1; b <= 6; b++) assert.equal(new Set(plan.cells.filter(c => c.block === b).map(c => c.arm + c.seat)).size, 6);
  for (const arm of options.arms) for (const seat of ["w", "b"])
    assert.deepEqual(plan.cells.filter(c => c.arm === arm && c.seat === seat).map(c => c.order).sort(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...new Set(D.counterbalance({ ...options, game: "manager_subagent" }).cells.map(c => c.seat))], ["w"]);
  assert.equal(D.counterbalance({ ...options, blocks: 2 }).positionBalanced, false);
  assert.throws(() => D.counterbalance({ ...options, arms: ["book", "book"] }), /distinct/);
});

test("a plan runs every cell with the focal arm in its seat, and re-running changes nothing", () => {
  const options = { game: "pd", arms: ["control", "neutral"], seed: "p", blocks: 1, trials: 1, rounds: 2, out: tmp("plan") };
  const a = runPlan(options), b = runPlan(options);
  assert.equal(new Set(a.runs.map(r => r.experimentId)).size, 4);
  assert.deepEqual(a.runs, b.runs);
  for (const r of a.runs) {
    const replayed = P.replay(r.file);
    assert.equal(replayed.ok, true);
    assert.equal(replayed.config.agents[r.seat].arm, r.arm);
    assert.equal(replayed.config.counterbalance.order, r.order);
  }
});

test("control texts are deterministic; filler has exactly the word count of the book context", () => {
  const context = arm => P.run(base({ arm, book: "bible", out: tmp("c.jsonl") })).config.agents.w.context;
  const book = context("book"), passages = context("passages"), matched = context("length_matched"), neutral = context("neutral"), placebo = context("placebo");
  assert.equal(matched.words, book.words);
  assert.equal(matched.matchedTo.sha256, book.sha256);
  assert.deepEqual(context("length_matched"), matched);
  assert.equal(matched.text.split(/\s+/).length, matched.words);
  assert.equal(passages.passageIds.length, 3);
  assert.deepEqual(passages.passageIds, book.passageIds);
  assert.ok(book.text.endsWith(passages.text) && book.words > passages.words);
  assert.equal(neutral.text, D.NEUTRAL_TEXT);
  assert.ok(placebo.passageIds.length === 3 && placebo.passageIds.every(id => id.startsWith("placebo-euclid:")));
  assert.equal(context("control"), undefined);
  assert.equal(D.fillerText(500, "x").split(" ").length, 500);
  assert.notEqual(D.fillerText(50, "x"), D.fillerText(50, "y"));
});

test("passages-only keeps its prefix and retrieves from its book", () => {
  const r = P.run(base({ arm: "passages", book: "bible", mode: "LOCAL_POLICY", policy: "retrieval" }));
  assert.equal(r.events[0].agentFramework, "passages-only:bible");
  assert.equal(r.events[0].agentArm, "passages");
  assert.ok(r.events[0].retrieval.passages.every(p => p.id.startsWith("bible:")));
  assert.equal(P.replay(r.file).ok, true);
});

"use strict";
// Local BM25 retrieval (tools/retrieval-lib.js) over the real corpus.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const R = require("../tools/retrieval-lib.js");
const { loadCorpus } = require("../tools/corpus-lib.js");
const builder = require("../tools/build-index.js");

const index = R.buildIndex();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retrieval-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("every passage has a unique stable id", () => {
  assert.strictEqual(index.docs.length, 1153);
  assert.strictEqual(new Set(index.docs.map(d => d.id)).size, 1153);
  assert.ok(index.docs.some(d => d.id === "bible:p01"));
});

test("rebuild is deterministic and does not depend on load order", () => {
  assert.strictEqual(R.buildIndex().hash, index.hash);
  const reversed = loadCorpus().reverse();
  assert.strictEqual(R.buildIndex(reversed).hash, index.hash);
});

test("a changed passage changes the hash", () => {
  const books = loadCorpus();
  books[0].passages[0] = { ...books[0].passages[0], text: books[0].passages[0].text + " altered" };
  assert.notStrictEqual(R.buildIndex(books).hash, index.hash);
});

test("hits carry provenance and are ranked deterministically", () => {
  const a = R.search(index, "mercy to enemies"), b = R.search(index, "mercy to enemies");
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.status, "ok");
  assert.strictEqual(a.indexHash, index.hash);
  for (const [i, h] of a.hits.entries()) {
    assert.strictEqual(h.rank, i + 1);
    if (i) assert.ok(a.hits[i - 1].score >= h.score);
    for (const key of ["work", "title", "ref", "translator", "year", "source", "url", "licence", "textFingerprint"]) assert.ok(h.provenance[key], `${h.id} ${key}`);
    assert.strictEqual(h.provenance.reviewStatus, "unreviewed");
    assert.match(h.textSha256, /^[0-9a-f]{64}$/);
  }
});

test("no relevant passage is an explicit result", () => {
  for (const q of ["quantum blockchain", "the of and", ""]) {
    const r = R.search(index, q);
    assert.strictEqual(r.status, "no_relevant_passage", q);
    assert.deepStrictEqual(r.hits, []);
  }
  const strict = R.search(index, "mercy", { minScore: 1000 });
  assert.strictEqual(strict.status, "no_relevant_passage");
  assert.ok(strict.bestScore > 0, "the best score below the threshold is still reported");
});

test("work filter and placebo exclusion", () => {
  assert.ok(R.search(index, "line circle point", { k: 10 }).hits.every(h => !h.provenance.placebo));
  const placebo = R.search(index, "line circle point", { works: ["placebo-euclid"] });
  assert.ok(placebo.hits.length && placebo.hits.every(h => h.provenance.work === "placebo-euclid"));
});

test("exact and near duplicates are found and suppressed in results", () => {
  const book = { id: "fx", title: "Fx", edition: { translator: "t" }, passages: [
    { id: "p1", ref: "1", text: "The patient keeper holds the narrow gate through the long and bitter winter night." },
    { id: "p2", ref: "2", text: "The patient keeper holds the narrow gate through the long and bitter winter night!" },
    { id: "p3", ref: "3", text: "He said that the patient keeper holds the narrow gate through the long and bitter winter night." },
    { id: "p4", ref: "4", text: "A keeper of bees walks out among the orchard trees in early spring." }] };
  const small = R.buildIndex([book]);
  assert.deepStrictEqual(R.findDuplicates(small).map(d => [d.a, d.b, d.kind]), [["fx:p1", "fx:p2", "exact"], ["fx:p1", "fx:p3", "near"], ["fx:p2", "fx:p3", "near"]]);
  const r = R.search(small, "patient keeper gate", { minScore: 0.01 });
  assert.strictEqual(r.hits.filter(h => /winter/.test(h.text)).length, 1);
  assert.strictEqual(r.suppressedDuplicates.length, 2);
});

test("duplicate passage ids are refused", () => {
  const p = { id: "p1", ref: "1", text: "one two three" };
  assert.throws(() => R.buildIndex([{ id: "fx", passages: [p, p] }]), /Duplicate passage id/);
});

test("the build tool writes a SQLite index that reloads with the same hash, and refuses an altered one", () => {
  const file = path.join(dir, "index.sqlite"), log = console.log;
  console.log = () => {};
  try { assert.strictEqual(builder.main(["--out", file, "--report", path.join(dir, "report.md")]), 0); } finally { console.log = log; }
  const loaded = R.loadIndex(file);
  assert.strictEqual(loaded.hash, index.hash);
  assert.deepStrictEqual(R.search(loaded, "patience in suffering"), R.search(index, "patience in suffering"));
  assert.ok(fs.readFileSync(path.join(dir, "report.md"), "utf8").includes(index.hash));
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file);
  db.exec("UPDATE passages SET doc = replace(doc, '\"unreviewed\"', '\"reviewed\"') WHERE id = 'bible:p01'");
  db.close();
  assert.throws(() => R.loadIndex(file), /out of date or altered/);
});

test("queries are logged locally, one JSON line each", () => {
  const file = path.join(dir, "log.jsonl");
  R.logQuery(R.search(index, "mercy"), file, new Date("2027-01-01T00:00:00Z"));
  R.logQuery(R.search(index, "quantum blockchain"), file);
  const lines = fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0].indexHash, index.hash);
  assert.ok(lines[0].hits[0].id && !("text" in lines[0].hits[0]));
  assert.strictEqual(lines[1].status, "no_relevant_passage");
});

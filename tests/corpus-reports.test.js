"use strict";
// Corpus reports (tools/build-corpus-reports.js), generated into a temporary directory from the real corpus.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadCorpus, editionRecords } = require("../tools/corpus-lib.js");
const { main, rights } = require("../tools/build-corpus-reports.js");

const books = loadCorpus();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "corpus-reports-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("the corpus is 25 works and two placebos, 1153 passages", () => {
  assert.strictEqual(books.length, 27);
  assert.strictEqual(books.filter(b => b.id.startsWith("placebo-")).length, 2);
  assert.strictEqual(books.reduce((n, b) => n + b.passages.length, 0), 1153);
});

test("without source texts the tool refuses, and with --allow-missing it writes UNKNOWN, not a guess", () => {
  const log = console.log, err = console.error; console.log = console.error = () => {};
  try {
    assert.strictEqual(main(["--sources", path.join(dir, "none"), "--out", dir]), 1);
    assert.strictEqual(fs.existsSync(path.join(dir, "CORPUS_PROVENANCE.md")), false);
    assert.strictEqual(main(["--sources", path.join(dir, "none"), "--out", dir, "--allow-missing"]), 0);
  } finally { console.log = log; console.error = err; }
  const doc = fs.readFileSync(path.join(dir, "CORPUS_PROVENANCE.md"), "utf8"), editions = editionRecords(books);
  for (const b of books) {
    const at = doc.indexOf(`### ${b.id}\n`), end = doc.indexOf("\n### ", at + 4);
    assert.ok(at >= 0, b.id);
    const section = doc.slice(at, end < 0 ? undefined : end);
    assert.ok(section.includes(editions[b.id].textFingerprint), b.id + " fingerprint");
    assert.ok(section.includes(b.fileSha256), b.id + " corpus checksum");
    assert.match(section, /\| source SHA-256 \| UNKNOWN \|/);
    assert.match(section, /\| verbatim check \| NOT CHECKED \|/);
    assert.match(section, /independent check: UNVERIFIED/);
  }
  assert.match(fs.readFileSync(path.join(dir, "CORPUS_COVERAGE_REPORT.md"), "utf8"), /Total: 1153 passages in 27 files/);
});

test("a copyrighted translation is never reported as public domain", () => {
  for (const b of books.filter(x => /Wyllie/.test(x.edition.translator))) assert.match(rights(b.edition.licence), /^COPYRIGHTED/);
  assert.strictEqual(rights(""), "UNKNOWN");
});

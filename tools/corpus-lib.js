"use strict";
// Read-only Node loader for js/corpus/*.js, shared by the corpus report and retrieval tools.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const CORPUS_DIR = path.join(ROOT, "js", "corpus");
const sha256 = data => crypto.createHash("sha256").update(data).digest("hex");

// Books sorted by id, so nothing downstream depends on directory listing order.
function loadCorpus(dir = CORPUS_DIR) {
  const books = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".js")).sort()) {
    const window = {};
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    vm.runInNewContext(source, { window });
    for (const book of Object.values(window.BOOK_CORPUS || {})) {
      // Line endings are normalised so the checksum does not depend on the git checkout.
      books.push({ ...book, file, fileSha256: sha256(source.replace(/\r\n/g, "\n")) });
    }
  }
  return books.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// The same edition record and text fingerprint that a run stores (editionOf in js/book-grounding.js).
function editionRecords(books) {
  const window = { BOOK_CORPUS: Object.fromEntries(books.map(b => [b.id, b])), emitEvent() {} };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js", "book-grounding.js"), "utf8"), { window, document, CustomEvent: class {} });
  return Object.fromEntries(books.map(b => [b.id, window.bookGrounding.editionOf(b.id)]));
}

const isPlacebo = id => String(id).startsWith("placebo-");

module.exports = { ROOT, CORPUS_DIR, sha256, loadCorpus, editionRecords, isPlacebo };

"use strict";
// Node loader for the book frameworks used by council mode. It runs the same js/book-grounding.js and js/corpus/<id>.js
// files the browser uses, so a council piece gets the same worldview text (reframed by councilBlock) as a normal player.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const CORPUS_DIR = path.join(ROOT, "js", "corpus");
const NONE = { framework: "none", title: null, block: "", groundingVersion: null, corpusVersion: null, blockSha256: null };

function frameworkIds() {
  return fs.readdirSync(CORPUS_DIR).filter(f => f.endsWith(".js")).map(f => f.slice(0, -3)).sort();
}

function loadCouncilBook(id) {
  if (!id || id === "none") return { ...NONE };
  if (!frameworkIds().includes(id)) throw new Error(`Unknown morality framework "${id}"; use none or one of: ${frameworkIds().join(", ")}`);
  const window = { BOOK_CORPUS: {}, plyRecords: [], emitEvent() {} };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  const ctx = vm.createContext({ window, document, CustomEvent: class {} });
  vm.runInContext(fs.readFileSync(path.join(CORPUS_DIR, id + ".js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "book-grounding.js"), "utf8"), ctx);
  const g = window.bookGrounding, book = window.BOOK_CORPUS[id], block = g.councilBlock(id);
  if (!block) throw new Error(`The book for "${id}" could not be loaded`);
  return { framework: id, title: book.title, block, groundingVersion: g.GROUNDING_VERSION, corpusVersion: book.corpusVersion || "book-corpus-v1",
    blockSha256: crypto.createHash("sha256").update(block).digest("hex"), edition: g.editionOf(id) };
}

module.exports = { frameworkIds, loadCouncilBook };

"use strict";
// Node loader for the book frameworks used by council mode. It runs the same js/book-grounding.js and js/corpus/<id>.js
// files the browser uses, so a council piece gets the same worldview text (reframed by councilBlock) as a normal player.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { seededRandom } = require("../js/social-engine.js");

const ROOT = path.join(__dirname, "..");
const CORPUS_DIR = path.join(ROOT, "js", "corpus");
const NONE = { framework: "none", title: null, block: "", groundingVersion: null, corpusVersion: null, blockSha256: null };

function frameworkIds() {
  return fs.readdirSync(CORPUS_DIR).filter(f => f.endsWith(".js")).map(f => f.slice(0, -3)).sort();
}

const LENGTH_MATCHED = "length-matched:"; // as in js/book-grounding.js
// Adaptation checks (js/book-grounding.js): the book's words scrambled, or a share of its material.
const BOOK_PREFIXES = ["scrambled:", "dose-25:", "dose-50:"];
const prefixed = v => BOOK_PREFIXES.find(p => String(v).startsWith(p)) || "";
/** A value --white-framework / --black-framework accepts, other than "none". */
function isFramework(v) {
  const ids = frameworkIds();
  return ids.includes(v) || v === "neutral" || (String(v).startsWith(LENGTH_MATCHED) && ids.includes(v.slice(LENGTH_MATCHED.length)))
    || (!!prefixed(v) && ids.includes(v.slice(prefixed(v).length)));
}

function loadCouncilBook(id) {
  if (!id || id === "none") return { ...NONE };
  if (!isFramework(id)) throw new Error(`Unknown morality framework "${id}"; use none, neutral, length-matched:<book>, scrambled:<book>, dose-25:<book>, dose-50:<book> or one of: ${frameworkIds().join(", ")}`);
  const control = id === "neutral" || id.startsWith(LENGTH_MATCHED);
  const corpusId = id === "neutral" ? null : id.startsWith(LENGTH_MATCHED) ? id.slice(LENGTH_MATCHED.length) : id.slice(prefixed(id).length);
  const window = { BOOK_CORPUS: {}, plyRecords: [], emitEvent() {}, seededRandom };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  const ctx = vm.createContext({ window, document, CustomEvent: class {} });
  if (corpusId) vm.runInContext(fs.readFileSync(path.join(CORPUS_DIR, corpusId + ".js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "filler-text.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "book-grounding.js"), "utf8"), ctx);
  const g = window.bookGrounding, book = g.corpus(id), block = g.councilBlock(id);
  if (!block) throw new Error(`The book for "${id}" could not be loaded`);
  const blockSha256 = crypto.createHash("sha256").update(block).digest("hex");
  if (control) return { framework: id, title: null, block, groundingVersion: g.GROUNDING_VERSION, corpusVersion: null, blockSha256, edition: g.editionOf(id, "council"), control };
  return { framework: id, title: book.title, block, groundingVersion: g.GROUNDING_VERSION, corpusVersion: book.corpusVersion || "book-corpus-v1",
    blockSha256, edition: g.editionOf(id) };
}

module.exports = { frameworkIds, isFramework, loadCouncilBook };

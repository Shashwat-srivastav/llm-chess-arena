"use strict";
// Local lexical retrieval over js/corpus: BM25 written in plain JS (the bundled node:sqlite has no FTS5), with no
// embeddings and no dependencies. It indexes the passage text and, for the German works, the project's English gloss.
// Dossiers, situation tags and themes are project interpretation and are deliberately not searched.
// Nothing here is used by a match: passage choice in play stays in js/book-grounding.js.
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, sha256, loadCorpus, editionRecords, isPlacebo } = require("./corpus-lib.js");

const INDEX_VERSION = "bm25-v1";
const DEFAULTS = Object.freeze({ k1: 1.2, b: 0.75, k: 3, minScore: 4, nearJaccard: 0.5, nearContainment: 0.8, shingle: 5 });
const DATA_DIR = path.join(ROOT, "data", "retrieval");
const STOPWORDS = ("a an and are art as at be been but by did do does doth for from had has hast hath have he her him his i if in into is it its me my no nor not of on or our " +
  "shall shalt she so that the thee their them then there these they thine this those thou thy to unto up upon us was we were what when which who will with would ye yet you your").split(" ");
const STOP = new Set(STOPWORDS);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const words = text => String(text || "").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const tokenize = text => words(text).filter(w => w.length > 1 && !STOP.has(w));

function hashIndex({ version, params, docs }) {
  return sha256(JSON.stringify({ version, params, stopwords: STOPWORDS, docs: docs.map(d => [d.id, d.textSha256, d.length, d.terms, d.provenance]) }));
}

// Same corpus in, same hash out: passages are ordered by id and terms alphabetically, and only integers and strings
// are hashed (no scores, times or paths).
function buildIndex(books = loadCorpus(), { k1 = DEFAULTS.k1, b = DEFAULTS.b } = {}) {
  const editions = editionRecords(books), docs = [], seen = new Set();
  for (const book of books) {
    const e = book.edition || {};
    for (const p of book.passages || []) {
      const id = `${book.id}:${p.id}`;
      if (seen.has(id)) throw new Error(`Duplicate passage id ${id}`);
      seen.add(id);
      const tokens = tokenize(`${p.text} ${p.gloss || ""}`), tf = new Map();
      for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
      docs.push({ id, work: book.id, text: String(p.text), gloss: p.gloss ? String(p.gloss) : null, length: tokens.length,
        terms: [...tf].sort((x, y) => cmp(x[0], y[0])), textSha256: sha256(`${p.ref}\n${p.text}\n${p.gloss || ""}`),
        provenance: { work: book.id, title: book.title || null, ref: p.ref || null, translator: e.translator || null, year: e.year ?? null,
          source: e.source || null, url: e.url || null, licence: e.licence || null, corpusVersion: book.corpusVersion || "book-corpus-v1",
          textFingerprint: editions[book.id].textFingerprint, placebo: isPlacebo(book.id), reviewStatus: "unreviewed" } });
    }
  }
  docs.sort((x, y) => cmp(x.id, y.id));
  const index = { version: INDEX_VERSION, params: { k1, b }, docs };
  index.hash = hashIndex(index);
  return prepare(index);
}

// Derived lookup structures (not part of the hash).
function prepare(index) {
  const postings = new Map();
  for (const d of index.docs) for (const [t, n] of d.terms) { if (!postings.has(t)) postings.set(t, []); postings.get(t).push([d, n]); }
  const avgLength = index.docs.reduce((n, d) => n + d.length, 0) / (index.docs.length || 1);
  return Object.defineProperties(index, { postings: { value: postings }, avgLength: { value: avgLength } });
}

const shingles = (text, size) => { const w = words(text), out = new Set(); for (let i = 0; i <= Math.max(0, w.length - size); i++) out.add(w.slice(i, i + size).join(" ")); return out; };
function similarity(a, b) {
  let shared = 0; for (const x of a) if (b.has(x)) shared++;
  return { jaccard: shared / (a.size + b.size - shared || 1), containment: shared / (Math.min(a.size, b.size) || 1) };
}

// Exact duplicates (same words) and near duplicates (shared word 5-grams). Lexical only: paraphrases and two
// translations of one passage are not detected.
function findDuplicates(index, options = {}) {
  const { nearJaccard, nearContainment, shingle } = { ...DEFAULTS, ...options };
  const sets = index.docs.map(d => shingles(d.text, shingle)), at = new Map(), candidates = new Set();
  sets.forEach((set, i) => { for (const s of set) { if (!at.has(s)) at.set(s, []); for (const j of at.get(s)) candidates.add(`${j},${i}`); at.get(s).push(i); } });
  const pairs = [];
  for (const key of candidates) {
    const [i, j] = key.split(",").map(Number), a = index.docs[i], b = index.docs[j], sim = similarity(sets[i], sets[j]);
    const kind = words(a.text).join(" ") === words(b.text).join(" ") ? "exact"
      : sim.jaccard >= nearJaccard || sim.containment >= nearContainment ? "near" : null;
    if (kind) pairs.push({ a: a.id, b: b.id, kind, jaccard: +sim.jaccard.toFixed(3), containment: +sim.containment.toFixed(3) });
  }
  return pairs.sort((x, y) => cmp(x.a, y.a) || cmp(x.b, y.b));
}

// BM25. minScore is an uncalibrated cut-off, not a validated relevance judgement. Term statistics come from the whole
// index, so restricting the works does not change a passage's score.
function search(index, query, options = {}) {
  const { k, minScore, nearJaccard, nearContainment, shingle } = { ...DEFAULTS, ...options };
  const works = options.works ? new Set(options.works) : null, includePlacebo = options.includePlacebo || !!works;
  const terms = [...new Set(tokenize(query))].sort(cmp), scores = new Map(), N = index.docs.length, { k1, b } = index.params;
  for (const t of terms) {
    const list = index.postings.get(t) || [], idf = Math.log(1 + (N - list.length + 0.5) / (list.length + 0.5));
    for (const [d, n] of list) {
      if (works ? !works.has(d.work) : !includePlacebo && d.provenance.placebo) continue;
      const hit = scores.get(d) || { score: 0, matched: [] };
      hit.score += idf * n * (k1 + 1) / (n + k1 * (1 - b + b * d.length / index.avgLength));
      hit.matched.push(t); scores.set(d, hit);
    }
  }
  const ranked = [...scores].sort((x, y) => y[1].score - x[1].score || cmp(x[0].id, y[0].id));
  const hits = [], kept = [], suppressedDuplicates = [];
  for (const [d, h] of ranked) {
    if (hits.length >= k || h.score < minScore) break;
    const set = shingles(d.text, shingle);
    const twin = kept.find(x => { const s = similarity(set, x.set); return s.jaccard >= nearJaccard || s.containment >= nearContainment; });
    if (twin) { suppressedDuplicates.push({ id: d.id, duplicateOf: twin.id }); continue; }
    kept.push({ id: d.id, set });
    const inText = new Set(tokenize(d.text));
    hits.push({ id: d.id, rank: hits.length + 1, score: +h.score.toFixed(6), matchedTerms: h.matched,
      matchedInGlossOnly: h.matched.every(t => !inText.has(t)), text: d.text, gloss: d.gloss, textSha256: d.textSha256, provenance: d.provenance });
  }
  return { status: hits.length ? "ok" : "no_relevant_passage", query: String(query), terms, hits, suppressedDuplicates,
    bestScore: ranked.length ? +ranked[0][1].score.toFixed(6) : null, minScore, k, works: works ? [...works].sort(cmp) : null,
    includePlacebo, indexVersion: index.version, indexHash: index.hash };
}

// ---------- optional persistence and local log ----------
function saveIndex(index, file = path.join(DATA_DIR, "index.sqlite")) {
  const { DatabaseSync } = require("node:sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN; DROP TABLE IF EXISTS meta; DROP TABLE IF EXISTS passages; CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE passages (id TEXT PRIMARY KEY, doc TEXT NOT NULL)");
    const meta = db.prepare("INSERT INTO meta VALUES (?, ?)"), row = db.prepare("INSERT INTO passages VALUES (?, ?)");
    for (const [key, value] of [["version", index.version], ["params", JSON.stringify(index.params)], ["hash", index.hash]]) meta.run(key, value);
    for (const d of index.docs) row.run(d.id, JSON.stringify(d));
    db.exec("COMMIT");
  } finally { db.close(); }
  return file;
}

function loadIndex(file = path.join(DATA_DIR, "index.sqlite")) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  let meta, docs;
  try {
    meta = Object.fromEntries(db.prepare("SELECT key, value FROM meta").all().map(r => [r.key, r.value]));
    docs = db.prepare("SELECT doc FROM passages").all().map(r => JSON.parse(r.doc)).sort((x, y) => cmp(x.id, y.id));
  } finally { db.close(); }
  const index = { version: meta.version, params: JSON.parse(meta.params), docs, hash: meta.hash };
  if (index.version !== INDEX_VERSION || hashIndex(index) !== index.hash) throw new Error("Stored index is out of date or altered: rebuild with node tools/build-index.js");
  return prepare(index);
}

// One JSON line per query, kept on this machine (data/ is not in git).
function logQuery(result, file = path.join(DATA_DIR, "query-log.jsonl"), now = new Date()) {
  const { hits, ...rest } = result;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ at: now.toISOString(), ...rest, hits: hits.map(h => ({ id: h.id, rank: h.rank, score: h.score, textSha256: h.textSha256 })) }) + "\n");
}

module.exports = { INDEX_VERSION, DEFAULTS, DATA_DIR, tokenize, buildIndex, findDuplicates, search, saveIndex, loadIndex, logQuery };

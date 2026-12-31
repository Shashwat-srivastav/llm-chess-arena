// Checks a book corpus (js/corpus/<id>.js) against the full source text it was taken from.
// Usage: node tools/verify-corpus.js <id> <path-to-source.txt>
// Every passage must occur verbatim in the source (quotes, dashes and whitespace normalised); refs, situation
// coverage and dossier references are checked too. Source texts are not kept in the repository: fetch the edition
// named in the corpus file (edition.url) and save it as plain text.
const fs = require("fs"), vm = require("vm"), path = require("path");
const id = process.argv[2], srcArg = process.argv[3]; if (!id || !srcArg) { console.error("usage: node tools/verify-corpus.js <id> <source.txt>"); process.exit(2); }
const file = path.join(__dirname, "..", "js", "corpus", id + ".js"), src = path.resolve(srcArg);
const w = {}; vm.createContext(w); w.window = w; vm.runInContext(fs.readFileSync(file, "utf8"), w);
const c = w.BOOK_CORPUS?.[id]; const errs = [];
if (!c) { console.error("FAIL: window.BOOK_CORPUS['" + id + "'] not defined"); process.exit(1); }
const norm = s => s.normalize("NFKC").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").toLowerCase().trim();
const text = norm(fs.readFileSync(src, "utf8"));
const SIT = "opening development quiet attack defence retreat capture lost_material sacrifice exchange check_given in_check castling promotion winning losing equal endgame mate_threat draw opponent_error own_error".split(" ");
const ids = new Set(); const cover = Object.fromEntries(SIT.map(s => [s, 0]));
for (const p of c.passages || []) {
  if (ids.has(p.id)) errs.push("duplicate id " + p.id); ids.add(p.id);
  const t = norm(String(p.text || "").replace(/^…|…$/g, "").replace(/^\.\.\.|\.\.\.$/g, ""));
  if (!t) errs.push(p.id + " empty text");
  else if (!text.includes(t)) {
    // report the longest matching prefix to help locate the difference
    let k = t.length; while (k > 10 && !text.includes(t.slice(0, k))) k = Math.floor(k * 0.8);
    errs.push(`${p.id} (${p.ref}) NOT VERBATIM; matches source for first ${k}/${t.length} chars: "${t.slice(Math.max(0, k - 30), k + 30)}"`);
  }
  const wc = String(p.text || "").split(/\s+/).length; if (wc < 8 || wc > 110) errs.push(`${p.id} length ${wc} words`);
  if (!p.ref) errs.push(p.id + " missing ref");
  for (const s of p.situations || []) { if (!(s in cover)) errs.push(`${p.id} unknown situation ${s}`); else cover[s]++; }
}
const n = (c.passages || []).length; if (n < 36 || n > 50) errs.push(`passage count ${n} (want 36-50)`);
for (const [s, k] of Object.entries(cover)) if (k < 2) errs.push(`situation ${s} covered by ${k} passage(s)`);
const d = c.dossier || {};
for (const [f, lo] of [["world", 10], ["teachings", 8], ["decisionRules", 6], ["vocabulary", 15], ["silences", 4], ["notInBook", 3], ["leakageTerms", 10]]) if (!Array.isArray(d[f]) || d[f].length < lo) errs.push(`dossier.${f} has ${d[f]?.length ?? 0} (want >= ${lo})`);
for (const s of SIT) if (!d.chess?.[s]?.reading) errs.push(`dossier.chess.${s} missing`);
for (const t of [...(d.teachings || []), ...(d.decisionRules || [])]) for (const r of t.refs || []) if (!ids.has(r)) errs.push(`dossier ref ${r} not a passage id`);
for (const k of ["translator", "source", "url", "licence"]) if (!c.edition?.[k]) errs.push("edition." + k + " missing");
console.log(errs.length ? "FAIL " + id + "\n- " + errs.join("\n- ") : `PASS ${id}: ${n} passages verbatim, all situations covered`);
process.exit(errs.length ? 1 : 0);

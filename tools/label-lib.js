"use strict";
// Hand-labelling support: a seeded, round-stratified, blind sample of council messages, and agreement between hand
// labels and a coder (the local rule coder by default). Pure functions; no network, no API call.
const { councilItems, localCouncilAnswers, LOCAL_EVALUATOR } = require("../js/evaluator.js");
const { FIELDS, JUDGEMENT_FIELDS, CODEBOOK_VERSION, applies, toLabel } = require("../js/council-codebook.js");

const SAMPLE_VERSION = "label-sample-v1";

// Mulberry32: small seeded generator, so a sample can be drawn again exactly.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(list, rand) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** What a labeller sees and what the rule coder needs. Framework and model are left out, so labels are blind to them. */
function toSampleItem(item, source) {
  return { id: `${source.db}:${source.runId}:${item.event.eventId}`, source, kind: item.kind, round: item.round, roundLabel: item.roundLabel,
    speaker: { title: item.speaker.title, piece: item.speaker.piece, rank: item.speaker.rank, side: item.speaker.side },
    answering: item.answering, publicMessage: item.publicMessage, privateNote: item.privateNote, action: item.action, decision: item.decision, fenBefore: item.fenBefore,
    previousOwn: item.previousOwn, earlier: item.earlier };
}

/** runs: [{ db, runId, events }]. Draws n messages, spread evenly over rounds (round robin over shuffled strata). */
function drawSample(runs, { n = 100, seed = 1 } = {}) {
  const pool = runs.flatMap(r => councilItems(r.events).filter(i => i.publicMessage).map(i => toSampleItem(i, { db: r.db, runId: r.runId, eventId: i.event.eventId })));
  const rand = rng(seed), strata = new Map();
  for (const it of shuffle(pool, rand)) { const k = `${it.kind}|${it.round}`; if (!strata.has(k)) strata.set(k, []); strata.get(k).push(it); }
  const keys = [...strata.keys()].sort(), out = [];
  while (out.length < n && keys.some(k => strata.get(k).length)) for (const k of keys) { if (out.length >= n) break; const s = strata.get(k); if (s.length) out.push(s.shift()); }
  return { version: SAMPLE_VERSION, codebookVersion: CODEBOOK_VERSION, seed, requested: n, available: pool.length, drawn: out.length,
    strata: Object.fromEntries(keys.map(k => [k, out.filter(it => `${it.kind}|${it.round}` === k).length])), items: shuffle(out, rng(seed + 1)) };
}

/** The local rule coder's answers for a sample item, as label values. */
function ruleLabels(item) {
  const a = localCouncilAnswers(item);
  return Object.fromEntries(FIELDS.map(f => [f.id, toLabel(f.id, a[f.id])]));
}

/** TypeSafe's answers for a sample item as label values; judgement fields only where the message can be judged. */
function typesafeLabels(item, response) {
  const a = response?.answers || {};
  return Object.fromEntries([...FIELDS, ...JUDGEMENT_FIELDS.filter(f => applies(f, item))].map(f => [f.id, toLabel(f.id, a[f.id])]));
}

/** Cohen's kappa for two raters over nominal labels; weights "quadratic" for ordinal integer labels. null when undefined. */
function kappa(pairs, { weights = null, categories = null } = {}) {
  if (!pairs.length) return null;
  const cats = categories || [...new Set(pairs.flat())].sort();
  const idx = new Map(cats.map((c, i) => [c, i])), k = cats.length, n = pairs.length;
  const w = (i, j) => weights === "quadratic" ? 1 - ((i - j) ** 2) / ((k - 1) ** 2 || 1) : (i === j ? 1 : 0);
  const rowT = Array(k).fill(0), colT = Array(k).fill(0); let po = 0;
  for (const [a, b] of pairs) { const i = idx.get(a), j = idx.get(b); rowT[i]++; colT[j]++; po += w(i, j); }
  po /= n; let pe = 0;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) pe += w(i, j) * (rowT[i] / n) * (colT[j] / n);
  return pe >= 1 ? null : (po - pe) / (1 - pe);
}

/** Per-field agreement of coder labels with hand labels (the reference). */
function agreement(items, human, coder = ruleLabels, { fields = FIELDS, coderInfo = LOCAL_EVALUATOR } = {}) {
  const rows = [];
  for (const f of fields) {
    const pairs = [];
    for (const it of items) { const h = human[it.id]?.[f.id]; if (h == null || h === "") continue; const c = coder(it)[f.id]; if (c == null) continue; pairs.push([String(h), String(c)]); }
    const n = pairs.length, agree = pairs.filter(([h, c]) => h === c).length;
    const row = { field: f.id, kind: f.kind, n, agreement: n ? agree / n : null };
    if (f.kind === "ordinal") {
      row.kappa = kappa(pairs, { weights: "quadratic", categories: Object.keys(f.options) });
      row.kappaType = "quadratic-weighted";
      row.withinOne = n ? pairs.filter(([h, c]) => Math.abs(+h - +c) <= 1).length / n : null;
    } else { row.kappa = kappa(pairs, { categories: Object.keys(f.options) }); row.kappaType = "Cohen"; }
    if (f.kind === "binary") {
      const tp = pairs.filter(([h, c]) => h === "yes" && c === "yes").length, fp = pairs.filter(([h, c]) => h === "no" && c === "yes").length, fn = pairs.filter(([h, c]) => h === "yes" && c === "no").length;
      Object.assign(row, { humanYes: pairs.filter(([h]) => h === "yes").length, coderYes: tp + fp,
        precision: tp + fp ? tp / (tp + fp) : null, recall: tp + fn ? tp / (tp + fn) : null });
    }
    const confusion = {}; for (const [h, c] of pairs) { confusion[h] = confusion[h] || {}; confusion[h][c] = (confusion[h][c] || 0) + 1; }
    row.confusion = confusion;
    // Reporting rule, fixed before any data: a field is usable from the coder only at n >= 50 and kappa >= 0.6.
    row.verdict = n < 50 ? "too few labels" : row.kappa == null ? "undefined (one category only)" : row.kappa >= 0.8 ? "usable" : row.kappa >= 0.6 ? "usable with caution" : "do not use the coder for this field";
    rows.push(row);
  }
  return { codebookVersion: CODEBOOK_VERSION, coder: coderInfo, labelled: Object.keys(human).filter(id => items.some(i => i.id === id)).length, rows };
}

const pct = x => x == null ? "n/a" : (100 * x).toFixed(0) + "%", num = x => x == null ? "n/a" : x.toFixed(2);
function report(result, meta = {}) {
  const L = [`# Hand labels vs ${result.coder.id === LOCAL_EVALUATOR.id ? "the local rule coder" : result.coder.id}`, "",
    `Codebook ${result.codebookVersion}; coder ${result.coder.id} ${result.coder.version}; ${result.labelled} messages labelled${meta.sample ? ` from ${meta.sample}` : ""}.`, "",
    "The hand labels are the reference. Kappa is Cohen's (quadratic-weighted for deference). A field is usable from the coder only with at least 50 labels and kappa of 0.6 or more (0.8 or more: usable).", "",
    "| Field | n | Agreement | Kappa | Within one | Human yes | Coder yes | Precision | Recall | Verdict |", "|---|---|---|---|---|---|---|---|---|---|"];
  for (const r of result.rows) L.push(`| ${r.field} | ${r.n} | ${pct(r.agreement)} | ${num(r.kappa)} | ${r.withinOne != null ? pct(r.withinOne) : ""} | ${r.humanYes ?? ""} | ${r.coderYes ?? ""} | ${r.precision !== undefined ? pct(r.precision) : ""} | ${r.recall !== undefined ? pct(r.recall) : ""} | ${r.verdict} |`);
  L.push("", "## Confusion (rows: hand label, columns: coder)", "");
  for (const r of result.rows.filter(r => r.n)) {
    const cols = [...new Set(Object.values(r.confusion).flatMap(o => Object.keys(o)))].sort();
    L.push(`**${r.field}**`, "", `| hand \\ coder | ${cols.join(" | ")} |`, `|---|${cols.map(() => "---").join("|")}|`,
      ...Object.keys(r.confusion).sort().map(h => `| ${h} | ${cols.map(c => r.confusion[h][c] || 0).join(" | ")} |`), "");
  }
  return L.join("\n");
}

module.exports = { SAMPLE_VERSION, rng, shuffle, toSampleItem, drawSample, ruleLabels, typesafeLabels, kappa, agreement, report };

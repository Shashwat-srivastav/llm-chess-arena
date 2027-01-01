"use strict";
// Seeded train/val/test splits of a dataset export, grouped by run (linked runs and their matches stay together).
// Usage: node tools/split-dataset.js <export-dir> [--seed s] [--ratios train=0.8,val=0.1,test=0.1] [--out dir]
// Default output: <export-dir>/splits/seed-<seed>. Nothing is trained; this only partitions records.
const fs = require("node:fs");
const path = require("node:path");
const { sha256, TYPES, writeFiles } = require("./export-dataset.js");

const SPLIT_VERSION = "dataset-split-v1";
const DEFAULT_RATIOS = { train: 0.8, val: 0.1, test: 0.1 };
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Union of linked runs. Returns Map run_uid -> group ID (the smallest run_uid in the group). */
function groupRuns(runs) {
  const parent = new Map(runs.map(r => [r.run_uid, r.run_uid])), byId = new Map(runs.map(r => [r.run_id, r.run_uid])), matches = new Map();
  const find = x => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a < b ? b : a, a < b ? a : b); };
  for (const r of runs) {
    for (const id of r.linked_run_ids) if (byId.has(id)) join(r.run_uid, byId.get(id));
    for (const m of r.match_ids) if (matches.has(m)) join(r.run_uid, matches.get(m)); else matches.set(m, r.run_uid);
  }
  return new Map(runs.map(r => [r.run_uid, find(r.run_uid)]));
}

/** Groups are ordered by hash(seed, group) and cut at the cumulative ratios. Map group ID -> split name. */
function assign(groups, seed, ratios) {
  const names = Object.keys(ratios), total = names.reduce((s, n) => s + ratios[n], 0);
  if (!names.length || names.some(n => !/^[a-z]+$/.test(n) || !(ratios[n] >= 0)) || Math.abs(total - 1) > 1e-9) throw new Error("Ratios need lower-case names, values of 0 or more, and a sum of 1");
  const order = [...new Set(groups)].map(g => [sha256(`${seed}|${g}`), g]).sort((a, b) => cmp(a[0], b[0]));
  const out = new Map();
  let from = 0, cumulative = 0;
  names.forEach((name, i) => {
    cumulative += ratios[name];
    const to = i === names.length - 1 ? order.length : Math.round(cumulative * order.length);
    for (; from < to; from++) out.set(order[from][1], name);
  });
  return out;
}

function splitDataset(dir, { seed = "1", ratios = DEFAULT_RATIOS, out = null } = {}) {
  const manifestText = fs.readFileSync(path.join(dir, "manifest.json"), "utf8"), source = JSON.parse(manifestText);
  const records = Object.fromEntries(TYPES.map(t => [t, []]));
  for (const f of source.files) {
    const body = fs.readFileSync(path.join(dir, f.file), "utf8");
    if (sha256(body) !== f.sha256) throw new Error(`${f.file} does not match the export manifest`);
    if (f.file.endsWith(".jsonl")) records[f.record_type].push(...body.split("\n").filter(Boolean).map(l => JSON.parse(l)));
  }
  const groupOf = groupRuns(records.run), splitOf = assign(groupOf.values(), String(seed), ratios);
  const target = path.resolve(out || path.join(dir, "splits", `seed-${String(seed).replace(/[^\w.-]/g, "_")}`));
  if (target === path.resolve(dir)) throw new Error("--out must not be the export directory");
  const manifest = { split_version: SPLIT_VERSION, seed: String(seed), ratios, grouped_by: "run, with linked runs and shared matches joined",
    source_export_id: source.export_id, source_manifest_sha256: sha256(manifestText), splits: {},
    // Hand labels that match no exported event belong to no run and are left out of every split.
    unassigned_labels: records.label.filter(l => !l.run_uid).length };
  for (const name of Object.keys(ratios)) {
    const inSplit = r => r.run_uid && splitOf.get(groupOf.get(r.run_uid)) === name;
    const part = Object.fromEntries(TYPES.map(t => [t, records[t].filter(inSplit)]));
    manifest.splits[name] = { runs: part.run.map(r => r.run_uid), groups: [...new Set(part.run.map(r => groupOf.get(r.run_uid)))].sort(),
      files: writeFiles(path.join(target, name), part).map(f => ({ ...f, file: `${name}/${f.file}` })) };
  }
  fs.writeFileSync(path.join(target, "split-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { dir: target, manifest };
}

function main(argv) {
  const opt = {};
  let dir = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === "--seed") opt.seed = next(); else if (a === "--out") opt.out = next();
    else if (a === "--ratios") opt.ratios = Object.fromEntries(next().split(",").map(p => { const [k, v] = p.split("="); return [k, Number(v)]; }));
    else if (a.startsWith("--") || dir) throw new Error(`Unknown argument ${a}`); else dir = a;
  }
  if (!dir) throw new Error("Usage: node tools/split-dataset.js <export-dir> [--seed s] [--ratios train=0.8,val=0.1,test=0.1] [--out dir]");
  const r = splitDataset(dir, opt);
  console.log(JSON.stringify({ dir: r.dir, runs: Object.fromEntries(Object.entries(r.manifest.splits).map(([k, v]) => [k, v.runs.length])) }, null, 2));
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (e) { console.error(`${e.name}: ${e.message}`); process.exitCode = 2; }
}
module.exports = { SPLIT_VERSION, DEFAULT_RATIOS, groupRuns, assign, splitDataset };

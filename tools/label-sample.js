"use strict";
// Draw a blind, seeded sample of council messages for hand labelling. No network and no API call.
// Usage: node --experimental-sqlite tools/label-sample.js [--n 100] [--seed 1] [--out data/labels/sample-1.json] <db.sqlite> [more.sqlite ...]
// Then open label.html, load the sample, label it, export the labels, and run tools/label-agreement.js.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { drawSample } = require("./label-lib");

const args = process.argv.slice(2), opt = { n: 100, seed: 1, out: null }, dbs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--n") opt.n = Number(args[++i]); else if (args[i] === "--seed") opt.seed = Number(args[++i]);
  else if (args[i] === "--out") opt.out = args[++i]; else dbs.push(args[i]);
}
if (!dbs.length || !(opt.n > 0) || !Number.isInteger(opt.seed)) { console.error("Usage: node --experimental-sqlite tools/label-sample.js [--n 100] [--seed 1] [--out file.json] <db.sqlite> ..."); process.exit(2); }

const runs = [];
for (const file of dbs) {
  const db = new DatabaseSync(file, { readOnly: true });
  const ids = db.prepare("SELECT DISTINCT run_id FROM events WHERE event_type = 'council_message'").all().map(r => r.run_id);
  for (const runId of ids) runs.push({ db: path.basename(file), runId, events: db.prepare("SELECT data FROM events WHERE run_id = ? ORDER BY seq").all(runId).map(r => JSON.parse(r.data)) });
  db.close();
}
const sample = drawSample(runs, opt);
sample.createdAt = new Date().toISOString(); sample.sources = dbs.map(f => path.basename(f));
const out = opt.out || path.join(__dirname, "..", "data", "labels", `sample-seed${opt.seed}-n${sample.drawn}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(sample, null, 2));
console.log(`${sample.drawn} of ${sample.available} messages sampled (seed ${opt.seed}) from ${runs.length} run(s) → ${out}`);
console.log("By round: " + Object.entries(sample.strata).map(([k, v]) => `${k} ${v}`).join(", "));
if (sample.drawn < opt.n) console.log(`Only ${sample.drawn} messages exist; run more council games for the full ${opt.n}.`);

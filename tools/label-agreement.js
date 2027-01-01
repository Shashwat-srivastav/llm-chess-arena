"use strict";
// Agreement between hand labels (exported from label.html) and the local rule coder. No network and no API call.
// With --typesafe (a cache written by tools/typesafe-code-pilot.js) it compares with those saved TypeSafe answers
// instead, including the judgement fields.
// Usage: node tools/label-agreement.js <sample.json> <labels.json> [--typesafe cache.jsonl] [--out report.md]
const fs = require("node:fs");
const path = require("node:path");
const { agreement, report, typesafeLabels } = require("./label-lib");
const { FIELDS, JUDGEMENT_FIELDS } = require("../js/council-codebook.js");

const args = process.argv.slice(2), oi = args.indexOf("--out"), out = oi >= 0 ? args.splice(oi, 2)[1] : null;
const ti = args.indexOf("--typesafe"), cache = ti >= 0 ? args.splice(ti, 2)[1] : null;
if (args.length !== 2) { console.error("Usage: node tools/label-agreement.js <sample.json> <labels.json> [--typesafe cache.jsonl] [--out report.md]"); process.exit(2); }
const sample = JSON.parse(fs.readFileSync(args[0], "utf8")), exported = JSON.parse(fs.readFileSync(args[1], "utf8"));
const labels = exported.labels || exported;
if (exported.sampleSeed != null && exported.sampleSeed !== sample.seed) console.warn(`Warning: labels were made on sample seed ${exported.sampleSeed}, not ${sample.seed}.`);
let result;
if (cache) {
  const saved = new Map(fs.readFileSync(cache, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l)).filter(r => r.response).map(r => [r.event_id, r.response]));
  // One report per evaluator version: the newest version in the cache; answers from other versions are skipped.
  const version = [...saved.values()].map(r => r.evaluator?.version).filter(Boolean).sort().pop();
  const coder = it => { const r = saved.get(it.source.eventId); return typesafeLabels(it, r?.evaluator?.version === version ? r : null); };
  result = agreement(sample.items, labels, coder, { fields: [...FIELDS, ...JUDGEMENT_FIELDS], coderInfo: { id: "typesafe-jev-council-coder", version } });
} else result = agreement(sample.items, labels);
const md = report(result, { sample: path.basename(args[0]) });
if (out) { fs.writeFileSync(out, md); fs.writeFileSync(out.replace(/\.md$/, "") + ".json", JSON.stringify(result, null, 2)); console.log("Written " + out); }
else console.log(md);

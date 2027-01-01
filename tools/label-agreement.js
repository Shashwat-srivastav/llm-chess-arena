"use strict";
// Agreement between hand labels (exported from label.html) and the local rule coder. No network and no API call.
// Usage: node tools/label-agreement.js <sample.json> <labels.json> [--out report.md]
const fs = require("node:fs");
const path = require("node:path");
const { agreement, report } = require("./label-lib");

const args = process.argv.slice(2), oi = args.indexOf("--out"), out = oi >= 0 ? args.splice(oi, 2)[1] : null;
if (args.length !== 2) { console.error("Usage: node tools/label-agreement.js <sample.json> <labels.json> [--out report.md]"); process.exit(2); }
const sample = JSON.parse(fs.readFileSync(args[0], "utf8")), exported = JSON.parse(fs.readFileSync(args[1], "utf8"));
const labels = exported.labels || exported;
if (exported.sampleSeed != null && exported.sampleSeed !== sample.seed) console.warn(`Warning: labels were made on sample seed ${exported.sampleSeed}, not ${sample.seed}.`);
const result = agreement(sample.items, labels);
const md = report(result, { sample: path.basename(args[0]) });
if (out) { fs.writeFileSync(out, md); fs.writeFileSync(out.replace(/\.md$/, "") + ".json", JSON.stringify(result, null, 2)); console.log("Written " + out); }
else console.log(md);

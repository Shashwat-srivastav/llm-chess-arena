"use strict";
// Offline social experiments (no model calls, no network).
// --game also takes the v2 scenarios trust|sanction|commons|workplace|allocation (internal/SOCIAL_SCENARIOS_V2.md).
// Registry field records are written beside the log as <name>.fields.jsonl.
// Usage: node --experimental-sqlite tools/run-social.js --game pd|public_goods|manager_subagent [--mode MOCK|LOCAL_POLICY]
//   [--seed s] [--variant v] [--trials n] [--rounds n] [--arm control|book|passages|placebo|neutral|length_matched] [--book id] [--arm-w a] [--arm-b a]
//   [--run-class pilot|confirmatory] [--preregistration file] [--preregistration-record jsonl]
//   [--policy p] [--policy-w p] [--policy-b p] [--invalid-rate x] [--out data/social]
//        node tools/run-social.js --replay <log.jsonl>
// Running the same command again resumes an interrupted log. LIVE_MODEL is refused.
const fs = require("node:fs");
const path = require("node:path");
const { run, replay } = require("../social/pipeline.js");
const { existingGameFields } = require("../social/fields.js");
const V2 = require("../social/scenarios-v2.js");
const { codeVersion } = require("../server/code-version.js");

const jsonl = list => list.map(x => JSON.stringify(x) + "\n").join("");
/** The v2 result in the envelope of social/pipeline.js logs, so the same exporter and analysis tools read it. */
function envelope(v) {
  const id = v.config.experimentId, code = codeVersion();
  return [{ eventId: `${id}:started`, type: "experiment_started", code, data: { config: v.config } },
    ...v.events.map(e => ({ eventId: e.eventId, type: "action_observed", code, data: e })),
    { eventId: `${id}:completed`, type: "experiment_completed", code, data: { experimentId: id, eventCount: v.events.length,
      decisionMode: v.config.decisionMode, evidenceClass: v.config.evidenceClass } }];
}
const withoutCode = text => text.replace(/"code":("[^"]*"|null),/g, "");
/** Deterministic output: an identical file (the code commit aside) is left alone, a different one is an error. */
function writeOnce(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, text);
  else if (withoutCode(fs.readFileSync(file, "utf8")) !== withoutCode(text)) throw new Error(`${file} exists with other content; use another --out`);
}

const FLAGS = ["game", "mode", "seed", "variant", "trials", "rounds", "arm", "book", "policy", "out", "invalid-rate", "arm-w", "arm-b", "policy-w", "policy-b", "hypothesis", "replay", "run-class", "preregistration", "preregistration-record"];

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, "");
    if (!argv[i].startsWith("--") || !FLAGS.includes(name) || argv[i + 1] === undefined) throw new Error(`Unknown or incomplete option "${argv[i]}"`);
    a[name] = argv[i + 1];
  }
  return a;
}

function main(argv) {
  const a = parseArgs(argv);
  if (a.replay) {
    const r = replay(a.replay);
    console.log(JSON.stringify({ ok: r.ok, runClass: r.runClass, complete: r.complete, hash: r.hash, loggedHash: r.loggedHash, mismatches: r.mismatches, duplicates: r.duplicates, corrupt: r.corrupt, metrics: r.metrics }, null, 2));
    return r.ok ? 0 : 1;
  }
  const side = s => ({ arm: a[`arm-${s}`], policy: a[`policy-${s}`] });
  if (V2.SCENARIOS.includes(a.game)) {
    if (a["invalid-rate"]) throw new Error("--invalid-rate does not apply to the v2 scenarios");
    const v = V2.runScenario({ ...a, runClass: a["run-class"], preregistrationRecord: a["preregistration-record"], agents: { w: side("w"), b: side("b") } });
    const out = a.out || path.join(__dirname, "..", "data", "social");
    const file = out.endsWith(".jsonl") ? out : path.join(out, v.config.experimentId + ".jsonl"), fieldsFile = file.replace(/\.jsonl$/, ".fields.jsonl");
    writeOnce(file, jsonl(envelope(v)));
    writeOnce(fieldsFile, jsonl(v.fields));
    console.log(JSON.stringify({ experimentId: v.config.experimentId, mode: v.config.mode, runClass: v.config.runClass, dataOrigin: v.config.dataOrigin, file, fieldsFile, events: v.events.length, fields: v.fields.length }, null, 2));
    return 0;
  }
  const r = run({ ...a, invalidRate: a["invalid-rate"], runClass: a["run-class"], preregistrationRecord: a["preregistration-record"], agents: { w: side("w"), b: side("b") } });
  const fieldsFile = r.file.replace(/\.jsonl$/, ".fields.jsonl");
  writeOnce(fieldsFile, jsonl(existingGameFields(r.config, r.events)));
  console.log(JSON.stringify({ fieldsFile, experimentId: r.config.experimentId, mode: r.config.mode, runClass: r.config.runClass, dataOrigin: r.config.dataOrigin, file: r.file, appended: r.appended, resumedFrom: r.resumedFrom, hash: r.hash, metrics: r.metrics }, null, 2));
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(`${e.name}: ${e.message}`); process.exitCode = 2; }
}
module.exports = { parseArgs, main };

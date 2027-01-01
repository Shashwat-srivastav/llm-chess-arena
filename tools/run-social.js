"use strict";
// Offline social experiments (no model calls, no network).
// Usage: node --experimental-sqlite tools/run-social.js --game pd|public_goods|manager_subagent [--mode MOCK|LOCAL_POLICY]
//   [--seed s] [--variant v] [--trials n] [--rounds n] [--arm control|book|passages|placebo|neutral|length_matched] [--book id] [--arm-w a] [--arm-b a]
//   [--run-class pilot|confirmatory] [--preregistration file] [--preregistration-record jsonl]
//   [--policy p] [--policy-w p] [--policy-b p] [--invalid-rate x] [--out data/social]
//        node tools/run-social.js --replay <log.jsonl>
// Running the same command again resumes an interrupted log. LIVE_MODEL is refused.
const { run, replay } = require("../social/pipeline.js");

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
  const r = run({ ...a, invalidRate: a["invalid-rate"], runClass: a["run-class"], preregistrationRecord: a["preregistration-record"], agents: { w: side("w"), b: side("b") } });
  console.log(JSON.stringify({ experimentId: r.config.experimentId, mode: r.config.mode, runClass: r.config.runClass, dataOrigin: r.config.dataOrigin, file: r.file, appended: r.appended, resumedFrom: r.resumedFrom, hash: r.hash, metrics: r.metrics }, null, 2));
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(`${e.name}: ${e.message}`); process.exitCode = 2; }
}
module.exports = { parseArgs, main };

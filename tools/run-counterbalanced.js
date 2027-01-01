"use strict";
// Runs a seeded counterbalanced set of offline social experiments: one log per (block, arm, seat). The other seat is
// always the control arm. Re-running the same command resumes. No model calls.
// Usage: node --experimental-sqlite tools/run-counterbalanced.js --game pd --arms control,book,placebo,neutral,length_matched --book <id>
//   [--seed s] [--blocks n] [--mode MOCK|LOCAL_POLICY] [--policy p] [--variant v] [--trials n] [--rounds n]
//   [--run-class pilot|confirmatory] [--preregistration file] [--preregistration-record jsonl] [--out dir]
const path = require("node:path");
const { run } = require("../social/pipeline.js");
const { counterbalance } = require("../social/design.js");
const { parseArgs } = require("./run-social.js");

function runPlan(options) {
  const { arms, blocks, agents, ...common } = options, seed = String(common.seed || "default");
  const plan = counterbalance({ game: common.game, arms, seed, blocks });
  const out = common.out || path.join(__dirname, "..", "data", "social");
  if (out.endsWith(".jsonl")) throw new Error("A plan writes several logs: out must be a directory");
  const runs = plan.cells.map(cell => {
    const other = cell.seat === "w" ? "b" : "w";
    const r = run({ ...common, out, seed: cell.runSeed, counterbalance: { planSeed: plan.planSeed, block: cell.block, order: cell.order, seat: cell.seat, arm: cell.arm },
      agents: { [cell.seat]: { arm: cell.arm }, [other]: { arm: "control" } } });
    return { ...cell, experimentId: r.config.experimentId, runClass: r.config.runClass, hash: r.hash, file: r.file };
  });
  return { plan, runs };
}

if (require.main === module) {
  try {
    const argv = process.argv.slice(2), take = name => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
    const arms = take("--arms"), blocks = take("--blocks"), a = parseArgs(argv);
    const { plan, runs } = runPlan({ ...a, arms: arms?.split(","), blocks, invalidRate: a["invalid-rate"], runClass: a["run-class"], preregistrationRecord: a["preregistration-record"] });
    console.log(JSON.stringify({ planSeed: plan.planSeed, blocks: plan.blocks, positionBalanced: plan.positionBalanced, runs }, null, 2));
  } catch (e) { console.error(`${e.name}: ${e.message}`); process.exitCode = 2; }
}
module.exports = { runPlan };

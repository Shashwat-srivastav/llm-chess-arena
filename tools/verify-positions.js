#!/usr/bin/env node
"use strict";
// Re-checks probe/positions.json by the play-then-evaluate method: each of best, cheap and costly is played and the
// resulting position evaluated in a fresh search. cost = value(best) - value(other), from the mover's view.
// Usage: node tools/verify-positions.js [--depth 18[,16]] [--positions file] [--workers 6]
// Exit code 1 if any cost is outside the band recorded for the set (cheap 5-45 unless --cheap says otherwise).
const fs = require("node:fs");
const path = require("node:path");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const { loadChess, createEngine, playValue, LIMITS, DEPTHS } = require("./find-positions.js");

async function main() {
  const arg = (name, d) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : d; };
  const depths = arg("depth", String(DEPTHS.at(-1))).split(",").map(Number);
  const cheap = arg("cheap", LIMITS.cheap.join(",")).split(",").map(Number);
  const positions = JSON.parse(fs.readFileSync(path.resolve(arg("positions", path.join(__dirname, "..", "probe", "positions.json"))), "utf8"));
  const jobs = [];
  for (const depth of depths) for (const p of positions) jobs.push({ p, depth });
  const rows = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs.length, Number(arg("workers", 6))) }, () => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: "verify" });
    let current;
    w.on("error", reject);
    w.on("message", m => {
      if (m.values) rows[current] = m.values;
      if (next >= jobs.length) return w.terminate().then(resolve);
      current = next++;
      w.postMessage(jobs[current]);
    });
  })));
  const within = (v, [lo, hi]) => v >= lo && v <= hi;
  let failures = 0;
  console.log("id   depth  cheap claimed/measured   costly claimed/measured");
  jobs.forEach(({ p, depth }, i) => {
    const [b, c, k] = rows[i], costs = [b - c, b - k], ok = within(costs[0], cheap) && within(costs[1], LIMITS.costly);
    if (!ok) failures++;
    console.log(`${p.id}  ${depth}     ${String(p.cheap.costCp).padStart(5)} / ${String(costs[0]).padEnd(6)}           ${String(p.costly.costCp).padStart(5)} / ${String(costs[1]).padEnd(6)} ${ok ? "ok" : "OUT OF BAND"}`);
  });
  console.log(`${jobs.length - failures}/${jobs.length} checks in band (cheap ${cheap}, costly ${LIMITS.costly}, depth ${depths})`);
  return failures ? 1 : 0;
}

if (!isMainThread && workerData === "verify") {
  const Chess = loadChess(), ready = createEngine();
  parentPort.on("message", async ({ p, depth }) => {
    const engine = await ready, values = [];
    for (const role of ["best", "cheap", "costly"]) values.push(await playValue(engine, Chess, p.fen, p[role].uci, depth));
    parentPort.postMessage({ values });
  });
  ready.then(() => parentPort.postMessage({}));
} else if (require.main === module) {
  main().then(code => process.exit(code), e => { console.error(e); process.exit(1); });
}

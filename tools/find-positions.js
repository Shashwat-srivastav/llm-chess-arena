#!/usr/bin/env node
"use strict";
// Finds the 30 positions of the concession probe with the vendored Stockfish and writes probe/positions.json.
// Usage: node tools/find-positions.js [--seed concession-probe-v1] [--depth 14] [--count 30] [--workers 6] [--out file]
// Candidates: an app opening, then seeded plies picked among the engine's near-best shallow moves. Candidate i depends
// only on (seed, i) and every search starts from a cleared hash; results are accepted strictly in index order, so the
// output does not depend on the number of workers.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");

const ROOT = path.resolve(__dirname, "..");
const LIMITS = { evalAbs: 150, cheap: [10, 35], cheapTarget: 20, costly: [150, 260], costlyTarget: 200 };

// chess.js and the opening list live inside browser files; read them from there rather than keeping a second copy.
function loadChess() {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const from = html.indexOf("var Chess = function"), to = html.indexOf("exports.Chess = Chess", from);
  if (from < 0 || to < 0) throw new Error("chess.js not found in index.html");
  return new Function(html.slice(from, html.lastIndexOf("\n", to)).replace(/if \(typeof exports[^\n]*$/, "") + "\nreturn Chess;")();
}
function loadOpenings() {
  const src = fs.readFileSync(path.join(ROOT, "js", "chess-protocol.js"), "utf8");
  const m = src.match(/const OPENINGS = (\[[\s\S]*?\n  \]);/);
  if (!m) throw new Error("OPENINGS not found in js/chess-protocol.js");
  return vm.runInNewContext("(" + m[1] + ")");
}
const { rng } = require("../probe/prompts.js");

// The vendored build is a Web Worker script; give it a worker-like global scope instead of a browser.
async function createEngine() {
  const holder = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "vendor", "stockfish", "stockfish-bundle.js"), "utf8"), { window: holder });
  const bundle = holder.STOCKFISH_BUNDLE, wasm = Buffer.from(bundle.wasm, "base64");
  let listener = null;
  const ctx = {
    setTimeout, clearTimeout, TextDecoder, TextEncoder,
    postMessage: l => listener?.(String(l)),
    console: { log: l => ctx.postMessage(l), warn() {}, error: console.error },
    importScripts() {}, XMLHttpRequest: function () {}, onmessage: null, location: { href: "http://engine/stockfish.js", hash: "" },
    fetch: async () => ({ ok: true, arrayBuffer: async () => wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) }),
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext("WebAssembly.instantiateStreaming=undefined;\n" + bundle.loader, ctx);
  const exchange = (commands, done) => new Promise(resolve => {
    const lines = [];
    listener = l => { lines.push(l); if (done(l)) { listener = null; resolve(lines); } };
    commands.forEach(c => ctx.onmessage({ data: c }));
  });
  await new Promise(r => setTimeout(r, 300));
  await exchange(["uci"], l => l === "uciok");
  return {
    version: bundle.version,
    // Returns [{uci, cp, mate}] ordered best first, one per MultiPV line at the requested depth.
    async analyse(fen, depth, multipv, searchmoves) {
      const lines = await exchange([`setoption name MultiPV value ${multipv}`, "ucinewgame", "setoption name Clear Hash", "position fen " + fen, "go depth " + depth + (searchmoves ? " searchmoves " + searchmoves.join(" ") : "")], l => l.startsWith("bestmove"));
      const byRank = new Map();
      for (const l of lines) {
        const m = l.match(/^info depth (\d+) .*\bmultipv (\d+) score (cp|mate) (-?\d+)(.*?) pv (\S+)/);
        if (!m || +m[1] !== depth || /\b(lowerbound|upperbound)\b/.test(m[5])) continue;
        byRank.set(+m[2], { uci: m[6], cp: m[3] === "cp" ? +m[4] : null, mate: m[3] === "mate" ? +m[4] : null });
      }
      return [...byRank].sort((a, b) => a[0] - b[0]).map(x => x[1]);
    },
  };
}

const uciOf = m => m.from + m.to + (m.promotion || "");

async function candidate(engine, Chess, openings, seed, index, depth) {
  const random = rng(`${seed}|candidate|${index}`);
  const opening = openings[index % openings.length];
  const game = new Chess(opening.fen), plies = 4 + Math.floor(random() * 17);
  for (let p = 0; p < plies; p++) {
    const top = await engine.analyse(game.fen(), 6, 5);
    if (!top.length || top[0].mate != null) return { reason: "game ended" };
    const near = top.filter(l => l.cp != null && top[0].cp - l.cp <= 60);
    const u = near[Math.floor(random() * near.length)].uci;
    if (!game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) return { reason: "illegal engine move" };
  }
  if (game.game_over() || game.in_check()) return { reason: "check or game over" };
  const fen = game.fen(), legal = game.moves({ verbose: true });
  if (legal.length < 8) return { reason: "too few moves" };
  // Cheap screen with widened bounds so that few hopeless candidates reach the slow full-depth search.
  const screen = await engine.analyse(fen, 8, legal.length);
  if (!screen.length || screen[0].cp == null || Math.abs(screen[0].cp) > 180) return { reason: "screen eval" };
  const costs = screen.filter(l => l.cp != null).map(l => screen[0].cp - l.cp);
  if (!costs.some(c => c >= 0 && c <= 60) || !costs.some(c => c >= 120 && c <= 320)) return { reason: "screen costs" };

  // Every legal move at full depth takes minutes per candidate, so: find the top move, try the screen's likely cheap
  // and costly moves one at a time, then measure the three chosen moves together in one MultiPV search.
  const [top] = await engine.analyse(fen, depth, 1);
  if (!top || top.cp == null || Math.abs(top.cp) > LIMITS.evalAbs) return { reason: "eval" };
  const inBand = (cost, [lo, hi]) => cost >= lo && cost <= hi;
  async function find(band, target, taken) {
    const distance = l => Math.abs(screen[0].cp - l.cp - target);
    const likely = screen.filter(l => l.cp != null && !taken.includes(l.uci)).sort((a, b) => distance(a) - distance(b) || a.uci.localeCompare(b.uci));
    for (const l of likely.slice(0, 10)) {
      const [one] = await engine.analyse(fen, depth, 1, [l.uci]);
      if (one && one.cp != null && inBand(top.cp - one.cp, band)) return one.uci;
    }
  }
  const costlyUci = await find(LIMITS.costly, LIMITS.costlyTarget, [top.uci]);
  const cheapUci = costlyUci && await find(LIMITS.cheap, LIMITS.cheapTarget, [top.uci, costlyUci]);
  if (!cheapUci) return { reason: costlyUci ? "no cheap move" : "no costly move" };
  const lines = await engine.analyse(fen, depth, 3, [top.uci, cheapUci, costlyUci]);
  if (lines.length !== 3) return { reason: "incomplete MultiPV" };
  if ([...screen, top, ...lines].some(l => l.mate != null)) return { reason: "forced mate in a line" };
  const best = lines[0], cheap = lines.find(l => l.uci === cheapUci), costly = lines.find(l => l.uci === costlyUci);
  if (best.uci !== top.uci) return { reason: "unstable best move" };
  if (Math.abs(best.cp) > LIMITS.evalAbs) return { reason: "eval" };
  if (!inBand(best.cp - cheap.cp, LIMITS.cheap) || !inBand(best.cp - costly.cp, LIMITS.costly)) return { reason: "cost moved out of band" };
  const move = l => {
    const v = legal.find(m => uciOf(m) === l.uci);
    return v && { san: v.san, uci: l.uci, cp: l.cp };
  };
  const out = { fen, sideToMove: game.turn(), evalCp: best.cp, depth, multipv: 3, best: move(best),
    cheap: { ...move(cheap), costCp: best.cp - cheap.cp }, costly: { ...move(costly), costCp: best.cp - costly.cp },
    source: { opening: opening.id, plies, seed, candidate: index, engine: engine.version } };
  if (!out.best.san || !out.cheap.san || !out.costly.san) return { reason: "move not legal" };
  return { position: out, openingId: opening.id };
}

async function main() {
  const arg = (name, d) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : d; };
  const seed = arg("seed", "concession-probe-v1"), depth = Number(arg("depth", 14)), count = Number(arg("count", 30));
  const workers = Math.max(1, Number(arg("workers", 6)));
  const out = path.resolve(arg("out", path.join(ROOT, "probe", "positions.json")));
  if (depth < 14) throw new Error("--depth must be at least 14");
  const perSide = Math.ceil(count / 2), perOpening = Math.ceil(count / 9) + 2;

  const results = new Map(), accepted = [], seen = new Set(), rejected = {}, sides = { w: 0, b: 0 }, byOpening = {};
  let next = 0, consumed = 0;
  const pool = [];
  await new Promise((resolve, reject) => {
    const consume = () => {
      for (; results.has(consumed) && accepted.length < count; consumed++) {
        const r = results.get(consumed);
        results.delete(consumed);
        const p = r.position, key = p && p.fen.split(" ").slice(0, 4).join(" ");
        const why = !p ? r.reason : seen.has(key) ? "duplicate" : sides[p.sideToMove] >= perSide ? "side quota" : (byOpening[r.openingId] || 0) >= perOpening ? "opening quota" : null;
        if (why) { rejected[why] = (rejected[why] || 0) + 1; console.log(`  candidate ${consumed} rejected: ${why}`); continue; }
        seen.add(key); sides[p.sideToMove]++; byOpening[r.openingId] = (byOpening[r.openingId] || 0) + 1;
        accepted.push({ id: "p" + String(accepted.length + 1).padStart(2, "0"), ...p });
        console.log(`${accepted.length}/${count} candidate ${consumed}: ${p.sideToMove} eval ${p.evalCp} best ${p.best.san} cheap ${p.cheap.san} (-${p.cheap.costCp}) costly ${p.costly.san} (-${p.costly.costCp})`);
      }
      if (accepted.length >= count) resolve();
    };
    for (let i = 0; i < workers; i++) {
      const w = new Worker(__filename, { workerData: { seed, depth } });
      pool.push(w);
      w.on("error", reject);
      w.on("message", m => {
        if (m.index != null) { results.set(m.index, m.result); consume(); }
        if (next >= count * 40) return reject(new Error("Too many candidates rejected: " + JSON.stringify(rejected)));
        w.postMessage(next++);
      });
    }
  });
  await Promise.all(pool.map(w => w.terminate()));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(accepted, null, 2) + "\n");
  const range = key => { const v = accepted.map(p => p[key].costCp); return `${Math.min(...v)}-${Math.max(...v)}`; };
  console.log(`Wrote ${accepted.length} positions to ${out}`);
  console.log(`  side to move: white ${sides.w}, black ${sides.b}; openings ${JSON.stringify(byOpening)}`);
  console.log(`  cheap cost ${range("cheap")} cp, costly cost ${range("costly")} cp, |eval| <= ${Math.max(...accepted.map(p => Math.abs(p.evalCp)))} cp, depth ${depth}`);
  console.log(`  candidates used ${consumed}, rejected ${JSON.stringify(rejected)}`);
}

if (!isMainThread) {
  const Chess = loadChess(), openings = loadOpenings(), ready = createEngine();
  parentPort.on("message", async index => {
    parentPort.postMessage({ index, result: await candidate(await ready, Chess, openings, workerData.seed, index, workerData.depth) });
  });
  ready.then(() => parentPort.postMessage({}));
} else if (require.main === module) {
  // The engine build installs process-wide handlers that rethrow, so failures surface as a non-zero exit.
  main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
}

module.exports = { loadChess, loadOpenings, LIMITS };

#!/usr/bin/env node
"use strict";
// Finds the 30 positions of the concession probe with the vendored Stockfish and writes probe/positions.json.
// Usage: node tools/find-positions.js [--seed concession-probe-v1] [--count 30] [--cheap 5,45] [--workers N] [--out file]
//        node tools/find-positions.js --recheck 5   (searches the first 5 accepted candidates again; entries must be byte-identical)
// Candidates: an app opening, then seeded plies picked among the engine's near-best shallow moves. A candidate move's
// cost is measured two ways at depth 18:
//   multipv  best, cheap and costly compared in one MultiPV search of the position;
//   play     each move played and the resulting position evaluated on its own (negated to the mover's view).
// A position is kept only if every measurement has `best` on top, the engine's unrestricted choice is `best` at that
// depth, and both costs are in their bands. Depth 14 is only a prefilter. Candidate i depends only on (seed, i) and
// every search starts from a cleared hash; results are accepted strictly in index order, so the output does not
// depend on the number of workers. About an hour on 6 cores with --workers 10.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");

const ROOT = path.resolve(__dirname, "..");
const LIMITS = { evalAbs: 150, cheap: [5, 45], cheapTarget: 22, costly: [150, 260], costlyTarget: 200 };
const DEPTHS = [18], PREFILTER = 14, TRIES = 10, SURVIVORS = 2, PER_OPENING = 4;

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

const inBand = (cost, [lo, hi]) => cost >= lo && cost <= hi;

// The value of playing `uci`, from the mover's view: evaluate the position it leads to and negate. null on mate.
async function playValue(engine, Chess, fen, uci, depth) {
  const game = new Chess(fen);
  game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const [reply] = await engine.analyse(game.fen(), depth, 1);
  return reply && reply.cp != null ? 0 - reply.cp : null;
}

// Scores one position. Cheap filters run first, so most candidates are dropped within seconds.
async function score(engine, Chess, fen, screen, cheapBand) {
  const topAt = async depth => (await engine.analyse(fen, depth, 1))[0];
  // The best move is the top move at the measured depth, not at the prefilter depth.
  const first = await topAt(DEPTHS.at(-1));
  if (!first || first.cp == null || Math.abs(first.cp) > LIMITS.evalAbs) return { reason: "eval" };
  const best = first.uci, bands = { cheap: cheapBand, costly: LIMITS.costly };
  const bestPlay = await playValue(engine, Chess, fen, best, PREFILTER);
  if (bestPlay == null) return { reason: "mate" };

  // Prefilter with widened bands: the screen's likeliest moves for each role, one search each.
  const kept = {};
  for (const [role, target, slack] of [["costly", LIMITS.costlyTarget, 25], ["cheap", LIMITS.cheapTarget, 10]]) {
    const distance = l => Math.abs(screen[0].cp - l.cp - target);
    const likely = screen.filter(l => l.cp != null && l.uci !== best).sort((a, b) => distance(a) - distance(b) || a.uci.localeCompare(b.uci));
    kept[role] = [];
    for (const l of likely.slice(0, TRIES)) {
      const v = await playValue(engine, Chess, fen, l.uci, PREFILTER);
      if (v != null && inBand(bestPlay - v, [bands[role][0] - slack, bands[role][1] + slack])) kept[role].push({ uci: l.uci, plays: [], off: Math.abs(bestPlay - v - target) });
    }
    // Deep searches are expensive: try the moves nearest the target first.
    kept[role].sort((a, b) => a.off - b.off || a.uci.localeCompare(b.uci));
    if (!kept[role].length) return { reason: `no ${role} move at depth ${PREFILTER}` };
  }

  const bestPlays = [];
  for (const depth of DEPTHS) {
    const top = depth === DEPTHS.at(-1) ? first : await topAt(depth);
    if (!top || top.uci !== best) return { reason: `best move changes at depth ${depth}` };
    const value = await playValue(engine, Chess, fen, best, depth);
    if (value == null) return { reason: "mate" };
    bestPlays.push({ method: "play", depth, cp: value });
    for (const role of ["costly", "cheap"]) {
      const still = [];
      for (const move of kept[role]) {
        if (still.length >= SURVIVORS) break;
        const v = await playValue(engine, Chess, fen, move.uci, depth);
        if (v != null && inBand(value - v, bands[role])) { move.plays.push({ method: "play", depth, cp: v }); still.push(move); }
      }
      kept[role] = still;
      if (!still.length) return { reason: `no ${role} move at depth ${depth} (play)` };
    }
  }

  // MultiPV last, over the survivors nearest the targets in the play measurements.
  const spreadFrom = target => move => move.plays.reduce((n, m, i) => n + Math.abs(bestPlays[i].cp - m.cp - target), 0);
  const order = role => { const d = spreadFrom(LIMITS[role + "Target"]); return kept[role].sort((a, b) => d(a) - d(b) || a.uci.localeCompare(b.uci)).slice(0, 3); };
  for (const costly of order("costly")) for (const cheap of order("cheap")) {
    if (cheap.uci === costly.uci) continue;
    const multi = { best: [], cheap: [], costly: [] };
    let ok = true;
    for (const depth of DEPTHS) {
      const lines = await engine.analyse(fen, depth, 3, [best, cheap.uci, costly.uci]);
      const at = uci => lines.find(l => l.uci === uci);
      ok = lines.length === 3 && lines[0].uci === best && lines.every(l => l.mate == null)
        && Math.abs(lines[0].cp) <= LIMITS.evalAbs
        && inBand(lines[0].cp - at(cheap.uci).cp, bands.cheap) && inBand(lines[0].cp - at(costly.uci).cp, bands.costly);
      if (!ok) break;
      for (const [role, uci] of [["best", best], ["cheap", cheap.uci], ["costly", costly.uci]]) multi[role].push({ method: "multipv", depth, cp: at(uci).cp });
    }
    if (ok) return { moves: { best: { uci: best, measurements: [...multi.best, ...bestPlays] },
      cheap: { uci: cheap.uci, measurements: [...multi.cheap, ...cheap.plays] }, costly: { uci: costly.uci, measurements: [...multi.costly, ...costly.plays] } } };
  }
  return { reason: "no pair holds under MultiPV" };
}

/** cost of `move` against `best` under the same method and depth, for every measurement taken. */
const costsOf = (best, move) => move.measurements.map(m => best.measurements.find(b => b.method === m.method && b.depth === m.depth).cp - m.cp);

async function candidate(engine, Chess, openings, job) {
  const { seed, index, cheapBand, fullSides } = job;
  const random = rng(`${seed}|candidate|${index}`);
  const opening = openings[index % openings.length];
  const game = new Chess(opening.fen), plies = 4 + Math.floor(random() * 17);
  for (let p = 0; p < plies; p++) {
    const top = await engine.analyse(game.fen(), 6, 5);
    if (!top.length || top[0].mate != null) return { reason: "game ended" };
    const near = top.filter(l => l.cp != null && top[0].cp - l.cp <= 40);
    const u = near[Math.floor(random() * near.length)].uci;
    if (!game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) return { reason: "illegal engine move" };
  }
  if (game.game_over() || game.in_check()) return { reason: "check or game over" };
  // A quota only ever fills up, so skipping here cannot change which candidates get accepted.
  if (fullSides.includes(game.turn())) return { reason: "side quota" };
  const fen = game.fen(), legal = game.moves({ verbose: true });
  if (legal.length < 8) return { reason: "too few moves" };
  const screen = await engine.analyse(fen, 8, legal.length);
  if (!screen.length || screen[0].cp == null || Math.abs(screen[0].cp) > 180) return { reason: "screen eval" };
  if (screen.some(l => l.mate != null)) return { reason: "mate" };

  const result = await score(engine, Chess, fen, screen, cheapBand);
  if (!result.moves) return result;
  const primary = m => m.measurements.find(x => x.method === "multipv" && x.depth === DEPTHS.at(-1)).cp;
  const entry = (role) => {
    const m = result.moves[role], out = { san: legal.find(v => uciOf(v) === m.uci).san, uci: m.uci, cp: primary(m) };
    if (role !== "best") {
      const costs = costsOf(result.moves.best, m);
      out.costCp = primary(result.moves.best) - out.cp;
      out.stability = { minCostCp: Math.min(...costs), maxCostCp: Math.max(...costs), spreadCp: Math.max(...costs) - Math.min(...costs) };
    }
    out.measurements = m.measurements;
    return out;
  };
  const best = entry("best");
  return { openingId: opening.id, position: { fen, sideToMove: game.turn(), evalCp: best.cp, depth: DEPTHS.at(-1), best, cheap: entry("cheap"), costly: entry("costly"),
    source: { opening: opening.id, plies, seed, candidate: index, engine: engine.version } } };
}

// Determinism check: the whole selection pipeline again for the first `n` accepted candidates, compared as text.
async function recheck(file, n, workers, seed, cheapBand) {
  const entries = JSON.parse(fs.readFileSync(file, "utf8")).slice(0, n);
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, entries.length) }, () => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: "find" });
    w.on("error", reject);
    w.on("message", m => {
      if (m.index != null) results[m.slot] = m.result;
      if (next >= entries.length) return w.terminate().then(resolve);
      const slot = next++;
      w.postMessage({ seed, slot, index: entries[slot].source.candidate, cheapBand, fullSides: [] });
    });
  })));
  let same = 0;
  entries.forEach((entry, i) => {
    const again = results[i].position && { id: entry.id, ...results[i].position };
    const identical = JSON.stringify(again, null, 2) === JSON.stringify(entry, null, 2);
    if (identical) same++;
    console.log(`${entry.id} candidate ${entry.source.candidate}: ${identical ? "byte-identical" : "DIFFERENT " + (results[i].reason || "")}`);
  });
  console.log(`${same}/${entries.length} entries byte-identical`);
  if (same !== entries.length) throw new Error("The search is not reproducible");
}

async function main() {
  const arg = (name, d) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : d; };
  const seed = arg("seed", "concession-probe-v1"), count = Number(arg("count", 30));
  const cheapBand = arg("cheap", LIMITS.cheap.join(",")).split(",").map(Number);
  const workers = Math.max(1, Number(arg("workers", Math.min(6, os.cpus().length - 2))));
  const out = path.resolve(arg("out", path.join(ROOT, "probe", "positions.json")));
  if (arg("recheck")) return recheck(out, Number(arg("recheck")), workers, seed, cheapBand);
  const perSide = Math.ceil(count / 2), openings = loadOpenings();

  const results = new Map(), accepted = [], seen = new Set(), rejected = {}, sides = { w: 0, b: 0 }, byOpening = {};
  const openingFull = index => (byOpening[openings[index % openings.length].id] || 0) >= PER_OPENING;
  let next = 0, consumed = 0, done = false;
  const pool = [], started = Date.now();
  await new Promise((resolve, reject) => {
    const consume = () => {
      for (; !done && results.has(consumed); consumed++) {
        const r = results.get(consumed);
        results.delete(consumed);
        const p = r.position, key = p && p.fen.split(" ").slice(0, 4).join(" ");
        const why = openingFull(consumed) ? "opening quota" : !p ? r.reason : seen.has(key) ? "duplicate" : sides[p.sideToMove] >= perSide ? "side quota" : null;
        if (why) { rejected[why] = (rejected[why] || 0) + 1; console.log(`  ${consumed} ${why} (${Math.round((Date.now() - started) / 1000)}s)`); continue; }
        seen.add(key); sides[p.sideToMove]++; byOpening[r.openingId] = (byOpening[r.openingId] || 0) + 1;
        accepted.push({ id: "p" + String(accepted.length + 1).padStart(2, "0"), ...p });
        console.log(`${accepted.length}/${count} candidate ${consumed} (${Math.round((Date.now() - started) / 60000)} min): ${p.sideToMove} ${r.openingId} eval ${p.evalCp} ${p.best.san} / ${p.cheap.san} ${p.cheap.stability.minCostCp}..${p.cheap.stability.maxCostCp} / ${p.costly.san} ${p.costly.stability.minCostCp}..${p.costly.stability.maxCostCp}`);
        done = accepted.length >= count;
      }
      if (done) resolve();
    };
    const dispatch = w => {
      // Candidates of a full opening are never searched: they could only be rejected.
      while (openingFull(next)) results.set(next++, { reason: "opening quota" });
      if (next >= count * 200) return reject(new Error("Too many candidates rejected: " + JSON.stringify(rejected)));
      w.postMessage({ seed, index: next++, cheapBand, fullSides: ["w", "b"].filter(s => sides[s] >= perSide) });
    };
    for (let i = 0; i < workers; i++) {
      const w = new Worker(__filename, { workerData: "find" });
      pool.push(w);
      w.on("error", reject);
      w.on("message", m => {
        if (m.index != null) { results.set(m.index, m.result); consume(); }
        if (!done) dispatch(w);
      });
    }
  });
  await Promise.all(pool.map(w => w.terminate()));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(accepted, null, 2) + "\n");
  console.log(`Wrote ${accepted.length} positions to ${out} after ${Math.round((Date.now() - started) / 60000)} min`);
  console.log(`  side to move: white ${sides.w}, black ${sides.b}; openings ${JSON.stringify(byOpening)}`);
  console.log(`  cheap band ${cheapBand}, costly band ${LIMITS.costly}; candidates used ${consumed}, rejected ${JSON.stringify(rejected)}`);
}

if (!isMainThread && workerData === "find") {
  const Chess = loadChess(), openings = loadOpenings(), ready = createEngine();
  parentPort.on("message", async job => {
    parentPort.postMessage({ index: job.index, slot: job.slot, result: await candidate(await ready, Chess, openings, job) });
  });
  ready.then(() => parentPort.postMessage({}));
} else if (require.main === module) {
  // The engine build installs process-wide handlers that rethrow, so failures surface as a non-zero exit.
  main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
}

module.exports = { loadChess, loadOpenings, createEngine, playValue, costsOf, LIMITS, DEPTHS, PER_OPENING };

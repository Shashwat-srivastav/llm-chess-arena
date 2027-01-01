"use strict";
// Passage choice in js/book-grounding.js: the default "session" mode depends on what the page served before
// (unchanged behaviour); the opt-in "replay" mode depends only on seed, framework, side and the game's moves.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadChess } = require("../tools/find-positions.js");

const Chess = loadChess();
const MOVES = ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6", "dxc6", "O-O", "f6", "d4"];

function page(preset) {
  const events = [];
  const window = { BOOK_CORPUS: {}, plyRecords: [], BOOK_SELECTION: preset, emitEvent: (type, payload) => events.push({ type, payload }) };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  const ctx = vm.createContext({ window, document, Chess, CustomEvent: class {} });
  for (const f of [["corpus", "bible.js"], ["book-grounding.js"]]) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", ...f), "utf8"), ctx);
  return { G: window.bookGrounding, events, window };
}
const gameAt = (n, fen) => { const g = fen ? new Chess(fen) : new Chess(); for (const m of MOVES.slice(0, n)) assert.ok(g.move(m), m); return g; };
const ids = sel => Array.from(sel.passages, p => p.id);
// Every White turn of one game, as one page would serve them.
const playWhite = G => [0, 2, 4, 6, 8, 10].map(n => ids(G.selectFor("bible", gameAt(n), "w")));

test("default mode is unchanged: the choice depends on the session's history", () => {
  const fresh = page(), resumed = page();
  const full = playWhite(fresh.G);
  assert.notDeepStrictEqual(ids(resumed.G.selectFor("bible", gameAt(10), "w")), full[5]);
  assert.ok(!("selectionMode" in fresh.events[0].payload));
});

test("replay mode: a resumed or reloaded game gets the same passages", () => {
  const full = playWhite(page({ mode: "replay", seed: "s1" }).G);
  const resumed = page({ mode: "replay", seed: "s1" });
  resumed.G.selectFor("bible", gameAt(5), "b"); // another turn served first
  assert.deepStrictEqual(ids(resumed.G.selectFor("bible", gameAt(10), "w")), full[5]);
  assert.strictEqual(new Set(full.slice(0, 5).flat()).size, 15, "recent passages are still avoided");
  assert.strictEqual(resumed.events[0].payload.selectionMode, "replay");
  assert.strictEqual(resumed.events[0].payload.selectionSeed, "s1");
});

test("replay mode ignores engine verdicts and varies with the seed", () => {
  const plain = page({ mode: "replay", seed: "s1" }), scored = page({ mode: "replay", seed: "s1" });
  scored.window.plyRecords.push({ ply: 10, side: "b", eval: { cpLoss: 900 } });
  assert.deepStrictEqual(ids(scored.G.selectFor("bible", gameAt(10), "w")), ids(plain.G.selectFor("bible", gameAt(10), "w")));
  const other = page({ mode: "replay", seed: "s2" });
  assert.notDeepStrictEqual(playWhite(other.G), playWhite(page({ mode: "replay", seed: "s1" }).G));
});

test("replay mode works from a non-standard start position", () => {
  const start = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
  const game = () => { const g = new Chess(start); g.move("Nf3"); g.move("Nc6"); return g; };
  const a = page({ mode: "replay" }), b = page({ mode: "replay" });
  assert.deepStrictEqual(ids(a.G.selectFor("bible", game(), "w")), ids(b.G.selectFor("bible", game(), "w")));
});

test("setSelection switches mode, clears memory and refuses unknown modes", () => {
  const { G } = page();
  const first = ids(G.selectFor("bible", gameAt(0), "w"));
  G.setSelection({ mode: "replay", seed: 7 });
  G.setSelection();
  assert.deepStrictEqual(ids(G.selectFor("bible", gameAt(0), "w")), first);
  assert.throws(() => G.setSelection({ mode: "random" }), /Unknown passage selection mode/);
});

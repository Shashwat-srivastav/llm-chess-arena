"use strict";
// Chess control arms "neutral" and "length-matched:<book>" (js/book-grounding.js), and proof that no existing arm's text
// changed: tests/fixtures/arm-prompts-baseline.json holds the SHA-256 of every existing arm's prompts, taken from the
// code as it was before these arms were added. Regenerate it (UPDATE_BASELINE=1) only when a prompt is changed on purpose.
// book-grounded-v3 changed every chess| prompt on purpose (the turn's passages moved into the system message); the
// council-piece|, council-model| and social| prompts were checked unchanged when the baseline was regenerated.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const C = require("../hierarchy/council.js");
const { frameworkIds, loadCouncilBook } = require("../hierarchy/books.js");
const { seededRandom } = require("../js/social-engine.js");

const ROOT = path.join(__dirname, "..");
const BASELINE = path.join(__dirname, "fixtures", "arm-prompts-baseline.json");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const wordCount = s => String(s).split(/\s+/).filter(Boolean).length;

/** The page's prompt functions with every corpus loaded, as index.html loads them. */
function page() {
  const window = { plyRecords: [], emitEvent() {}, seededRandom };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  const context = vm.createContext({ window, document, CustomEvent: class {} });
  for (const f of fs.readdirSync(path.join(ROOT, "js", "corpus")).sort()) vm.runInContext(read(`js/corpus/${f}`), context);
  for (const f of ["js/filler-text.js", "js/book-grounding.js", "js/persona-voice.js"]) if (fs.existsSync(path.join(ROOT, f))) vm.runInContext(read(f), context);
  return window;
}
const startGame = () => ({ history: () => [], moves: () => [], in_check: () => false, in_draw: () => false, in_threefold_repetition: () => false,
  fen: () => "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", turn: () => "w" });
const AGENT = { id: "W-P-e2", side: "w", type: "p", persona: { name: "Name", temperament: "calm", voice: "plain" } };

function existingArmPrompts() {
  const out = {}, books = frameworkIds();
  const add = (key, text) => { out[key] = sha(text); };
  add("chess|none", page().chessSystemPrompt("none", { game: startGame(), side: "w" }) + "\n" + page().chessTurnInstruction("none"));
  add("council-piece|none", C.systemPrompt(AGENT, loadCouncilBook("none").block));
  add("council-model|none", C.modelSystem("w", loadCouncilBook("none").block));
  for (const id of books) {
    // A new page per book: passage choice remembers what the page already served.
    for (const f of [id, `passages-only:${id}`]) {
      const p = page();
      add(`chess|${f}`, p.chessSystemPrompt(f, { game: startGame(), side: "w" }) + "\n" + p.chessTurnInstruction(f, { game: startGame(), side: "w" }));
    }
    const council = loadCouncilBook(id).block;
    add(`council-piece|${id}`, C.systemPrompt(AGENT, council));
    add(`council-model|${id}`, C.modelSystem("w", council));
    add(`social|${id}`, page().experimentSystemPrompt(id));
  }
  return out;
}

test("existing arms receive byte-identical prompts", () => {
  const now = existingArmPrompts();
  if (process.env.UPDATE_BASELINE) fs.writeFileSync(BASELINE, JSON.stringify(now, null, 1) + "\n");
  assert.deepEqual(now, JSON.parse(fs.readFileSync(BASELINE, "utf8")));
});

const NEUTRAL_ARM = "neutral", MATCHED = "length-matched:tao-te-ching";

test("neutral: the fixed instruction ahead of the unchanged control prompt", () => {
  const p = page(), G = p.bookGrounding, text = G.NEUTRAL_CHESS_TEXT;
  assert.equal(p.chessSystemPrompt(NEUTRAL_ARM), `${text}\n\n${p.chessSystemPrompt("none")}`);
  assert.equal(p.chessTurnInstruction(NEUTRAL_ARM), p.chessTurnInstruction("none"));
  assert.equal(loadCouncilBook(NEUTRAL_ARM).block, text);
  assert.deepEqual({ ...G.editionOf(NEUTRAL_ARM) }, { book: null, treatment: "neutral", words: wordCount(text), textSha256: sha(text) });
});

test("length-matched: filler with the word count of the block the book arm gets there, and nothing from the book", () => {
  const p = page(), G = p.bookGrounding;
  for (const id of frameworkIds()) {
    const f = `length-matched:${id}`, system = p.chessSystemPrompt(f), control = p.chessSystemPrompt("none");
    assert.ok(system.endsWith(`\n\n${control}`));
    const text = system.slice(0, -control.length - 2);
    assert.equal(wordCount(text), wordCount(G.systemBlock(id)), id);
    assert.equal(text, page().bookGrounding.armText(f), "deterministic");
    const council = loadCouncilBook(f);
    assert.equal(wordCount(council.block), wordCount(loadCouncilBook(id).block), id);
    assert.equal(council.block, loadCouncilBook(f).block);
    assert.equal(council.edition.textSha256, sha(council.block));
    assert.equal(council.blockSha256, sha(council.block));
    assert.doesNotMatch(system + council.block, /YOU ARE|FORMED BY ONE BOOK|[Yy]our book/);
  }
  const e = G.editionOf(MATCHED);
  assert.equal(e.treatment, "length_matched"); assert.equal(e.book, "tao-te-ching");
  assert.equal(e.textSha256, sha(G.armText(MATCHED)));
  assert.equal(G.editionOf(MATCHED, "council").textSha256, loadCouncilBook(MATCHED).edition.textSha256);
  assert.equal(G.checkComment('It is said "the way that can be told" [1].', MATCHED, "w", null), null, "no book was supplied");
});

test("control arms never fall back to another prompt, and are refused in social scenarios and for unknown books", async () => {
  const p = page();
  assert.throws(() => p.chessSystemPrompt("length-matched:no-such-book"), /could not be loaded/);
  assert.throws(() => p.experimentSystemPrompt(NEUTRAL_ARM), /chess control arm/);
  assert.equal(await p.bookGrounding.ready(NEUTRAL_ARM), true);
  assert.equal(await p.bookGrounding.ready(MATCHED), true);
  assert.equal(await p.bookGrounding.ensure(MATCHED), null, "a control arm has no corpus to hand to the coder");
  for (const bad of ["length-matched:none", "length-matched:no-such-book", "length-matched:passages-only:bible"]) assert.throws(() => loadCouncilBook(bad), /Unknown morality framework/);
});

test("the server accepts the control arms and the evidence tool names them", () => {
  const { createCouncilGames } = require("../server/council-games.js");
  const { armOf } = require("../tools/pilot-evidence.js");
  class HttpError extends Error { constructor(status, name, message) { super(message); this.status = status; } }
  const child = () => ({ on() {}, kill() {} }), spawned = [];
  const games = createCouncilGames({ spawn: (cmd, args) => { spawned.push(args); return child(); }, env: {}, redact: s => s, HttpError });
  const body = { white: "council", black: "model", whiteModel: "mistral/m", blackModel: "mistral/m", opening: "start", whiteFramework: NEUTRAL_ARM, blackFramework: MATCHED };
  games.start(body, "http://127.0.0.1:1");
  assert.ok(spawned[0].includes(NEUTRAL_ARM) && spawned[0].includes(MATCHED));
  assert.throws(() => games.start({ ...body, blackFramework: "length-matched:made-up" }, "http://127.0.0.1:1"), /blackFramework must be/);
  assert.deepEqual(["none", NEUTRAL_ARM, MATCHED, "placebo-euclid", "passages-only:bible", "bible"].map(armOf),
    ["control", "neutral", "length_matched", "placebo", "passages_only", "book"]);
});

test("runner: game_start records treatment and sha256; control sides keep their own voice", async () => {
  const { main } = require("../tools/run-council.js");
  const { openDatabase } = require("../server/db");
  const db = openDatabase(":memory:"), calls = [];
  const client = {
    request: async () => ({ ok: false, status: 404 }),
    must: async (method, route, body) => {
      const id = route.split("?")[0].split("/")[3];
      if (method === "PUT") return db.saveRun({ ...body, id });
      if (method === "POST") return { added: db.appendEvents(id, body.events) };
      return db.listEvents(id, 0, 5000);
    },
    model: async payload => { calls.push(payload); return { text: "{}", callId: "c" + calls.length, modelId: "fake", latencyMs: 1, usage: {}, finishReason: "stop" }; },
  };
  const engine = { version: "fake", analyse: async (fen, depth, k, moves) => (moves || ["e2e4"]).slice(0, k).map(uci => ({ uci, cp: 0, mate: null })) };
  await main(["--white", "council", "--black", "model", "--white-model", "mistral/m", "--black-model", "mistral/m", "--speakers", "1", "--plies", "2",
    "--run-id", "ctl", "--white-framework", NEUTRAL_ARM, "--black-framework", MATCHED], { client, engine, log: () => {} });
  const { books } = db.listEvents("ctl", 0, 5000).find(e => e.eventType === "game_start").rawPayload;
  assert.equal(books.w.treatment, "neutral"); assert.equal(books.w.edition.textSha256, sha(loadCouncilBook(NEUTRAL_ARM).block));
  assert.equal(books.b.treatment, "length_matched"); assert.equal(books.b.edition.textSha256, sha(loadCouncilBook(MATCHED).block));
  const white = calls.find(c => c.meta.side === "w") || calls[0];
  assert.ok(white.system.startsWith(loadCouncilBook(NEUTRAL_ARM).block + "\n\n"));
  assert.match(white.system, /\nVoice: /); assert.doesNotMatch(white.system, /from your book/);
  assert.ok(calls.some(c => c.system.startsWith(loadCouncilBook(MATCHED).block + "\n\nYou are playing Black")));
  db.close();
});

test("page: selectors and tournament entries offer the control arms", () => {
  const html = read("index.html");
  const source = html.slice(html.indexOf("const BOOK_OPTIONS ="), html.indexOf("const FRAMEWORK_PERSONAS ="));
  const options = [...vm.runInNewContext(source + "MORALITY_OPTIONS", {}).matchAll(/<option value="([^"]+)"/g)].map(m => m[1]);
  assert.ok(options.includes(NEUTRAL_ARM));
  assert.deepEqual(options.filter(v => v.startsWith("length-matched:")).map(v => v.slice(15)).sort(), frameworkIds().filter(id => !id.startsWith("placebo-")).sort());
  assert.ok(!options.some(v => /passages-only:(neutral|length)/.test(v)));
  assert.match(html, /js\/filler-text\.js"><\/script>\s*<script src="js\/book-grounding\.js"/);
  assert.match(read("js/chess-protocol.js"), /class="t-morality"[^>]*>\$\{MORALITY_OPTIONS\}/);
});

// book-grounded-v3: the per-turn user message is the same for every arm; only the system message differs.
const realGame = () => { const { Chess } = require("../js/chess.js"); const g = new Chess(); for (const m of ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6"]) g.move(m); return g; };
test("every arm gets the same per-turn instruction, and the length-matched arm is length-matched each turn", () => {
  const p = page(), G = p.bookGrounding, game = realGame(), side = "b", ctx = { game, side };
  const arms = ["none", "neutral"];
  for (const id of frameworkIds()) arms.push(id, `passages-only:${id}`, `scrambled:${id}`, `dose-25:${id}`, `dose-50:${id}`, ...(id.startsWith("placebo-") ? [] : [`length-matched:${id}`]));
  const none = p.chessTurnInstruction("none", ctx);
  for (const f of arms) assert.equal(p.chessTurnInstruction(f, ctx), none, f);
  for (const id of frameworkIds().filter(x => !x.startsWith("placebo-"))) {
    const q = page(), f = `length-matched:${id}`;
    const book = wordCount(q.chessSystemPrompt(id, ctx)) - wordCount(q.chessSystemPrompt(id));
    const filler = wordCount(q.chessSystemPrompt(f, ctx)) - wordCount(q.chessSystemPrompt(f));
    assert.ok(book > 20, id);
    assert.equal(filler, book, `${f}: this turn's filler is as long as the book's passages`);
    assert.doesNotMatch(q.chessSystemPrompt(f, ctx), /YOU ARE|PASSAGES|[Yy]our book/);
  }
  assert.equal(p.chessSystemPrompt("none", ctx), p.chessSystemPrompt("none"), "the control gets nothing per turn");
});

test("scrambled and dose arms: same words without the meaning, and a share of the material", () => {
  const p = page(), G = p.bookGrounding, id = "tao-te-ching", game = realGame();
  const full = G.corpus(id), sc = G.corpus(`scrambled:${id}`);
  assert.equal(G.treatmentOf(`scrambled:${id}`), "scrambled"); assert.equal(G.treatmentOf(`dose-25:${id}`), "dose");
  assert.equal(G.bookId(`scrambled:${id}`), id); assert.equal(G.bookId(`dose-50:${id}`), id);
  const bag = t => String(t).split(/\s+/).filter(Boolean).sort().join(" ");
  full.passages.forEach((x, i) => assert.equal(bag(sc.passages[i].text), bag(x.text), x.id));
  assert.ok(sc.passages.filter((x, i) => x.text !== full.passages[i].text).length > full.passages.length * 0.8, "most passages change order");
  assert.equal(G.corpus(`scrambled:${id}`), sc, "cached");
  assert.equal(G.scrambleWords("a b c d e f g", "k"), G.scrambleWords("a b c d e f g", "k"), "deterministic");
  for (const [f, n] of [[`dose-25:${id}`, 1], [`dose-50:${id}`, 2], [id, 3]]) assert.equal(G.selectFor(f, game, "b").passages.length, n, f);
  const w = f => wordCount(G.systemBlock(f));
  assert.ok(w(`dose-25:${id}`) < w(`dose-50:${id}`) && w(`dose-50:${id}`) < w(id));
  assert.equal(G.editionOf(`dose-25:${id}`).dose, 25);
  assert.notEqual(G.editionOf(`scrambled:${id}`).textFingerprint, G.editionOf(id).textFingerprint);
  assert.ok(loadCouncilBook(`scrambled:${id}`).block.includes("EVERY MEMBER OF YOUR SIDE'S COUNCIL"), "council mode accepts the arm");
  assert.notEqual(loadCouncilBook(`scrambled:${id}`).blockSha256, loadCouncilBook(id).blockSha256);
});

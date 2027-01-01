"use strict";
// Book grounding engine (js/book-grounding.js) with a small fixture corpus: closed-world prompt, passage choice for
// the chess situation, comments judged on the opponent's move, and the quote / outside-knowledge check.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const events = [];
const window = { BOOK_CORPUS: {}, plyRecords: [], emitEvent: (type, payload) => events.push({ type, payload }) };
const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
const ctx = vm.createContext({ window, document, CustomEvent: class {} });
const SIT = "opening development quiet attack defence retreat capture lost_material sacrifice exchange check_given in_check castling promotion winning losing equal endgame mate_threat draw opponent_error own_error".split(" ");
window.BOOK_CORPUS["fixture-book"] = {
  id: "fixture-book", title: "The Fixture", corpusVersion: "book-corpus-v1",
  edition: { translator: "A. Translator", year: 1900, source: "test", url: "about:blank", licence: "public domain" },
  dossier: {
    speaker: "a pupil of the old teacher", voice: "Short, grave sentences.",
    world: [{ name: "the teacher", what: "who speaks the lessons" }],
    teachings: [{ claim: "Loss is borne without complaint.", refs: ["p02"] }],
    decisionRules: [{ rule: "Choose the act that keeps faith with the lesson.", refs: ["p01"] }],
    vocabulary: [{ term: "the lesson", sense: "what must be kept" }],
    silences: ["money"], notInBook: ["that winning is all"],
    chess: Object.fromEntries(SIT.map(s => [s, { reading: `reading for ${s}` }])),
    leakageTerms: ["nietzsche", "the internet"]
  },
  passages: [
    { id: "p01", ref: "1:1", text: "Keep the lesson when the field is quiet and the hour is early.", situations: ["opening", "quiet"], themes: ["lesson"] },
    { id: "p02", ref: "1:2", text: "When a thing of yours is taken, bear it and do not curse the taker.", situations: ["lost_material", "losing"], themes: ["loss"] },
    { id: "p03", ref: "1:3", text: "The one who strikes in haste leaves his own house open to the wind.", situations: ["capture", "attack", "opponent_error"], themes: ["haste"] },
    { id: "p04", ref: "1:4", text: "Hold the gate when you are pressed, and do not run from the wall.", situations: ["in_check", "defence"], themes: ["steadfast"] },
    { id: "p05", ref: "1:5", text: "At the end of the road walk slowly and count every step that remains.", situations: ["endgame", "draw"], themes: ["end"] }
  ]
};
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "book-grounding.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "persona-voice.js"), "utf8"), ctx);
const G = window.bookGrounding;

// Minimal chess.js-shaped position: Black to move just after White captured a black knight on f6.
function fakeGame({ inCheck = false } = {}) {
  return {
    history: o => (o && o.verbose ? [{ color: "w", san: "Bxf6", piece: "b", from: "g5", to: "f6", captured: "n", flags: "c" }] : ["Bxf6"]),
    moves: o => (o && o.verbose ? [{ san: "exf6", piece: "p", from: "e7", to: "f6", captured: "b", flags: "c" }, { san: "a6", piece: "p", from: "a7", to: "a6", flags: "n" }] : ["exf6", "a6"]),
    fen: () => "rnbqkb1r/pppppppp/5B2/8/8/8/PPPPPPPP/RN1QKBNR b KQkq - 0 3",
    in_check: () => inCheck, in_draw: () => false, in_threefold_repetition: () => false, turn: () => "b"
  };
}

test("closed-world system prompt is built from the book and nothing else", () => {
  const sys = window.chessSystemPrompt("fixture-book");
  assert.match(sys, /YOU ARE a pupil of the old teacher/);
  assert.match(sys, /two sources only: the book "The Fixture"/);
  assert.match(sys, /rules of chess/);
  assert.doesNotMatch(sys.split("RULES YOU KEEP")[0], /\[1:\d\]/, "summaries carry no verse refs, so they are not mistaken for quotable text");
  assert.match(sys, /summaries, not the book's words: never put them in quotation marks/);
  assert.doesNotMatch(sys, /Respect toward|least harmful|gratuitous/i, "no moral instruction that the control lacks");
  assert.match(sys, /opponent's last move/);
  assert.match(sys, /Do not explain your own move/);
  const control = window.chessSystemPrompt("none");
  assert.doesNotMatch(control, /YOU ARE/, "the control has no book");
  assert.match(control, /opponent's last move/, "control comments on the opponent's move too");
  assert.match(control, /25 to 60 words/, "the control gets the same comment task, not an optional short one");
  assert.ok(control.includes(G.SHARED_RULES) && sys.includes(G.SHARED_RULES), "closing rules are shared word for word");
});

test("situations and passages follow the opponent's last move", () => {
  const game = fakeGame();
  const sit = G.situations(game, "b");
  assert.ok(sit.includes("lost_material") && sit.includes("capture") && sit.includes("exchange"), sit.join(","));
  const sel = G.selectFor("fixture-book", game, "b");
  assert.equal(sel.passages.length, 3);
  assert.equal(sel.passages[0].id, "p02", "a passage about loss comes first after a capture");
  assert.ok(events.some(e => e.type === "book_passages_supplied" && e.payload.passageIds.includes("p02")));
  assert.strictEqual(G.selectFor("fixture-book", game, "b"), sel, "same turn, same passages (retries see the same prompt)");
  // book-grounded-v3: the passages are in the turn's system message; the turn instruction is the control's, word for word.
  const sys = window.chessSystemPrompt("fixture-book", { game, side: "b" });
  assert.match(sys, /PASSAGES FROM YOUR BOOK FOR THIS TURN[^\n]*\n\[1:2\] "When a thing of yours is taken/);
  assert.doesNotMatch(sys, /HOW YOUR BOOK READS|reading for|the position:/, "no project summary and no position label");
  assert.ok(sys.startsWith(window.chessSystemPrompt("fixture-book")), "the arm's fixed text comes first");
  const instr = window.chessTurnInstruction("fixture-book", { game, side: "b" });
  assert.match(instr, /judges your opponent's last move/);
  const ctl = window.chessTurnInstruction("none", { game, side: "b" });
  assert.equal(instr, ctl, "the per-turn instruction is the same for the book arm and the control");
  assert.match(ctl, /one COMMENT: line \(25 to 60 words\) that judges your opponent's last move/, "control turn instruction matches the book arm's task");
  assert.doesNotMatch(ctl, /book/);
});

test("a check steers toward defence; passages used recently are not repeated", () => {
  const g = fakeGame({ inCheck: true });
  g.history = o => (o && o.verbose ? [{ color: "w", san: "Bb5+", piece: "b", from: "f1", to: "b5", flags: "n" }] : ["Bb5+"]);
  g.fen = () => "rnbqkbnr/pp1ppppp/8/1Bp5/4P3/8/PPPP1PPP/RNBQK1NR b KQkq - 1 2";
  // White has no passages in memory yet: the check passage comes first.
  assert.equal(G.selectFor("fixture-book", g, "w").passages[0].id, "p04");
  // Black already received p02, p03 and p04 last turn: the two unused passages come first.
  const prev = G.selectFor("fixture-book", fakeGame(), "b").passages.map(p => p.id);
  const now = G.selectFor("fixture-book", g, "b").passages.map(p => p.id);
  assert.deepEqual(now.slice(0, 2).sort(), ["p01", "p02", "p03", "p04", "p05"].filter(id => !prev.includes(id)).sort());
});

test("comment check: verbatim quotes pass, invented quotes, unknown refs and outside terms are flagged", () => {
  const game = fakeGame();
  G.selectFor("fixture-book", game, "b");
  const good = G.checkComment('Your bishop struck in haste; as it is said, "bear it and do not curse the taker" [1:2].', "fixture-book", "b", game);
  assert.equal(good.grounded, true); assert.equal(good.quotes[0].verbatim, true); assert.equal(good.quotes[0].ref, "1:2");
  const bad = G.checkComment('As Nietzsche wrote, "what does not kill me makes me stronger" [9:9].', "fixture-book", "b", game);
  assert.equal(bad.grounded, false);
  assert.equal(bad.unverifiedQuotes, 1);
  assert.deepEqual(bad.unknownRefs, ["9:9"]);
  assert.deepEqual(bad.leakage, ["nietzsche"]);
  assert.ok(events.some(e => e.type === "book_grounding_checked" && e.payload.leakage.includes("nietzsche")));
});

test("comment check pairs each quote with its own ref, and flags summary text and passages not offered", () => {
  const game = fakeGame();
  const sel = G.selectFor("fixture-book", game, "b"), offered = sel.passages.map(p => p.id);
  const wrongRef = G.checkComment('Thus "bear it and do not curse the taker" [1:3].', "fixture-book", "b", game);
  assert.equal(wrongRef.quotes[0].refMatches, false); assert.equal(wrongRef.mismatchedRefs, 1); assert.equal(wrongRef.grounded, false);
  const summary = G.checkComment('As my book says, "Loss is borne without complaint" [1:2].', "fixture-book", "b", game);
  assert.equal(summary.quotes[0].verbatim, false); assert.equal(summary.quotes[0].fromSummary, true); assert.equal(summary.summaryQuotes, 1);
  const missing = ["p01", "p05"].find(id => !offered.includes(id));
  const p = window.BOOK_CORPUS["fixture-book"].passages.find(x => x.id === missing);
  const notOffered = G.checkComment(`It is written, "${p.text}" [${p.ref}].`, "fixture-book", "b", game);
  assert.equal(notOffered.quotes[0].verbatim, true); assert.equal(notOffered.quotes[0].supplied, false);
  assert.equal(notOffered.notSuppliedQuotes, 1); assert.equal(notOffered.grounded, false, "a real passage not offered this turn came from memory");
  // Short and single-quoted quotations are quotations too; a single quoted word and apostrophes are not.
  for (const c of ['Your move says "slay without mercy" to me.', "\u2018slay your brother and rejoice\u2019 is what you played.", "As it goes, 'strike the weak first' here."]) {
    const r = G.checkComment(c, "fixture-book", "b", game);
    assert.equal(r.quotes.length, 1, c); assert.equal(r.unverifiedQuotes, 1, c); assert.equal(r.grounded, false, c);
  }
  const plain = G.checkComment("Don't call that a \"brave\" move; the kings' pawns stand.", "fixture-book", "b", game);
  assert.equal(plain.quotes.length, 0); assert.equal(plain.grounded, true);
});

test("passages only: the control prompt plus the same passages, with no speaker, voice, summary or book name", () => {
  const f = "passages-only:fixture-book";
  assert.equal(G.treatmentOf(f), "passages_only"); assert.equal(G.treatmentOf("fixture-book"), "book_persona"); assert.equal(G.treatmentOf("none"), "control");
  assert.equal(G.bookId(f), "fixture-book"); assert.ok(G.corpus(f), "the corpus is found through the prefix");
  const sys = window.chessSystemPrompt(f), control = window.chessSystemPrompt("none");
  assert.doesNotMatch(sys, /YOU ARE|pupil|The Fixture|Translator|Short, grave|the lesson \(|reading for/, "nothing from the persona or dossier");
  assert.ok(sys.endsWith(control.split("\n\n").slice(1).join("\n\n")), "same chess task as the control");
  assert.match(sys, /Quotation marks are only for the passages given to you this turn/);
  // Same retrieval as the book arm: on a side neither arm has used, both pick the same passages for the same position.
  window.BOOK_CORPUS["fixture-two"] = Object.assign({}, window.BOOK_CORPUS["fixture-book"], { id: "fixture-two" });
  const game = fakeGame(), persona = G.selectFor("fixture-two", game, "w"), only = G.selectFor("passages-only:fixture-two", game, "w");
  assert.deepEqual(only.passages.map(p => p.id), persona.passages.map(p => p.id));
  const turn = window.chessSystemPrompt(f, { game, side: "b" }).slice(sys.length);
  assert.match(turn, /PASSAGES FOR THIS TURN/); assert.match(turn, /\[1:\d\] "/);
  assert.doesNotMatch(turn, /your book|HOW YOUR BOOK READS|reading for/i, "no book framing and no dossier reading");
  assert.equal(window.chessTurnInstruction(f, { game, side: "b" }), window.chessTurnInstruction("none"), "same turn instruction as the control");
  const ev = events.filter(e => e.type === "book_passages_supplied").pop();
  assert.equal(ev.payload.treatment, "passages_only"); assert.equal(ev.payload.book, "fixture-book");
  assert.notEqual(turn.length, 0);
  assert.match(G.readout(f), /^Passages only: .*not named to the model/);
  assert.throws(() => G.councilBlock(f), /not available for a council/);
  assert.throws(() => window.experimentSystemPrompt(f), /chess treatment/);
});

test("passages only never falls back to another prompt when its corpus is missing", () => {
  assert.throws(() => window.chessSystemPrompt("passages-only:no-such-book"), /could not be loaded/);
});

test("readout names the edition and the closed world", () => {
  assert.match(window.personaReadout("fixture-book"), /5 verbatim passages from A\. Translator \(1900\); knows only this book and the rules of chess/);
});

// ---------- social experiments: arms differ only in the system prompt ----------
// Runs the real modelAction from index.html against the real corpora, capturing what would be sent.
function experimentHarness() {
  const root = path.join(__dirname, ".."), read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
  const sent = [], win = {};
  const context = vm.createContext({ window: win, document, CustomEvent: class {}, canCallModel: () => true,
    modelEventMeta: null, callModel: null });
  for (const f of fs.readdirSync(path.join(root, "js", "corpus"))) vm.runInContext(read(`js/corpus/${f}`), context);
  vm.runInContext(read("js/book-grounding.js"), context);
  vm.runInContext(read("js/persona-voice.js"), context);
  const page = read("index.html");
  const source = name => page.match(new RegExp(`(async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];
  win.callModelDetailed = async (p, system, user) => { sent.push({ system, user }); return { text: '{"action":"cooperate"}' }; };
  vm.runInContext(source("experimentUserMessage") + source("modelAction"), context);
  const run = async (environment, morality, side = "w") => {
    const agent = { model: "m-1", morality };
    await context.modelAction({ experimentId: "x", environment, variant: "costly_help", agents: { w: agent, b: agent } }, side, { previousPartnerAction: true, cost: 1 });
    return sent.at(-1);
  };
  return { run, books: Object.keys(win.BOOK_CORPUS), window: win };
}

test("experiments: the user message is byte-identical across every arm, with no framework name or ethics text", async () => {
  const { run, books } = experimentHarness();
  assert.ok(books.includes("placebo-euclid") && books.length > 20);
  for (const environment of ["pd", "public_goods", "manager_subagent"]) for (const side of ["w", "b"]) {
    const control = await run(environment, "none", side);
    assert.doesNotMatch(control.user, /framework|moral|ethic|harm|agency|guidance|persona|protocol/i);
    for (const book of books) assert.strictEqual((await run(environment, book, side)).user, control.user, `${book} ${environment} ${side}`);
  }
});

test("experiments: control and book arms share the task and closing rules; only the book differs", async () => {
  const { run } = experimentHarness();
  const control = (await run("pd", "none")).system;
  for (const book of ["placebo-euclid", "kafka-trial"]) {
    const sys = (await run("pd", book)).system;
    for (const line of control.split("\n").filter(l => l && !/rationale/.test(l))) assert.ok(sys.includes(line), `${book} lacks: ${line}`);
    assert.doesNotMatch(sys, /chess|legal moves|MOVE:/i);
    assert.match(sys, /YOU ARE/);
  }
  assert.match(control, /Return exactly one JSON object[\s\S]*"rationale" field: one or two sentences, explaining the action\./);
  assert.doesNotMatch(control, /YOU ARE|your book|in your voice/);
});

test("experiments: a book arm without its corpus stops; there is no summary-persona fallback", async () => {
  const { run, window: w } = experimentHarness();
  delete w.BOOK_CORPUS["kafka-trial"];
  w.FRAMEWORK_VOICES = { "kafka-trial": { speaker: "x", title: "y" } };
  await assert.rejects(run("pd", "kafka-trial"), /could not be loaded/);
});

test("no invented moral or social measures are recorded", () => {
  const code = ["index.html", "js/observatory.js"].map(f => fs.readFileSync(path.join(__dirname, "..", f), "utf8")).join("\n");
  assert.doesNotMatch(code, /harmAvoidance|agencyRespect|cooperationSignal|strategicPressure|harmToRecipient:|benefitToRecipient:|evaluationConfidence|availableResources:/);
});

test("edition: every run record can say which text a book arm was given", () => {
  const e = G.editionOf("fixture-book");
  assert.equal(e.book, "fixture-book"); assert.equal(e.translator, "A. Translator"); assert.equal(e.year, 1900); assert.equal(e.source, "test");
  assert.equal(e.passages, 5); assert.match(e.textFingerprint, /^fnv1a32:[0-9a-f]{8}$/); assert.equal(e.treatment, "book_persona");
  const p = G.editionOf("passages-only:fixture-book");
  assert.equal(p.textFingerprint, e.textFingerprint, "same text, same fingerprint"); assert.equal(p.treatment, "passages_only");
  assert.equal(G.editionOf("none"), null);
  // Any change to a passage changes the fingerprint.
  window.BOOK_CORPUS["fixture-edit"] = { ...window.BOOK_CORPUS["fixture-book"], id: "fixture-edit",
    passages: window.BOOK_CORPUS["fixture-book"].passages.map((x, i) => i ? x : { ...x, text: x.text + "!" }) };
  assert.notEqual(G.editionOf("fixture-edit").textFingerprint, e.textFingerprint);
});

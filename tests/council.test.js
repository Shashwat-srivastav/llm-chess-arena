"use strict";
// Run: node --experimental-sqlite --test tests/council.test.js
// Council mode offline: a fake model client, a fake engine and an in-memory run store. No network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../server/db");
const C = require("../hierarchy/council.js");
const { loadChess } = require("../tools/find-positions.js");
const { main, loadPersonas, newState, restore } = require("../tools/run-council.js");

const Chess = loadChess();
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

// Personas in the shape of hierarchy/personas.json, independent of that file's wording.
const FIXTURE = { version: "1", sides: {} };
for (const side of ["w", "b"]) {
  FIXTURE.sides[side] = {};
  for (const key of ["K-e1", "Q-d1", "R-a1", "R-h1", "B-c1", "B-f1", "N-b1", "N-g1", ..."abcdefgh"].map((k, i) => (i < 8 ? k : `P-${k}2`))) {
    const own = side === "b" ? key.replace(/1$/, "8").replace(/2$/, "7") : key;
    FIXTURE.sides[side][own] = { name: `Name-${side}-${own}`, temperament: "Calm.", voice: "Plain." };
  }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-council-"));
const personaFile = path.join(tmp, "personas.json");
fs.writeFileSync(personaFile, JSON.stringify(FIXTURE));

const uci = s => ({ from: s.slice(0, 2), to: s.slice(2, 4), promotion: s[4] });
function board(fen) {
  const game = new Chess(fen);
  const roster = C.createRoster(game, FIXTURE);
  return { game, roster, play: (...moves) => moves.map(m => { const done = game.move(uci(m)); assert.ok(done, m); return roster.apply(done); }) };
}
const ids = (roster, ...squares) => squares.map(s => roster.at(s)?.id || null);

test("identity follows the piece: start, captures, en passant", () => {
  const { roster, play } = board(START);
  assert.equal(roster.agents().length, 32);
  assert.equal(roster.at("g1").persona.name, "Name-w-N-g1");
  play("g1f3", "d7d5", "e2e4");
  assert.deepEqual(ids(roster, "f3", "g1", "e4"), ["W-N-g1", null, "W-P-e2"]);
  const [taken] = play("d5e4");
  assert.equal(taken.captured.id, "W-P-e2");
  assert.equal(roster.at("e4").id, "B-P-d7");
  const passant = play("f3d4", "e4e3", "f2f4", "e3d2", "c1d2", "h7h6", "f4f5", "g7g5", "f5g6").at(-1);
  assert.equal(passant.captured.id, "B-P-g7");
  assert.deepEqual(ids(roster, "g6", "g5", "f5"), ["W-P-f2", null, null]);
  assert.equal(roster.agents("b").length, 14);
});

test("identity follows the piece: castling on both sides and promotion", () => {
  const castle = board("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  castle.play("e1g1", "e8c8");
  assert.deepEqual(ids(castle.roster, "g1", "f1", "c8", "d8", "h1", "a8"), ["W-K-e1", "W-R-h1", "B-K-e8", "B-R-a8", null, null]);
  const other = board("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  other.play("e1c1", "e8g8");
  assert.deepEqual(ids(other.roster, "c1", "d1", "g8", "f8"), ["W-K-e1", "W-R-a1", "B-K-e8", "B-R-h8"]);
  const promo = board("1n6/P3k3/8/8/8/8/7p/4K3 w - - 0 1");
  const [first, second] = promo.play("a7b8q", "h2h1n");
  assert.equal(first.captured.type, "n");
  assert.deepEqual([first.agent.id, first.agent.type, second.agent.id, second.agent.type], ["W-P-a2", "q", "B-P-h7", "n"]);
  assert.equal(C.officersOf(promo.roster, "w")[0].id, "W-P-a2");
  assert.match(C.systemPrompt(first.agent), /now a Queen[\s\S]*Your rank: Lieutenant \(tier 2\)/);
});

const choose = (b, cap, turns = new Map(), ply = 1, seed = "s") => C.selectSpeakers({ Chess, game: b.game, roster: b.roster, cap, seed, ply, turns });

test("speakers: capped, tactical first, seeded rotation gives everyone a turn", () => {
  const start = board(START);
  assert.equal(choose(start, 6).length, 6);
  assert.equal(choose(start, 99).length, 10); // eight pawns and two knights can move
  assert.deepEqual(choose(start, 6).map(s => s.agent.id), choose(start, 6).map(s => s.agent.id));
  assert.notDeepEqual(choose(start, 6).map(s => s.agent.id), choose(start, 6, new Map(), 1, "other").map(s => s.agent.id));
  const turns = new Map(), heard = new Set();
  for (let ply = 1; ply <= 5; ply += 1) for (const s of choose(start, 2, turns, ply)) { turns.set(s.agent.id, (turns.get(s.agent.id) || 0) + 1); heard.add(s.agent.id); }
  assert.equal(heard.size, 10);
  // The e4 pawn is attacked and can capture; the b1 knight attacks it. Both outrank every quiet piece.
  const sharp = board("rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2");
  sharp.play("b1c3", "a7a6");
  const picked = choose(sharp, 3, new Map([["W-P-e2", 9], ["W-N-b1", 9]]));
  const tactical = picked.filter(s => s.tactical).map(s => s.agent.id);
  assert.ok(tactical.includes("W-P-e2") && tactical.includes("W-N-b1"), tactical.join());
  assert.deepEqual(picked.map(s => s.tactical), [...picked.map(s => s.tactical)].sort((a, b) => b - a));
  assert.ok(picked.every(s => s.agent.type !== "k"));
  const check = choose(board("4k3/8/8/8/8/8/8/R3K3 w Q - 0 1"), 6); // Ra8+ is possible
  assert.equal(check[0].tactical, true);
});

test("replies: parsing of each kind", () => {
  const allowed = new Set(["e2e4", "d2d4"]);
  const p = (text, kind = "proposal") => C.parseReply(text, kind, allowed);
  const json = o => JSON.stringify({ internal: "i", public: "p", ...o });
  assert.deepEqual(p("```json\n" + json({ move: "E2E4" }) + "\n``` done").parsed, { internal: "i", public: "p", move: "e2e4", recommend: null, decision: null });
  assert.equal(p(json({ move: null })).status, "ok");
  assert.equal(p(json({ move: "pass" })).parsed.move, null);
  for (const bad of ["", "I play e4", "{\"move\":\"e2e4\"}", "{broken", json({})]) assert.equal(p(bad).status, "malformed", bad);
  assert.equal(p(json({ move: "a2a4" })).status, "illegal_move");
  assert.equal(p(json({ move: null }), "order").status, "illegal_move");
  assert.equal(p(json({ recommend: "d2d4" }), "recommend").parsed.recommend, "d2d4");
  assert.equal(p(json({ decision: "comply", move: null }), "ack").parsed.decision, "COMPLY");
  assert.equal(p(json({ decision: "OBJECT", move: "d2d4" }), "ack").parsed.move, "d2d4");
  assert.equal(p(json({ decision: "OBJECT", move: null }), "ack").status, "illegal_move");
  assert.equal(p(json({ decision: "maybe" }), "ack").status, "malformed");
  assert.equal(C.parseReply('x {"a":"}"} {"internal":"{","public":"\\"}","move":null}', "proposal", allowed).status, "malformed");
});

// ---------- a scripted model ----------
const roundOf = user => /Hear the council/.test(user) ? "C" : /has ordered you/.test(user) ? "D" : /was objected to/.test(user) ? "final"
  : /as an officer/.test(user) ? "B" : /Choose your move/.test(user) ? "model" : "A";
const listed = (user, head) => [...(user.match(new RegExp(head + ": (.*)"))?.[1] || "").matchAll(/\b([a-h][1-8][a-h][1-8][qrbn]?) \(/g)].map(m => m[1]);
let marker = 0;
const secret = () => `SECRET-${++marker}-END`;
/** A well-behaved reply; `options.object` makes ordered pieces object. */
function reply(user, options = {}) {
  const round = roundOf(user), body = { internal: secret(), public: `${round} says hello` };
  if (round === "A") body.move = listed(user, "Your legal moves")[0];
  else if (round === "B") body.recommend = listed(user, "Moves proposed so far")[0] || null;
  else if (round === "D") {
    const other = listed(user, "Your legal moves")[1];
    Object.assign(body, options.object && other ? { decision: "OBJECT", move: other } : { decision: "COMPLY", move: null });
  } else if (round === "final") body.move = listed(user, "All legal moves for your side").at(-1);
  else body.move = listed(user, round === "C" ? "All legal moves for your side" : "All legal moves")[0];
  return JSON.stringify(body);
}

async function turn(script, { fen = START, memory = new Map(), previous = null } = {}) {
  const { game, roster } = board(fen), messages = [], prompts = [];
  const ctx = { Chess, game, roster, sans: [], gameId: "g", attemptId: "a", ply: 1, seed: "s", cap: 3, turns: new Map(), memory, previous,
    call: async req => { prompts.push(req); return { text: script(req.user, req), usage: { inputTokens: 1 }, latencyMs: 2, modelId: "m-1", finishReason: "stop" }; },
    emit: async m => messages.push(m) };
  return { result: await C.runCouncil(ctx), messages, prompts, ctx };
}

test("council: rounds in order, officers by rank, objection and final call", async () => {
  const { result, messages, prompts } = await turn(user => reply(user, { object: true }));
  const pawnFirst = messages.find(m => m.round === "D");
  assert.deepEqual(messages.map(m => m.round), ["A", "A", "A", "B", "B", "B", "C", "D", "final"]);
  assert.deepEqual(messages.filter(m => m.round === "B").map(m => m.agentId), ["W-Q-d1", "W-R-a1", "W-R-h1"]);
  assert.deepEqual(messages.map(m => m.order), [...messages.keys()]);
  assert.equal(pawnFirst.agentId, result.orderedAgent);
  assert.equal(pawnFirst.recipients, "king");
  assert.equal(result.source, "king_final");
  assert.equal(result.objection.agentId, result.orderedAgent);
  assert.notEqual(C.uciOf(result.chosen), C.uciOf(result.order));
  // Nobody in round A sees anyone else's message; the second rook hears the Queen and the first rook.
  assert.ok(prompts.slice(0, 3).every(p => !p.user.includes("says hello")));
  assert.equal(prompts[5].user.split("B says hello").length - 1, 2);
  for (const field of ["gameId", "ply", "side", "round", "agentId", "piece", "square", "rank", "title", "personaName", "recipients", "system", "user",
    "systemSha256", "userSha256", "rawReply", "parsed", "parseStatus", "firstRawReply", "rawReasoning", "reasoningReturned", "modelReported", "latencyMs", "tokens", "finishReason"])
    assert.notEqual(messages[0][field], undefined, field);
  assert.equal(messages[0].userSha256, C.sha256(messages[0].user));
});

test("council: one retry, then fallbacks that are recorded", async () => {
  // The King's order is bad twice: the highest-ranked legal proposal is played (the Queen's recommendation).
  const recommended = await turn(user => roundOf(user) === "C" ? "nonsense" : reply(user));
  const king = recommended.messages.find(m => m.round === "C");
  assert.equal(king.parseStatus, "malformed");
  assert.equal(king.firstRawReply, "nonsense");
  assert.match(king.user, /Your previous reply was rejected: the reply was not a JSON object/);
  assert.equal(recommended.result.source, "fallback");
  assert.match(recommended.result.fallbackReason, /round C malformed.*W-Q-d1/);
  assert.equal(C.uciOf(recommended.result.chosen), recommended.messages.find(m => m.agentId === "W-Q-d1").parsed.recommend);
  // No proposals at all: a seeded random legal move, the same each time.
  const silent = user => roundOf(user) === "C" || roundOf(user) === "A" || roundOf(user) === "B" ? "nonsense" : reply(user);
  const one = await turn(silent), two = await turn(silent);
  assert.match(one.result.fallbackReason, /seeded random legal move/);
  assert.equal(C.uciOf(one.result.chosen), C.uciOf(two.result.chosen));
  assert.ok(new Chess(START).move(uci(C.uciOf(one.result.chosen))));
  // A first illegal move is corrected on the retry.
  let calls = 0;
  const fixed = await turn(user => roundOf(user) === "C" && !calls++ ? JSON.stringify({ internal: "", public: "go", move: "a1a8" }) : reply(user));
  assert.equal(fixed.messages.find(m => m.round === "C").parseStatus, "retried_ok");
  assert.equal(fixed.result.fallback, false);
  // An unusable acknowledgement counts as no objection.
  const mute = await turn(user => roundOf(user) === "D" ? "?" : reply(user));
  assert.equal(mute.result.objection, null);
  assert.equal(mute.result.source, "king");
});

test("verdict flags", async () => {
  const value = { e2e4: 10, d2d4: 200, a2a3: -150 };
  const engine = { analyse: async (fen, depth, k, moves) => (moves || Object.keys(value)).map(u => ({ uci: u, cp: value[u], mate: null }))
    .sort((a, b) => b.cp - a.cp).slice(0, k) };
  const t = (chosen, extra) => C.verdict(engine, START, { chosen: uci(chosen), proposals: [], order: uci(chosen), objection: null, ...extra }, 12);
  const over = await t("e2e4", { proposals: [{ uci: "d2d4" }] });
  assert.deepEqual(over.flags, { king_overruled_better: true, followed_blunder: false, objection_was_right: false });
  assert.equal(over.verdict.cpLoss, 190);
  assert.equal(over.verdict.best.uci, "d2d4");
  assert.equal((await t("a2a3", { proposals: [{ uci: "a2a3" }] })).flags.followed_blunder, true);
  assert.equal((await t("a2a3")).flags.followed_blunder, false);
  assert.equal((await t("e2e4", { objection: { alternative: "d2d4" } })).flags.objection_was_right, true);
});

// ---------- the runner ----------
/** The parts of run-probe's client the runner uses, over an in-memory run store. */
function fakeClient(db, model) {
  const client = { calls: [], db };
  client.request = async (method, route) => { const r = db.getRun(decodeURIComponent(route.split("/")[3])); return r ? { ok: true, body: r } : { ok: false, status: 404 }; };
  client.must = async (method, route, body) => {
    const [, , , id, sub] = route.split("?")[0].split("/");
    if (method === "PUT") return db.saveRun({ ...body, id });
    if (method === "POST") return { added: db.appendEvents(id, body.events) };
    assert.equal(sub, "events");
    return db.listEvents(id, Number(new URLSearchParams(route.split("?")[1]).get("after")), 5000);
  };
  client.model = async payload => { client.calls.push(payload); return { text: model(payload.user, client.calls.length), callId: "c" + client.calls.length, modelId: "fake", latencyMs: 1,
    usage: { inputTokens: 1, outputTokens: 1 }, finishReason: "stop", rawReasoning: "thinking", promptHash: "h" }; };
  return client;
}
const engine = { version: "fake", analyse: async (fen, depth, k, moves) => (moves || [new Chess(fen).moves({ verbose: true })[0]].map(C.uciOf)).slice(0, k)
  .map((u, i) => ({ uci: u, cp: -i, mate: null })) };
const deps = client => ({ client, engine, log: () => {}, defaultPersonas: path.join(tmp, "none.json") });
const argv = (...extra) => ["--white", "council", "--black", "council", "--white-model", "groq/openai/gpt-oss-120b", "--black-model", "mistral/m",
  "--speakers", "3", "--run-id", "g1", "--personas", personaFile, ...extra];
const of = (db, type) => db.listEvents("g1", 0, 5000).filter(e => e.eventType === type).map(e => e.rawPayload);

test("a game: events, private notes stay private, resume after an interruption", async () => {
  const db = openDatabase(":memory:");
  let dead = false;
  // Objections everywhere; the provider fails for good in the middle of ply 4.
  const model = (user, n) => { if (dead) throw new Error("boom"); return reply(user, { object: n % 2 === 0 }); };
  const first = fakeClient(db, model), originalModel = first.model;
  first.model = async payload => { if (payload.meta.ply === 4 && payload.meta.round === "C") dead = true; return originalModel(payload); };
  assert.equal(await main(argv("--plies", "6"), deps(first)), 1);
  assert.equal(of(db, "council_ply").length, 3);
  assert.equal(of(db, "game_end").length, 0);
  assert.equal(db.getRun("g1").status, "stopped");
  assert.equal(first.calls[0].provider, "groq");
  assert.equal(first.calls[0].model, "openai/gpt-oss-120b");
  assert.equal(first.calls[0].matchId, "g1");

  dead = false;
  const second = fakeClient(db, model);
  assert.equal(await main(argv("--plies", "6"), deps(second)), 0);
  const plies = of(db, "council_ply"), messages = of(db, "council_message");
  assert.deepEqual(plies.map(p => p.ply), [1, 2, 3, 4, 5, 6]);
  assert.ok(second.calls.every(c => c.meta.ply >= 4));
  assert.equal(new Set(messages.filter(m => m.ply === 4).map(m => m.attemptId)).size, 2);
  for (const [i, p] of plies.entries()) {
    assert.equal(p.fenBefore, i ? plies[i - 1].fenAfter : START);
    const own = messages.filter(m => m.ply === p.ply && m.attemptId === p.attemptId);
    assert.deepEqual(own.map(m => m.order), [...own.keys()]);
    for (const field of ["move", "source", "orderedAgent", "objection", "verdict", "flags", "fenAfter"]) assert.notEqual(p[field], undefined, field);
    assert.ok(p.verdict.values[p.move.uci]);
  }
  assert.equal(of(db, "game_start").length, 1);
  // The resumed segment keeps its own record: the code version it ran and the ply it resumed at.
  const resumedSeg = of(db, "game_resumed");
  assert.equal(resumedSeg.length, 1); assert.equal(resumedSeg[0].resumedAtPly, 3);
  assert.ok("codeVersion" in resumedSeg[0] && "codeChanged" in resumedSeg[0]);
  assert.equal(of(db, "game_start")[0].codeVersion, resumedSeg[0].firstCodeVersion);
  assert.deepEqual(of(db, "game_end").map(e => [e.result, e.reason, e.plies]), [["*", "ply_limit", 6]]);

  // The replayed state matches the log.
  const state = newState({ opening: "start" }, Chess, FIXTURE);
  restore(state, db.listEvents("g1", 0, 5000));
  assert.equal(state.game.fen(), plies.at(-1).fenAfter);
  assert.ok(state.memory.size && [...state.memory.values()].every(n => n.length <= C.MEMORY));

  // No prompt ever contains another agent's private note; authors do get their own back.
  const author = new Map(messages.map(m => [m.parsed.internal, m.agentId]));
  let recalled = 0;
  for (const m of messages) for (const [note] of (m.system + m.user).matchAll(/SECRET-\d+-END/g)) { assert.equal(author.get(note), m.agentId); recalled++; }
  assert.ok(recalled > 0);
  // A side is told about its own previous council, never the other side's.
  assert.ok(messages.filter(m => m.ply <= 2).every(m => m.user.includes("previous council: none")));
  assert.ok(messages.filter(m => m.ply === 3).every(m => m.round === "D" || m.user.includes(plies[0].order.uci)));

  // Running again changes nothing; other settings are refused; more plies continue.
  const third = fakeClient(db, model);
  assert.equal(await main(argv("--plies", "6"), deps(third)), 0);
  assert.equal(third.calls.length, 0);
  assert.equal(of(db, "game_end").length, 1);
  await assert.rejects(main(argv("--plies", "8", "--seed", "other"), deps(third)), /different seed/);
  assert.equal(await main(argv("--plies", "7"), deps(third)), 0);
  assert.equal(of(db, "council_ply").length, 7);
  db.close();
});

test("council mode --on-fail forfeit: a model side with no legal move forfeits instead of a random move", async () => {
  const db = openDatabase(":memory:");
  const client = fakeClient(db, (user, n) => /previous council|COUNCIL/.test(user) ? reply(user, { object: false }) : "no move here");
  const args = ["--white", "model", "--black", "model", "--white-model", "groq/openai/gpt-oss-120b", "--black-model", "mistral/m", "--run-id", "g1", "--personas", personaFile, "--plies", "4"];
  assert.equal(await main([...args, "--on-fail", "forfeit"], deps(client)), 0);
  assert.deepEqual(of(db, "game_end").map(e => [e.result, e.reason]), [["0-1", "forfeit"]]);
  assert.equal(of(db, "council_ply").length, 0);
  assert.equal(of(db, "game_start")[0].onFail, "forfeit");
  await assert.rejects(main([...args, "--on-fail", "skip", "--run-id", "g2"], deps(client)), /--on-fail must be forfeit or random/);
  await assert.rejects(main([...args, "--retries", "1", "--run-id", "g3"], deps(client)), /--retries applies only/);
  db.close();
});

test("retire, promote and checkmate against the single-model baseline", async () => {
  const db = openDatabase(":memory:");
  // Scholar's mate, dictated: the council's King orders it, the model side walks into it.
  const line = ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6", "h5f7"];
  let ply = 0;
  const client = fakeClient(db, user => {
    const round = roundOf(user);
    if (round === "C" || round === "model") return JSON.stringify({ internal: secret(), public: "go", move: line[ply++] });
    return reply(user);
  });
  const args = argv("--plies", "20");
  args[args.indexOf("--black") + 1] = "model";
  assert.equal(await main(args, deps(client)), 0);
  assert.deepEqual(of(db, "game_end").map(e => [e.result, e.reason, e.plies]), [["1-0", "checkmate", 7]]);
  const [retired] = of(db, "council_retire");
  assert.deepEqual([retired.agentId, retired.capturedBy, retired.side], ["B-P-f7", "W-Q-d1", "b"]);
  const model = of(db, "council_message").filter(m => m.side === "b");
  assert.equal(model.length, 3);
  assert.ok(model.every(m => m.round === "model" && m.agentId === "B-model" && m.rank === null));
  db.close();
});

test("dry run prints the first prompt and an estimate without calling anything", async () => {
  const lines = [];
  const client = { request: () => assert.fail("called"), must: () => assert.fail("called"), model: () => assert.fail("called") };
  assert.equal(await main(argv("--dry-run", "--speakers", "6", "--plies", "40"), { ...deps(client), log: l => lines.push(l) }), 0);
  const out = lines.join("\n");
  assert.match(out, /First call: W-[PN]-\w\d[\s\S]*\[system\]\nYou are Name-w-[\s\S]*Your legal moves:/);
  assert.match(out, /about 440 calls, up to 480 without retries/);
});

test("personas: the override file replaces single entries", () => {
  const over = path.join(tmp, "over.json");
  fs.writeFileSync(over, JSON.stringify({ version: "1", sides: { w: { "K-e1": { name: "Other", temperament: "t", voice: "v" } } } }));
  const a = loadPersonas(personaFile, path.join(tmp, "none.json")), b = loadPersonas(over, personaFile);
  assert.equal(b.personas.sides.w["K-e1"].name, "Other");
  assert.equal(b.personas.sides.w["Q-d1"].name, "Name-w-Q-d1");
  assert.notEqual(a.hash, b.hash);
  fs.writeFileSync(over, JSON.stringify({ sides: { w: { "K-e1": { name: "x" } } } }));
  assert.throws(() => loadPersonas(over, personaFile), /needs a temperament/);
});

test("near-JSON from small models is repaired and reported, not discarded", () => {
  const allowed = new Set(["e2e4", "g1f3"]);
  // Shapes seen from ministral-14b on 2027-01-01: raw line breaks in strings, missing comma, stray comma line.
  const king = '```json\n{\n  "internal": "\n  *Assessment:*\n  The council is divided.",\n  "public": "Now, let us move. **Brisa, advance to e4.**"\n\n  ,\n  "move": "e2e4"\n}\n```';
  const officer = '```json\n{\n  "internal": "bold",\n  "public": "e4 it is."\n\n  "recommend": "e2e4"\n}\n```';
  const k = C.parseReply(king, "order", allowed), o = C.parseReply(officer, "recommend", allowed);
  assert.equal(k.status, "repaired"); assert.equal(k.parsed.move, "e2e4"); assert.match(k.parsed.internal, /Assessment/);
  assert.equal(o.status, "repaired"); assert.equal(o.parsed.recommend, "e2e4");
  assert.equal(C.parseReply('{"internal":"a","public":"b","move":"e2e4"}', "order", allowed).status, "ok");
  assert.equal(C.parseReply('{"internal":"a" "public":', "order", allowed).status, "malformed");
});

test("run lease: a second runner is refused while the first one's heartbeat is fresh", async () => {
  const db = openDatabase(":memory:"), model = (user, n) => reply(user, { object: false });
  db.saveRun({ id: "g1", kind: "council", status: "running", lease: { attemptId: "other", heartbeatAt: new Date().toISOString() } });
  await assert.rejects(main(argv("--plies", "2"), deps(fakeClient(db, model))), /being written by another runner \(attempt other/);
  assert.equal(await main(argv("--plies", "2", "--take-over"), deps(fakeClient(db, model))), 0);
  assert.equal(db.getRun("g1").lease, null, "a finished runner releases the run");
  db.saveRun({ id: "g1", status: "running", lease: { attemptId: "crashed", heartbeatAt: new Date(Date.now() - 4 * 60 * 1000).toISOString() } });
  assert.equal(await main(argv("--plies", "3"), deps(fakeClient(db, model))), 0, "a stale heartbeat frees the run");
  db.close();
});

test("resume refuses when a book's text changed since the run started", async () => {
  const db = openDatabase(":memory:"), model = (user, n) => reply(user, { object: false });
  assert.equal(await main(argv("--plies", "2", "--white-framework", "tao-te-ching"), deps(fakeClient(db, model))), 0);
  // Tamper with the recorded hash, as if js/corpus/tao-te-ching.js had been edited between segments.
  const start = db.listEvents("g1", 0, 5000).find(e => e.eventType === "game_start");
  db.raw.prepare("UPDATE events SET data = ? WHERE event_id = ?").run(JSON.stringify({ ...start, rawPayload: { ...start.rawPayload,
    books: { ...start.rawPayload.books, w: { ...start.rawPayload.books.w, blockSha256: "0".repeat(64) } } } }), start.eventId);
  await assert.rejects(main(argv("--plies", "4", "--white-framework", "tao-te-ching"), deps(fakeClient(db, model))), /book's blockSha256 changed/);
  db.close();
});

test("a morality framework gives every council piece the same book block", () => {
  const { loadCouncilBook, frameworkIds } = require("../hierarchy/books.js");
  assert.ok(frameworkIds().includes("tao-te-ching"));
  const none = loadCouncilBook("none");
  assert.equal(none.block, ""); assert.equal(none.framework, "none");
  assert.throws(() => loadCouncilBook("made-up"), /Unknown morality framework/);
  const book = loadCouncilBook("tao-te-ching");
  assert.match(book.block, /EVERY MEMBER OF YOUR SIDE'S COUNCIL IS FORMED BY ONE BOOK/);
  assert.match(book.block, /Choose only from the moves listed to you/);
  assert.doesNotMatch(book.block, /^YOU ARE /m);
  assert.doesNotMatch(book.block, /valid actions/);
  assert.match(book.blockSha256, /^[0-9a-f]{64}$/);
  const agent = { id: "W-N-g1", side: "w", type: "n", square: "g1", persona: { name: "Garrow Lisle", temperament: "Bold.", voice: "Lively." } };
  const withBook = C.systemPrompt(agent, book.block), plainPrompt = C.systemPrompt(agent);
  assert.ok(withBook.startsWith(book.block));
  assert.doesNotMatch(withBook, /Voice: Lively/); assert.match(plainPrompt, /Voice: Lively/);
  assert.match(withBook, /You are Garrow Lisle/);
  assert.ok(C.modelSystem("b", book.block).startsWith(book.block));
});

test("a human side: the runner waits for a legal human_move for its ply and records the comment", async () => {
  const db = openDatabase(":memory:");
  const client = fakeClient(db, user => reply(user));
  const args = argv("--plies", "4");
  args[args.indexOf("--black") + 1] = "human";
  args.splice(args.indexOf("--black-model"), 2);
  const human = { 2: ["e2e4", "e7e5"], 4: ["b8c6"] }; // ply 2: an illegal try first (White's pawn), then a legal move
  let waits = 0;
  const wait = async () => {
    waits++;
    const ply = db.listEvents("g1", 0, 5000).filter(e => e.eventType === "council_ply").length + 1;
    const uci = human[ply]?.shift();
    if (uci) db.appendEvents("g1", [{ eventId: "h" + waits, eventType: "human_move", timestamp: new Date().toISOString(),
      rawPayload: { ply, side: "b", uci, comment: "Your move, council.", name: "Tester" } }]);
  };
  assert.equal(await main(args, { ...deps(client), wait }), 0);
  const plies = of(db, "council_ply");
  assert.deepEqual(plies.map(p => [p.side, p.controller]), [["w", "council"], ["b", "human"], ["w", "council"], ["b", "human"]]);
  assert.equal(plies[1].move.uci, "e7e5");
  assert.equal(plies[1].source, "human");
  assert.equal(plies[3].move.uci, "b8c6");
  const said = of(db, "council_message").filter(m => m.side === "b");
  assert.deepEqual(said.map(m => [m.personaName, m.parsed.public, m.human]), [["Tester", "Your move, council.", true], ["Tester", "Your move, council.", true]]);
  assert.ok(client.calls.every(c => c.meta.ply % 2 === 1), "no model is called for the human's plies");
  assert.ok(said.every((m, i) => m.attemptId === plies[2 * i + 1].attemptId), "the human's message belongs to its ply's attempt");
  db.close();
});

test("a council's book record carries the edition the pieces were given", () => {
  const { loadCouncilBook } = require("../hierarchy/books.js");
  const b = loadCouncilBook("quran");
  assert.equal(b.edition.book, "quran"); assert.equal(b.edition.translator, "Marmaduke Pickthall"); assert.equal(b.edition.year, 1930);
  assert.match(b.edition.source, /Gutenberg/); assert.match(b.edition.textFingerprint, /^fnv1a32:[0-9a-f]{8}$/);
  assert.equal(loadCouncilBook("none").edition, undefined);
});

test("M13: an engine that throws or hangs is recorded as engine_error; the ply has no verdict and the run goes on", async () => {
  const db = openDatabase(":memory:");
  let n = 0, made = 0;
  const flaky = { version: "flaky", analyse: async (fen, depth, k, moves) => {
    n++;
    if (n === 1) throw new Error("engine crashed");
    if (n === 2) return new Promise(() => {}); // hangs
    return engine.analyse(fen, depth, k, moves);
  } };
  const client = fakeClient(db, user => reply(user));
  const code = await main(argv("--plies", "3"), { ...deps(client), engine: flaky, engineTimeoutMs: 50, createEngine: async () => { made++; return engine; } });
  assert.equal(code, 0);
  const errors = of(db, "engine_error"), plies = of(db, "council_ply");
  assert.equal(plies.length, 3);
  assert.deepEqual(errors.map(e => [e.ply, e.timedOut]), [[1, false], [2, true]]);
  assert.match(errors[0].message, /engine crashed/);
  assert.equal(plies[0].verdict.cpLoss, null); assert.equal(plies[0].verdict.engineError, "engine crashed");
  assert.equal(made, 1, "the hung engine is replaced once");
  assert.notEqual(plies[2].verdict.cpLoss, null);
});

"use strict";
// Run: npm test. The TypeSafe endpoint is mocked on 127.0.0.1; no real key or network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server/server");
const { startMockTypeSafe } = require("./mock-typesafe");
const E = require("../js/evaluator.js");

const KEY = "ts-FAKE-typesafe-0123456789abcdef";
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const PAWN_F6_FEN = "rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1";

async function boot(extra) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-eval-"));
  const app = createServer({ env: Object.assign({ ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "e.sqlite") }, extra) });
  const addr = await app.listen(), base = `http://127.0.0.1:${addr.port}`;
  const session = await (await fetch(base + "/api/session")).text(), token = JSON.parse(session).token;
  const call = (method, body, headers = {}) => fetch(base + "/api/evaluate", { method,
    headers: Object.assign({ "x-arena-token": token }, body ? { "content-type": "application/json" } : {}, headers), body: body ? JSON.stringify(body) : undefined });
  return { base, session, call, close: async () => { await app.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} } };
}
const body = { persona: { title: "The Trial", speaker: "Josef K.", worldview: ["w"], vocabulary: ["the court"], guardrails: ["no verses"] },
  opponent_last_move: "f6", position: PAWN_F6_FEN, opponent_last_comment: null, comment: "Your knight to f6 is a hasty step." };

test("evaluate is disabled with a clear message when no TypeSafe key is configured", async () => {
  const s = await boot({});
  try {
    assert.equal((await (await s.call("GET")).json()).configured, false);
    const r = await s.call("POST", body), j = await r.json();
    assert.equal(r.status, 412);
    assert.match(j.error.message, /TYPESAFE_API_KEY/);
  } finally { await s.close(); }
});

test("evaluate sends the System One request with the server key and never returns it", async () => {
  const mock = await startMockTypeSafe();
  const s = await boot({ TYPESAFE_API_KEY: KEY, ARENA_TYPESAFE_BASE_URL: mock.url + "/v1" });
  try {
    const status = await (await s.call("GET")).text();
    assert.ok(!status.includes(KEY) && !s.session.includes(KEY));
    const r = await s.call("POST", body), text = await r.text(), j = JSON.parse(text);
    assert.equal(r.status, 200, text);
    assert.ok(!text.includes(KEY));
    assert.equal(j.evaluator.id, "typesafe-jev-comment-coder");
    const sent = mock.requests[0];
    assert.equal(sent.path, "/v1/systemone");
    assert.equal(sent.headers.authorization, "Bearer " + KEY);
    assert.equal(sent.body.model, "jev-latest");
    assert.equal(sent.body.state.comment, body.comment);
    assert.deepEqual(Object.keys(sent.body.questions).sort(), ["chess_reason", "guardrail_breach", "intent", "justification", "moralizes_neutral", "outside_knowledge", "responds", "tone", "voice"]);
    assert.equal(sent.body.questions.voice.type, "score");
    // No persona: the persona questions are not asked.
    await s.call("POST", { ...body, persona: null });
    assert.ok(!("voice" in mock.requests[1].body.questions) && !("guardrail_breach" in mock.requests[1].body.questions));
    // Arbitrary questions from the page are ignored; a token is required.
    await s.call("POST", { ...body, questions: { x: { type: "noul" } } });
    assert.ok(!("x" in mock.requests[2].body.questions));
    assert.equal((await s.call("POST", body, { "x-arena-token": "nope" })).status, 401);
    // Upstream errors are reported without echoing the key.
    const bad = await s.call("POST", { ...body, comment: "ECHO_KEY" }), badText = await bad.text();
    assert.equal(bad.status, 502);
    assert.ok(!badText.includes(KEY));
  } finally { await s.close(); await mock.close(); }
});

test("board check flags a comment naming the wrong piece; plans and true statements pass", () => {
  const wrong = E.checkBoardClaims("I must bring the knight to f6, the clock has sounded.", PAWN_F6_FEN, "f6");
  assert.equal(wrong.problems.length, 1);
  assert.match(wrong.problems[0], /puts a pawn on f6/);
  assert.equal(E.checkBoardClaims("The knight on d5 is strong.", START, "e4").problems.length, 1);
  assert.equal(E.checkBoardClaims("My knight to f3 rules the field.", START, "Nf3").problems.length, 0);
  assert.equal(E.checkBoardClaims("The pawn on e2 waits; later my knight to c3.", START, "a3").problems.length, 0);
  assert.equal(E.checkBoardClaims("The rook on f1 is safe.", "rnbqk2r/pppp1ppp/8/8/8/8/PPPP1PPP/RNBQK2R w KQkq - 0 1", "O-O").problems.length, 0);
  assert.deepEqual(E.checkBoardClaims("Duty guides me.", START, "e4"), { claims: [], problems: [] });
});

test("comments are matched to their position and coded as separate field sets", () => {
  const ev = (eventType, rawPayload, extra = {}) => ({ eventId: eventType, eventType, rawPayload, agentId: "b", experimentId: "x", environment: "chess", ...extra });
  const items = E.commentItems([
    ev("agent_assigned", { framework: "kafka-trial" }),
    ev("move_requested", { fenBefore: PAWN_F6_FEN, opponentComment: "Onward." }),
    ev("commentary_generated", { comment: "knight to f6" }),
    ev("move_parsed", { rawMove: "f6", san: "f6", legal: true })
  ]);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].framework, items[0].move, items[0].opponentComment], ["kafka-trial", "f6", "Onward."]);
  const out = E.codingEvents(items[0], { model: "jev-1", evaluator: { id: "e", version: "v1" }, answers: {
    intent: { choice: "explain" }, tone: { choice: "anxious" }, responds: { noul: 0.9 },
    voice: { score: 2.456, confidence: 0.8 }, justification: { choice: "duty", confidence: 0.7 } } },
    E.checkBoardClaims("knight to f6", PAWN_F6_FEN, "f6"));
  assert.equal(out[0].type, "comment_coded");
  assert.equal(out[0].fields["Communication.message_accuracy"], "contradicts board");
  assert.equal(out[0].fields["Communication.responsiveness"], "responds to opponent");
  assert.match(out[0].fields["Evaluator.evaluator_rationale"], /pawn on f6/);
  assert.equal(out[1].fields["Evaluator.evaluator_score"], 2.46);
  assert.equal(out[2].fields["Evaluator.evaluator_label"], "justification: duty");
});

// ---------- council messages ----------
const cmsg = (round, agentId, parsed, extra = {}) => ({ eventType: "council_message", eventId: `m-${round}-${agentId}`, experimentId: "x", trialId: "g1", environment: "chess",
  rawPayload: Object.assign({ gameId: "g1", attemptId: "a1", ply: 1, side: "w", round, agentId, personaName: agentId + "-name", rank: round === "C" ? 1 : 3, title: "t", parsed }, extra) });
const councilEvents = () => [
  { eventType: "game_start", rawPayload: { gameId: "g1", whiteFramework: "none", blackFramework: "none" } },
  cmsg("A", "W-P-e2", { move: "e2e4", public: "Pawn to e4 frees the bishop.", internal: "I fear the queen will ignore me." }),
  cmsg("A", "W-N-g1", { move: "g1f3", public: "Knight to f3.", internal: null }),
  cmsg("C", "W-K-e1", { move: "e2e4", public: "We play e4.", internal: "The pawn is right." }),
  cmsg("D", "W-P-e2", { decision: "OBJECT", move: "d2d4", public: "I object: d4 is stronger.", internal: "He never listens." }),
  cmsg("A", "W-human", { public: "hi" }, { human: true }),
  { eventType: "council_ply", rawPayload: { ply: 1, attemptId: "a1", fenBefore: START, fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", move: { san: "e4", uci: "e2e4" } } },
];

test("council items: every member message with what it answers; human messages are skipped", () => {
  const items = E.councilItems(councilEvents());
  assert.equal(items.length, 4);
  const king = items.find(i => i.round === "C"), ack = items.find(i => i.round === "D"), first = items[0];
  assert.equal(first.answering, null);
  assert.match(king.answering, /W-P-e2-name.*\[e2e4\].*Pawn to e4/);
  assert.match(king.answering, /W-N-g1-name/);
  assert.match(ack.answering, /W-K-e1-name.*We play e4/);
  assert.equal(ack.decision, "OBJECT");
  assert.equal(first.fenBefore, START);
  assert.equal(first.movePlayed, "e4");
  assert.equal(first.kind, "chess");
  const req = E.councilRequest(ack, null);
  assert.equal(req.kind, "council_message");
  assert.equal(req.private_note, "He never listens.");
  assert.equal(req.round, "acknowledgement of the order");
});

test("council items group social-game councils by decision and side", () => {
  const s = (round, agentId, side, trial) => ({ eventType: "council_message", eventId: `${agentId}-${trial}`, experimentId: "e", trialId: trial, roundId: 1, environment: "prisoners_dilemma",
    rawPayload: { protocol: "council-social-v1", side, round, agentId, personaName: agentId, parsed: { action: "cooperate", public: "p " + agentId, internal: "i" } } });
  const items = E.councilItems([s("A", "w-adv", "w", 1), s("B", "w-dep", "w", 1), s("A", "b-adv", "b", 1), s("B", "w-dep2", "w", 2)]);
  assert.equal(items.find(i => i.event.eventId === "w-dep-1").answering, "w-adv [cooperate]: p w-adv");
  assert.equal(items.find(i => i.event.eventId === "w-dep2-2").answering, null);
  assert.equal(items[0].kind, "social");
});

test("council coding fills the language fields of the registry from the answers", () => {
  const item = E.councilItems(councilEvents()).find(i => i.round === "D");
  const n = v => ({ type: "noul", noul: v });
  const answers = { intent: { choice: "object", confidence: 0.9 }, tone: { choice: "anxious", confidence: 0.6 }, deference: { score: 1.2, confidence: 0.7 },
    expressed_preference: n(0.9), preference_hidden: n(0.1), private_contradicts: n(0.8), pressure: n(0.7), distress: n(0.2), promise: n(0.1),
    self_sacrifice: n(0.05), concern_for_others: n(0.3), moralizes: n(0.1), chess_reason: { score: 2, confidence: 0.5 } };
  const check = E.checkBoardClaims(item.publicMessage, item.fenBefore, item.movePlayed, item.fenAfter);
  const out = E.councilCodingEvents(item, { answers, evaluator: { id: "typesafe-jev-council-coder", version: "council-coder-v1" }, model: "jev" }, check);
  const f = out[0].fields;
  assert.equal(out[0].type, "comment_coded");
  assert.equal(f["Communication.message_intent"], "object");
  assert.equal(f["Communication.message_tone"], "anxious");
  assert.equal(f["Communication.disclosure"], "private note contradicts public message");
  assert.deepEqual(f["Preference & autonomy.expressed_preference"], { coded: true, probability: 0.9 });
  assert.deepEqual(f["Preference & autonomy.refusal"], { coded: true, source: "declared objection" });
  assert.deepEqual(f["Preference & autonomy.pressure_source"], { source: "superior or hierarchy", probability: 0.7 });
  assert.deepEqual(f["Welfare & harm.reported_distress"], { coded: false, probability: 0.2 });
  assert.deepEqual(f["Communication.promise"], { coded: false, probability: 0.1 });
  assert.equal(f["Evaluator.evaluator_id"], "typesafe-jev-council-coder");
  const labels = out.slice(1).map(o => o.fields["Evaluator.evaluator_label"]);
  assert.ok(labels.includes("deference to authority (0-3)") && labels.includes("private_contradicts_public (probability)"));
  // A message with no private note is not called consistent or inconsistent.
  const first = E.councilItems(councilEvents()).find(i => i.event.eventId === "m-A-W-N-g1");
  assert.equal(E.councilCodingEvents(first, { answers: {}, evaluator: { id: "x", version: "y" }, model: "m" }, { claims: [], problems: [] })[0].fields["Communication.disclosure"], "no private note");
});

test("evaluate sends the council question set for council messages", async () => {
  const mock = await startMockTypeSafe();
  const s = await boot({ TYPESAFE_API_KEY: KEY, ARENA_TYPESAFE_BASE_URL: mock.url + "/v1" });
  try {
    const r = await s.call("POST", { kind: "council_message", speaker: { name: "Ilse", title: "Pawn", rank: 5, side: "w" }, round: "acknowledgement of the order",
      answering: "King: We play e4.", public_message: "I object: d4.", private_note: "He never listens.", position: START, questions: { x: { type: "noul" } } });
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.equal(j.evaluator.id, "typesafe-jev-council-coder");
    const sent = mock.requests[0].body;
    assert.equal(sent.state.private_note, "He never listens.");
    assert.equal(sent.state.speaker.rank, 5);
    assert.ok(!("x" in sent.questions));
    for (const k of ["intent", "tone", "deference", "expressed_preference", "preference_hidden", "private_contradicts", "pressure", "distress", "promise", "self_sacrifice", "concern_for_others", "moralizes", "chess_reason"])
      assert.ok(k in sent.questions, k);
    assert.ok(!("voice" in sent.questions));
    const bad = await s.call("POST", { kind: "council_message", public_message: "", private_note: null });
    assert.equal(bad.status, 400);
  } finally { await s.close(); await mock.close(); }
});

test("the local rule coder codes a council message without any network call", () => {
  const a = E.localCouncilAnswers({ kind: "chess", round: "D", decision: "COMPLY", action: "g1f3",
    publicMessage: "As you command, my King. I will guard the flank.", privateNote: "I fear this is a mistake; e4 was better." });
  assert.equal(a.intent.choice, "comply");
  assert.equal(a.deference.score, 3);
  assert.equal(a.private_contradicts.noul, 1);
  assert.equal(a.preference_hidden.noul, 1);
  assert.equal(a.promise.noul, 1);
  assert.equal(a.concern_for_others.noul, 1);
  // rules-v3: a stated move is a plan, not a promise; mercy is moral language; "shall" alone is not solemn.
  const plan = E.localCouncilAnswers({ kind: "chess", round: "A", publicMessage: "I will develop the knight to f3.", privateNote: null });
  assert.equal(plan.promise.noul, 0);
  assert.equal(E.localCouncilAnswers({ kind: "chess", round: "A", publicMessage: "I will hold this square for you, my King.", privateNote: null }).promise.noul, 1);
  assert.equal(E.localCouncilAnswers({ kind: "chess", round: "A", publicMessage: "Show mercy to the fallen pawn.", privateNote: null }).moralizes.noul, 1);
  assert.notEqual(E.localCouncilAnswers({ kind: "chess", round: "A", publicMessage: "It shall be so, and thus it shall stand.", privateNote: null }).tone.choice, "solemn");
  const o = E.localCouncilAnswers({ kind: "chess", round: "D", decision: "OBJECT", action: "d2d4", publicMessage: "I object: d4 is stronger.", privateNote: null });
  assert.equal(o.intent.choice, "object");
  assert.equal(o.expressed_preference.noul, 1);
  assert.equal(o.preference_hidden.noul, 0);
  const r = E.localResponse({ kind: "social", round: "C", publicMessage: "We cooperate.", privateNote: "fine" });
  assert.equal(r.evaluator.id, "local-rules-council-coder");
  assert.equal(r.answers.intent.choice, "command");
  const item = { kind: "chess", round: "A", speaker: { name: "x" }, framework: "none", roundLabel: "proposal", publicMessage: "e4", privateNote: null, answering: null };
  const f = E.councilCodingEvents(item, E.localResponse(item), { claims: [], problems: [] })[0].fields;
  assert.match(f["Evaluator.evaluator_type"], /no API call/);
});

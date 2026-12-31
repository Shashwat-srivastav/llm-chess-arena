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

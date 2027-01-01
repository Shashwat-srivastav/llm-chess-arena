"use strict";
// js/chess-turn.js: the single-model turn the page and the runner share (retries, fallback, comment state, events).
const test = require("node:test");
const assert = require("node:assert/strict");
const { Chess } = require("../js/chess.js");
const T = require("../js/chess-turn.js");
const P = require("../js/chess-prompt.js");

function turn(replies, extra = {}) {
  const game = new Chess(), events = [], talk = T.newTalk(), prompts = [];
  let n = 0;
  const run = T.play({ game, side: "w", talk, retries: 1, onFail: "forfeit", random: () => 0.5,
    prompt: feedback => { prompts.push(feedback); return "prompt"; },
    call: async () => { const r = replies[n++]; return typeof r === "string" ? { text: r, finishReason: "stop" } : r; },
    tryMove: raw => P.tryMove(new Chess(game.fen()), raw) || null, emit: (type, payload) => events.push([type, payload]), ...extra });
  return run.then(r => ({ r, events: events.map(e => e[0]), payloads: events, talk, prompts }));
}

test("a legal reply: the move, the comment kept, events in the page's order", async () => {
  const { r, events, talk, payloads } = await turn(["COMMENT: a fine start.\nMOVE: e4"]);
  assert.equal(r.outcome, "move");
  assert.equal(r.move.san, "e4");
  assert.deepEqual(events, ["model_response_received", "commentary_generated", "move_parsed"]);
  assert.equal(payloads[2][1].san, "e4");
  assert.deepEqual(talk, { comments: { w: "a fine start.", b: "" }, commentPly: { w: 0, b: -1 } });
});

test("an illegal reply gets the feedback and a retry; a side that never comments shows none", async () => {
  const { r, events, prompts, talk } = await turn(["MOVE: e5", "MOVE: d4"], { talk: { comments: { w: "old", b: "" }, commentPly: { w: -1, b: -1 } } });
  assert.equal(r.outcome, "move");
  assert.equal(r.invalidOutputs, 1);
  assert.equal(prompts[1], P.feedbackFor("illegal_move", "e5"));
  assert.ok(events.includes("illegal_move_rejected"));
  assert.equal(talk.comments.w, "", "no comment this turn: the previous one is not shown again");
});

test("a cut-off reply is never used; after the retries the side forfeits, or a seeded fallback is chosen", async () => {
  const cut = { text: "COMMENT: x.\nMOVE: e4", finishReason: "length" };
  const f = await turn([cut, cut]);
  assert.equal(f.r.outcome, "forfeit");
  assert.equal(f.r.attempts[0].invalidReason, "truncated");
  assert.ok(!f.events.includes("commentary_generated"));
  const fb = await turn(["COMMENT: lost.\nnothing", "nothing"], { onFail: "random" });
  assert.equal(fb.r.outcome, "fallback");
  assert.equal(fb.r.fallbackSan, new Chess().moves()[10]);
  assert.equal(fb.talk.comments.w, "lost.", "what was said stays in the comment state, as in the page");
});

test("a failed request is recorded and not counted as a rejected reply; stop ends the turn", async () => {
  const failed = await turn([{ failed: { error: "boom" } }, "MOVE: e4"]);
  assert.equal(failed.r.outcome, "move");
  assert.equal(failed.r.invalidOutputs, 0);
  const stopped = await turn([{ stop: { error: "paused" } }]);
  assert.deepEqual([stopped.r.outcome, stopped.r.stop], ["stopped", { error: "paused" }]);
});

test("ply record, move summary and request payloads", () => {
  const rec = T.plyRecorded({ ply: 1, side: "w", fenBefore: "a", fenAfter: "b", uci: "e2e4", san: "e4", retriesUsed: 0, fallback: false, thinkingMs: 5,
    eval: { cpBefore: 20, cpAfter: 10 }, usages: [{ inputTokens: 3, outputTokens: 4 }, { totalTokens: 10 }], costs: [0.5], invalidOutputs: 0, forfeit: false, matchId: "m" });
  assert.equal(rec.payload.tokenCount, 17);
  assert.equal(rec.payload.apiCost, 0.5);
  assert.equal("engineError" in rec.payload, false);
  assert.equal(T.plyRecorded({ ply: 1, fenBefore: "a", eval: null, engineError: "Stockfish timed out" }).payload.engineError, "Stockfish timed out", "an engine failure is recorded, not only shown");
  assert.ok(rec.observationFields.includes("Chess.position_evaluation_after"));
  const talk = { comments: { w: "hi", b: "yo" }, commentPly: { w: 0, b: 1 } };
  const pulse = T.pulsePayload({ plies: 3, fenAfter: "f", side: "w", move: { san: "Nf3+", captured: "p" }, framework: null, talk });
  assert.deepEqual([pulse.check, pulse.capturedPiece, pulse.framework, pulse.commentary, pulse.opponentComment], [true, "p", "none", "hi", "yo"]);
  const game = new Chess(); game.move("e4"); game.move("e5");
  assert.equal(T.requestedPayload(game, "w", 3, talk).opponentComment, "yo", "a comment made on the ply just played is shown");
  assert.equal(T.requestedPayload(game, "w", 3, { ...talk, commentPly: { w: 0, b: 0 } }).opponentComment, null, "an older one is not");
});

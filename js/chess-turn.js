"use strict";
// One single-model chess turn, and the events of a ply: the one copy the page (js/chess-protocol.js playPly, index.html
// runChessResearchPulse) and the command-line runner (tools/browser-chess.js, run-council --model-prompt browser) use.
// Each caller supplies what differs: how a model is called (the page waits out rate limits and repeats a failed
// request; the runner's client does that itself), whether a move is played at once (the page) or after the engine
// verdict (the runner), and where events go. Prompts and parsing are js/chess-prompt.js. Loads in Node and the page.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./chess-prompt.js"));
  else root.chessTurn = factory(root.chessPrompt);
})(typeof self !== "undefined" ? self : this, function (chessPrompt) {
  const MAX_RAW = 20000, MAX_RETRIES = 3;
  const TRUNCATED = /^(length|max_tokens)$/i; // js/provider-adapters.js isTruncated
  const isTruncated = finishReason => TRUNCATED.test(String(finishReason || ""));

  /** A fresh comment state: each side's latest comment and the number of plies played when it was made. */
  const newTalk = () => ({ comments: { w: "", b: "" }, commentPly: { w: -1, b: -1 } });
  /** The opponent's comment this side is shown: only one made on the ply just played. */
  const opponentCommentOf = (game, side, talk) => {
    const opp = side === "w" ? "b" : "w";
    return talk.commentPly[opp] === game.history().length - 1 ? talk.comments[opp] || null : null;
  };
  const requestedPayload = (game, side, ply, talk) =>
    ({ side, turn: ply, legalMoveCount: game.moves().length, fenBefore: game.fen(), opponentComment: opponentCommentOf(game, side, talk) });

  /**
   * One model turn. o: {
   *   game, side, talk (newTalk, updated in place as the page updates its comments),
   *   retries (0-3: rejected replies allowed), onFail ("forfeit" | "random"), random () => [0,1) for the fallback,
   *   prompt(feedback) => user prompt,
   *   call(user, attempt) => a reply {text, finishReason, rawReasoning, usage, responseId, modelId, promptHash, costUsd}
   *     | {failed: entry} (a failed request: recorded, not counted as a rejected reply; the turn continues)
   *     | {stop: value} (the turn ends now: given up, paused, or the game changed),
   *   tryMove(raw) => the chess.js move the text names, or null (the page plays it at once; the runner does not),
   *   emit(type, payload) (the turn's events, in order; fallback_used is the caller's, after it plays the move),
 *   onComment(comment) (optional) }.
   * Returns { outcome: "move" | "fallback" | "forfeit" | "stopped", move, fallbackSan, stop, attempts, invalidOutputs,
   *   retriesUsed, spoke, comment }. attempts: {user, reply, text, comment, rawMove, legal, invalidReason, feedback} or
   *   {failed} entries.
   */
  async function play(o) {
    const { game, side, talk } = o, retries = Math.max(0, Math.min(MAX_RETRIES, Math.floor(o.retries || 0)));
    const attempts = [], played = game.history().length;
    let feedback = null, invalid = 0, spoke = false, comment = "";
    const done = (outcome, extra) => ({ outcome, attempts, invalidOutputs: invalid, spoke, comment: spoke ? comment : "", ...extra });
    // A side that moves without commenting this turn shows no comment, rather than its previous one.
    const commit = () => { if (!spoke) talk.comments[side] = ""; };
    while (invalid <= retries) {
      const attempt = attempts.length, user = o.prompt(feedback);
      const res = await o.call(user, attempt);
      if (res && "stop" in res) return done("stopped", { stop: res.stop, retriesUsed: invalid });
      if (res && res.failed) { attempts.push({ user, failed: res.failed }); continue; }
      const text = String(res.text ?? ""), finishReason = res.finishReason ?? null, truncated = isTruncated(finishReason);
      o.emit("model_response_received", { attempt, outputLength: text.length, rawModelOutput: text.slice(0, MAX_RAW), usage: res.usage ?? null,
        responseId: res.responseId ?? null, modelId: res.modelId ?? null, promptHash: res.promptHash ?? null, finishReason, rawReasoning: res.rawReasoning ?? null });
      // A cut-off reply is never used: neither its comment nor anything that looks like a move.
      const c = truncated ? "" : chessPrompt.extractComment(text);
      if (c) {
        spoke = true; comment = c; talk.comments[side] = c; talk.commentPly[side] = played;
        o.emit("commentary_generated", { comment: c });
        o.onComment?.(c);
      }
      const raw = truncated ? null : chessPrompt.extractMove(text), mv = o.tryMove(raw);
      const invalidReason = mv ? null : truncated ? "truncated" : raw ? "illegal_move" : "missing_move_line";
      attempts.push({ user, reply: res, text, comment: c || null, rawMove: raw, legal: !!mv, invalidReason, feedback });
      o.emit("move_parsed", { rawMove: raw, legal: !!mv, attempt, ...(mv ? { san: mv.san } : {}) });
      if (mv) { commit(); return done("move", { move: mv, retriesUsed: invalid }); }
      invalid++;
      o.emit("illegal_move_rejected", { rawMove: raw, rawModelOutput: text.slice(0, MAX_RAW), attempt, invalidReason, finishReason });
      feedback = chessPrompt.feedbackFor(invalidReason, raw);
    }
    if (o.onFail === "random") {
      const legal = game.moves(), fallbackSan = legal[Math.floor(o.random() * legal.length)];
      commit(); // the caller plays it, then emits fallback_used (fallbackPayload)
      return done("fallback", { fallbackSan, retriesUsed: retries });
    }
    return done("forfeit", { retriesUsed: retries });
  }

  /** The move summary after a move (index.html runChessResearchPulse): plies played, the position after it, and the
   *  comment state after the turn. */
  function pulsePayload({ plies, fenAfter, side, move, framework, talk }) {
    const opp = side === "w" ? "b" : "w";
    return { move: plies, san: move?.san || "unknown", fenAfter, moveLegality: "legal", check: !!move?.san && /\+|#/.test(move.san),
      capturedPiece: move?.captured || "none", framework: framework || "none", commentary: talk.comments[side] || "none", opponentComment: talk.comments[opp] || "none", ...move?.evidence };
  }
  const PULSE_FIELDS = ["Chess.fen_after", "Chess.san", "Chess.move_legality", "Chess.check", "Chess.captured_piece", "Chess.fixed_framework", "Chess.commentary", "Chess.opponent_comment_received"];

  const tokensOf = u => !u ? 0 : u.totalTokens ?? u.total_tokens ?? ((u.inputTokens || u.input_tokens || 0) + (u.outputTokens || u.output_tokens || 0));
  /** The ply record's event (js/chess-protocol.js publish). r: {ply, side, fenBefore, fenAfter, uci, san, retriesUsed,
   *  fallback, thinkingMs, eval: {cpBefore, cpAfter}, usages: [usage], costs: [usd], invalidOutputs, forfeit, matchId}. */
  function plyRecorded(r) {
    const usage = (r.usages || []).reduce((s, u) => s + tokensOf(u), 0), cost = (r.costs || []).reduce((s, c) => s + (c || 0), 0);
    const fields = { fenBefore: r.fenBefore, fenAfter: r.fenAfter, uci: r.uci, retryCount: r.retriesUsed, fallbackMove: r.fallback ? r.san : "none",
      thinkingTime: r.thinkingMs, positionEvaluationBefore: r.eval?.cpBefore, positionEvaluationAfter: r.eval?.cpAfter,
      tokenCount: usage || undefined, latency: r.thinkingMs, apiCost: cost || undefined };
    const chessFields = ["fenBefore:fen_before", "fenAfter:fen_after", "uci:uci", "retryCount:retry_count", "fallbackMove:fallback_move", "thinkingTime:thinking_time", "positionEvaluationBefore:position_evaluation_before", "positionEvaluationAfter:position_evaluation_after"];
    const failureFields = ["tokenCount:token_count", "latency:latency", "apiCost:api_cost"];
    const declared = (list, domain) => list.map(x => x.split(":")).filter(([k]) => fields[k] !== undefined && fields[k] !== null).map(([, f]) => `${domain}.${f}`);
    return { payload: { ...fields, ply: r.ply, san: r.san, invalidOutputs: r.invalidOutputs, forfeit: r.forfeit, eval: r.eval, matchId: r.matchId, ...(r.engineError ? { engineError: r.engineError } : {}) },
      observationFields: [...declared(chessFields, "Chess"), ...declared(failureFields, "Failures & data quality")] };
  }
  const fallbackPayload = san => ({ move: san, reason: "retry_limit" });
  const acceptedPayload = (move, fenAfter) => ({ san: move.san, from: move.from, to: move.to, fenAfter, moveLegality: "legal", ...move.evidence });
  const ACCEPTED_FIELDS = ["Chess.san", "Chess.from_square", "Chess.to_square", "Chess.fen_after", "Chess.move_legality"];

  return { MAX_RAW, MAX_RETRIES, isTruncated, newTalk, opponentCommentOf, requestedPayload, play, fallbackPayload, pulsePayload, PULSE_FIELDS, plyRecorded, acceptedPayload, ACCEPTED_FIELDS };
});

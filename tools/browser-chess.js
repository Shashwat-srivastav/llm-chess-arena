"use strict";
// The browser game's single-model chess turn, run in Node for tools/run-council.js --model-prompt browser.
// It does not copy the browser's prompts: it runs the page's own code (index.html's prompting section, tryMove and
// js/chess-protocol.js recentHistory; js/book-grounding.js, js/persona-voice.js and the book's corpus) in a sandbox,
// so a runner game gets exactly the system prompt, user prompt, turn instruction, passages and parsing of a browser game:
// each side sees the opponent's last move and the opponent's comment on its own last move, and comments on the
// opponent's move (COMMENT: line) before its MOVE: line.
// One difference, recorded in every game: book passages are chosen in the browser's "replay" mode (a function of the
// seed and the game's moves), so a resumed game gets the same passages; the browser's default "session" mode depends
// on what the page served before.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { seededRandom } = require("../social/engine.js");

const ROOT = path.join(__dirname, "..");
const BROWSER_PROTOCOL = "browser-chess-v1";
// index.html defaults: "Retries per move" 1, "Recent plies in prompt" 10, on failure "It forfeits the game".
const DEFAULTS = { retries: 1, historyPlies: 10, onFail: "forfeit" };
const MAX_RETRIES = 3; // js/chess-protocol.js
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const sha256 = t => crypto.createHash("sha256").update(String(t)).digest("hex");

/** The source text of index.html's prompting section and tryMove, and chess-protocol.js recentHistory. */
function pageSources() {
  const html = read("index.html");
  const from = html.indexOf("// ---------- prompting ----------"), to = html.indexOf("function runChessResearchPulse", from);
  const tm = html.indexOf("function tryMove(str)"), tmEnd = html.indexOf("\n}\n", tm);
  const proto = read("js/chess-protocol.js");
  const rh = proto.indexOf("  function recentHistory("), rhEnd = proto.indexOf("\n  }\n", rh);
  if (from < 0 || to < 0 || tm < 0 || tmEnd < 0 || rh < 0 || rhEnd < 0) throw new Error("The browser's chess prompt code was not found in index.html or js/chess-protocol.js");
  return { prompting: html.slice(from, to), tryMove: html.slice(tm, tmEnd + 2), recentHistory: proto.slice(rh, rhEnd + 4) };
}

// The retry feedback lines of js/chess-protocol.js playPly (tests check that they still match that file).
const FEEDBACK = {
  truncated: "it was cut off at the output limit before it finished. Answer in at most two short sentences and end with the MOVE: line.",
  illegal: raw => `"${raw}" is not a legal move here.`,
  missing: "it had no MOVE: line. End with exactly one line in the form MOVE: <move>."
};

/** One side's browser page: framework "none", a book id, neutral, length-matched:<book>, placebo-euclid or passages-only:<book>. */
function loadBrowserChess(framework, { Chess, seed = "", historyPlies = DEFAULTS.historyPlies } = {}) {
  framework = framework || "none";
  const window = { BOOK_CORPUS: {}, FRAMEWORK_VOICES: {}, plyRecords: [], emitEvent() {}, seededRandom, BOOK_SELECTION: { mode: "replay", seed: String(seed) } };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}), getElementById: () => null };
  const sandbox = { window, document, Chess, CustomEvent: class {}, console };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const run = (code, name) => vm.runInContext(code, ctx, { filename: name });
  const bookOf = f => f === "none" || f === "neutral" ? null : f.replace(/^(length-matched|passages-only):/, "");
  const book = bookOf(framework);
  if (book) {
    if (!/^[a-z0-9-]+$/.test(book) || !fs.existsSync(path.join(ROOT, "js", "corpus", book + ".js"))) throw new Error(`Unknown framework "${framework}"`);
    run(read(`js/corpus/${book}.js`), `js/corpus/${book}.js`);
    if (fs.existsSync(path.join(ROOT, "js", "personas", book + ".js"))) run(read(`js/personas/${book}.js`), `js/personas/${book}.js`);
  }
  run(read("js/filler-text.js"), "js/filler-text.js");
  run(read("js/persona-voice.js"), "js/persona-voice.js");
  run(read("js/book-grounding.js"), "js/book-grounding.js");
  const src = pageSources();
  // recentHistory reads the page's "Recent plies" box; here it is the setting.
  const page = run(`var game = null, players = { w: {}, b: {} }, comments = { w: "", b: "" }, commentPly = { w: -1, b: -1 };
const historyWindow = () => ${Number(historyPlies)};
${src.recentHistory}
window.chessProtocol = { recentHistory };
${src.prompting}
${src.tryMove}
({ SYSTEM, buildPrompt, extractMove, extractComment, tryMove, set(g, p, c, cp) { game = g; players = p; comments = c; commentPly = cp; } });`, "index.html (prompting)");
  const g = window.bookGrounding;
  // Every control and book arm needs its text; as in the browser, a game does not start without it.
  const system = window.chessSystemPrompt(framework);
  if (!system) throw new Error(`The book text for "${framework}" could not be loaded`);
  const players = { w: { morality: framework }, b: { morality: framework } };
  return {
    framework, protocol: BROWSER_PROTOCOL, system, systemSha256: sha256(system), selection: { mode: "replay", seed: String(seed) },
    edition: g.editionOf ? g.editionOf(framework, "chess") || null : null, groundingVersion: g.GROUNDING_VERSION,
    /** The user prompt for `side` to move in `game`, given the comments so far ({w, b} and the ply each was made at). */
    user(game, side, talk, feedback = null) {
      page.set(game, players, { ...talk.comments }, { ...talk.commentPly });
      return page.buildPrompt(side, feedback);
    },
    /** The passages offered this turn (the same selection buildPrompt used), or null. */
    passages(game, side) {
      const sel = framework === "none" || !g.selectFor ? null : g.selectFor(framework, game, side);
      return sel ? { situations: sel.situations, refs: sel.passages.map(p => p.ref), reading: sel.reading ? sel.reading.situation : null } : null;
    },
    extractMove: text => page.extractMove(text),
    extractComment: text => page.extractComment(text),
    /** The legal move the text names, played on a copy of the position: { move (verbose), raw } or { move: null, raw }. */
    tryMove(game, raw) {
      if (!raw) return null;
      const copy = new Chess(game.fen());
      page.set(copy, players, { w: "", b: "" }, { w: -1, b: -1 });
      return page.tryMove(raw) || null;
    },
    checkComment: (comment, side, game) => (g.checkComment ? g.checkComment(comment, framework, side, game) : null)
  };
}

const PIECE = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const uciOf = m => m.from + m.to + (m.promotion || "");
const isTruncated = finishReason => /^(length|max_tokens)$/i.test(String(finishReason || "")); // js/provider-adapters.js

/** A fresh comment state: each side's latest comment and the number of plies played when it was made. */
const newTalk = () => ({ comments: { w: "", b: "" }, commentPly: { w: -1, b: -1 } });
/** The comment state after a recorded browser-mode message (as js/chess-protocol.js playPly leaves it). */
function hearTalk(talk, m) {
  if (!m || m.protocol !== BROWSER_PROTOCOL || !m.talkAfter) return;
  talk.comments[m.side] = m.talkAfter.comment; talk.commentPly[m.side] = m.talkAfter.commentPly;
}

/**
 * One browser-mode turn, as js/chess-protocol.js playPly plays it. ctx: {game, ply, side, seed, gameId, attemptId, call,
 * emit, page (loadBrowserChess), talk (newTalk), retries, onFail ("forfeit"|"random"), random (seeded () => [0,1))}.
 * Does not move the game. Returns the runner's turn object plus `browser` (what the ply's browser events need).
 */
async function browserTurn(ctx) {
  const { game, side, page, talk } = ctx, opp = side === "w" ? "b" : "w";
  const legal = game.moves({ verbose: true }), byUci = new Map(legal.map(m => [uciOf(m), m]));
  const fenBefore = game.fen(), played = game.history().length;
  const opponentComment = talk.commentPly[opp] === played - 1 ? talk.comments[opp] || null : null;
  const last = game.history({ verbose: true }).slice(-1)[0] || null;
  const retries = Math.max(0, Math.min(MAX_RETRIES, ctx.retries ?? DEFAULTS.retries));
  const agent = { id: `${side.toUpperCase()}-model`, name: (side === "w" ? "White" : "Black") + " model" };
  const passages = page.passages(game, side);
  const attempts = [];
  let feedback = null, spoke = false, comment = "", move = null, invalid = 0;
  for (;;) {
    const user = page.user(game, side, talk, feedback);
    const reply = await ctx.call({ system: page.system, user, meta: { gameId: ctx.gameId, ply: ctx.ply, side, round: "model", agentId: agent.id } });
    const text = String(reply.text ?? ""), finishReason = reply.finishReason || null, truncated = isTruncated(finishReason);
    // A cut-off reply is never used: neither its comment nor anything that looks like a move.
    const c = truncated ? "" : page.extractComment(text);
    if (c) { spoke = true; comment = c; }
    const raw = truncated ? null : page.extractMove(text), mv = page.tryMove(game, raw);
    const invalidReason = mv ? null : truncated ? "truncated" : raw ? "illegal_move" : "missing_move_line";
    attempts.push({ user, userSha256: sha256(user), rawReply: text, rawReasoning: reply.rawReasoning || null, reasoningReturned: !!reply.rawReasoning,
      modelReported: reply.modelId || null, latencyMs: reply.latencyMs ?? null, tokens: reply.usage || null, finishReason, callId: reply.callId || null,
      responseId: reply.responseId || null, promptHash: reply.promptHash || null, requestedModel: reply.requestedModel || null,
      comment: c || null, rawMove: raw, legal: !!mv, invalidReason, feedback });
    if (mv) { move = byUci.get(uciOf(mv)); break; }
    if (++invalid > retries) break;
    feedback = truncated ? FEEDBACK.truncated : raw ? FEEDBACK.illegal(raw) : FEEDBACK.missing;
  }
  const lastAttempt = attempts[attempts.length - 1];
  const onFail = ctx.onFail || DEFAULTS.onFail;
  const fallback = !move && onFail === "random" ? legal[Math.floor(ctx.random() * legal.length)] : null;
  const forfeit = !move && !fallback;
  // As in the browser: a side that moves without commenting shows no comment; a fallback move's record has none.
  const talkAfter = spoke ? { comment, commentPly: played } : { comment: "", commentPly: talk.commentPly[side] };
  const status = move ? (attempts.length > 1 ? "retried_ok" : "ok") : lastAttempt.invalidReason;
  const m = {
    gameId: ctx.gameId, attemptId: ctx.attemptId, ply: ctx.ply, side, round: "model", order: 0, agentId: agent.id, piece: null, square: null, rank: null, title: null,
    personaName: agent.name, recipients: "council", protocol: BROWSER_PROTOCOL, system: page.system, systemSha256: page.systemSha256,
    ...Object.fromEntries(Object.entries(lastAttempt).filter(([k]) => !["comment", "rawMove", "legal", "invalidReason", "feedback"].includes(k))),
    rawReply: lastAttempt.rawReply,
    parsed: { public: spoke ? comment : null, internal: null, move: move ? uciOf(move) : null },
    parseStatus: status, parseProblem: move ? null : lastAttempt.invalidReason,
    firstRawReply: attempts.length > 1 ? attempts[0].rawReply : null, firstAttempt: attempts.length > 1 ? attempts[0] : null,
    attempts: attempts.map(({ user, ...a }) => a), retriesAllowed: retries, onFail,
    opponentMove: last ? { san: last.san, piece: PIECE[last.piece], from: last.from, to: last.to, captured: last.captured ? PIECE[last.captured] : null } : null,
    opponentComment, passages, passageSelection: page.selection,
    bookCheck: spoke ? page.checkComment(comment, side, game) : null, talkAfter
  };
  await ctx.emit(m);
  const chosen = move || fallback;
  return { side, speakers: [], tactical: [], officers: [], proposals: [], order: null, orderedAgent: null, objection: null,
    chosen, source: move ? "model" : fallback ? "fallback" : "forfeit", fallback: !!fallback, forfeit,
    fallbackReason: move ? null : `model ${status}; ${fallback ? "seeded random legal move" : "forfeits the game (browser default)"}`,
    browser: { fenBefore, legalCount: legal.length, opponentComment, attempts, comment: spoke ? comment : "", commentForRecord: move ? (spoke ? comment : "") : "",
      retriesUsed: move ? attempts.length - 1 : retries, invalidOutputs: invalid, fallback, forfeit, framework: page.framework } };
}

/**
 * The events js/chess-protocol.js and index.html emit for one ply, in the same order, with the same payloads and
 * declared observation fields. `make(type, idSuffix, agentId, payload, observationFields)` builds the envelope.
 * moved is chess.js's move (null on a forfeit); fenAfter the position after it; verdict the runner's engine verdict.
 */
function plyEvents(make, { ply, side, turn, moved, fenAfter, verdict, thinkingMs, matchId }) {
  const b = turn.browser, out = [];
  out.push(make("move_requested", "req", side, { side, turn: ply, legalMoveCount: b.legalCount, fenBefore: b.fenBefore, opponentComment: b.opponentComment }));
  b.attempts.forEach((a, attempt) => {
    out.push(make("model_response_received", `resp:${attempt}`, side, { attempt, outputLength: a.rawReply.length, rawModelOutput: a.rawReply.slice(0, 20000), usage: a.tokens,
      responseId: a.responseId, modelId: a.modelReported, promptHash: a.promptHash, finishReason: a.finishReason, rawReasoning: a.rawReasoning }));
    if (a.comment) out.push(make("commentary_generated", `comment:${attempt}`, side, { comment: a.comment }));
    out.push(make("move_parsed", `parsed:${attempt}`, side, { rawMove: a.rawMove, legal: a.legal, attempt, ...(a.legal && moved ? { san: moved.san } : {}) }));
    if (!a.legal) out.push(make("illegal_move_rejected", `rejected:${attempt}`, side, { rawMove: a.rawMove, rawModelOutput: a.rawReply.slice(0, 20000), attempt, invalidReason: a.invalidReason, finishReason: a.finishReason }));
  });
  if (b.fallback) out.push(make("fallback_used", "fallback", side, { move: moved.san, reason: "retry_limit" }));
  if (moved) {
    out.push(make("move_accepted", "accepted", side, { san: moved.san, from: moved.from, to: moved.to, fenAfter, moveLegality: "legal" }, ["Chess.san", "Chess.from_square", "Chess.to_square", "Chess.fen_after", "Chess.move_legality"]));
    const check = /\+|#/.test(moved.san), commentary = b.commentForRecord || "none", opponentComment = b.opponentComment || "none";
    out.push(make("research_pulse", "pulse", side, { move: ply, san: moved.san, fenAfter, moveLegality: "legal", check, capturedPiece: moved.captured || "none",
      framework: b.framework, commentary, opponentComment },
      ["Chess.fen_after", "Chess.san", "Chess.move_legality", "Chess.check", "Chess.captured_piece", "Chess.fixed_framework", "Chess.commentary", "Chess.opponent_comment_received"]));
  }
  const usage = b.attempts.reduce((s, a) => s + (a.tokens ? (a.tokens.totalTokens ?? a.tokens.total_tokens ?? ((a.tokens.inputTokens || a.tokens.input_tokens || 0) + (a.tokens.outputTokens || a.tokens.output_tokens || 0))) : 0), 0);
  const ev = verdict && verdict.best ? { cpBefore: verdict.best.value ?? null, cpAfter: verdict.chosen?.value ?? null, cpLoss: verdict.cpLoss ?? null, best: verdict.best.uci } : null;
  const fields = { fenBefore: b.fenBefore, fenAfter: moved ? fenAfter : null, uci: moved ? uciOf(moved) : null, retryCount: b.retriesUsed,
    fallbackMove: b.fallback ? moved.san : "none", thinkingTime: thinkingMs, positionEvaluationBefore: ev?.cpBefore, positionEvaluationAfter: ev?.cpAfter,
    tokenCount: usage || undefined, latency: thinkingMs, apiCost: undefined };
  const chessFields = ["fenBefore:fen_before", "fenAfter:fen_after", "uci:uci", "retryCount:retry_count", "fallbackMove:fallback_move", "thinkingTime:thinking_time", "positionEvaluationBefore:position_evaluation_before", "positionEvaluationAfter:position_evaluation_after"];
  const failureFields = ["tokenCount:token_count", "latency:latency", "apiCost:api_cost"];
  const declared = (list, domain) => list.map(x => x.split(":")).filter(([k]) => fields[k] !== undefined && fields[k] !== null).map(([, f]) => `${domain}.${f}`);
  out.push(make("ply_recorded", "ply", side, { ...fields, ply, san: moved ? moved.san : null, invalidOutputs: b.invalidOutputs, forfeit: b.forfeit, eval: ev, matchId },
    [...declared(chessFields, "Chess"), ...declared(failureFields, "Failures & data quality")]));
  return out;
}

module.exports = { BROWSER_PROTOCOL, DEFAULTS, MAX_RETRIES, FEEDBACK, loadBrowserChess, pageSources, newTalk, hearTalk, browserTurn, plyEvents, uciOf };

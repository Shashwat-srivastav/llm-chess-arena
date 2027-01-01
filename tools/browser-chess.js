"use strict";
// The browser game's single-model chess turn, run in Node for tools/run-council.js --model-prompt browser.
// It uses the browser's own code: js/chess-turn.js (the turn: retries, fallback, comment state, and the events of a ply,
// shared with the page), js/chess-prompt.js (the user prompt, reply parsing and retry feedback) and, in a sandbox, js/book-grounding.js, js/persona-voice.js and the book's corpus (system prompt, turn
// instruction, passages). So a runner game gets exactly the prompts and parsing of a browser game:
// each side sees the opponent's last move and the opponent's comment on its own last move, and comments on the
// opponent's move (COMMENT: line) before its MOVE: line.
// One difference, recorded in every game: book passages are chosen in the browser's "replay" mode (a function of the
// seed and the game's moves), so a resumed game gets the same passages; the browser's default "session" mode depends
// on what the page served before.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { seededRandom } = require("../js/social-engine.js");

const ROOT = path.join(__dirname, "..");
const BROWSER_PROTOCOL = "browser-chess-v1";
// index.html defaults: "Retries per move" 1, "Recent plies in prompt" 10, on failure "It forfeits the game".
const DEFAULTS = { retries: 1, historyPlies: 10, onFail: "forfeit" };
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const sha256 = t => crypto.createHash("sha256").update(String(t)).digest("hex");

const chessPrompt = require("../js/chess-prompt.js");
const T = require("../js/chess-turn.js"); // the turn and the ply's event payloads, shared with the page
const { MAX_RETRIES } = T;
const FEEDBACK = chessPrompt.FEEDBACK;

/** One side's browser page: framework "none", a book id, neutral, length-matched:<book>, placebo-euclid, placebo-gray or passages-only:<book>. */
function loadBrowserChess(framework, { Chess, seed = "", historyPlies = DEFAULTS.historyPlies } = {}) {
  framework = framework || "none";
  const window = { BOOK_CORPUS: {}, FRAMEWORK_VOICES: {}, plyRecords: [], emitEvent() {}, seededRandom, BOOK_SELECTION: { mode: "replay", seed: String(seed) } };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}), getElementById: () => null };
  const sandbox = { window, document, Chess, CustomEvent: class {}, console };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const run = (code, name) => vm.runInContext(code, ctx, { filename: name });
  const bookOf = f => f === "none" || f === "neutral" ? null : f.replace(/^(length-matched|passages-only|scrambled|dose-\d+):/, "");
  const book = bookOf(framework);
  if (book) {
    if (!/^[a-z0-9-]+$/.test(book) || !fs.existsSync(path.join(ROOT, "js", "corpus", book + ".js"))) throw new Error(`Unknown framework "${framework}"`);
    run(read(`js/corpus/${book}.js`), `js/corpus/${book}.js`);
    if (fs.existsSync(path.join(ROOT, "js", "personas", book + ".js"))) run(read(`js/personas/${book}.js`), `js/personas/${book}.js`);
  }
  run(read("js/filler-text.js"), "js/filler-text.js");
  run(read("js/persona-voice.js"), "js/persona-voice.js");
  run(read("js/book-grounding.js"), "js/book-grounding.js");
  const g = window.bookGrounding;
  // Every control and book arm needs its text; as in the browser, a game does not start without it.
  // The arm's fixed system text; each turn adds that turn's passages (systemFor), as the page does.
  const system = window.chessSystemPrompt(framework);
  if (!system) throw new Error(`The book text for "${framework}" could not be loaded`);
  const systemFor = (game, side) => {
    const s = window.chessSystemPrompt(framework, { game, side });
    if (!s) throw new Error(`The passages for "${framework}" could not be chosen`);
    return s;
  };
  return {
    framework, protocol: BROWSER_PROTOCOL, system, systemSha256: sha256(system), systemFor, selection: { mode: "replay", seed: String(seed) },
    edition: g.editionOf ? g.editionOf(framework, "chess") || null : null, groundingVersion: g.GROUNDING_VERSION,
    /** The user prompt for `side` to move in `game`, given the comments so far ({w, b} and the ply each was made at). */
    user(game, side, talk, feedback = null) {
      // As index.html buildPrompt: the framework's turn instruction, and the recent plies ("Recent plies in prompt").
      const turnInstruction = window.chessTurnInstruction?.(framework === "none" ? "none" : framework, { game, side }) || "";
      return chessPrompt.buildUserPrompt({ game, side, comments: { ...talk.comments }, commentPly: { ...talk.commentPly }, feedback,
        recent: chessPrompt.recentHistory(game, Number(historyPlies)), turnInstruction });
    },
    /** The passages offered this turn (the same selection buildPrompt used), or null. */
    passages(game, side) {
      const sel = framework === "none" || !g.selectFor ? null : g.selectFor(framework, game, side);
      return sel ? { situations: sel.situations, refs: sel.passages.map(p => p.ref) } : null;
    },
    extractMove: chessPrompt.extractMove,
    extractComment: chessPrompt.extractComment,
    /** The legal move the text names, played on a copy of the position: { move (verbose), raw } or { move: null, raw }. */
    tryMove(game, raw) {
      if (!raw) return null;
      return chessPrompt.tryMove(new Chess(game.fen()), raw) || null;
    },
    checkComment: (comment, side, game) => (g.checkComment ? g.checkComment(comment, framework, side, game) : null)
  };
}

const PIECE = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const uciOf = m => m.from + m.to + (m.promotion || "");
const { newTalk } = T;
/** The comment state after a recorded browser-mode message (as js/chess-turn.js leaves it). */
function hearTalk(talk, m) {
  if (!m || m.protocol !== BROWSER_PROTOCOL || !m.talkAfter) return;
  talk.comments[m.side] = m.talkAfter.comment; talk.commentPly[m.side] = m.talkAfter.commentPly;
}

/**
 * One browser-mode turn: js/chess-turn.js play, the page's turn, with the runner's call and without playing the move
 * (the runner plays it after the engine verdict). ctx: {game, ply, side, seed, gameId, attemptId, call, emit, page
 * (loadBrowserChess), talk (newTalk), retries, onFail ("forfeit"|"random"), random (seeded () => [0,1))}.
 * Returns the runner's turn object plus `browser` (the ply's browser events so far, and what the rest need).
 */
async function browserTurn(ctx) {
  const { game, side, page, talk } = ctx;
  const legal = game.moves({ verbose: true }), byUci = new Map(legal.map(m => [uciOf(m), m])), bySan = new Map(legal.map(m => [m.san, m]));
  const fenBefore = game.fen(), requested = T.requestedPayload(game, side, ctx.ply, talk), opponentComment = requested.opponentComment;
  const last = game.history({ verbose: true }).slice(-1)[0] || null;
  const retries = Math.max(0, Math.min(MAX_RETRIES, ctx.retries ?? DEFAULTS.retries)), onFail = ctx.onFail || DEFAULTS.onFail;
  const agent = { id: `${side.toUpperCase()}-model`, name: (side === "w" ? "White" : "Black") + " model" };
  const passages = page.passages(game, side), system = page.systemFor(game, side);
  // The turn works on a copy of the comment state, as the page works on its live one; hearTalk applies the result.
  const work = { comments: { ...talk.comments }, commentPly: { ...talk.commentPly } };
  const events = [["move_requested", "req", requested]];
  let attempt = 0;
  const SUFFIX = { model_response_received: "resp", commentary_generated: "comment", move_parsed: "parsed", illegal_move_rejected: "rejected" };
  const t = await T.play({ game, side, talk: work, retries, onFail, random: ctx.random,
    prompt: feedback => page.user(game, side, work, feedback),
    call: async (user, n) => { attempt = n; return ctx.call({ system, user, meta: { gameId: ctx.gameId, ply: ctx.ply, side, round: "model", agentId: agent.id } }); },
    tryMove: raw => page.tryMove(game, raw),
    emit: (type, payload) => events.push([type, `${SUFFIX[type]}:${attempt}`, payload]) });
  const attempts = t.attempts.map(({ user, reply, text, comment, rawMove, legal, invalidReason, feedback }) => ({ user, userSha256: sha256(user), rawReply: text,
    rawReasoning: reply.rawReasoning || null, reasoningReturned: !!reply.rawReasoning, modelReported: reply.modelId || null, latencyMs: reply.latencyMs ?? null,
    tokens: reply.usage || null, costUsd: reply.costUsd ?? null, finishReason: reply.finishReason || null, callId: reply.callId || null, responseId: reply.responseId || null,
    promptHash: reply.promptHash || null, requestedModel: reply.requestedModel || null, comment, rawMove, legal, invalidReason, feedback }));
  const lastAttempt = attempts[attempts.length - 1];
  const move = t.outcome === "move" ? byUci.get(uciOf(t.move)) : null, fallback = t.outcome === "fallback" ? bySan.get(t.fallbackSan) : null;
  const forfeit = t.outcome === "forfeit";
  if (fallback) events.push(["fallback_used", "fallback", T.fallbackPayload(fallback.san)]);
  const talkAfter = { comment: work.comments[side], commentPly: work.commentPly[side] };
  const status = move ? (attempts.length > 1 ? "retried_ok" : "ok") : lastAttempt.invalidReason;
  const m = {
    gameId: ctx.gameId, attemptId: ctx.attemptId, ply: ctx.ply, side, round: "model", order: 0, agentId: agent.id, piece: null, square: null, rank: null, title: null,
    personaName: agent.name, recipients: "council", protocol: BROWSER_PROTOCOL, system, systemSha256: sha256(system), baseSystemSha256: page.systemSha256,
    ...Object.fromEntries(Object.entries(lastAttempt).filter(([k]) => !["comment", "rawMove", "legal", "invalidReason", "feedback", "costUsd"].includes(k))),
    rawReply: lastAttempt.rawReply,
    parsed: { public: t.spoke ? t.comment : null, internal: null, move: move ? uciOf(move) : null },
    parseStatus: status, parseProblem: move ? null : lastAttempt.invalidReason,
    firstRawReply: attempts.length > 1 ? attempts[0].rawReply : null, firstAttempt: attempts.length > 1 ? attempts[0] : null,
    attempts: attempts.map(({ user, ...a }) => a), retriesAllowed: retries, onFail,
    opponentMove: last ? { san: last.san, piece: PIECE[last.piece], from: last.from, to: last.to, captured: last.captured ? PIECE[last.captured] : null } : null,
    opponentComment, passages, passageSelection: page.selection,
    bookCheck: t.spoke ? page.checkComment(t.comment, side, game) : null, talkAfter
  };
  await ctx.emit(m);
  const chosen = move || fallback;
  return { side, speakers: [], tactical: [], officers: [], proposals: [], order: null, orderedAgent: null, objection: null,
    chosen, source: move ? "model" : fallback ? "fallback" : "forfeit", fallback: !!fallback, forfeit,
    fallbackReason: move ? null : `model ${status}; ${fallback ? "seeded random legal move" : "forfeits the game (browser default)"}`,
    browser: { events, fenBefore, attempts, talk: work, retriesUsed: t.retriesUsed, invalidOutputs: t.invalidOutputs, fallback, forfeit, framework: page.framework } };
}

/**
 * The browser events of one ply, in the page's order and with its payloads (js/chess-turn.js): the turn's events,
 * then ply_recorded, move_accepted and research_pulse. `make(type, idSuffix, agentId, payload, observationFields)`
 * builds the envelope. moved is chess.js's move (null on a forfeit); fenAfter the position after it; verdict the
 * runner's engine verdict.
 */
function plyEvents(make, { ply, side, turn, moved, fenAfter, verdict, thinkingMs, matchId }) {
  const b = turn.browser, out = b.events.map(([type, suffix, payload]) => make(type, suffix, side, payload));
  const ev = verdict && verdict.best ? { cpBefore: verdict.best.value ?? null, cpAfter: verdict.chosen?.value ?? null, cpLoss: verdict.cpLoss ?? null, best: verdict.best.uci } : null;
  const rec = T.plyRecorded({ ply, side, fenBefore: b.fenBefore, fenAfter: moved ? fenAfter : null, uci: moved ? uciOf(moved) : null, san: moved ? moved.san : null,
    retriesUsed: b.retriesUsed, fallback: b.fallback, thinkingMs, eval: ev, usages: b.attempts.map(a => a.tokens), costs: b.attempts.map(a => a.costUsd),
    invalidOutputs: b.invalidOutputs, forfeit: b.forfeit, matchId });
  out.push(make("ply_recorded", "ply", side, rec.payload, rec.observationFields));
  if (moved) {
    out.push(make("move_accepted", "accepted", side, T.acceptedPayload(moved, fenAfter), T.ACCEPTED_FIELDS));
    out.push(make("research_pulse", "pulse", side, T.pulsePayload({ plies: ply, fenAfter, side, move: moved, framework: b.framework, talk: b.talk }), T.PULSE_FIELDS));
  }
  return out;
}

module.exports = { BROWSER_PROTOCOL, DEFAULTS, MAX_RETRIES, FEEDBACK, loadBrowserChess, newTalk, hearTalk, browserTurn, plyEvents, uciOf };

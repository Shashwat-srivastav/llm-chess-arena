"use strict";
// The single-model chess turn's prompt and parsing, shared by the browser game (index.html, js/chess-protocol.js) and
// the command-line runner (tools/browser-chess.js, run-council --model-prompt browser). Pure functions: the caller passes
// the game, the comments so far and the framework's turn instruction.
(function (root) {
  const SYSTEM = "You are playing a game of chess. You may first write one COMMENT: line of at most two sentences about your opponent's last move (not your own), then end your reply with exactly one line in the form:\nMOVE: <move in standard algebraic notation>\nExample: MOVE: Nf3";
  const PIECE = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  // Retry feedback after a rejected reply (js/chess-protocol.js playPly).
  const FEEDBACK = {
    truncated: "it was cut off at the output limit before it finished. Answer in at most two short sentences and end with the MOVE: line.",
    illegal: raw => `"${raw}" is not a legal move here.`,
    missing: "it had no MOVE: line. End with exactly one line in the form MOVE: <move>."
  };
  const feedbackFor = (invalidReason, raw) => invalidReason === "truncated" ? FEEDBACK.truncated : raw ? FEEDBACK.illegal(raw) : FEEDBACK.missing;

  /** The last k plies in numbered notation (k from the page's "Recent plies in prompt" setting). */
  function recentHistory(chess, k = 10) {
    const all = chess.history(), last = k > 0 ? all.slice(-k) : [];
    if (!last.length) return k > 0 ? "(no moves played yet)" : "(history withheld)";
    const full = +chess.fen().split(" ")[5], next = (full - 1) * 2 + (chess.turn() === "b" ? 1 : 0);
    return last.map((san, i) => { const ply = next - last.length + i; return (ply % 2 === 0 ? `${ply / 2 + 1}. ` : i === 0 ? `${(ply + 1) / 2}... ` : "") + san; }).join(" ");
  }

  /** The user message for `side` to move. comments/commentPly: each side's latest comment and the ply count when made. */
  function buildUserPrompt({ game, side, comments, commentPly, feedback = null, recent, turnInstruction = "" }) {
    const legal = game.moves();
    const opponent = side === "w" ? "b" : "w";
    const last = game.history({ verbose: true }).slice(-1)[0];
    const opponentMove = last ? `${last.san} (their ${PIECE[last.piece]} from ${last.from} to ${last.to}${last.captured ? `, capturing your ${PIECE[last.captured]}` : ""})` : "none yet: you make the first move of the game";
    // Only the comment the opponent made on its latest turn, i.e. about this side's last move; never an older one.
    const myLast = game.history({ verbose: true }).slice(-2, -1)[0];
    const opponentComment = commentPly[opponent] === game.history().length - 1 ? comments[opponent] : "";
    const chessTurnInstructionText = turnInstruction || "";
    return `You are ${side === "w" ? "White" : "Black"}. It is your turn.\nYOUR OPPONENT'S LAST MOVE: ${opponentMove}\n\nYOUR OPPONENT'S COMMENT ON YOUR LAST MOVE${myLast ? ` (${myLast.san})` : ""}: ${opponentComment ? `"${opponentComment}"` : "(they made no comment this turn)"}\n${chessTurnInstructionText}\n\nRecent moves (limited window, not the full game): ${recent}\nCurrent position (FEN): ${game.fen()}\n${game.in_check() ? "You are in CHECK.\n" : ""}Legal moves: ${legal.join(", ")}\n${feedback ? "\nYour previous reply was rejected: " + feedback + "\nChoose one move from the legal list.\n" : ""}\nFinish with \"MOVE: <move>\".`;
  }
  // Only an explicit MOVE: tag counts (any case at the start of a line, upper case elsewhere). Never infer a
  // move from prose: "bring the knight to f6" must not play the pawn move f6.
  function extractMove(text) {
    const tagged = [...String(text || "").matchAll(/(?:^[ \t>*_#-]*[Mm][Oo][Vv][Ee]|\bMOVE)[ \t]*\**[ \t]*:[\s*`'"<\[]*([^\s*`'".,;<>\[\]]+)/gm)];
    return tagged.length ? tagged[tagged.length - 1][1] : null;
  }
  function extractComment(text) {
    const t = String(text || "");
    const m = [...t.matchAll(/COMMENT:\s*(.+?)(?=\n|MOVE:|$)/gi)];
    if (m.length) return m[m.length - 1][1].trim().slice(0, 700);
    // Some models drop the label: then the prose before the final MOVE: line is the comment. (Moves are never read
    // from prose; a comment may be.) A reply with no MOVE: line yields no comment, since it is retried anyway.
    const tags = [...t.matchAll(/(^|\n)\s*\**MOVE:|MOVE:/g)];
    if (!tags.length) return "";
    return t.slice(0, tags[tags.length - 1].index).replace(/\s+/g, " ").trim().slice(0, 700);
  }
  /** The move `str` names, played on `game` if legal (as the browser reads it: sloppy SAN, check marks dropped, 0-0 read as O-O). */
  function tryMove(game, str) {
    if (!str) return null;
    return game.move(str, { sloppy: true }) || game.move(str.replace(/[+#?!]+$/, ""), { sloppy: true })
        || game.move(str.replace(/0/g, "O"), { sloppy: true });
  }

  const api = { SYSTEM, PIECE, FEEDBACK, feedbackFor, recentHistory, buildUserPrompt, extractMove, extractComment, tryMove };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.chessPrompt = api;
})(typeof window !== "undefined" ? window : globalThis);

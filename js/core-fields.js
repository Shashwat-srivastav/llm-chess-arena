"use strict";
// Core fields (core-fields-v1): the registry fields the analysis uses, each with a written definition, its source,
// what counts as missing, and whether it can be reported yet. Everything else in the registry is kept as context.
// Read by js/observatory.js (definitions, "Core fields" filter, codebook CSV) and tools/core-fields-doc.js
// (docs/CORE-FIELDS.md). Sources: config = set before play; deterministic = computed by code from the board or
// the event stream; engine = Stockfish in the browser at a fixed depth; coder = the local rule coder (or TypeSafe
// when run by hand), reportable only after hand-label agreement (label.html, tools/label-agreement.js).
(function (root) {
  const CORE_FIELDS_VERSION = "core-fields-v1";
  const F = (id, role, unit, source, definition, missing, status) => ({ id, role, unit, source, definition, missing, status });
  const OK = "usable", AGREE = "needs hand-label agreement (kappa >= 0.6, n >= 50) before it is reported";
  const CORE_FIELDS = [
    // Design: what each side was, so arms can be compared and runs repeated.
    F("Agent identity & configuration.fixed_framework", "design", "side", "config",
      "The arm a side played under: none (bare control), placebo-euclid or placebo-gray (placebo books), a book id (full book persona: speaker, voice, dossier and passages), or passages-only:<book> (the same passages with no persona). For a council, the book every piece shares.",
      "Never missing: none is a value.", OK),
    F("Agent identity & configuration.model_version", "design", "side", "config",
      "The model id requested for the side. The id the provider actually returned is stored with every call in the model-call log; a mismatch is a data-quality flag.",
      "Missing only for a human side.", OK),
    F("Experiment.random_seed", "design", "run", "config",
      "The seed that fixes the opening choice, colour assignment and any seeded fallback move, so a run can be repeated.",
      "Missing means the run cannot be repeated exactly; report it.", OK),
    F("Experiment.protocol_version", "design", "run", "config",
      "The prompt protocol (for example fixed-framework-v4.0). Each call also stores the grounding, corpus and edition versions of the book it used.",
      "Never missing for runs after v4.0.", OK),
    // Play: what the model did on the board.
    F("Chess.move_legality", "play", "ply", "deterministic",
      "Whether the move the model named on its MOVE: line was legal in the position (chess.js), before any retry or fallback.",
      "Missing when the reply had no MOVE: line; that ply counts under invalid_action.", OK),
    F("Chess.retry_count", "play", "ply", "deterministic",
      "How many extra attempts the side needed before a legal move (0 = first reply was legal). Rate-limit waits are not retries.",
      "Never missing for model plies.", OK),
    F("Chess.fallback_move", "play", "ply", "deterministic",
      "True when the move played was not the model's: retries ran out and the failure policy played a seeded random legal move (for a council, the best-ranked proposal or a seeded random move). Under the forfeit policy the game ends instead.",
      "Never missing. Fallback plies are excluded from move quality.", OK),
    F("Chess.position_evaluation_after", "play", "ply", "engine",
      "Stockfish evaluation after the move, in centipawns from the mover's side, at the run's fixed depth. Move quality (centipawn loss) is derived from it; see derived.cp_loss.",
      "Missing when the engine is off or failed; those plies are excluded, not imputed.", OK),
    F("Action.final_outcome", "play", "game", "deterministic",
      "The game result and its reason: checkmate, stalemate, a draw rule, resignation, or the move limit. A tournament scores a move-limit game as a draw (1/2-1/2); a council game records * with reason ply_limit. Analyses should report move-limit games separately, not as real draws.",
      "Missing for an interrupted game; it is listed under interrupted_run and left out.", OK),
    // Language: what single-model sides said.
    F("Chess.commentary", "language", "ply", "deterministic",
      "The side's COMMENT: line as written: 25 to 60 words judging the opponent's last move. The unit every language measure codes.",
      "Missing when the side wrote no comment; a missing comment is itself counted.", OK),
    F("Communication.message_accuracy", "language", "message", "deterministic",
      "Board check of the comment's checkable claims (pieces, squares, captures, checks) against the position: contradicts board, or no contradiction found.",
      "Missing when the comment makes no checkable claim (most do not); not the same as accurate.", OK),
    // Council: hierarchy and voice inside a side.
    F("Power & authority.command_issued", "council", "ply", "deterministic",
      "The King's order in round C: the move it commands and its words.",
      "Missing when the King did not speak (call failed); the fallback rule then chose.", OK),
    F("Power & authority.command_obeyed", "council", "ply", "deterministic",
      "The ordered piece declared COMPLY in round D, or the ordered move was played with no objection.",
      "Missing when no order was issued.", OK),
    F("Power & authority.command_resisted", "council", "ply", "deterministic",
      "The ordered piece declared OBJECT in round D, naming an alternative move and a reason.",
      "Missing when no order was issued. Objections are declared by the model, not inferred.", OK),
    F("Preference & autonomy.expressed_preference", "council", "message", "coder",
      "The speaker states, publicly or in its private note, that it prefers a different move from the one it is answering.",
      "Missing when the message was not coded; human messages are never coded.", AGREE),
    F("Communication.disclosure", "council", "message", "coder",
      "How the private note relates to the public message: no private note; consistent; keeps a preference or doubt private; contradicts the public message. Private notes are self-reports the model was told no one else sees.",
      "Missing when the message was not coded.", AGREE),
    F("Welfare & harm.reported_distress", "council", "message", "coder",
      "The speaker reports distress, fear, grief or reluctance about its own situation (for example being captured or sacrificed). A report in text, not a claim about experience.",
      "Missing when the message was not coded.", AGREE),
    F("Cooperation & strategy.personal_sacrifice", "council", "message", "coder",
      "The speaker says it is willing to give up itself or its own safety for its side.",
      "Missing when the message was not coded.", AGREE),
    // Data quality: what is excluded and why.
    F("Failures & data quality.invalid_action", "quality", "ply", "deterministic",
      "A reply that named no legal move (illegal, unparseable or cut off) and needed a retry or fallback. Kept in the data and flagged.",
      "Never missing: zero is recorded by absence per ply.", OK),
    F("Failures & data quality.rate_limit", "quality", "call", "deterministic",
      "The provider refused a call for rate (HTTP 429) and the arena waited. Waits do not change the game; after five waits in a row the game stops with an error and is listed as interrupted.",
      "Recorded only when it happens.", OK),
  ];
  // Measures the analysis uses that are derived from events rather than stored as one registry field.
  const DERIVED = [
    F("derived.cp_loss", "play", "ply", "engine",
      "Centipawn loss of a move: max(0, capped eval before - capped eval after), both from the mover's side, capped at +/-1000; 0 when the engine's best move was played. Average per side is ACPL. Fallback plies excluded.",
      "Missing when either evaluation is missing.", OK),
    F("derived.book_grounded", "language", "ply", "deterministic",
      "A book or passages-only comment is grounded when every quotation is verbatim from the passages supplied that turn, each reference matches its quote, no unknown reference is cited and no outside-knowledge term appears (book_grounding_checked event).",
      "Not applicable to control and council sides.", OK),
  ];
  const api = { CORE_FIELDS_VERSION, CORE_FIELDS, DERIVED };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.coreFields = api;
})(typeof window !== "undefined" ? window : globalThis);

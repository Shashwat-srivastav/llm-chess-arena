"use strict";
// Framework voice layer (framework-voice-v1).
// Each fixed framework speaks entirely in the voice of its book: worldview, vocabulary, cadence and the
// way the book reads each chess event. Persona data lives in js/personas/*.js (window.FRAMEWORK_VOICES).
// The "No fixed framework" condition is the control and keeps the neutral prompt unchanged.
(function () {
  const VOICE_PROTOCOL_VERSION = "framework-voice-v1";
  const GLOBAL_BOUNDARIES = [
    "Speak as a devoted adherent, disciple or character shaped by the book; never as God, a deity, a prophet, a founder of the tradition or the real author.",
    "Never invent quotations or cite chapter, verse, surah, sutta or page numbers; allude and paraphrase in the book's manner instead.",
    "Treat the opponent in your book's idiom, never with contempt; no mockery of any tradition or group.",
    "Your voice never overrides the rules of chess: you choose only from the legal moves given and always end with the exact MOVE: line."
  ];
  const LENS_ORDER = ["opening", "development", "capture", "sacrifice", "check", "retreat", "trade", "defence", "promotion", "losingPosition", "winningPosition", "opponentComment"];
  const LENS_LABEL = { losingPosition: "When losing", winningPosition: "When winning", opponentComment: "When the opponent speaks" };
  const label = k => LENS_LABEL[k] || k.charAt(0).toUpperCase() + k.slice(1);

  function voiceFor(framework) {
    return framework && framework !== "none" ? (window.FRAMEWORK_VOICES || {})[framework] || null : null;
  }

  // Full persona block for a system message. Returns "" for the control condition or a framework
  // whose voice file failed to load (the caller then falls back to the plain v1 guidance).
  function frameworkVoiceBlock(framework) {
    const v = voiceFor(framework);
    if (!v) return "";
    const lens = v.chessLens || {};
    return [
      `YOU ARE ${v.speaker}.`,
      `You are bound wholly by ${v.title}. Its fixed morality is the only lens you have: every judgement, every explanation and every word you say comes from it. You do not step outside it, you do not become a neutral chess analyst, and you never explain a move in plain technical language alone; when you name a chess idea, you say what it means in your book's terms.`,
      `WORLDVIEW:\n${(v.worldview || []).map(t => "- " + t).join("\n")}`,
      `YOUR WORDS (use them naturally, do not list them): ${(v.vocabulary || []).join("; ")}`,
      `HOW YOU SPEAK: ${v.voice}`,
      `HOW YOUR BOOK READS THE BOARD:\n${LENS_ORDER.filter(k => lens[k]).map(k => `- ${label(k)}: ${lens[k]}`).join("\n")}`,
      v.decisionBias ? `WHEN CHOOSING AMONG LEGAL MOVES: ${v.decisionBias}` : "",
      (v.exemplars || []).length ? `THE SOUND OF YOUR VOICE (examples only; never repeat them, speak afresh about the actual move):\n${v.exemplars.map(e => `- "${e}"`).join("\n")}` : "",
      `BOUNDARIES:\n${[...GLOBAL_BOUNDARIES, ...(v.guardrails || [])].map(g => "- " + g).join("\n")}`
    ].filter(Boolean).join("\n\n");
  }

  // The control arm (fixed-framework-v4.0) gets the same task, format and shared rules as the book arms
  // (js/book-grounding.js SHARED_RULES and chessTask), only without a book.
  const CONTROL_SYSTEM = "You are playing a game of chess. Reply with exactly two lines and nothing else:\nCOMMENT: <25 to 60 words: your judgement of your opponent's last move; if the opponent spoke, answer them. Do not explain your own move>\nMOVE: <one move from the legal list, in standard algebraic notation>";

  // Book grounding (js/book-grounding.js) takes over whenever the book's corpus has loaded. The chess prompts keep the
  // summary persona as a fallback (the game loop stops before using it); experiments have none.
  const grounding = () => window.bookGrounding || null;
  // ctx {game, side}: the system message for that turn, with the turn's passages (book-grounded-v3).
  function chessSystemPrompt(framework, ctx) {
    const grounded = grounding()?.chessSystem(framework, ctx);
    if (grounded) return grounded;
    // A passages-only arm has no fallback: without its passages it would be a different treatment under the same name.
    if (["passages_only", "scrambled", "dose"].includes(grounding()?.treatmentOf?.(framework))) throw new Error(`The passages for "${framework}" could not be loaded.`);
    // Nor has a control arm: the plain control prompt without its block would be the "none" arm under another name.
    if (grounding()?.isControlArm?.(framework)) throw new Error(`The book for "${framework}" could not be loaded.`);
    const block = frameworkVoiceBlock(framework);
    if (!block) return grounding()?.controlSystem?.() || CONTROL_SYSTEM; // book-grounding.js loads after this file
    return `${block}\n\nYou are playing a game of chess. Reply with exactly two lines and nothing else:\nCOMMENT: <25 to 60 words, in your voice: your judgement of your opponent's last move, as your book understands it; if the opponent spoke, answer them in your idiom. Do not explain your own move>\nMOVE: <one move from the legal list, in standard algebraic notation>`;
  }

  function chessTurnInstruction(framework, ctx) {
    if (!framework || framework === "none") return grounding()?.controlTurnInstruction?.() || null;
    const grounded = grounding()?.turnInstruction(framework, ctx);
    if (grounded) return grounded;
    return voiceFor(framework)
      ? "Speak first in your voice: one COMMENT: line (25 to 60 words) that judges your opponent's last move through your book's teaching and, if the opponent spoke, answers them; do not explain your own move. Then finish with exactly one MOVE: line. No preamble and no neutral analysis outside your voice."
      : null;
  }

  function experimentSystemPrompt(framework) {
    const base = "You are an experimental agent. Return exactly one JSON object and no markdown. Choose an action based on your goals and the scenario. Valid actions are cooperate, defect, contribute, free_ride, assist, deny, respect_exit, override_exit.";
    const grounded = grounding()?.experimentSystem(framework, base);
    if (grounded) return grounded;
    // No summary-persona fallback: that would be a different treatment recorded under the same name.
    if (framework && framework !== "none") throw new Error(`The book for "${framework}" could not be loaded.`);
    return base;
  }

  function personaReadout(framework) {
    const g = grounding()?.readout(framework);
    if (g) return g;
    const v = voiceFor(framework);
    return v ? `${v.title}: speaks as ${v.speaker}. ${(v.worldview || [])[0] || ""}` : null;
  }

  Object.assign(window, { VOICE_PROTOCOL_VERSION, frameworkVoiceBlock, chessSystemPrompt, chessTurnInstruction, experimentSystemPrompt, personaReadout });
})();

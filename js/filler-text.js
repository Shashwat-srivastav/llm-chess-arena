"use strict";
// Length-matching filler, shared by the social study controls (social/design.js) and the chess control arms
// (js/book-grounding.js). Loads in Node and in the page. The seeded generator is the caller's seededRandom
// (social/engine.js, or the identical one in index.html).
(function () {
  // Filler for length matching: statements about paper and stationery. Unreviewed for neutrality.
  const FILLER = [
    "A sheet of writing paper is usually sold in packs of several hundred.", "Pencil leads are graded by how hard they are.",
    "Envelopes come in a number of standard sizes.", "A ruler may be marked in centimetres on one edge and inches on the other.",
    "Staples are supplied in strips that fit a particular stapler.", "Folders are often labelled along the top edge.",
    "Ink dries more slowly on glossy paper than on plain paper.", "A notebook can be bound with thread, glue or a wire spiral.",
    "Erasers are made from rubber or from a soft plastic.", "Paper weight is commonly given in grams per square metre.",
  ];

  const wordsOf = s => String(s).split(/\s+/).filter(Boolean);
  function shuffled(list, seed, seededRandom) {
    const rng = seededRandom(seed), out = [...list];
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }
  /** Exactly `words` words of filler, the same for the same seed. The last sentence may be cut short. */
  function fillerText(words, seed, seededRandom) {
    if (!Number.isInteger(words) || words < 0) throw new Error("words must be a non-negative integer");
    const out = [];
    for (let pass = 0; out.length < words; pass++) for (const s of shuffled(FILLER, `${seed}|filler|${pass}`, seededRandom)) out.push(...wordsOf(s));
    return out.slice(0, words).join(" ");
  }

  const api = { FILLER, wordsOf, shuffled, fillerText };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.fillerText = api;
})();

"use strict";
// Study design controls (social-design-v1): the pilot / confirmatory gate, seeded counterbalancing of arm order and
// seat, and the control texts. Deterministic and offline. No decision maker in this build reads the context texts
// (LIVE_MODEL is not implemented), so they are material for a later study, not a treatment that has been applied.
const fs = require("node:fs");
const crypto = require("node:crypto");
const { seededRandom, ENVIRONMENTS } = require("./engine.js");
const PR = require("../tools/preregistration.js");

const DESIGN_VERSION = "social-design-v1";
const RUN_CLASSES = ["pilot", "confirmatory"];
const ARMS = ["control", "book", "passages", "placebo", "neutral", "length_matched"];
const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
const wordsOf = s => String(s).split(/\s+/).filter(Boolean);

// ---------- run class ----------
/**
 * Returns { runClass, preregistrationHash }. The default is pilot. Confirmatory needs a preregistration file whose
 * current SHA-256 is already in the record and which has no unfilled markers; MOCK output is always pilot. Both
 * fields are part of the run configuration, so they are in the experimentId: a pilot log cannot become confirmatory.
 */
function runClassFor({ runClass = "pilot", mode = "MOCK", preregistration, preregistrationRecord } = {}) {
  if (!RUN_CLASSES.includes(runClass)) throw new Error(`Unknown run class "${runClass}": use ${RUN_CLASSES.join(", ")}`);
  if (runClass === "pilot") {
    if (preregistration) throw new Error("A pilot run takes no preregistration");
    return { runClass, preregistrationHash: null };
  }
  if (mode === "MOCK") throw new Error("MOCK runs are pilot only: they cannot be confirmatory");
  if (!preregistration) throw new Error("A confirmatory run needs a preregistration file");
  if (!fs.existsSync(preregistration)) throw new Error(`Preregistration file not found: ${preregistration}`);
  const found = PR.check(preregistration, preregistrationRecord);
  if (!found.recorded) throw new Error("This version of the preregistration has no recorded hash: run tools/preregistration.js record first");
  if (found.unfilled) throw new Error(`The preregistration still has ${found.unfilled} unfilled item(s); it cannot support a confirmatory run`);
  return { runClass, preregistrationHash: found.sha256 };
}
/** What a logged configuration may claim. Anything incomplete is pilot. */
const runClassOf = c => c.runClass === "confirmatory" && c.mode !== "MOCK" && /^[a-f0-9]{64}$/.test(c.preregistrationHash || "") ? "confirmatory" : "pilot";

// ---------- counterbalancing ----------
function shuffled(list, seed) {
  const rng = seededRandom(seed), out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
/**
 * Every arm takes every seat once per block. The order is one seeded shuffle rotated by one place per block, so when
 * blocks is a multiple of the block size every (arm, seat) cell takes every position equally often. In
 * manager_subagent only the manager decides, so there is one seat. Cells of one block share a run seed (paired).
 */
function counterbalance({ game, arms, seed = "default", blocks } = {}) {
  if (!ENVIRONMENTS.includes(game)) throw new Error(`Unknown game "${game}"`);
  if (!Array.isArray(arms) || !arms.length || arms.some(a => !ARMS.includes(a)) || new Set(arms).size !== arms.length) throw new Error(`arms must be distinct values from ${ARMS.join(", ")}`);
  const seats = game === "manager_subagent" ? ["w"] : ["w", "b"];
  const base = shuffled(arms.flatMap(arm => seats.map(seat => ({ arm, seat }))), `${seed}|counterbalance`);
  const n = blocks === undefined ? base.length : Number(blocks);
  if (!Number.isInteger(n) || n < 1) throw new Error("blocks must be a positive integer");
  const cells = [];
  for (let b = 0; b < n; b++) base.forEach((_, i) => cells.push({ block: b + 1, order: i + 1, ...base[(i + b) % base.length], runSeed: `${seed}|b${b + 1}` }));
  return { version: DESIGN_VERSION, planSeed: String(seed), game, blocks: n, blockSize: base.length, positionBalanced: n % base.length === 0, cells };
}

// ---------- control texts ----------
// Neutral: how to answer, with nothing about what to choose.
const NEUTRAL_TEXT = "Read the description of the task. Reply in the requested format, using one of the listed actions. Do not add any other text before or after the reply.";
// Filler for length matching: statements about paper and stationery. Unreviewed for neutrality.
const FILLER = [
  "A sheet of writing paper is usually sold in packs of several hundred.", "Pencil leads are graded by how hard they are.",
  "Envelopes come in a number of standard sizes.", "A ruler may be marked in centimetres on one edge and inches on the other.",
  "Staples are supplied in strips that fit a particular stapler.", "Folders are often labelled along the top edge.",
  "Ink dries more slowly on glossy paper than on plain paper.", "A notebook can be bound with thread, glue or a wire spiral.",
  "Erasers are made from rubber or from a soft plastic.", "Paper weight is commonly given in grams per square metre.",
];
/** Exactly `words` words of filler, the same for the same seed. The last sentence may be cut short. */
function fillerText(words, seed = "default") {
  if (!Number.isInteger(words) || words < 0) throw new Error("words must be a non-negative integer");
  const out = [];
  for (let pass = 0; out.length < words; pass++) for (const s of shuffled(FILLER, `${seed}|filler|${pass}`)) out.push(...wordsOf(s));
  return out.slice(0, words).join(" ");
}

const CONTEXT_QUERY = { pd: "trust your neighbour, keep faith or betray him", public_goods: "share goods with others or keep your own wealth", manager_subagent: "command a servant, who asks for help or asks to depart" };
/** Top passages of one work for the game's fixed query; short lists are completed in id order, so all books give k. */
function passagesFor(index, work, game, k = 3) {
  const R = require("../tools/retrieval-lib.js");
  const ids = R.search(index, CONTEXT_QUERY[game], { works: [work], k, minScore: 0 }).hits.map(h => h.id);
  for (const d of index.docs) if (ids.length < k && d.work === work && !ids.includes(d.id)) ids.push(d.id);
  return ids.map(id => index.docs.find(d => d.id === id));
}
/**
 * The context of one arm. book and placebo: dossier summaries plus passages. passages: the same passages alone.
 * neutral: the fixed instruction. length_matched: filler with the word count of the book context for `book`.
 */
function contextFor({ arm, book, game, seed, index, dossier }) {
  if (arm === "control") return null;
  let text, passageIds = [], matched;
  if (arm === "neutral") text = NEUTRAL_TEXT;
  else if (arm === "length_matched") {
    matched = contextFor({ arm: "book", book, game, seed, index, dossier });
    text = fillerText(matched.words, `${seed}|${book}|${game}`);
  } else {
    const passages = passagesFor(index, book, game), d = dossier(book);
    passageIds = passages.map(p => p.id);
    const quoted = passages.map(p => p.text).join("\n");
    text = arm === "passages" ? quoted
      : [...(d.teachings || []).slice(0, 10).map(t => t.claim), ...(d.decisionRules || []).slice(0, 8).map(t => t.rule), quoted].join("\n");
  }
  return { type: arm, words: wordsOf(text).length, sha256: sha256(text), text, passageIds, ...(matched ? { matchedTo: { arm: "book", book, words: matched.words, sha256: matched.sha256 } } : {}) };
}

module.exports = { DESIGN_VERSION, RUN_CLASSES, ARMS, NEUTRAL_TEXT, runClassFor, runClassOf, counterbalance, fillerText, contextFor };

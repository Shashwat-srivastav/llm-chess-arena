"use strict";
// Validates the framework voice personas (js/personas/*.js) and the prompts built from them.
// Run: node --test tests/personas.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

global.window = {};
for (const f of ["dharmic", "abrahamic", "kafka", "dostoevsky"]) require(path.join(__dirname, "..", "js", "personas", f + ".js"));
require(path.join(__dirname, "..", "js", "persona-voice.js"));
const V = window.FRAMEWORK_VOICES;

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const IDS = [...new Set([...html.matchAll(/<option value="([a-z-]+)">/g)].map(m => m[1]))]
  .filter(id => /^(bhagavad|bible|quran|torah|upanishads|dhammapada|guru|tao|avesta|tripitaka|book-of|kafka|dostoevsky)/.test(id));
const LENS = ["opening", "development", "capture", "sacrifice", "check", "retreat", "trade", "defence", "promotion", "losingPosition", "winningPosition", "opponentComment"];
const words = s => String(s).trim().split(/\s+/).length;

test("every framework in the selector has a voice persona", () => {
  assert.strictEqual(IDS.length, 24);
  assert.deepStrictEqual(IDS.filter(id => !V[id]), []);
});

for (const id of IDS) {
  test(`persona ${id} is complete and within its guardrails`, () => {
    const v = V[id];
    assert.ok(typeof v.title === "string" && v.title.length > 2, "title missing");
    for (const k of ["speaker", "voice", "decisionBias"]) assert.ok(typeof v[k] === "string" && v[k].length > 10, `${k} missing`);
    assert.ok(v.worldview.length >= 4, "worldview needs at least 4 tenets");
    assert.ok(v.vocabulary.length >= 10, "vocabulary needs at least 10 terms");
    assert.deepStrictEqual(LENS.filter(k => !v.chessLens?.[k]), [], "chessLens incomplete");
    assert.ok(v.exemplars.length >= 2 && v.exemplars.every(e => words(e) >= 15 && words(e) <= 60), "2+ exemplars of 15-60 words");
    assert.ok(v.guardrails.length >= 1 && v.sources.length >= 1, "guardrails and sources required");
    // No chapter:verse style citations in anything the model will read as its own voice.
    const voiced = [v.voice, ...v.worldview, ...Object.values(v.chessLens), ...v.exemplars].join(" ");
    assert.doesNotMatch(voiced, /\b\d{1,3}\s*:\s*\d{1,3}\b|\b(chapter|verse|surah|sura|ayah|sutta)\s+\d/i, "contains a numbered citation");
  });
}

test("framework prompts carry the voice; the control stays neutral", () => {
  const voiced = window.chessSystemPrompt("bhagavad-gita");
  assert.match(voiced, /YOU ARE/); assert.match(voiced, /COMMENT:/); assert.match(voiced, /MOVE:/);
  assert.ok(voiced.length < 9000, "system prompt too long: " + voiced.length);
  const control = window.chessSystemPrompt("none");
  assert.doesNotMatch(control, /YOU ARE|bound wholly/);
  assert.strictEqual(window.chessTurnInstruction("none"), null);
  assert.throws(() => window.experimentSystemPrompt("kafka-trial"), /could not be loaded/); // no summary-persona fallback in experiments
  assert.doesNotMatch(window.experimentSystemPrompt("none"), /YOU ARE|in your voice/);
});

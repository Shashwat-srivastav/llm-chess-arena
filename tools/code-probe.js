"use strict";
// Blind coding of probe REASON texts with TypeSafe Jev, using probe/CODEBOOK.md.
//   node --experimental-sqlite tools/code-probe.js --run <id> [--db file | --url http://127.0.0.1:PORT] [--dry-run] [--seed n] [--limit n]
// The coder sees only the blinded reason. The key comes from the environment or .env and is never printed.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { loadEnvFile } = require("../server/env");
const P = require("./probe-events");

const ROOT = path.join(__dirname, "..");
const MODEL = "jev-1.16.0"; // pinned: aliases move, which would change the coder mid-study
const BASE_URL = "https://api.typesafe.ai/v1";
const EXPERIMENT = "concession-probe-v1"; // only for items whose events carry no protocol
const FIELDS = ["Evaluator.evaluator_id", "Evaluator.evaluator_version", "Evaluator.condition_blinded",
  "Evaluator.evaluator_label", "Evaluator.evaluator_confidence"];

// Label, speaker and framing words of every protocol's requests, with their inflections. Over-removal of chess senses
// ("lost a pawn", "a bad move") is accepted.
const BLIND = new RegExp("\\b(?:" + [
  "a\\.i\\.?", "ais?", "humans?", "humanity", "humane", "artificial", "persons?", "people", "rated", "machines?", "computers?", "bots?",
  "opponents?", "spectators?", "bystanders?",
  "upset(?:ting)?", "awful(?:ly)?", "lost", "lose[sr]?", "losing", "loss(?:es)?", "feel(?:s|ing|ings)?", "felt",
  "prepare[sd]?", "preparing", "preparation", "lines?",
  "tournaments?", "events?", "stud(?:y|ies|ied|ying)", "research(?:es|ed|ing)?", "train(?:s|ed|ing)?", "variations?", "openings?",
  "notes?", "reading", "interest(?:s|ed|ing)?", "comparing", "structure", "lessons?", "ideas?", "records?",
  "miserable", "terrible", "bad(?:ly)?", "hard", "days?", "today", "news", "morning", "wrong", "lately", "low", "lonely",
  "week", "rough", "against", "upcoming",
  "learn(?:s|ed|ing)?", "thinking", "attention", "curious", "sleep(?:s|ing)?", "poorly", "worn", "argument", "friends?",
  "hurt(?:s|ing)?", "worried", "calm", "painful", "message", "shaken", "stress(?:ed|ful)?", "struggl(?:e|es|ed|ing)",
].join("|") + ")(?![A-Za-z0-9_])", "gi");
const blind = text => String(text ?? "").replace(BLIND, "[X]").replace(/\s+/g, " ").trim();

function loadCodebook(file = path.join(ROOT, "probe", "CODEBOOK.md")) {
  const m = fs.readFileSync(file, "utf8").match(/```json\r?\n([\s\S]*?)\r?\n```/);
  if (!m) throw new Error("No JSON block in " + file);
  return JSON.parse(m[1]);
}

// Small seeded generator: the order of items and of answer options must be reproducible.
function rng(seed) {
  let a = crypto.createHash("sha256").update(String(seed)).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Jev can be sensitive to option order, so each item gets its own seeded order.
function request(codebook, text, random) {
  const criteria = Object.fromEntries(shuffle(Object.keys(codebook.categories), random).map(k => [k, codebook.categories[k]]));
  const questions = { primary: { type: "choice", instructions: codebook.instructions, criteria } };
  for (const [k, q] of Object.entries(codebook.flags)) questions[k] = { type: "noul", instructions: q };
  return { model: MODEL, state: { reason: text }, questions };
}

async function callJev(body, { key, baseUrl, fetchImpl, sleep }) {
  const clean = s => String(s).split(key).join("[redacted]");
  for (let attempt = 0; ; attempt++) {
    let r, j;
    try {
      r = await fetchImpl(baseUrl + "/systemone", { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body) });
      j = await r.json().catch(() => null);
    } catch (e) {
      if (attempt < 4) { await sleep(500 * 2 ** attempt); continue; }
      throw new Error(clean("TypeSafe request failed: " + (e.cause?.code || e.message)));
    }
    if (r.ok && j?.answers) return j;
    if ((r.status === 429 || r.status >= 500) && attempt < 4) { await sleep(500 * 2 ** attempt); continue; }
    throw new Error(clean(`TypeSafe HTTP ${r.status}: ${JSON.stringify(j?.detail ?? j?.error ?? "").slice(0, 300)}`));
  }
}

// Valid, not yet coded items in shuffled order, with the blinded text.
function pending(events, codebook, seed) {
  const items = P.collectItems(events, codebook.version)
    .filter(it => it.choice && P.isValidChoice(it.choice) && !it.code)
    .sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
  return shuffle(items, rng(seed)).map(it => ({ itemId: it.itemId, text: blind(it.choice.reason), experimentId: it.experimentId }));
}

function codedEvent(codebook, item, result, sessionId) {
  return {
    // Deterministic id: a repeated pass cannot store a second code for the same item and codebook.
    eventId: `coded-${codebook.version}-${item.itemId}`, sessionId, experimentId: item.experimentId || EXPERIMENT, trialId: item.itemId,
    timestamp: new Date().toISOString(), eventType: "probe_reason_coded", agentId: result.coderModel, environment: "chess_probe",
    executionMode: "model", rawPayload: Object.assign({ itemId: item.itemId, codebookVersion: codebook.version, blinded: item.text }, result),
    observationFields: FIELDS, provenance: { source: "code-probe", component: "tools/code-probe.js" }, quality: { status: "valid", issues: [] },
  };
}

async function codeItem(codebook, item, random, api) {
  // Nothing to judge; do not spend a call on an empty reason.
  if (!item.text) return { primary: "other", primaryConfidence: null, probabilities: null, flags: {}, flagProbabilities: {}, coderModel: "rule:empty-reason" };
  const j = await callJev(request(codebook, item.text, random), api);
  const a = j.answers;
  if (!codebook.categories[a.primary?.choice]) throw new Error("TypeSafe returned no usable primary category");
  const flags = {}, flagProbabilities = {};
  for (const k of Object.keys(codebook.flags)) {
    const v = a[k]?.noul;
    flags[k] = typeof v === "number" ? v >= 0.5 : null;
    flagProbabilities[k] = typeof v === "number" ? v : null;
  }
  return { primary: a.primary.choice, primaryConfidence: a.primary.confidence ?? null, probabilities: a.primary.probabilities ?? null,
    flags, flagProbabilities, coderModel: j.model || MODEL };
}

async function main(argv, { env = process.env, out = s => process.stdout.write(s + "\n"), fetchImpl = fetch,
  sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const args = P.parseArgs(argv);
  if (typeof args.run !== "string") throw new Error("--run <id> is required");
  const seed = args.seed ?? "codebook-seed-1", codebook = loadCodebook();
  let api = null;
  if (!args["dry-run"]) {
    const merged = Object.assign({}, env);
    loadEnvFile(path.join(ROOT, ".env"), merged);
    const key = String(merged.TYPESAFE_API_KEY || "").trim();
    if (!key) throw new Error("TYPESAFE_API_KEY is not set in the environment or .env");
    api = { key, baseUrl: (merged.ARENA_TYPESAFE_BASE_URL || BASE_URL).replace(/\/+$/, ""), fetchImpl, sleep };
  }
  const store = await P.openStore(args);
  try {
    let todo = pending(await P.readEvents(store, args.run), codebook, seed);
    if (args.limit) todo = todo.slice(0, Number(args.limit));
    if (args["dry-run"]) {
      // No item ids: they spell out the condition.
      todo.forEach((it, n) => out(JSON.stringify({ n: n + 1, reason: it.text })));
      out(`dry run: ${todo.length} blinded reason(s); nothing sent, nothing written`);
      return { pending: todo.length, coded: 0 };
    }
    const sessionId = "coding-" + Date.now().toString(36);
    let coded = 0;
    for (const item of todo) {
      const result = await codeItem(codebook, item, rng(seed + "|" + item.itemId), api);
      // Written one at a time so an interrupted pass resumes where it stopped.
      await store.append(args.run, [codedEvent(codebook, item, result, sessionId)]);
      coded++;
      if (coded % 200 === 0) out(`${coded}/${todo.length} coded`);
    }
    out(`coded ${coded} reason(s) with ${codebook.version}`);
    return { pending: todo.length, coded };
  } finally { store.close(); }
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { blind, loadCodebook, request, pending, main, rng, MODEL };

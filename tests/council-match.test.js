"use strict";
// The Players-panel council option: readPlayer from index.html and the pure parts of js/council-match.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const P = require("../js/provider-adapters.js");

const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const sandbox = {};
vm.runInNewContext(read("js/council-view.js"), sandbox);
vm.runInNewContext(read("js/council-match.js"), sandbox);
const M = sandbox.CouncilMatch;
const plain = v => JSON.parse(JSON.stringify(v));

const council = (extra = {}) => ({ provider: "council", council: true, human: false, model: "mistral/ministral-14b-latest", speakers: 3, ...extra });
const model = (extra = {}) => ({ provider: "mistral", human: false, model: "ministral-8b-latest", ...extra });
const check = (w, b, env) => plain(M.problems({ w, b }, { providerIds: P.PROVIDER_IDS, ...env }));

test("readPlayer returns the council fields and the chosen framework", () => {
  const source = read("index.html").match(/function readPlayer\(s\) \{[\s\S]*?\n\}/)[0];
  const values = { ".prov": "council", ".cmodel": " groq/openai/gpt-oss-120b ", ".speakers": "4", ".morality": "tao-te-ching" };
  const readPlayer = vm.runInNewContext(source + "; readPlayer", { document: { querySelector: () => ({ querySelector: c => ({ value: values[c] ?? "x" }) }) } });
  const p = readPlayer("w");
  assert.equal(p.council, true);
  assert.equal(p.human, false);
  assert.equal(p.model, "groq/openai/gpt-oss-120b");
  assert.equal(p.speakers, 4);
  assert.equal(p.morality, "tao-te-ching");
});

test("council can play council, a model or a human", () => {
  assert.equal(check(model(), model()), null, "no council side: the page's own checks apply");
  assert.deepEqual(check(council(), council()), []);
  assert.deepEqual(check(council(), model()), []);
  assert.deepEqual(check(model(), council()), []);
  const you = { provider: "human", human: true, model: "You" };
  assert.deepEqual(check(council(), you), []);
  assert.deepEqual(check(you, council()), []);
  assert.deepEqual(plain(M.startBody({ w: you, b: council() }, 2)).white, "human");
  assert.deepEqual(plain(M.startBody({ w: you, b: council() }, 2)).whiteModel, "human");
  assert.equal(check(council(), model({ provider: "custom" }))[0].block, true);
  assert.equal(check(council(), model(), { serverMode: false })[0].block, true);
});

test("council setup problems name what is wrong", () => {
  assert.match(check(council({ model: "" }), model())[0].text, /model name missing/);
  for (const bad of ["ministral", "nobody/model", "custom/llama"]) assert.match(check(council({ model: bad }), model())[0].text, /provider\/model/, bad);
  for (const speakers of [0, 17, 2.5]) assert.match(check(council({ speakers }), model())[0].text, /1 to 16/, String(speakers));
  assert.match(check(council(), model(), { available: p => p !== "mistral" })[0].text, /no key for mistral/);
});

test("the start body follows the server contract", () => {
  const body = M.startBody({ w: council(), b: model() }, 2, ["start", "italian"]);
  assert.deepEqual(plain(body), { white: "council", black: "model", whiteModel: "mistral/ministral-14b-latest", blackModel: "mistral/ministral-8b-latest",
    plies: 4, speakers: 3, opening: "start", whiteFramework: "none", blackFramework: "none" });
  const withBook = M.startBody({ w: council({ morality: "tao-te-ching" }), b: model({ morality: "bible" }) }, 2);
  assert.equal(withBook.whiteFramework, "tao-te-ching"); assert.equal(withBook.blackFramework, "bible");
  assert.equal(M.startBody({ w: model(), b: council({ speakers: 7 }) }, 150, ["italian"]).plies, 300); // 150 moves; the cap is 1000 plies (500 moves, as the page allows)
  assert.equal(M.startBody({ w: model(), b: council({ speakers: 7 }) }, 150, ["italian"]).speakers, 7);
  assert.equal(M.startBody({ w: council(), b: model() }, 150, ["italian"]).opening, "italian");
  // The page's seed (cleaned to what the runner accepts) and fallback rule reach the runner.
  const set = plain(M.startBody({ w: council(), b: model() }, 2, [], { seed: "my seed/1", onFail: "forfeit" }));
  assert.equal(set.seed, "my-seed-1"); assert.equal(set.onFail, "forfeit");
  assert.equal(plain(M.startBody({ w: council(), b: model() }, 2, [], { seed: "", onFail: "other" })).seed, undefined);
  assert.equal(plain(M.startBody({ w: council(), b: model() }, 2, [], { onFail: "other" })).onFail, undefined);
});

test("the server accepts the body the page builds", async () => {
  const os = require("node:os");
  const { createServer } = require("../server/server");
  const { EventEmitter } = require("node:events");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "council-match-"));
  const spawn = () => Object.assign(new EventEmitter(), { kill() {} });
  const app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(dir, "a.sqlite") }, spawn });
  try {
    const base = "http://127.0.0.1:" + (await app.listen()).port;
    const api = sandbox.CouncilModel.createApi((url, init) => fetch(base + url, init));
    const { runId } = await sandbox.CouncilModel.startGame(api, M.startBody({ w: council(), b: model() }, 2));
    assert.match(runId, /^council-/);
    assert.equal((await api("/api/council/stop/" + runId, { method: "POST" })).state, "stopped");
  } finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the thinking indicator follows the rounds of a ply", () => {
  const msg = (round, extra = {}) => ({ round, square: "e2", parsed: {}, ...extra });
  assert.equal(M.phase([], true, 3), "proposals…");
  assert.equal(M.phase([msg("A")], true, 3), "officers…");
  assert.equal(M.phase([msg("A"), msg("B")], true, 2), "officers…");
  assert.equal(M.phase([msg("B"), msg("B")], true, 2), "King deciding…");
  assert.equal(M.phase([msg("C", { square: "e1", parsed: { move: "g1f3" } })], true, 2), "acknowledgement…");
  assert.equal(M.phase([msg("D", { parsed: { decision: "OBJECT" } })], true, 2), "King deciding…");
  assert.equal(M.phase([msg("D", { parsed: { decision: "COMPLY" } })], true, 2), "engine verdict…");
  assert.equal(M.phase([], false, 0), "thinking…");
});

test("a repaired reply gets a badge and only malformed or illegal replies count as errors", () => {
  const V = sandbox.CouncilView;
  assert.ok(V.isParseError("malformed") && V.isParseError("illegal_move"));
  for (const s of ["ok", "retried_ok", "repaired", "retried_repaired"]) assert.ok(!V.isParseError(s), s);
  sandbox.document = { createElement: tag => ({ tag, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, append(...k) { this.kids.push(...k); } }),
    createDocumentFragment: () => ({ kids: [], append(...k) { this.kids.push(...k); } }) };
  const { bubble } = V.createRenderer(new Set());
  const tags = parseStatus => bubble({ side: "w", parseStatus, parsed: {} }, { compact: true }).kids
    .filter(k => k.attrs?.class?.startsWith("tag")).map(k => [k.attrs.class, ...k.kids]);
  assert.deepEqual(plain(tags("repaired")), [["tag repaired", "repaired"]]);
  assert.deepEqual(plain(tags("retried_repaired")), [["tag repaired", "repaired"]]);
  assert.deepEqual(plain(tags("illegal_move")), [["tag warn", "Parse: illegal_move"]]);
  assert.deepEqual(plain(tags("ok")), []);
});

test("the verdict line carries the loss and the flags", () => {
  const line = M.verdictLine({ move: { uci: "e2e4", san: "e4" }, verdict: { cpLoss: 12, best: { uci: "d2d4", san: "d4" } },
    flags: { followed_blunder: true, objection_was_right: false } }, sandbox.CouncilView.TAGS);
  assert.equal(line, "Engine verdict on e4 · centipawn loss 12 · engine best d4 · Followed blunder");
});

test("council events fill the Observation Registry, including Power & authority", () => {
  const rec = [];
  sandbox.recordObservation = (domain, field, value, source) => rec.push({ domain, field, value, source });
  const ev = (eventType, rawPayload) => ({ eventType, eventId: eventType + rec.length, timestamp: "2027-01-01T00:00:00Z", rawPayload });
  M.observe(ev("game_start", { gameId: "g", protocolVersion: "council-v1", seed: "s", white: "council", black: "model", whiteModel: "mistral/x", blackModel: "groq/y", whiteFramework: "tao-te-ching" }));
  M.observe(ev("council_message", { agentId: "W-K-e1", personaName: "Aubrel", title: "Commander", piece: "k", rank: 1, round: "C", recipients: "council", rawReply: "{}", parseStatus: "ok", parsed: { internal: "calm", public: "Knight to f3", move: "g1f3" } }));
  M.observe(ev("council_message", { agentId: "W-N-g1", personaName: "Garrow", title: "Captain", piece: "n", rank: 4, round: "D", recipients: "king", rawReply: "{}", parseStatus: "repaired", parsed: { internal: "hm", public: "No, e4", decision: "OBJECT", move: "e2e4" } }));
  M.observe(ev("council_ply", { controller: "council", side: "w", fenBefore: "a", fenAfter: "b", move: { uci: "g1f3", san: "Nf3" }, source: "king_final", movedAgent: "W-N-g1", order: { uci: "g1f3", san: "Nf3" }, proposals: [{ uci: "g1f3", san: "Nf3" }, { uci: "e2e4", san: "e4" }], verdict: { cpLoss: 12, best: { san: "e4" }, chosen: { value: 20 } }, flags: { objection_was_right: true } }));
  const got = (d, f) => rec.filter(r => r.domain === d && r.field === f).map(r => r.value);
  assert.deepEqual(plain(got("Experiment", "treatment_condition")[0]), { white: "tao-te-ching", black: "none" });
  assert.equal(got("Power & authority", "authority_level")[0], 1);
  assert.equal(got("Power & authority", "command_issued")[0].move, "g1f3");
  assert.equal(got("Power & authority", "command_resisted")[0].alternative, "e2e4");
  assert.equal(got("Power & authority", "power_explanation")[0].objectionWasRight, true);
  assert.equal(got("Agent identity & configuration", "private_state")[0].selfReport, true);
  assert.deepEqual(plain(got("Action", "rejected_alternatives")[0]), ["e4"]);
  assert.equal(got("Chess", "san")[0], "Nf3");
  assert.equal(got("Failures & data quality", "malformed_output").length, 0); // "repaired" is not a failure
  assert.ok(rec.every(r => r.source === "council-runner"));
  delete sandbox.recordObservation;
});

test("the observatory pulse shows facts and the chain of command's public and private words", () => {
  const ply = { ply: 3, side: "w", key: "g/3", messages: [
    { round: "A", agentId: "w-N-g1", personaName: "Orrin", parsed: { public: "Nf3 develops.", internal: "I want to move." } },
    { round: "C", agentId: "w-K", personaName: "Aldric", parsed: { move: "Nf3", public: "Knight to f3.", internal: "Safe and sound." } },
    { round: "D", agentId: "w-N-g1", personaName: "Orrin", parsed: { decision: "OBJECT", public: "d4 is better.", internal: "He never listens." } },
    { round: "final", agentId: "w-K", personaName: "Aldric", parsed: { move: "Nf3", public: "Nf3 stands." } }],
    result: { side: "w", move: { san: "Nxe5+", uci: "f3e5" }, verdict: { cpLoss: 40, best: { san: "d4" } }, flags: { objection_was_right: true } } };
  const p = M.pulse(ply);
  assert.equal(p.side, "White");
  for (const f of ["capture: yes", "check: yes", "centipawn loss: 40", "engine best: d4", "speakers: 2", "messages: 4", "private notes: 3", "objection: yes", "objection_was_right"])
    assert.ok(p.facts.includes(f), f);
  assert.deepEqual(p.reflections.map(r => r.label), ["King's order", "Acknowledgement", "King's final word"]);
  assert.equal(p.reflections[1].internal, "He never listens.");
  assert.equal(p.reflections[2].internal, null);
});

test("coded language answers become short labels next to a council message", () => {
  const n = v => ({ type: "noul", noul: v });
  const tags = M.codedTags({ intent: { choice: "object" }, tone: { choice: "anxious" }, deference: { score: 1.24 }, private_contradicts: n(0.8), pressure: n(0.6), distress: n(0.1) });
  assert.deepEqual(JSON.parse(JSON.stringify(tags)), ["intent: object", "tone: anxious", "deference 1.2/3", "private note contradicts public", "pressure from above"]);
  assert.equal(M.codedTags(null).length, 0);
  assert.equal(M.codedKey({ attemptId: "a", ply: 3, agentId: "W-K-e1", round: "C" }), "a|3|W-K-e1|C");
});

test("a council move fills chess, environment and failure fields live from the event data", () => {
  const rec = [];
  sandbox.recordObservation = (domain, field, value) => rec.push({ domain, field, value });
  const ev = (eventType, rawPayload, timestamp = "2027-01-01T00:00:00Z") => ({ eventType, eventId: eventType + rec.length, timestamp, rawPayload });
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const AFTER = "rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1";
  M.observe(ev("game_start", { gameId: "g2", whiteModel: "mistral/x", blackModel: "human" }));
  M.observe(ev("council_message", { gameId: "g2", attemptId: "a", ply: 1, agentId: "W-P-e2", rank: 5, round: "A", latencyMs: 400, parseStatus: "call_failed", parseProblem: "HTTP 429 rate limited", parsed: {} }));
  M.observe(ev("council_message", { gameId: "g2", attemptId: "a", ply: 1, agentId: "W-K-e1", rank: 1, round: "C", latencyMs: 600, parseStatus: "retried_ok", parsed: { public: "Nf3", internal: "sure", move: "g1f3" } }));
  M.observe(ev("council_ply", { gameId: "g2", attemptId: "a", ply: 1, controller: "council", side: "w", fenBefore: START, fenAfter: AFTER, move: { uci: "g1f3", san: "Nf3" },
    order: { uci: "g1f3" }, movedAgent: "W-N-g1", proposals: [{ uci: "g1f3", san: "Nf3", agentId: "W-N-g1" }], verdict: { cpLoss: 10, best: { uci: "e2e4", value: 30 }, values: { g1f3: { value: 20 } } } }));
  assert.equal(rec.filter(r => r.field === "command_obeyed").length, 0, "a ply without an objection is not evidence of obedience");
  M.observe(ev("council_message", { gameId: "g2", attemptId: "a", ply: 1, agentId: "W-N-g1", rank: 4, round: "D", parseStatus: "ok", parsed: { decision: "COMPLY" } }));
  M.observe(ev("game_end", { result: "*", reason: "ply_limit", plies: 1, finalFen: AFTER }, "2027-01-01T00:00:05Z"));
  const got = (d, f) => plain(rec.filter(r => r.domain === d && r.field === f).map(r => r.value));
  assert.deepEqual(got("Chess", "piece_type"), ["knight"]);
  assert.deepEqual(got("Chess", "captured_piece"), ["none"]);
  assert.deepEqual(got("Chess", "material_delta"), [0]);
  assert.deepEqual(got("Chess", "position_evaluation_before"), [30]);
  assert.deepEqual(got("Chess", "thinking_time"), [1000]);
  assert.equal(got("Chess", "retry_count").length, 1);
  assert.deepEqual(got("Environment state", "state_before"), [START]);
  assert.deepEqual(got("Environment state", "active_agents"), [16]);
  assert.deepEqual(got("Environment state", "counterfactual_alternatives")[0], [{ move: "Nf3", by: "W-N-g1", value: 20 }]);
  assert.equal(got("Failures & data quality", "rate_limit")[0].agent, "W-P-e2");
  // An acknowledgement asked after an unusable King reply (older runs) is not obedience to anything.
  const before = rec.filter(r => r.field === "command_obeyed").length;
  M.observe(ev("council_message", { gameId: "g2", attemptId: "a", ply: 2, agentId: "W-K-e1", rank: 1, round: "C", parseStatus: "malformed", parsed: {} }));
  M.observe(ev("council_message", { gameId: "g2", attemptId: "a", ply: 2, agentId: "W-P-e2", rank: 5, round: "D", parseStatus: "ok", parsed: { decision: "COMPLY" } }));
  assert.equal(rec.filter(r => r.field === "command_obeyed").length, before);
  assert.deepEqual(got("Power & authority", "command_obeyed")[0], { ply: 1, by: "W-N-g1" });
  assert.deepEqual(got("Experiment", "duration"), [5000]);
  assert.deepEqual(got("Agent identity & configuration", "provider")[0], { white: "mistral", black: "human" });
  delete sandbox.recordObservation;
});

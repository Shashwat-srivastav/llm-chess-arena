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

test("council can play council or a model, never a human", () => {
  assert.equal(check(model(), model()), null, "no council side: the page's own checks apply");
  assert.deepEqual(check(council(), council()), []);
  assert.deepEqual(check(council(), model()), []);
  assert.deepEqual(check(model(), council()), []);
  const human = check(council(), { provider: "human", human: true, model: "You" });
  assert.equal(human[0].block, true);
  assert.match(human[0].text, /cannot play against a human/);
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
  assert.equal(M.startBody({ w: model(), b: council({ speakers: 7 }) }, 150, ["italian"]).plies, 200);
  assert.equal(M.startBody({ w: model(), b: council({ speakers: 7 }) }, 150, ["italian"]).speakers, 7);
  assert.equal(M.startBody({ w: council(), b: model() }, 150, ["italian"]).opening, "italian");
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

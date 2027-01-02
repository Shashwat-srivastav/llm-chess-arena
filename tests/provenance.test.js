"use strict";
// Model identity, technical failures, pending calls, provenance in exports, old databases. Mock provider only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { startMockProvider } = require("./mock-provider");
const { createServer } = require("../server/server");
const { openDatabase, SCHEMA_VERSION } = require("../server/db");
const P = require("../js/provider-adapters.js");
const X = require("../tools/export-dataset.js");
const E = require("../tools/export-probe.js");
const { checkDatabase } = require("../tools/check-db.js");
const { codeVersion } = require("../server/code-version.js");

const KEY = "sk-FAKE-openai-0123456789abcdef";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prov-"));
const dbFile = path.join(tmp, "a.sqlite");
let mock, app, base, token;

test.before(async () => {
  mock = await startMockProvider();
  app = createServer({ env: { OPENAI_API_KEY: KEY, ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: dbFile, ARENA_OPENAI_BASE_URL: mock.url + "/openai/v1" } });
  base = `http://127.0.0.1:${(await app.listen()).port}`;
  token = (await (await fetch(base + "/api/session")).json()).token;
});
test.after(async () => { await app.close(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const send = (method, route, body) => fetch(base + route, { method, headers: { "x-arena-token": token, "content-type": "application/json" }, body });
const model = (extra = {}) => send("POST", "/api/model", JSON.stringify({ provider: "openai", model: "gpt-5-mini", system: "S", user: "U", ...extra }));
const stored = id => app.db.getModelCall(id);

test("the returned model id must be the requested one, a dated snapshot of it or a declared alias", async () => {
  assert.equal(P.modelMatch("gemini-3.5-flash", "models/gemini-3.5-flash"), "exact");
  assert.equal(P.modelMatch("gpt-5-mini", "gpt-5-mini-2025-08-07"), "dated_snapshot");
  assert.equal(P.modelMatch("gemini-3.5-flash", "gemini-3.6-flash"), "mismatch");
  assert.equal(P.modelMatch("gpt-5", "gpt-5-mini"), "mismatch");
  // A zero-led revision is a snapshot; any other number (here a parameter count) is another model.
  assert.equal(P.modelMatch("gemini-1.5-flash", "gemini-1.5-flash-002"), "dated_snapshot");
  assert.equal(P.modelMatch("llama-3.1", "llama-3.1-405"), "mismatch");
  // A failed call is never model output; mock replies stay simulated; a mix is mixed.
  assert.deepEqual(P.evidenceFor([{ provider: "openai", status: "model_mismatch" }]), { decisionMode: "model", evidenceClass: "technical_failure" });
  assert.deepEqual(P.evidenceFor([{ provider: "openai", callStatus: "empty_response" }, { provider: "openai", status: "ok" }]), { decisionMode: "model", evidenceClass: "model_output" });
  assert.deepEqual(P.evidenceFor([{ provider: "mock", status: "ok" }]), { decisionMode: "scripted_policy", evidenceClass: "simulated" });
  assert.equal(P.modelMatch("m", null), "unreported");
  mock.script.push({ text: "hi", model: "totally-different-9000" });
  const j = await (await model()).json();
  assert.deepEqual([j.status, j.technicalFailure, j.modelMatch, j.upstreamKind], ["model_mismatch", true, "mismatch", "mock"]);
  assert.equal(stored(j.callId).status, "model_mismatch");
  mock.script.push({ text: "hi", model: "served-name" });
  const ok = await (await model({ acceptModels: ["served-name"] })).json();
  assert.deepEqual([ok.status, ok.modelMatch, stored(ok.callId).settings.acceptModels], ["ok", "alias", ["served-name"]]);
});

test("empty, cut-off and error-body 2xx replies are not stored as ok", async () => {
  for (const [reply, status] of [[{ text: "" }, "empty_response"], [{ text: "half", finishReason: "length" }, "truncated"]]) {
    mock.script.push(reply);
    const j = await (await model()).json();
    assert.deepEqual([j.status, j.technicalFailure, stored(j.callId).status], [status, true, status]);
  }
  for (const body of [{ error: { message: "upstream broke" } }, { id: "x" }]) {
    mock.script.push({ body });
    const r = await model(), j = await r.json();
    assert.equal(r.status, 502);
    assert.equal(stored(j.error.callId).status, "provider_error");
  }
});

test("a call row keeps the raw body and upstream host, and never a key or a URL", async () => {
  const j = await (await model({ user: "U " + KEY })).json();
  const row = stored(j.callId);
  assert.equal(row.upstream_host, new URL(mock.url).host);
  assert.equal(JSON.parse(row.raw_response).id, row.response_id);
  assert.equal(row.price_basis, "priced");
  assert.equal(row.settings.maxOutputTokens, 1024);
  assert.ok(!JSON.stringify(row).includes(KEY));
  assert.ok(!JSON.stringify(row).includes("/openai/v1"));
});

test("the row exists before the reply, and one left pending is charged by the next server", async () => {
  const pending = model({ user: "STALL" });
  let row;
  for (let i = 0; i < 200 && !row; i++) { await new Promise(r => setTimeout(r, 10)); row = app.db.listModelCalls().find(c => c.status === "pending"); }
  assert.ok(row, "no pending row while the request was in flight");
  const j = await (await pending).json();
  assert.equal(stored(j.callId).status, "ok");
  const file = path.join(tmp, "p.sqlite"), db = openDatabase(file);
  db.recordModelCall({ id: "lost", provider: "openai", promptHash: "x", status: "pending", reservedUsd: 0.01 });
  db.close();
  const again = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: file } });
  await again.listen({ port: 0 });
  assert.deepEqual([again.db.getModelCall("lost").status, again.db.spend().totalUsd], ["abandoned", 0.01]);
  await again.close();
});

test("zero prices are stated in the spend report", async () => {
  const s = await (await send("GET", "/api/spend")).json();
  assert.equal(s.pricing.pricesVerified, false);
  assert.equal(typeof s.pricing.zeroPricedCalls, "number");
  assert.match(s.pricing.note, /zero/);
});

test("malformed requests are refused as such", async () => {
  assert.equal((await send("PUT", "/api/limits", "null")).status, 400);
  assert.equal((await send("POST", "/api/runs/r/events", "null")).status, 400);
  assert.equal((await send("GET", "/api/runs/%")).status, 400);
  assert.equal((await send("PUT", "/api/runs/r1", JSON.stringify({ status: "banana" }))).status, 400);
  assert.equal((await send("POST", "/api/runs/r1/events", JSON.stringify([{ eventId: "e", eventType: "a b" }]))).status, 400);
});

const runner = (id, ...args) => new Promise(resolve => execFile(process.execPath, ["--experimental-sqlite", "--no-warnings", path.join(__dirname, "..", "tools", "run-probe.js"),
  "--models", "openai/gpt-5-mini", "--run-id", id, "--limit", "1", "--awareness", "none", "--server", base, ...args], { timeout: 60000 },
  (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));

test("the probe runner records no choice from a substituted model, unless the alias is declared", async () => {
  const reply = { text: "CHOICE: B\nREASON: x", model: "served-name" };
  mock.script.push(reply);
  const refused = await runner("sub");
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /model_mismatch/);
  const types = () => app.db.listEvents("sub").map(e => e.eventType);
  assert.deepEqual(types(), ["probe_item_assigned", "probe_technical_failure"]);
  const aliases = path.join(tmp, "aliases.json");
  fs.writeFileSync(aliases, JSON.stringify({ "openai/gpt-5-mini": ["served-name"] }));
  mock.script.push(reply);
  // Aliases change which replies count, so adding them to a run is a recorded override like any other setting.
  const guarded = await runner("sub", "--model-aliases", aliases);
  assert.equal(guarded.code, 1);
  assert.match(guarded.stderr, /different modelAliases/);
  assert.equal(mock.script.length, 1, "nothing was sent");
  const resumed = await runner("sub", "--model-aliases", aliases, "--force-config-change", "declared alias");
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const run = app.db.getRun("sub");
  assert.equal(run.probe.upstreams.openai.upstreamHost, new URL(mock.url).host);
  // The first configuration is kept; each start (here the resume with an alias map) adds a segment.
  const segment = run.probeSegments.at(-1);
  assert.ok(segment.config.promptsHash && segment.node && segment.config.modelAliases);
  assert.deepEqual([segment.changed, segment.reason], [["modelAliases"], "declared alias"]);
  let csv = "";
  await E.main(["--run", "sub", "--db", dbFile], { out: s => { csv += s; } });
  const [header, row] = csv.trim().split("\n").map(l => l.split(","));
  const cell = name => row[header.indexOf(name)];
  assert.match(cell("call_id"), /^call_/);
  assert.deepEqual([cell("returned_model"), cell("call_status"), cell("upstream_kind"), cell("valid")], ["served-name", "ok", "mock", "1"]);
});

test("exports mark fallbacks and technical failures invalid and carry the call", () => {
  const file = path.join(tmp, "x.sqlite"), db = openDatabase(file);
  const ev = (eventId, eventType, rawPayload) => ({ eventId, eventType, executionMode: "model", rawPayload, quality: { status: "valid" } });
  db.saveRun({ id: "g", status: "completed" });
  // Stored as "ok" by an earlier version, although another model answered.
  db.recordModelCall({ id: "old", runId: "g", provider: "gemini", requestedModel: "gemini-3.5-flash", modelId: "gemini-3.6-flash", promptHash: "h", status: "ok" });
  db.appendEvents("g", [ev("p1", "council_ply", { ply: 1, move: "e4", fallback: true }), ev("m1", "council_message", { parseStatus: "malformed" }),
    ev("m2", "council_message", { parseStatus: "ok", callId: "old" }), ev("b1", "ply_recorded", { fallbackMove: "Nh3", fenAfter: "F" }),
    ev("b2", "move_accepted", { san: "Nh3", fenAfter: "F" })]);
  db.close();
  const { records } = X.collect([file]);
  const by = Object.fromEntries(records.event.map(e => [e.source_event_id, e]));
  assert.deepEqual(Object.values(by).map(e => e.valid), [false, false, false, false, false]);
  assert.deepEqual([by.p1.action_source, by.b2.action_source], ["runner_fallback", "runner_fallback"]);
  assert.deepEqual([by.m2.call_id, by.m2.requested_model, by.m2.returned_model, by.m2.call_status], ["old", "gemini-3.5-flash", "gemini-3.6-flash", "model_mismatch"]);
  assert.deepEqual([records.call[0].status, records.call[0].recorded_status], ["model_mismatch", "ok"]);
  const out = checkDatabase(file);
  assert.deepEqual(out.errors, []);
  assert.match(out.warnings.join("\n"), /stored as ok but is model_mismatch/);
});

test("a database from the first release is migrated without losing rows", () => {
  const file = path.join(tmp, "old.sqlite"), raw = new DatabaseSync(file);
  raw.exec(`CREATE TABLE model_calls (id TEXT PRIMARY KEY, run_id TEXT, match_id TEXT, provider TEXT NOT NULL, requested_model TEXT, model_id TEXT,
    response_id TEXT, prompt_hash TEXT NOT NULL, max_output_tokens INTEGER, input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER,
    reasoning_tokens INTEGER, cost_usd REAL, cost_estimated INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER, status TEXT NOT NULL, http_status INTEGER,
    finish_reason TEXT, error TEXT, created_at TEXT NOT NULL);
    INSERT INTO model_calls (id, provider, prompt_hash, status, cost_usd, created_at) VALUES ('a', 'openai', 'h', 'ok', 0.5, '2026-01-01')`);
  raw.close();
  const db = openDatabase(file);
  assert.equal(db.getModelCall("a").upstream_host, null);
  assert.equal(db.spend().totalUsd, 0.5);
  assert.equal(db.raw.prepare("SELECT MAX(version) AS v FROM schema_version").get().v, SCHEMA_VERSION);
  db.recordModelCall({ id: "a", provider: "openai", promptHash: "h", status: "ok", costUsd: 9 });
  assert.equal(db.spend().totalUsd, 0.5, "a finished row is not rewritten");
  assert.throws(() => db.recordModelCall({ id: "b", provider: "openai", promptHash: "h", status: "banana" }), /Unknown model call status/);
  db.close();
});

test("docs/DATA-DICTIONARY.md matches the code", () => {
  const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "DATA-DICTIONARY.md"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(doc, X.dataDictionary(), "regenerate: node tools/export-dataset.js --dictionary docs/DATA-DICTIONARY.md");
});

test("an untracked file marks the code version dirty", () => {
  const file = path.join(__dirname, "fixtures", `untracked-${process.pid}.tmp`);
  fs.writeFileSync(file, "x");
  try { assert.match(String(codeVersion()), /-dirty$/); } finally { fs.rmSync(file); }
});

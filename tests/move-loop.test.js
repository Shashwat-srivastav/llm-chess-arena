"use strict";
// Move parsing, truncation, rate-limit hints and reasoning capture (mock provider; no network).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { startMockProvider } = require("./mock-provider");
const { loadClient } = require("./load-client");
const { createServer } = require("../server/server");
const { openDatabase } = require("../server/db");
const P = require("../js/provider-adapters.js");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const extractMove = new Function(html.match(/function extractMove\(text\) \{[\s\S]*?\n\}/)[0] + "\nreturn extractMove;")();

test("extractMove accepts only an explicit MOVE: line", () => {
  for (const [text, want] of [["MOVE: Nf3", "Nf3"], ["COMMENT: hi\r\nMove: e4", "e4"], ["**MOVE:** `O-O`", "O-O"], ["**Move**: e8=Q+.", "e8=Q+"],
    ["Fine. MOVE: d4", "d4"], ["MOVE: a3\nMOVE: c5", "c5"]]) assert.equal(extractMove(text), want, text);
  for (const text of ["I will bring the knight to f6", "My next move: f6 looks good", "REMOVE: e4", "Nf3", "MOVE:", ""]) assert.equal(extractMove(text), null, text);
});

test("truncation and retry-after hints are recognised", () => {
  for (const r of ["length", "max_tokens", "MAX_TOKENS"]) assert.ok(P.isTruncated(r), r);
  for (const r of ["stop", "end_turn", "STOP", null]) assert.ok(!P.isTruncated(r), String(r));
  const headers = o => ({ get: k => o[k] ?? null });
  assert.equal(P.parseRetryAfterMs(headers({ "retry-after": "7" }), "try again in 1s"), 7000);
  assert.equal(P.parseRetryAfterMs(null, "Rate limit reached. Please try again in 9.27s. Visit"), 9270);
  assert.equal(P.parseRetryAfterMs(null, "Please try again in 1m2.5s."), 62500);
  assert.equal(P.parseRetryAfterMs(null, "try again in 500ms"), 500);
  assert.equal(P.parseRetryAfterMs(null, "x", { error: { details: [{ retryDelay: "17s" }] } }), 17000);
  assert.equal(P.parseRetryAfterMs(headers({}), "Too many requests"), null);
});

test("reasoning effort is provider-correct, low by default and configurable", () => {
  const body = (provider, model, extra) => P.buildRequest(Object.assign({ provider, model, system: "s", user: "u" }, extra)).body;
  assert.equal(body("groq", "openai/gpt-oss-120b").reasoning_effort, "low");
  assert.equal(body("groq", "openai/gpt-oss-120b", { reasoningEffort: "high" }).reasoning_effort, "high");
  assert.equal(body("groq", "openai/gpt-oss-120b", { reasoningEffort: "off" }).reasoning_effort, undefined);
  assert.equal(body("groq", "llama-3.3-70b-versatile").reasoning_effort, undefined);
  assert.deepEqual(body("openrouter", "openai/gpt-oss-20b").reasoning, { effort: "low" });
  assert.equal(body("openai", "gpt-5-mini").reasoning_effort, "low");
});

test("server proxy passes the 429 hint through and stores reasoning; file:// mode does the same", async () => {
  const mock = await startMockProvider(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-loop-"));
  const app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "a.sqlite"),
    GROQ_API_KEY: "gsk_FAKEgroq0123456789abcdef", ARENA_GROQ_BASE_URL: mock.url + "/groq/v1" } });
  try {
    const addr = await app.listen(), base = `http://127.0.0.1:${addr.port}`;
    const { token } = await (await fetch(base + "/api/session")).json();
    const call = () => fetch(base + "/api/model", { method: "POST", headers: { "x-arena-token": token, "content-type": "application/json" },
      body: JSON.stringify({ provider: "groq", model: "openai/gpt-oss-120b", system: "s", user: "u" }) });
    const limited = { status: 429, error: "Rate limit reached. Please try again in 9.27s." };
    const reply = { text: "MOVE: e4", reasoning: "hidden thoughts" };
    mock.script.push(limited, reply);
    const err = (await (await call()).json()).error;
    assert.equal(err.providerStatus, 429); assert.equal(err.retryAfterMs, 9270);
    const ok = await (await call()).json();
    assert.equal(ok.rawReasoning, "hidden thoughts"); assert.equal(ok.text, "MOVE: e4");
    assert.ok(app.db.listModelCalls().some(c => c.raw_reasoning === "hidden thoughts"));

    const { window } = loadClient({ fetchImpl: (url, init) => fetch(String(url).replace("https://api.groq.com/openai/v1", mock.url + "/groq/v1"), init) });
    const player = { provider: "groq", model: "openai/gpt-oss-120b", key: "gsk_FAKEbrowser0123456789" };
    mock.script.push({ status: 429, headers: { "retry-after": "3" } }, reply);
    // Browsers only see Retry-After cross-origin if exposed; Node's fetch always does.
    await assert.rejects(window.callModelDetailed(player, "s", "u"), e => e.status === 429 && e.retryAfterMs === 3000);
    assert.equal((await window.callModelDetailed(player, "s", "u")).rawReasoning, "hidden thoughts");
  } finally {
    await app.close(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("an existing model_calls table gains raw_reasoning without losing rows", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-mig-")), file = path.join(tmp, "old.sqlite");
  openDatabase(file).close();
  const old = new DatabaseSync(file);
  old.exec("ALTER TABLE model_calls DROP COLUMN raw_reasoning");
  old.exec("INSERT INTO model_calls (id, provider, prompt_hash, status, created_at) VALUES ('c1', 'groq', 'h', 'ok', 't')");
  old.close();
  for (let i = 0; i < 2; i++) { // second open: migration is a no-op
    const db = openDatabase(file);
    assert.deepEqual(db.listModelCalls().map(c => [c.id, c.raw_reasoning]), [["c1", null]]);
    db.close();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

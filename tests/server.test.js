"use strict";
// Run: npm test   (node --experimental-sqlite --test ...)
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { startMockProvider } = require("./mock-provider");
const { createServer } = require("../server/server");
const P = require("../js/provider-adapters.js");

const FAKE_KEYS = {
  ANTHROPIC_API_KEY: "sk-ant-FAKE-anthropic-0123456789abcdef", OPENAI_API_KEY: "sk-FAKE-openai-0123456789abcdef",
  GEMINI_API_KEY: "AIzaFAKEgemini0123456789abcdef", MISTRAL_API_KEY: "FAKE-mistral-0123456789abcdef",
  GROQ_API_KEY: "gsk_FAKEgroq0123456789abcdef", OPENROUTER_API_KEY: "sk-or-FAKE-openrouter-0123456789", CUSTOM_API_KEY: "FAKE-custom-0123456789abcdef",
};
const DEFAULT_MODELS = { anthropic: "claude-sonnet-5-5", openai: "gpt-5-mini", gemini: "gemini-3.8-flash", mistral: "ministral-14b-latest",
  groq: "openai/gpt-oss-120b", openrouter: "anthropic/claude-sonnet-5-5", custom: "llama3.1" };

let mock, app, base, token, tmp, env;

function makeEnv(dbFile, extra = {}) {
  return Object.assign({}, FAKE_KEYS, {
    ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: dbFile,
    ARENA_ANTHROPIC_BASE_URL: mock.url + "/anthropic/v1", ARENA_OPENAI_BASE_URL: mock.url + "/openai/v1",
    ARENA_GEMINI_BASE_URL: mock.url + "/gemini/v1beta", ARENA_MISTRAL_BASE_URL: mock.url + "/mistral/v1",
    ARENA_GROQ_BASE_URL: mock.url + "/groq/v1", ARENA_OPENROUTER_BASE_URL: mock.url + "/openrouter/v1",
    ARENA_CUSTOM_ENDPOINTS: mock.url + "/custom/v1",
    ARENA_MAX_SPEND_TOTAL_USD: "1", ARENA_MAX_SPEND_PER_MATCH_USD: "0.05",
  }, extra);
}
async function boot(e) {
  const a = createServer({ env: e });
  const addr = await a.listen();
  const b = `http://127.0.0.1:${addr.port}`;
  const s = await (await fetch(b + "/api/session")).json();
  return { app: a, base: b, token: s.token, session: s };
}
const call = (method, p, body, headers = {}) => fetch(base + p, { method, headers: Object.assign({ "x-arena-token": token },
  body !== undefined ? { "content-type": "application/json" } : {}, headers), body: body !== undefined ? JSON.stringify(body) : undefined });
const modelCall = (provider, extra = {}) => call("POST", "/api/model", Object.assign({ provider, model: DEFAULT_MODELS[provider], system: "SYS", user: "USER prompt", matchId: "match-a" }, extra));
function rawRequest(opts, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(Object.assign({ host: "127.0.0.1", port: new URL(base).port }, opts), res => {
      const chunks = []; res.on("data", c => chunks.push(c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject); if (body) req.write(body); req.end();
  });
}

test.before(async () => {
  mock = await startMockProvider();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-test-"));
  env = makeEnv(path.join(tmp, "arena.sqlite"));
  ({ app, base, token } = await boot(env));
});
test.after(async () => { await app?.close(); await mock?.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

test("session reports configured providers without exposing any key", async () => {
  const r = await fetch(base + "/api/session"); const text = await r.text();
  for (const k of Object.values(FAKE_KEYS)) assert.ok(!text.includes(k), "session leaked a key");
  const j = JSON.parse(text);
  assert.equal(j.mode, "server-proxy"); assert.equal(j.providers.openai.keyConfigured, true); assert.equal(j.providers.openai.keyEnv, "OPENAI_API_KEY");
  assert.equal(r.headers.get("access-control-allow-origin"), null, "no CORS");
});

test("every provider adapter: usage, response id, model id, prompt hash, cost, output cap, no unrestricted reasoning", async () => {
  for (const provider of Object.keys(DEFAULT_MODELS)) {
    mock.requests.length = 0;
    const r = await modelCall(provider, provider === "custom" ? { customUrl: mock.url + "/custom/v1" } : {});
    const j = await r.json();
    assert.equal(r.status, 200, provider + ": " + JSON.stringify(j));
    assert.ok(j.text.includes("MOVE:"), provider + " text");
    assert.ok(j.usage && j.usage.inputTokens > 0 && j.usage.outputTokens > 0, provider + " usage");
    assert.ok(j.responseId, provider + " responseId"); assert.ok(j.modelId && j.modelId !== DEFAULT_MODELS[provider], provider + " provider-reported model id");
    assert.equal(j.promptHash, crypto.createHash("sha256").update(JSON.stringify({ system: "SYS", user: "USER prompt" })).digest("hex"));
    assert.equal(typeof j.costUsd, "number");
    assert.ok(!JSON.stringify(j).includes(FAKE_KEYS[P.KEY_ENV_NAMES[provider]]), provider + " response leaked key");
    const sent = mock.requests[0];
    const b = sent.body;
    if (provider === "anthropic") { assert.equal(b.max_tokens, 1024); assert.equal(b.thinking, undefined); assert.equal(sent.headers["x-api-key"], FAKE_KEYS.ANTHROPIC_API_KEY); }
    else if (provider === "gemini") { assert.equal(b.generationConfig.maxOutputTokens, 1024); assert.equal(b.generationConfig.thinkingConfig.thinkingLevel, "low"); assert.ok(!j.text.includes("thinking..."), "thought parts excluded"); }
    else if (provider === "openai") { assert.equal(b.max_completion_tokens, 1024); assert.equal(b.reasoning_effort, "low"); }
    else { assert.equal(b.max_tokens, 1024); assert.equal(b.reasoning_effort, provider === "groq" ? "low" : undefined); }
  }
});

test("output cap is clamped to the hard ceiling", async () => {
  mock.requests.length = 0;
  const r = await modelCall("groq", { maxOutputTokens: 999999, matchId: "cap-test" });
  assert.equal(r.status, 200); assert.equal(mock.requests[0].body.max_tokens, 4096);
});

test("per-match spend limit blocks with SpendLimitError (402) before calling the provider", async () => {
  // claude at $15/M output: worst case with 1024 output tokens is about $0.0154; limit per match is $0.05
  let blocked = null;
  for (let i = 0; i < 100; i++) {
    const r = await modelCall("anthropic", { matchId: "match-limit", user: "x".repeat(3000) });
    if (r.status === 402) { blocked = await r.json(); break; }
    assert.equal(r.status, 200);
  }
  assert.ok(blocked, "limit never triggered");
  assert.equal(blocked.error.name, "SpendLimitError"); assert.equal(blocked.error.scope, "match");
  const before = mock.requests.length;
  const again = await modelCall("anthropic", { matchId: "match-limit", user: "x".repeat(3000) });
  assert.equal(again.status, 402); assert.equal(mock.requests.length, before, "provider must not be called once the limit is reached");
  // a different match still works
  assert.equal((await modelCall("anthropic", { matchId: "match-other" })).status, 200);
});

test("limits can be lowered from the page but not raised above the server ceiling; total limit enforced", async () => {
  let r = await call("PUT", "/api/limits", { totalUsd: 1000, perMatchUsd: 1000 });
  let j = await r.json(); assert.equal(j.totalUsd, 1); assert.equal(j.perMatchUsd, 0.05);
  r = await call("PUT", "/api/limits", { totalUsd: 0 }); j = await r.json(); assert.equal(j.totalUsd, 0);
  r = await modelCall("openai", { matchId: "fresh" }); j = await r.json();
  assert.equal(r.status, 402); assert.equal(j.error.scope, "total");
  await call("PUT", "/api/limits", { totalUsd: 1 });
  assert.equal((await modelCall("openai", { matchId: "fresh2" })).status, 200);
});

test("unpriced model is refused", async () => {
  const r = await modelCall("openai", { model: "gpt-unknown-model", matchId: "m-unpriced" });
  const j = await r.json(); assert.equal(r.status, 402); assert.equal(j.error.scope, "pricing");
});

test("missing usage is charged at the worst case and flagged", async () => {
  const r = await modelCall("openai", { user: "NO_USAGE", matchId: "m-nousage" });
  const j = await r.json(); assert.equal(r.status, 200); assert.equal(j.usage, null); assert.equal(j.costEstimated, true); assert.ok(j.costUsd > 0);
});

test("provider error echoing the key is redacted everywhere", async () => {
  const r = await modelCall("openai", { user: "ECHO_KEY", matchId: "m-echo" });
  const text = await r.text(); assert.equal(r.status, 502); assert.ok(!text.includes(FAKE_KEYS.OPENAI_API_KEY)); assert.ok(text.includes("[redacted]"));
  const calls = await (await call("GET", "/api/model-calls?matchId=m-echo")).text();
  assert.ok(!calls.includes(FAKE_KEYS.OPENAI_API_KEY));
});

test("redirects from upstream are refused (no SSRF via redirect)", async () => {
  const r = await modelCall("openai", { user: "REDIRECT", matchId: "m-redirect" });
  assert.equal(r.status, 502);
});

test("custom endpoint must be allowlisted; credentials, queries and other hosts are refused", async () => {
  for (const customUrl of ["http://169.254.169.254/latest", "http://127.0.0.1:1/v1", mock.url + "/custom/v1?x=1", "http://user:pw@127.0.0.1/v1", "file:///etc/passwd", mock.url + "/openai/v1"]) {
    const r = await modelCall("custom", { customUrl });
    assert.ok([400, 403].includes(r.status), customUrl + " -> " + r.status);
  }
  assert.equal((await modelCall("custom", { customUrl: mock.url + "/custom/v1/" })).status, 200, "trailing slash normalised");
});

test("API requires the session token and refuses cross-origin writes, CORS preflight and foreign Host headers", async () => {
  let r = await fetch(base + "/api/runs"); assert.equal(r.status, 401);
  r = await call("PUT", "/api/runs/r1", { status: "x" }, { origin: "http://evil.example" }); assert.equal(r.status, 403);
  r = await fetch(base + "/api/model", { method: "OPTIONS", headers: { origin: "http://evil.example", "access-control-request-method": "POST" } });
  assert.equal(r.status, 403); assert.equal(r.headers.get("access-control-allow-origin"), null);
  const rebind = await rawRequest({ path: "/api/session", headers: { host: "attacker.example:8787" } });
  assert.equal(rebind.status, 421); assert.ok(!rebind.body.includes("token"));
  r = await call("POST", "/api/model", undefined, { "content-type": "text/plain" }); assert.equal(r.status, 415);
});

test("static server is an allowlist: no .env, server/, tests/, .git or traversal", async () => {
  fs.writeFileSync(path.join(__dirname, "..", ".env.test-probe"), "SECRET=1");
  try {
    for (const p of ["/.env", "/.env.test-probe", "/server/server.js", "/server/pricing.json", "/tests/server.test.js", "/.git/HEAD", "/package.json",
      "/js/../server/server.js", "/js/%2e%2e/server/server.js", "/js/..%2fserver%2fserver.js", "/index1.html", "/data/arena.sqlite"]) {
      const r = await rawRequest({ path: p, headers: { host: "127.0.0.1" } });
      assert.equal(r.status, 404, p + " -> " + r.status);
    }
  } finally { fs.unlinkSync(path.join(__dirname, "..", ".env.test-probe")); }
  const r = await fetch(base + "/"); assert.equal(r.status, 200);
  assert.ok((r.headers.get("content-security-policy") || "").includes("connect-src 'self'"));
  assert.equal((await fetch(base + "/js/api-client.js")).status, 200);
});

test("runs, events and matches persist and survive a server restart (recoverable runs)", async () => {
  let r = await call("PUT", "/api/runs/run-xyz", { kind: "round-robin", status: "running", config: { pairings: 3 }, agents: { w: { key: "should-be-stripped", model: "m" } } });
  assert.equal(r.status, 200);
  r = await call("POST", "/api/runs/run-xyz/events", { events: [{ eventId: "e1", eventType: "game_started" }, { eventId: "e2", eventType: "move_parsed", apiKey: "nope" }, { eventId: "e1", eventType: "dup" }] });
  assert.equal((await r.json()).added, 2);
  await call("PUT", "/api/matches/match-1", { runId: "run-xyz", status: "in_progress", white: "a", black: "b" });
  await app.close();
  ({ app, base, token } = await boot(env));
  const run = await (await call("GET", "/api/runs/run-xyz")).json();
  assert.equal(run.status, "running"); assert.deepEqual(run.config, { pairings: 3 }); assert.equal(run.agents.w.key, undefined);
  const events = await (await call("GET", "/api/runs/run-xyz/events")).json();
  assert.deepEqual(events.map(e => e.eventId), ["e1", "e2"]); assert.equal(events[1].apiKey, undefined);
  const list = await (await call("GET", "/api/runs")).json();
  assert.ok(list.find(x => x.id === "run-xyz" && x.eventCount === 2));
  assert.equal((await (await call("GET", "/api/matches/match-1")).json()).status, "in_progress");
  assert.equal((await call("GET", "/api/runs/nope")).status, 404);
  const spend = await (await call("GET", "/api/spend?matchId=match-limit")).json();
  assert.ok(spend.totalUsd > 0 && spend.matchUsd > 0, "spend ledger persisted across restart");
});

test("model_calls rows record ids, hashes and tokens; the database file never contains a key", async () => {
  const calls = await (await call("GET", "/api/model-calls")).json();
  const ok = calls.find(c => c.status === "ok" && c.provider === "anthropic");
  assert.ok(ok.response_id && ok.model_id && /^[0-9a-f]{64}$/.test(ok.prompt_hash) && ok.input_tokens > 0 && ok.output_tokens > 0);
  await app.close();
  const bytes = Buffer.concat(["", "-wal"].map(s => { try { return fs.readFileSync(env.ARENA_DB_FILE + s); } catch { return Buffer.alloc(0); } }));
  for (const k of Object.values(FAKE_KEYS)) assert.ok(!bytes.includes(Buffer.from(k)), "db contains " + k);
  ({ app, base, token } = await boot(env));
});

test("missing provider key gives a clear 412 and binding beyond loopback is refused by default", async () => {
  const e2 = makeEnv(path.join(tmp, "b.sqlite")); delete e2.MISTRAL_API_KEY;
  const b = await boot(e2);
  const r = await fetch(b.base + "/api/model", { method: "POST", headers: { "content-type": "application/json", "x-arena-token": b.token },
    body: JSON.stringify({ provider: "mistral", model: "ministral-14b-latest", system: "s", user: "u" }) });
  assert.equal(r.status, 412); assert.match((await r.json()).error.message, /MISTRAL_API_KEY/);
  await b.app.close();
  await assert.rejects(createServer({ env: makeEnv(path.join(tmp, "c.sqlite"), { ARENA_HOST: "0.0.0.0" }) }).listen(), /ARENA_ALLOW_REMOTE/);
});

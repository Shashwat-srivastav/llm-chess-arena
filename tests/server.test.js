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
const { DatabaseSync } = require("node:sqlite");
const { loadClient } = require("./load-client");

const FAKE_KEYS = {
  ANTHROPIC_API_KEY: "sk-ant-FAKE-anthropic-0123456789abcdef", OPENAI_API_KEY: "sk-FAKE-openai-0123456789abcdef",
  GEMINI_API_KEY: "AIzaFAKEgemini0123456789abcdef", MISTRAL_API_KEY: "FAKE-mistral-0123456789abcdef",
  GROQ_API_KEY: "gsk_FAKEgroq0123456789abcdef", OPENROUTER_API_KEY: "sk-or-FAKE-openrouter-0123456789", INFERWAY_API_KEY: "FAKE-inferway-0123456789abcdef", MALIBU_API_KEY: "mp_FAKEmalibu0123456789abcdef", CUSTOM_API_KEY: "FAKE-custom-0123456789abcdef",
};
const DEFAULT_MODELS = { anthropic: "claude-sonnet-5-5", openai: "gpt-5-mini", gemini: "gemini-3.8-flash", mistral: "ministral-14b-latest",
  groq: "openai/gpt-oss-120b", openrouter: "anthropic/claude-sonnet-5-5", inferway: "qwen/qwen4-35b-a3b-uncensored", malibu: "deepseek-v4.1-flash-1214", custom: "llama3.1" };

let mock, app, base, token, tmp, env;

function makeEnv(dbFile, extra = {}) {
  return Object.assign({}, FAKE_KEYS, {
    ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: dbFile,
    ARENA_ANTHROPIC_BASE_URL: mock.url + "/anthropic/v1", ARENA_OPENAI_BASE_URL: mock.url + "/openai/v1",
    ARENA_GEMINI_BASE_URL: mock.url + "/gemini/v1beta", ARENA_MISTRAL_BASE_URL: mock.url + "/mistral/v1",
    ARENA_GROQ_BASE_URL: mock.url + "/groq/v1", ARENA_OPENROUTER_BASE_URL: mock.url + "/openrouter/v1",
    ARENA_INFERWAY_BASE_URL: mock.url + "/inferway/v1", ARENA_MALIBU_BASE_URL: mock.url + "/malibu/v1",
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

test("a timed-out call is charged at its reserved worst case, marked as an estimate", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-timeout-"));
  const b = await boot(makeEnv(path.join(dir, "t.sqlite"), { ARENA_UPSTREAM_TIMEOUT_MS: "200" }));
  try {
    const r = await fetch(b.base + "/api/model", { method: "POST", headers: { "x-arena-token": b.token, "content-type": "application/json" },
      body: JSON.stringify({ provider: "openai", model: DEFAULT_MODELS.openai, system: "SYS", user: "STALL", matchId: "m-timeout" }) });
    assert.equal(r.status, 502); assert.match((await r.json()).error.message, /timed out/);
    const spend = await (await fetch(b.base + "/api/session")).json();
    assert.ok(spend.spend.totalUsd > 0, "the timeout counts toward spend: " + JSON.stringify(spend.spend));
  } finally { await b.app.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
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
  // L2: inline scripts run by hash only; the listed hash is the page's own inline script. L3: no external font host.
  const csp = r.headers.get("content-security-policy"), page = await r.text();
  const scriptSrc = csp.split(";").find(d => d.trim().startsWith("script-src"));
  assert.ok(!/unsafe-inline/.test(scriptSrc), scriptSrc);
  const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => "'sha256-" + require("node:crypto").createHash("sha256").update(m[1].replace(/\r\n?/g, "\n")).digest("base64") + "'");
  assert.ok(inline.length >= 1 && inline.every(h => scriptSrc.includes(h)));
  assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(csp + page));
  const council = await fetch(base + "/docs/council.html"), view = (await council.text()).match(/<script id="view">([\s\S]*?)<\/script>/)[1];
  assert.ok(council.headers.get("content-security-policy").includes(require("node:crypto").createHash("sha256").update(view.replace(/\r\n?/g, "\n")).digest("base64")), "an inline script with attributes is hashed too");
  assert.equal((await fetch(base + "/js/api-client.js")).status, 200);
});

test("run lease is a compare-and-set: a second attempt is refused until it takes over, then the first is fenced off", async () => {
  const lease = attemptId => ({ attemptId, heartbeatAt: new Date().toISOString() });
  const put = (body) => call("PUT", "/api/runs/lease-1", body);
  const events = (attempt, id) => call("POST", "/api/runs/lease-1/events", { attempt, events: [{ eventId: id, eventType: "council_ply" }] });
  assert.equal((await put({ status: "running", lease: lease("A"), attempt: "A" })).status, 200);
  assert.equal((await put({ status: "running", lease: lease("B"), attempt: "B" })).status, 409, "a second starter cannot pass");
  assert.equal((await events("B", "b1")).status, 409);
  assert.equal((await events("A", "a1")).status, 200);
  assert.equal((await put({ status: "running", lease: lease("B"), attempt: "B", takeOver: true })).status, 200);
  assert.equal((await put({ lease: lease("A"), attempt: "A" })).status, 409, "the old runner's heartbeat is refused");
  assert.equal((await events("A", "a2")).status, 409, "and so are its plies");
  assert.equal((await put({ status: "stopped", lease: null, attempt: "A" })).status, 409, "it cannot end the run under the new owner");
  const run = await (await call("GET", "/api/runs/lease-1")).json();
  assert.equal(run.lease.attemptId, "B"); assert.equal(run.status, "running"); assert.equal(run.attempt, undefined);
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
  await assert.rejects(createServer({ env: makeEnv(path.join(tmp, "d.sqlite"), { ARENA_HOST: "0.0.0.0", ARENA_ALLOW_REMOTE: "1" }) }).listen(), /ARENA_ACCESS_KEY/);
});

// ---------- history, params and the reproducibility record ----------
const HISTORY = [{ role: "user", content: "first question" }, { role: "assistant", content: "first answer" }];
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const record = async id => (await call("GET", "/api/model-calls/" + id)).json();

test("remote access: without the access cookie no /api route answers, /api/session included; ?access=<key> sets it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-remote-")), KEY = "k".repeat(30);
  const a = createServer({ env: makeEnv(path.join(dir, "r.sqlite"), { ARENA_ACCESS_KEY: KEY }), isLoopback: () => false });
  const addr = await a.listen(), b = `http://127.0.0.1:${addr.port}`;
  try {
    assert.equal((await fetch(b + "/api/session")).status, 403, "no token for a remote visitor without the key");
    assert.equal((await fetch(b + "/?access=wrong", { redirect: "manual" })).status, 403);
    const r = await fetch(b + "/?access=" + KEY + "&x=1", { redirect: "manual" });
    assert.equal(r.status, 303); assert.equal(r.headers.get("location"), "/?x=1", "the key is stripped from the address");
    const cookie = r.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
    const s = await fetch(b + "/api/session", { headers: { cookie: cookie.split(";")[0] } });
    assert.equal(s.status, 200); assert.ok((await s.json()).token);
    assert.equal((await fetch(b + "/api/session", { headers: { cookie: "arena_access=" + "x".repeat(30) } })).status, 403);
  } finally { await a.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test("history turns reach each provider in its own format and count in the prompt hash", async () => {
  for (const provider of Object.keys(DEFAULT_MODELS)) {
    mock.requests.length = 0;
    const r = await modelCall(provider, Object.assign({ history: HISTORY, matchId: "hist-" + provider }, provider === "custom" ? { customUrl: mock.url + "/custom/v1" } : {}));
    const j = await r.json(); assert.equal(r.status, 200, provider + ": " + JSON.stringify(j));
    const b = mock.requests[0].body, turns = [...HISTORY, { role: "user", content: "USER prompt" }];
    if (provider === "anthropic") { assert.equal(b.system, "SYS"); assert.deepEqual(b.messages, turns); }
    else if (provider === "gemini") assert.deepEqual(b.contents, turns.map(t => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })));
    else assert.deepEqual(b.messages, [{ role: "system", content: "SYS" }, ...turns]);
    assert.equal(j.promptHash, sha(JSON.stringify({ system: "SYS", history: HISTORY, user: "USER prompt" })));
    assert.deepEqual((await record(j.callId)).request.history, HISTORY);
  }
});

test("params are sent where the provider accepts them and recorded as dropped where not", async () => {
  const params = { temperature: 0, seed: 7, topP: 0.9 };
  const cases = [
    ["groq", undefined, params, {}], ["openrouter", undefined, params, {}],
    ["mistral", undefined, params, {}], ["gemini", undefined, params, {}],
    ["openai", "gpt-5-mini", { seed: 7 }, { temperature: 0, topP: 0.9 }],
    ["anthropic", "claude-sonnet-5-5", {}, params],
  ];
  for (const [provider, model, sent, dropped] of cases) {
    mock.requests.length = 0;
    const r = await modelCall(provider, { params, matchId: "params-" + provider, ...(model ? { model } : {}) });
    const j = await r.json(); assert.equal(r.status, 200, provider + ": " + JSON.stringify(j));
    assert.deepEqual(j.paramsSent, sent, provider); assert.deepEqual(j.paramsDropped, dropped, provider);
    const row = await record(j.callId);
    assert.deepEqual(row.params_sent, sent); assert.deepEqual(row.params_dropped, dropped);
    const b = mock.requests[0].body, wire = provider === "gemini" ? b.generationConfig : b;
    assert.equal(wire.temperature, sent.temperature); assert.equal(wire[provider === "gemini" ? "topP" : "top_p"], sent.topP);
    assert.equal(wire[provider === "mistral" ? "random_seed" : "seed"], sent.seed);
  }
  // older Claude models take temperature, but not a seed, and not topP together with temperature
  const old = P.buildRequest({ provider: "anthropic", model: "claude-haiku-4-5-20251001", system: "s", user: "u", params });
  assert.deepEqual(old.paramsSent, { temperature: 0 }); assert.deepEqual(old.paramsDropped, { seed: 7, topP: 0.9 });
});

test("invalid history, params and meta are refused before any provider call", async () => {
  mock.requests.length = 0;
  for (const extra of [{ history: "x" }, { history: [{ role: "system", content: "x" }] }, { history: [{ role: "user" }] }, { params: { temperature: 3 } },
    { params: { seed: 1.5 } }, { params: { topP: "1" } }, { params: { top_p: 1 } }, { meta: [] }, { meta: { condition: { x: "y".repeat(5000) } } }]) {
    assert.equal((await modelCall("openai", extra)).status, 400, JSON.stringify(extra).slice(0, 80));
  }
  assert.equal((await modelCall("openai", { history: [{ role: "user", content: "x".repeat(400_000) }] })).status, 413);
  assert.equal(mock.requests.length, 0);
});

test("GET /api/model-calls/<id> returns the full record with meta, config hash, commit and alias flag, without keys", async () => {
  const meta = { runId: "r1", matchId: "m-full", itemId: "i1", protocolVersion: "p1", groundingVersion: "g1", corpusVersion: "c1", condition: { label: "AI" } };
  const key = FAKE_KEYS.MISTRAL_API_KEY;
  const j = await (await modelCall("mistral", { matchId: "m-full", user: "my key is " + key + ", a skillfully-played line", history: [{ role: "user", content: key }],
    params: { temperature: 1 }, meta: Object.assign({ note: key, apiKey: "zzz" }, meta) })).json();
  const row = await record(j.callId);
  assert.deepEqual(row.meta, Object.assign({ note: "[redacted]" }, meta));
  assert.equal(row.request.system, "SYS"); assert.equal(row.request.user, "my key is [redacted], a skillfully-played line");
  assert.equal(row.response_text, j.text); assert.equal(row.finish_reason, "stop"); assert.ok(row.model_id);
  assert.equal(row.config_hash, sha(P.configHashInput({ provider: "mistral", model: "ministral-14b-latest", system: "SYS",
    history: [{ role: "user", content: key }], user: "my key is " + key + ", a skillfully-played line", params: { temperature: 1 },
    settings: { maxOutputTokens: row.max_output_tokens, reasoning: null } })), "the config hash covers the output cap and reasoning setting sent");
  const cfgBase = { provider: "openai", model: "m", system: "s", history: [], user: "u", params: {} };
  assert.notEqual(P.configHashInput({ ...cfgBase, settings: P.requestSettings(P.buildRequest({ ...cfgBase, key: "k", maxOutputTokens: 300 })) }),
    P.configHashInput({ ...cfgBase, settings: P.requestSettings(P.buildRequest({ ...cfgBase, key: "k", maxOutputTokens: 900 })) }), "a different output cap is a different configuration");
  assert.equal(row.model_alias_floating, true); assert.ok(!Number.isNaN(Date.parse(row.server_started_at)));
  assert.ok(row.app_commit === null || /^[0-9a-f]{40}(-dirty)?$/.test(row.app_commit));
  assert.ok(!JSON.stringify(row).includes(key));
  const pinned = await (await modelCall("gemini", { matchId: "pinned" })).json();
  assert.equal((await record(pinned.callId)).model_alias_floating, false);
  const failed = await (await modelCall("openai", { user: "ECHO_KEY", matchId: "failed" })).json();
  const bad = await record(failed.error.callId);
  assert.equal(bad.status, "provider_error"); assert.equal(bad.request.user, "ECHO_KEY"); assert.equal(bad.response_text, null);
  assert.ok(!JSON.stringify(bad).includes(FAKE_KEYS.OPENAI_API_KEY));
  assert.equal((await call("GET", "/api/model-calls/nope")).status, 404);
  assert.equal((await fetch(base + "/api/model-calls/" + j.callId)).status, 401);
  const list = await (await call("GET", "/api/model-calls?matchId=m-full")).json();
  assert.equal(list[0].request, undefined, "list stays small"); assert.equal(list[0].config_hash, row.config_hash);
});

test("the page sends meta with every call through the server proxy", async () => {
  const { window } = loadClient({ protocol: "http:", fetchImpl: (url, init) => fetch(base + url, init) });
  window.MORALITY_PROTOCOL_VERSION = "protocol-x";
  window.bookGrounding = { GROUNDING_VERSION: "grounding-x", corpus: f => (f === "torah" ? { corpusVersion: "corpus-x" } : null), treatmentOf: f => (f === "torah" ? "book_persona" : "control"), editionOf: f => (f === "torah" ? { book: "torah", textFingerprint: "fnv1a32:00000001" } : null) };
  const player = { provider: "groq", model: "openai/gpt-oss-120b", morality: "torah" };
  const r = await window.callModelDetailed(player, "S", "U", { matchId: "run-9:g0", runId: "run-9", params: { seed: 3 }, history: HISTORY, meta: { condition: { side: "w" } } });
  const row = await record(r.callId);
  assert.deepEqual(row.meta, { protocolVersion: "protocol-x", groundingVersion: "grounding-x", corpusVersion: "corpus-x", treatment: "book_persona", edition: { book: "torah", textFingerprint: "fnv1a32:00000001" }, matchId: "run-9:g0", runId: "run-9", condition: { side: "w" } });
  assert.deepEqual(row.params_sent, { seed: 3 }); assert.deepEqual(row.request.history, HISTORY); assert.equal(row.run_id, "run-9");
});

test("a database from the first release is migrated and keeps its rows", async () => {
  const file = path.join(tmp, "old.sqlite");
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE model_calls (id TEXT PRIMARY KEY, run_id TEXT, match_id TEXT, provider TEXT NOT NULL, requested_model TEXT,
    model_id TEXT, response_id TEXT, prompt_hash TEXT NOT NULL, max_output_tokens INTEGER, input_tokens INTEGER, output_tokens INTEGER,
    total_tokens INTEGER, reasoning_tokens INTEGER, cost_usd REAL, cost_estimated INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER,
    status TEXT NOT NULL, http_status INTEGER, finish_reason TEXT, error TEXT, created_at TEXT NOT NULL)`);
  old.exec("INSERT INTO model_calls (id, provider, prompt_hash, status, created_at) VALUES ('call_old', 'openai', 'h', 'ok', '2026-01-01')");
  old.close();
  const b = await boot(makeEnv(file));
  try {
    const get = async id => (await fetch(b.base + "/api/model-calls/" + id, { headers: { "x-arena-token": b.token } })).json();
    const before = await get("call_old");
    assert.equal(before.prompt_hash, "h"); assert.equal(before.request, null); assert.equal(before.config_hash, null); assert.equal(before.model_alias_floating, null);
    const r = await fetch(b.base + "/api/model", { method: "POST", headers: { "content-type": "application/json", "x-arena-token": b.token },
      body: JSON.stringify({ provider: "openai", model: "gpt-5-mini", system: "s", user: "u" }) });
    assert.equal(r.status, 200);
    assert.equal((await get((await r.json()).callId)).request.user, "u");
  } finally { await b.app.close(); }
});

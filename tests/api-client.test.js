"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { startMockProvider } = require("./mock-provider");
const { loadClient } = require("./load-client");

let mock;
test.before(async () => { mock = await startMockProvider(); });
test.after(() => mock.close());

// In browser-direct mode the adapters use the real provider hosts; redirect them to the mock.
function routedFetch(map) {
  return (url, init) => {
    for (const [from, to] of Object.entries(map)) if (String(url).startsWith(from)) return fetch(to + String(url).slice(from.length), init);
    return Promise.reject(new Error("blocked in test: " + url));
  };
}
const ROUTES = () => ({ "https://api.anthropic.com/v1": mock.url + "/anthropic/v1", "https://api.openai.com/v1": mock.url + "/openai/v1",
  "https://generativelanguage.googleapis.com/v1beta": mock.url + "/gemini/v1beta" });
const player = (provider, model, key = "sk-FAKE-browser-key-0123456789") => ({ provider, model, key, url: "", human: false });

test("file:// fallback: callModelDetailed captures usage, ids and prompt hash with output caps", async () => {
  const { window } = loadClient({ fetchImpl: routedFetch(ROUTES()) });
  assert.equal(await window.arenaApi.ready, "browser-direct");
  for (const [prov, model] of [["anthropic", "claude-sonnet-5-5"], ["openai", "gpt-5-mini"], ["gemini", "gemini-3.8-flash"]]) {
    mock.requests.length = 0;
    const r = await window.callModelDetailed(player(prov, model), "SYS", "USER", { matchId: "m1" });
    assert.ok(r.text.includes("MOVE:")); assert.ok(r.usage.inputTokens > 0); assert.ok(r.responseId); assert.ok(r.modelId);
    assert.equal(r.promptHash, crypto.createHash("sha256").update(JSON.stringify({ system: "SYS", user: "USER" })).digest("hex"));
    assert.equal(r.via, "browser-direct"); assert.equal(typeof r.costUsd, "number");
    const b = mock.requests[0].body;
    if (prov === "anthropic") { assert.equal(b.max_tokens, 1024); assert.equal(b.thinking, undefined); assert.equal(mock.requests[0].headers["anthropic-dangerous-direct-browser-access"], "true"); }
    if (prov === "openai") assert.equal(b.reasoning_effort, "low");
    if (prov === "gemini") assert.equal(b.generationConfig.thinkingConfig.thinkingLevel, "low");
  }
});

test("legacy callModel-style text access and SpendLimitError in the fallback", async () => {
  const { window, localStorage } = loadClient({ fetchImpl: routedFetch(ROUTES()) });
  await window.arenaApi.setLimits({ totalUsd: 1, perMatchUsd: 0.02 });
  let err = null;
  for (let i = 0; i < 100 && !err; i++) {
    try { await window.callModelDetailed(player("anthropic", "claude-sonnet-5-5"), "S", "x".repeat(3000), { matchId: "mm" }); }
    catch (e) { err = e; }
  }
  assert.ok(err); assert.equal(err.name, "SpendLimitError"); assert.equal(err.scope, "match");
  assert.ok(err instanceof window.SpendLimitError);
  for (const v of localStorage.values()) assert.ok(!v.includes("sk-FAKE-browser-key"), "key stored in localStorage");
  await assert.rejects(window.callModelDetailed(player("openai", "not-in-pricing"), "S", "U", { matchId: "z" }), e => e.name === "SpendLimitError" && e.scope === "pricing");
});

test("provider error messages are redacted in the fallback", async () => {
  const { window } = loadClient({ fetchImpl: routedFetch(ROUTES()) });
  await assert.rejects(window.callModelDetailed(player("openai", "gpt-5-mini"), "S", "ECHO_KEY", { matchId: "e" }),
    e => e.name === "ProviderError" && !e.message.includes("sk-FAKE-browser-key") && e.message.includes("[redacted]"));
});

test("runStore + persistEvent work without IndexedDB (localStorage) and strip secrets", async () => {
  const { window, localStorage } = loadClient();
  assert.equal(await window.runStore.available(), true);
  await window.runStore.saveRun({ id: "run-1", kind: "round-robin", status: "running", agents: { w: { key: "secret-key-value", model: "m" } } });
  await window.runStore.appendEvent("run-1", { eventId: "e1", eventType: "x" });
  window.persistEvent({ eventId: "e2", experimentId: "run-1", eventType: "y", rawPayload: { apiKey: "secret-key-value" } });
  await window.arenaApi.flushEvents();
  const run = await window.runStore.getRun("run-1");
  assert.equal(run.status, "running"); assert.equal(run.agents.w.key, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify((await window.runStore.listEvents("run-1")).map(e => e.eventId))), ["e1", "e2"]);
  const recoverable = await window.runStore.listRecoverable();
  assert.ok(recoverable.find(r => r.id === "run-1" && r.eventCount === 2));
  for (const v of localStorage.values()) assert.ok(!v.includes("secret-key-value"));
  window.persistEvent(null); // must not throw
});

test("pure-JS SHA-256 fallback matches node:crypto", async () => {
  const { window } = loadClient();
  const sub = globalThis.crypto.subtle;
  for (const s of ["", "abc", "ünïcødé ♞ chess", "x".repeat(1000), "a".repeat(55), "a".repeat(56), "a".repeat(64)]) {
    const want = crypto.createHash("sha256").update(s).digest("hex");
    assert.equal(await window.arenaApi.sha256Hex(s), want);
  }
  // force the fallback path
  const { window: w2 } = loadClient();
  w2.crypto = { subtle: undefined, randomUUID: () => "u" };
  assert.equal(await w2.arenaApi.sha256Hex("ünïcødé ♞"), crypto.createHash("sha256").update("ünïcødé ♞").digest("hex"));
  assert.ok(sub);
});

test("file:// fallback: history and params reach the provider and the local record has no key", async () => {
  const { window } = loadClient({ fetchImpl: routedFetch(ROUTES()) });
  const saved = [];
  // no IndexedDB in this context, so observe the record at the point it is stripped
  const strip = window.ArenaProviders.stripSecrets;
  window.ArenaProviders.stripSecrets = v => { if (v && v.requestedModel) saved.push(v); return strip(v); };
  mock.requests.length = 0;
  const history = [{ role: "user", content: "q" }, { role: "assistant", content: "a" }];
  const r = await window.callModelDetailed(player("openai", "gpt-5-mini"), "SYS", "USER", { matchId: "h", history, params: { temperature: 1, seed: 2 }, meta: { itemId: "i" } });
  assert.deepEqual(mock.requests[0].body.messages.slice(1, 3), history);
  assert.equal(mock.requests[0].body.seed, 2); assert.equal(mock.requests[0].body.temperature, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify([r.paramsSent, r.paramsDropped])), [{ seed: 2 }, { temperature: 1 }]);
  assert.equal(r.promptHash, crypto.createHash("sha256").update(JSON.stringify({ system: "SYS", history, user: "USER" })).digest("hex"));
  assert.match(r.configHash, /^[0-9a-f]{64}$/);
  assert.equal(saved[0].meta.itemId, "i"); assert.equal(saved[0].request.user, "USER"); assert.equal(saved[0].responseText, r.text);
  assert.ok(!JSON.stringify(saved[0]).includes("sk-FAKE-browser-key"));
});

// A hosted copy (no local server behind /api/session): bring your own key. The key goes only to the provider chosen,
// never to the host, and the local record keeps no key.
test("served without the local server: bring your own key, sent only to the provider", async () => {
  for (const session of [async () => ({ ok: false, status: 404 }), async () => { throw new Error("offline"); },
    async () => ({ ok: true, json: async () => ({ not: "the arena" }) })]) {
    const urls = [], routed = routedFetch(ROUTES());
    const { window } = loadClient({ protocol: "https:", fetchImpl: (url, init) => { urls.push(String(url)); return String(url) === "/api/session" ? session(url, init) : routed(url, init); } });
    assert.equal(await window.arenaApi.ready, "browser-direct");
    mock.requests.length = 0;
    const r = await window.callModelDetailed(player("openai", "gpt-5-mini"), "S", "U", { matchId: "m1" });
    assert.ok(r.text.includes("MOVE:")); assert.equal(r.via, "browser-direct");
    assert.deepEqual(urls, ["/api/session", "https://api.openai.com/v1/chat/completions"]);
    assert.equal(mock.requests[0].headers.authorization, "Bearer sk-FAKE-browser-key-0123456789");
    assert.ok(window.arenaApi.lastCall() && !JSON.stringify(window.arenaApi.lastCall()).includes("sk-FAKE"), "the recorded call keeps no key");
  }
});

test("the page has no provider adapter of its own: only js/api-client.js can reach a provider", () => {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.doesNotMatch(html, /api\.(anthropic|openai|mistral|groq|inferway|malibu)\.|openrouter\.ai|generativelanguage/);
});


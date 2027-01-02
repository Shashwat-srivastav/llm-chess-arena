/* LLM Chess Arena API client.
 * Provides window.callModelDetailed, window.runStore, window.persistEvent, window.SpendLimitError and
 * window.arenaApi. Two modes, chosen once at load:
 *  - "server-proxy": the page is served by server/server.js. Model calls go to /api/model; the server
 *    holds every provider key (from .env), enforces output and spend limits and records each call in
 *    SQLite. The browser never sends or sees a key.
 *  - "read-only": the page is served over http(s) without the local server (for example a static host).
 *    No key entry and no provider call from the browser; experiments run only from the local server.
 *  - "browser-direct": the page was opened from disk (file://). INSECURE FALLBACK: the key typed into
 *    the page is sent from this browser straight to the provider. The same output limits apply and spend
 *    limits are enforced here against a localStorage ledger.
 * Depends on js/provider-adapters.js (window.ArenaProviders), loaded first.
 */
(function () {
  "use strict";
  const P = window.ArenaProviders;
  if (!P) { console.error("api-client: js/provider-adapters.js must load first"); return; }

  // Copy of server/pricing.json for the file:// fallback (fetch cannot read local files there).
  // tests/pricing-sync.test.js fails if this drifts from server/pricing.json. PRICES ARE UNVERIFIED.
  const DEFAULT_PRICING = {
    verified: false, allowUnpriced: false,
    models: {
      "anthropic/claude-sonnet-5-5": { inputPerMTok: 3.0, outputPerMTok: 15.0 },
      "openai/gpt-5-mini": { inputPerMTok: 0.25, outputPerMTok: 2.0 },
      "groq/openai/gpt-oss-120b": { inputPerMTok: 0.15, outputPerMTok: 0.75 },
      "groq/openai/gpt-oss-20b": { inputPerMTok: 0.075, outputPerMTok: 0.3 },
      "groq/qwen/qwen3.8-27b": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "inferway/qwen/qwen4-35b-a3b-uncensored": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier (1.5M tokens/day, checked 2027-01-01); uncensored fine-tune, for pipeline trials only; enter real prices if you pay" },
      "malibu/deepseek-v4.1-flash-1214": { inputPerMTok: 0.099, outputPerMTok: 0.395, _note: "Malibu pay-as-you-go price from malibu.tech/plans (2027-01-01); other Malibu models need a price added before use" },
      "gemini/gemini-3.8-flash": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemini-3.5-flash": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemini-3.5-flash-lite": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemini-3-flash-preview": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemini-3.1-flash-lite": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemini-flash-latest": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemma-4-31b-it": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "gemini/gemma-4-26b-a4b-it": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "mistral/ministral-14b-latest": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "mistral/ministral-8b-latest": { inputPerMTok: 0, outputPerMTok: 0, _note: "free tier on this account (2026-12-31): not billed; enter real prices if you move to a paid plan" },
      "openrouter/anthropic/claude-sonnet-5-5": { inputPerMTok: 3.0, outputPerMTok: 15.0 },
      "custom/*": { inputPerMTok: 0, outputPerMTok: 0 },
    },
  };
  const DEFAULT_LIMITS = { totalUsd: 5, perMatchUsd: 0.5 };
  const LS = { ledger: "arena.spendLedger.v1", limits: "arena.spendLimits.v1", runs: "arena.runStore.v1" };

  class SpendLimitError extends Error {
    constructor(message, scope, spend) { super(message); this.name = "SpendLimitError"; this.scope = scope || null; this.spend = spend || null; }
  }
  class ProviderError extends Error {
    constructor(message, status) { super(message); this.name = "ProviderError"; this.status = status || null; }
  }

  // ---------- SHA-256 (WebCrypto when available, small pure-JS fallback otherwise) ----------
  function sha256Fallback(str) {
    const bytes = new TextEncoder().encode(str), K = new Uint32Array([
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,
      0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,
      0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,
      0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const len = bytes.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
    padded.set(bytes); padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 8, Math.floor(len / 0x20000000)); dv.setUint32(padded.length - 4, (len << 3) >>> 0);
    const W = new Uint32Array(64), rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < padded.length; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i-15], 7) ^ rotr(W[i-15], 18) ^ (W[i-15] >>> 3), s1 = rotr(W[i-2], 17) ^ rotr(W[i-2], 19) ^ (W[i-2] >>> 10);
        W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, x => x.toString(16).padStart(8, "0")).join("");
  }
  async function sha256Hex(str) {
    try {
      if (window.crypto?.subtle) {
        const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
      }
    } catch { /* insecure context: fall through */ }
    return sha256Fallback(str);
  }
  const promptHash = (system, user, history) => sha256Hex(P.promptHashInput(system, user, history));

  // ---------- storage helpers ----------
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

  // ---------- mode detection ----------
  const state = { mode: "detecting", session: null, token: null, lastCall: null, lastSpend: null, matchId: null };
  const ready = (async () => {
    if (!/^https?:$/.test(location.protocol)) { state.mode = "browser-direct"; return state.mode; }
    try {
      const r = await fetch("/api/session", { cache: "no-store", credentials: "same-origin" });
      const j = r.ok ? await r.json() : null;
      if (j && j.arena && j.token) { state.mode = "server-proxy"; state.session = j; state.token = j.token; state.lastSpend = j.spend; return state.mode; }
    } catch { /* no server */ }
    // Served from somewhere without the local server: read-only, so no key ever enters a hosted page.
    state.mode = "read-only"; return state.mode;
  })();
  const READ_ONLY_TEXT = "Read-only copy: this page is not served by the local server. It takes no API keys and makes no model calls. "
    + "Experiments run only from the local server (npm start, then http://127.0.0.1:8787).";
  // The buttons that start or resume an experiment. Blocked by a capture listener too, since other scripts re-enable them.
  const RUN_BUTTONS = "#start,#runExperiment,#tourStart,#tourResume";
  function applyReadOnly() {
    if (state.mode !== "read-only") return;
    for (const key of document.querySelectorAll("input.key, input.t-key")) {
      key.value = ""; key.disabled = true; key.hidden = true;
      (key.labels || []).forEach(l => { l.hidden = true; });
    }
    for (const b of document.querySelectorAll(RUN_BUTTONS)) { b.disabled = true; b.title = READ_ONLY_TEXT; }
    const banner = document.getElementById("readOnlyNotice");
    if (banner) { banner.textContent = READ_ONLY_TEXT; banner.hidden = false; }
  }

  /** Reads the session again: after the server restarts (npm start restarts it on a code change) the token is new. */
  async function refreshSession() {
    const r = await fetch("/api/session", { cache: "no-store", credentials: "same-origin" });
    const j = r.ok ? await r.json() : null;
    if (j && j.arena && j.token) { state.session = j; state.token = j.token; state.lastSpend = j.spend; }
    return j;
  }
  async function api(method, path, body, retried = false) {
    const r = await fetch(path, { method, cache: "no-store", credentials: "same-origin",
      headers: Object.assign({ "x-arena-token": state.token || "" }, body !== undefined ? { "content-type": "application/json" } : {}),
      body: body !== undefined ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* empty */ }
    if (r.status === 401 && j?.error?.name === "AuthError" && !retried && state.mode === "server-proxy") {
      try { await refreshSession(); } catch { /* the server is still starting */ }
      return api(method, path, body, true);
    }
    if (!r.ok) {
      const e = j?.error || {};
      if (e.name === "SpendLimitError") throw new SpendLimitError(e.message, e.scope, e.spend);
      const err = new (e.name === "ProviderError" ? ProviderError : Error)(e.message || "HTTP " + r.status, r.status);
      err.name = e.name || err.name; err.status = r.status;
      if (e.providerStatus) err.providerStatus = e.providerStatus;
      if (e.retryAfterMs != null) err.retryAfterMs = e.retryAfterMs;
      if (e.callId) err.callId = e.callId;
      throw err;
    }
    return j;
  }

  // ---------- spend (fallback ledger; the server keeps its own) ----------
  function localLimits() { return Object.assign({}, DEFAULT_LIMITS, lsGet(LS.limits, {})); }
  function localLedger() { return Object.assign({ totalUsd: 0, calls: 0, matches: {} }, lsGet(LS.ledger, {})); }
  const localReserved = { total: 0, byMatch: new Map() };
  function localSpendSnapshot(matchId) {
    const l = localLedger(), lim = localLimits();
    return { totalUsd: l.totalUsd, totalCalls: l.calls, matchId: matchId || null, matchUsd: matchId ? (l.matches[matchId]?.usd || 0) : null,
      matchCalls: matchId ? (l.matches[matchId]?.calls || 0) : null, limits: { totalUsd: lim.totalUsd, perMatchUsd: lim.perMatchUsd } };
  }

  // ---------- model calls ----------
  function defaultMatchId(opts) { return opts.matchId ?? window.activeExperimentId ?? null; }

  // Optional override ("low" | "medium" | "high" | "off"); unset means the default (server: ARENA_REASONING_EFFORT).
  const reasoningEffort = (p, opts) => opts.reasoningEffort ?? p.reasoningEffort ?? window.arenaReasoningEffort;

  /** Which protocol, grounding and book corpus produced this prompt; stored with the call. */
  function callMeta(p, opts, matchId) {
    const grounding = window.bookGrounding;
    const book = p.morality && p.morality !== "none" ? grounding?.corpus?.(p.morality) : null;
    return Object.assign({
      // index.html declares this with const, which other scripts see by name but not as a window property.
      protocolVersion: typeof MORALITY_PROTOCOL_VERSION === "string" ? MORALITY_PROTOCOL_VERSION : window.MORALITY_PROTOCOL_VERSION ?? null,
      groundingVersion: grounding?.GROUNDING_VERSION ?? null,
      corpusVersion: book ? book.corpusVersion || "book-corpus-v1" : null,
      treatment: grounding?.treatmentOf ? grounding.treatmentOf(p.morality) : null,
      edition: (book || grounding?.isControlArm?.(p.morality)) && grounding?.editionOf ? grounding.editionOf(p.morality) : null,
      matchId, runId: opts.runId ?? null,
    }, opts.meta);
  }

  async function callViaServer(p, system, user, opts) {
    const matchId = defaultMatchId(opts);
    const body = { provider: p.provider, model: p.model, system, user, matchId, runId: opts.runId ?? null, maxOutputTokens: opts.maxOutputTokens,
      history: opts.history, params: opts.params, meta: callMeta(p, opts, matchId) };
    const effort = reasoningEffort(p, opts); if (effort) body.reasoningEffort = effort;
    if (p.provider === "custom") body.customUrl = p.url;
    // p.key is deliberately never sent: the server uses its own key.
    const j = await api("POST", "/api/model", body);
    state.lastSpend = j.spend; state.matchId = matchId;
    return j;
  }

  async function callDirect(p, system, user, opts) {
    const matchId = defaultMatchId(opts);
    if (p.provider === "custom" && !(typeof validateCustomEndpoint === "function" ? validateCustomEndpoint(p.url) : /^https?:\/\//.test(p.url || "")))
      throw new Error("Custom endpoint must be an http(s) base URL without credentials or fragments");
    if (!p.key && p.provider !== "custom") throw new Error("No API key entered for " + p.provider);
    const history = opts.history || [], params = opts.params || {};
    const hash = await promptHash(system, user, history);
    const req = P.buildRequest({ provider: p.provider, model: p.model, system, user, history, params, key: p.key, baseUrl: p.provider === "custom" ? p.url : null, browser: true, maxOutputTokens: opts.maxOutputTokens, reasoningEffort: reasoningEffort(p, opts) });
    const configHash = await sha256Hex(P.configHashInput({ provider: p.provider, model: p.model, system, history, user, params, settings: P.requestSettings(req) }));
    const pricing = DEFAULT_PRICING, price = P.lookupPrice(pricing, p.provider, p.model);
    const lim = localLimits(), ledger = localLedger();
    if (!price && !pricing.allowUnpriced) throw new SpendLimitError(`No price for ${p.provider}/${p.model} in the pricing table; add one before spending`, "pricing", localSpendSnapshot(matchId));
    const worst = P.worstCaseCostUsd(price, system, user, req.maxOutputTokens, history) || 0;
    const mKey = matchId || "", mReserved = localReserved.byMatch.get(mKey) || 0, matchUsd = matchId ? (ledger.matches[matchId]?.usd || 0) : 0;
    if (ledger.totalUsd + localReserved.total + worst > lim.totalUsd + 1e-12)
      throw new SpendLimitError(`Total spend limit $${lim.totalUsd.toFixed(4)} would be exceeded (spent $${ledger.totalUsd.toFixed(4)}, this call up to $${worst.toFixed(4)})`, "total", localSpendSnapshot(matchId));
    if (matchId && matchUsd + mReserved + worst > lim.perMatchUsd + 1e-12)
      throw new SpendLimitError(`Per-match spend limit $${lim.perMatchUsd.toFixed(4)} would be exceeded (spent $${matchUsd.toFixed(4)}, this call up to $${worst.toFixed(4)})`, "match", localSpendSnapshot(matchId));
    localReserved.total += worst; localReserved.byMatch.set(mKey, mReserved + worst);
    const t0 = performance.now(), ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 120000);
    const callId = "call_" + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
    const base = { id: callId, runId: opts.runId ?? null, matchId, provider: p.provider, requestedModel: p.model, promptHash: hash, maxOutputTokens: req.maxOutputTokens, via: "browser-direct",
      request: { system, history, user }, paramsSent: req.paramsSent, paramsDropped: req.paramsDropped, meta: callMeta(p, opts, matchId),
      configHash, modelAliasFloating: P.isFloatingAlias(p.model) };
    try {
      let r, raw;
      try {
        r = await fetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal: ctrl.signal, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer" });
        raw = await r.text();
      } catch (e) {
        const msg = e.name === "AbortError" ? "Provider request timed out" : "Provider request failed (network or CORS)";
        recordLocalCall(Object.assign(base, { status: "network_error", error: msg, costUsd: 0, latencyMs: Math.round(performance.now() - t0) }), p.key);
        throw new ProviderError(msg);
      }
      if (raw.length > 2_000_000) throw new ProviderError("Provider response exceeded the 2 MB safety limit", r.status);
      let j = null; try { j = JSON.parse(raw); } catch { /* malformed */ }
      if (!r.ok || !j) {
        const msg = P.redactSecrets(j ? P.providerErrorMessage(j, r.status) : "Provider returned malformed JSON", [p.key]);
        recordLocalCall(Object.assign(base, { status: "provider_error", httpStatus: r.status, error: msg, costUsd: 0, latencyMs: Math.round(performance.now() - t0) }), p.key);
        const err = new ProviderError(msg, r.status);
        if (r.status === 429) err.retryAfterMs = P.parseRetryAfterMs(r.headers, msg, j);
        throw err;
      }
      const parsed = P.parseResponse(p.provider, j);
      let cost = parsed.usage?.providerReportedCostUsd ?? P.costUsd(price, parsed.usage), costEstimated = false;
      if (cost == null && price) { cost = worst; costEstimated = true; }
      const l2 = localLedger();
      l2.totalUsd += cost || 0; l2.calls += 1;
      if (matchId) { const m = l2.matches[matchId] || { usd: 0, calls: 0 }; m.usd += cost || 0; m.calls += 1; l2.matches[matchId] = m; }
      lsSet(LS.ledger, l2);
      const latencyMs = Math.round(performance.now() - t0);
      const match = P.modelMatch(p.model, parsed.modelId, opts.acceptModels);
      let status = P.replyStatus(p.provider, j, parsed);
      if (status === "ok" && match === "mismatch") status = "model_mismatch";
      const result = { status, technicalFailure: status !== "ok", modelMatch: match, text: parsed.text, usage: parsed.usage, responseId: parsed.responseId, modelId: parsed.modelId, requestedModel: p.model,
        promptHash: hash, costUsd: cost, costEstimated, priced: !!price, provider: p.provider, latencyMs, finishReason: parsed.finishReason,
        maxOutputTokens: req.maxOutputTokens, callId, matchId, runId: opts.runId ?? null, configHash, paramsSent: req.paramsSent, paramsDropped: req.paramsDropped, rawReasoning: parsed.reasoning ? P.redactSecrets(parsed.reasoning, [p.key]) : null, via: "browser-direct", spend: localSpendSnapshot(matchId), raw: P.stripSecrets(j) };
      recordLocalCall(Object.assign(base, { status, modelMatch: match, httpStatus: r.status, modelId: parsed.modelId, responseId: parsed.responseId, usage: parsed.usage,
        costUsd: cost, costEstimated, latencyMs, finishReason: parsed.finishReason, rawReasoning: result.rawReasoning, responseText: parsed.text }), p.key);
      state.lastSpend = result.spend; state.matchId = matchId;
      return result;
    } finally {
      clearTimeout(timer);
      localReserved.total = Math.max(0, localReserved.total - worst);
      const left = (localReserved.byMatch.get(mKey) || 0) - worst;
      if (left > 1e-12) localReserved.byMatch.set(mKey, left); else localReserved.byMatch.delete(mKey);
    }
  }

  /** Contract: { text, usage, responseId, modelId, promptHash, costUsd, provider, latencyMs, raw, ... } */
  async function callModelDetailed(p, system, user, opts = {}) {
    if (!p || p.human) throw new Error("callModelDetailed needs a model player");
    await ready;
    if (state.mode === "read-only") throw new Error(READ_ONLY_TEXT);
    const result = state.mode === "server-proxy" ? await callViaServer(p, system, user, opts) : await callDirect(p, system, user, opts);
    state.lastCall = { at: new Date().toISOString(), provider: result.provider, requestedModel: result.requestedModel, modelId: result.modelId,
      responseId: result.responseId, promptHash: result.promptHash, usage: result.usage, costUsd: result.costUsd, costEstimated: result.costEstimated,
      latencyMs: result.latencyMs, finishReason: result.finishReason, via: result.via, matchId: result.matchId };
    window.lastModelCall = state.lastCall;
    try { document.dispatchEvent(new CustomEvent("model-call-recorded", { detail: state.lastCall })); } catch { /* non-DOM */ }
    renderPanel();
    return result;
  }

  // ---------- runStore ----------
  const idb = (() => {
    let dbp = null;
    function open() {
      if (dbp) return dbp;
      dbp = new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error("IndexedDB unavailable"));
        const req = indexedDB.open("arena-runstore", 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          db.createObjectStore("runs", { keyPath: "id" });
          db.createObjectStore("matches", { keyPath: "id" });
          const ev = db.createObjectStore("events", { keyPath: "key" }); ev.createIndex("runId", "runId");
          const mc = db.createObjectStore("modelCalls", { keyPath: "id" }); mc.createIndex("matchId", "matchId");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      dbp.catch(() => { dbp = null; });
      return dbp;
    }
    const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
    async function tx(store, mode, fn) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(store, mode); let out;
        Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; });
        t.oncomplete = () => resolve(out); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
      });
    }
    return { open, wrap, tx };
  })();

  function makeLocalStore() {
    let useIdb = true;
    const fallback = () => lsGet(LS.runs, { runs: {}, events: {}, matches: {} });
    async function attempt(fnIdb, fnLs) {
      if (useIdb) { try { return await fnIdb(); } catch { useIdb = false; } }
      return fnLs();
    }
    const now = () => new Date().toISOString();
    const merge = (prev, next) => Object.assign({ createdAt: now() }, prev || {}, next, { updatedAt: now() });
    return {
      kind: () => (useIdb ? "indexeddb" : "localstorage"),
      saveRun: run => attempt(
        async () => { const prev = await idb.tx("runs", "readonly", s => idb.wrap(s.get(run.id))); const m = merge(prev, run); await idb.tx("runs", "readwrite", s => s.put(m)); return m; },
        () => { const d = fallback(), m = merge(d.runs[run.id], run); d.runs[run.id] = m; lsSet(LS.runs, d); return m; }),
      getRun: id => attempt(async () => (await idb.tx("runs", "readonly", s => idb.wrap(s.get(id)))) || null, () => fallback().runs[id] || null),
      listRuns: () => attempt(
        async () => {
          const runs = await idb.tx("runs", "readonly", s => idb.wrap(s.getAll()));
          const counts = await idb.tx("events", "readonly", s => Promise.all(runs.map(r => idb.wrap(s.index("runId").count(r.id)))));
          return runs.map((r, i) => ({ id: r.id, kind: r.kind || null, status: r.status || null, createdAt: r.createdAt, updatedAt: r.updatedAt, eventCount: counts[i] }))
            .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        },
        () => { const d = fallback(); return Object.values(d.runs).map(r => ({ id: r.id, kind: r.kind || null, status: r.status || null, createdAt: r.createdAt, updatedAt: r.updatedAt, eventCount: (d.events[r.id] || []).length })); }),
      appendEvents: (runId, events) => attempt(
        async () => {
          const prev = await idb.tx("runs", "readonly", s => idb.wrap(s.get(runId)));
          if (!prev) await idb.tx("runs", "readwrite", s => s.put(merge(null, { id: runId, kind: "event-log", status: "running" })));
          else await idb.tx("runs", "readwrite", s => s.put(Object.assign(prev, { updatedAt: now() })));
          await idb.tx("events", "readwrite", s => { for (const e of events) s.put({ key: runId + "|" + e.eventId, runId, eventId: e.eventId, at: Date.now(), event: e }); });
          return { added: events.length };
        },
        () => {
          const d = fallback(); d.runs[runId] = d.runs[runId] ? Object.assign(d.runs[runId], { updatedAt: now() }) : merge(null, { id: runId, kind: "event-log", status: "running" });
          const list = d.events[runId] || (d.events[runId] = []), seen = new Set(list.map(e => e.eventId));
          for (const e of events) if (!seen.has(e.eventId)) list.push(e);
          if (!lsSet(LS.runs, d)) throw new Error("localStorage is full");
          return { added: events.length };
        }),
      listEvents: runId => attempt(
        async () => (await idb.tx("events", "readonly", s => idb.wrap(s.index("runId").getAll(runId)))).sort((a, b) => a.at - b.at).map(r => r.event),
        () => fallback().events[runId] || []),
      saveMatch: match => attempt(
        async () => { const prev = await idb.tx("matches", "readonly", s => idb.wrap(s.get(match.id))); const m = merge(prev, match); await idb.tx("matches", "readwrite", s => s.put(m)); return m; },
        () => { const d = fallback(), m = merge(d.matches[match.id], match); d.matches[match.id] = m; lsSet(LS.runs, d); return m; }),
      getMatch: id => attempt(async () => (await idb.tx("matches", "readonly", s => idb.wrap(s.get(id)))) || null, () => fallback().matches[id] || null),
      listModelCalls: () => attempt(async () => idb.tx("modelCalls", "readonly", s => idb.wrap(s.getAll())), () => []),
      recordModelCall: call => attempt(async () => idb.tx("modelCalls", "readwrite", s => s.put(call)), () => null),
    };
  }
  const local = makeLocalStore();
  // `key` is removed wherever it appears, in case it was pasted into a prompt or echoed back.
  function recordLocalCall(call, key) {
    let record = P.stripSecrets(Object.assign({ createdAt: new Date().toISOString() }, call));
    if (key && key.length >= 6) record = JSON.parse(JSON.stringify(record).split(JSON.stringify(key).slice(1, -1)).join("[redacted]"));
    local.recordModelCall(record).catch(() => {});
  }

  const runStore = {
    async available() { await ready; if (state.mode === "server-proxy") return true; try { await idb.open(); return true; } catch { try { localStorage.setItem("arena.probe", "1"); localStorage.removeItem("arena.probe"); return true; } catch { return false; } } },
    async backend() { await ready; return state.mode === "server-proxy" ? "server-sqlite" : local.kind(); },
    async saveRun(run) {
      if (!run || typeof run.id !== "string") throw new Error("saveRun needs run.id");
      const clean = P.stripSecrets(run); await ready;
      return state.mode === "server-proxy" ? api("PUT", "/api/runs/" + encodeURIComponent(run.id), clean) : local.saveRun(clean);
    },
    async getRun(id) {
      await ready;
      if (state.mode !== "server-proxy") return local.getRun(id);
      try { return await api("GET", "/api/runs/" + encodeURIComponent(id)); } catch (e) { if (e.status === 404) return null; throw e; }
    },
    async listRuns() { await ready; return state.mode === "server-proxy" ? api("GET", "/api/runs") : local.listRuns(); },
    async appendEvent(runId, event) { return this.appendEvents(runId, [event]); },
    async appendEvents(runId, events) {
      const clean = events.filter(e => e && (e.eventId || e.id)).map(e => P.stripSecrets(e.eventId ? e : Object.assign({ eventId: e.id }, e)));
      if (!clean.length) return { added: 0 };
      await ready;
      return state.mode === "server-proxy" ? api("POST", "/api/runs/" + encodeURIComponent(runId) + "/events", { events: clean }) : local.appendEvents(runId, clean);
    },
    async listEvents(runId) { await ready; return state.mode === "server-proxy" ? api("GET", "/api/runs/" + encodeURIComponent(runId) + "/events") : local.listEvents(runId); },
    async saveMatch(match) { const clean = P.stripSecrets(match); await ready; return state.mode === "server-proxy" ? api("PUT", "/api/matches/" + encodeURIComponent(match.id), clean) : local.saveMatch(clean); },
    async getMatch(id) {
      await ready;
      if (state.mode !== "server-proxy") return local.getMatch(id);
      try { return await api("GET", "/api/matches/" + encodeURIComponent(id)); } catch (e) { if (e.status === 404) return null; throw e; }
    },
    async listModelCalls(filter = {}) {
      await ready;
      if (state.mode !== "server-proxy") { const all = await local.listModelCalls(); return all.filter(c => (!filter.matchId || c.matchId === filter.matchId) && (!filter.runId || c.runId === filter.runId)); }
      const q = new URLSearchParams(); if (filter.matchId) q.set("matchId", filter.matchId); if (filter.runId) q.set("runId", filter.runId);
      return api("GET", "/api/model-calls?" + q);
    },
    /** Runs left in "running" or "paused" state by a reload or crash. */
    async listRecoverable() { const runs = await this.listRuns(); return runs.filter(r => r.status === "running" || r.status === "paused" || r.status === "interrupted"); },
  };

  // ---------- persistEvent: batched, never throws into emitEvent ----------
  // A failed save is never dropped: the batch goes back to the head of its queue and is retried (the stores ignore
  // duplicate event ids). A batch the server refuses as malformed or too large is kept in `refused` and flagged.
  const pending = new Map(), refused = []; let flushTimer = null, persistFailures = 0, persistedCount = 0, retryMs = 0, lastPersistError = null, flushing = Promise.resolve();
  const scheduleFlush = ms => { flushTimer = setTimeout(flushEvents, ms); flushTimer?.unref?.(); };
  function persistEvent(event) {
    try {
      if (!event || !event.eventId) return;
      const runId = event.experimentId || event.sessionId || "session";
      if (!pending.has(runId)) pending.set(runId, []);
      pending.get(runId).push(event);
      if (!flushTimer) scheduleFlush(250);
    } catch { /* persistence must never break event emission */ }
  }
  function flushEvents() { // one flush at a time, so a retried batch keeps its order
    clearTimeout(flushTimer); flushTimer = null;
    return (flushing = flushing.then(flushOnce).catch(e => console.warn("persistEvent:", e.message)));
  }
  async function flushOnce() {
    const batches = [...pending.entries()]; pending.clear();
    let retry = false;
    for (const [runId, events] of batches) {
      try { await runStore.appendEvents(runId, events); persistedCount += events.length; }
      catch (e) {
        persistFailures++; lastPersistError = e.message; console.warn("persistEvent failed:", e.message);
        if (e.status === 400 || e.status === 413) refused.push({ runId, events, error: e.message });
        else { pending.set(runId, events.concat(pending.get(runId) || [])); retry = true; }
      }
    }
    retryMs = retry ? Math.min(30000, retryMs ? retryMs * 2 : 1000) : 0;
    if (retry) { clearTimeout(flushTimer); scheduleFlush(retryMs); }
    renderPanel();
  }
  const unsaved = () => ({ pending: [...pending.values()].reduce((n, l) => n + l.length, 0), refused: refused.reduce((n, b) => n + b.events.length, 0) });
  window.addEventListener("pagehide", () => { if (pending.size) flushEvents(); });

  // ---------- limits ----------
  async function getSpend(matchId) {
    await ready;
    if (state.mode === "server-proxy") return api("GET", "/api/spend" + (matchId ? "?matchId=" + encodeURIComponent(matchId) : ""));
    return localSpendSnapshot(matchId);
  }
  async function setLimits({ totalUsd, perMatchUsd }) {
    await ready;
    if (state.mode === "server-proxy") return api("PUT", "/api/limits", { totalUsd, perMatchUsd });
    const next = Object.assign(localLimits(), {});
    if (Number.isFinite(totalUsd) && totalUsd >= 0) next.totalUsd = totalUsd;
    if (Number.isFinite(perMatchUsd) && perMatchUsd >= 0) next.perMatchUsd = perMatchUsd;
    lsSet(LS.limits, next); return next;
  }

  // ---------- UI: key fields + "API access & spend" panel inside #setup ----------
  const SERVER_SENTINEL = "server-managed";
  const fmtUsd = v => (v == null ? "n/a" : "$" + Number(v).toFixed(v < 0.01 && v > 0 ? 5 : 4));
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function applyKeyField(side) {
    const sel = side.querySelector(".prov"), key = side.querySelector(".key");
    if (!sel || !key || state.mode !== "server-proxy") return;
    const info = state.session.providers?.[sel.value];
    const hint = side.querySelector(".key-hint") || (() => { const d = document.createElement("div"); d.className = "key-hint"; key.insertAdjacentElement("afterend", d); return d; })();
    if (!info) { hint.textContent = ""; return; }
    key.type = "text"; key.disabled = true; key.setAttribute("aria-describedby", (hint.id = hint.id || "keyhint-" + (side.dataset.side || Math.random().toString(36).slice(2))));
    if (info.keyConfigured) { key.value = SERVER_SENTINEL; hint.textContent = sel.value === "custom" ? "Server proxy: endpoint must be listed in ARENA_CUSTOM_ENDPOINTS; key (if any) from CUSTOM_API_KEY." : `Held by the local server (${info.keyEnv}); never sent to this page.`; hint.dataset.state = "ok"; }
    else { key.value = ""; key.placeholder = "not configured"; hint.textContent = `Set ${info.keyEnv} in .env and restart the server. Keys typed in the page are not used in server mode.`; hint.dataset.state = "missing"; }
  }
  // Server mode: a provider whose key is not in .env cannot be called, so it is not offered.
  function applyProviderAvailability() {
    if (state.mode !== "server-proxy") return;
    document.querySelectorAll("select.prov, select.t-prov").forEach(sel => {
      for (const o of sel.options) {
        const info = state.session.providers?.[o.value];
        if (!info || info.keyConfigured) continue;
        o.disabled = true;
        if (!o.dataset.label) { o.dataset.label = o.textContent; o.textContent += " (no key in .env)"; }
      }
      if (sel.selectedOptions[0]?.disabled) {
        const first = [...sel.options].find(o => !o.disabled && o.value !== "human" && o.value !== "custom" && o.value !== "council");
        if (first) { sel.value = first.value; sel.dispatchEvent(new Event("change", { bubbles: true })); }
      }
    });
  }
  window.arenaApplyProviderAvailability = applyProviderAvailability;
  function applyKeyFields() { applyProviderAvailability(); document.querySelectorAll(".side").forEach(applyKeyField); }

  let panel = null;
  function ensurePanel() {
    if (panel && document.contains(panel)) return panel;
    const setup = document.getElementById("setup");
    if (!setup) return null;
    panel = document.createElement("div");
    panel.id = "apiSpendPanel"; panel.className = "api-panel"; panel.setAttribute("role", "region"); panel.setAttribute("aria-labelledby", "apiSpendTitle");
    panel.innerHTML = `<p class="api-mode" id="apiMode" aria-live="polite">Checking for the local server…</p>
      <details class="api-details"><summary><h2 id="apiSpendTitle">API spend</h2></summary>
      <dl class="api-spend" id="apiSpend"></dl>
      <div class="row api-limits">
        <div><label for="apiLimitTotal">Total spend limit (USD)</label><input id="apiLimitTotal" type="number" min="0" step="0.01" inputmode="decimal"></div>
        <div><label for="apiLimitMatch">Per-match limit (USD)</label><input id="apiLimitMatch" type="number" min="0" step="0.01" inputmode="decimal"></div>
      </div>
      <p class="api-note" id="apiLimitNote"></p>
      <details class="api-last"><summary>Last model call</summary><div id="apiLastCall" class="api-last-body">No model call yet.</div></details>
      </details>
      <div id="apiRecoverable" class="api-recoverable" hidden></div>`;
    setup.appendChild(panel);
    const onLimit = async () => {
      const t = parseFloat(panel.querySelector("#apiLimitTotal").value), m = parseFloat(panel.querySelector("#apiLimitMatch").value);
      try { await setLimits({ totalUsd: Number.isFinite(t) ? t : undefined, perMatchUsd: Number.isFinite(m) ? m : undefined }); } catch (e) { panel.querySelector("#apiLimitNote").textContent = "Could not save limits: " + e.message; }
      refreshSpend();
    };
    panel.querySelector("#apiLimitTotal").addEventListener("change", onLimit);
    panel.querySelector("#apiLimitMatch").addEventListener("change", onLimit);
    return panel;
  }
  function renderPanel() {
    const el = ensurePanel(); if (!el) return;
    const modeEl = el.querySelector("#apiMode");
    if (state.mode === "server-proxy") {
      modeEl.dataset.mode = "server";
      modeEl.innerHTML = `<b>Server proxy.</b> Provider keys stay in the local server's <code>.env</code>; this page never receives them. Runs, events and every model call are saved to the server database.`;
    } else if (state.mode === "read-only") {
      modeEl.dataset.mode = "readonly";
      modeEl.textContent = READ_ONLY_TEXT;
    } else if (state.mode === "browser-direct") {
      modeEl.dataset.mode = "insecure";
      modeEl.innerHTML = `<b>Insecure fallback (opened from disk).</b> Keys typed here are sent from this browser straight to the provider and are visible to any script on the page. Run <code>npm start</code> and open <code>http://127.0.0.1:8787</code> to keep keys on the server. Runs are saved in this browser (IndexedDB).`;
    }
    const lost = unsaved();
    if (persistFailures && (lost.pending || lost.refused)) modeEl.innerHTML += ` <b role="alert">Not saved yet: ${lost.pending} event(s) waiting for retry, ${lost.refused} refused. Keep this page open (${esc(lastPersistError)}).</b>`;
    const s = state.lastSpend;
    if (s) {
      const lim = s.limits || {};
      const usd = v => (v == null ? "n/a" : "$" + Number(v).toFixed(2));
      el.querySelector("#apiSpendTitle").textContent = `API spend ${s.totalUsd > 0 && s.totalUsd < 0.01 ? fmtUsd(s.totalUsd) : usd(s.totalUsd)} of ${usd(lim.totalUsd)}`;
      el.querySelector("#apiSpend").innerHTML = `<div><dt>Total spent</dt><dd>${fmtUsd(s.totalUsd)} of ${fmtUsd(lim.totalUsd)} <small>(${s.totalCalls ?? 0} calls)</small></dd></div>` +
        `<div><dt>This match</dt><dd>${s.matchId ? `${fmtUsd(s.matchUsd)} of ${fmtUsd(lim.perMatchUsd)} <small>(${s.matchCalls ?? 0} calls)</small>` : `limit ${fmtUsd(lim.perMatchUsd)} per match`}</dd></div>`;
      const tIn = el.querySelector("#apiLimitTotal"), mIn = el.querySelector("#apiLimitMatch");
      if (document.activeElement !== tIn) tIn.value = lim.totalUsd ?? "";
      if (document.activeElement !== mIn) mIn.value = lim.perMatchUsd ?? "";
      if (s.ceilings) { tIn.max = s.ceilings.totalUsd; mIn.max = s.ceilings.perMatchUsd; }
      el.querySelector("#apiLimitNote").textContent = (s.ceilings ? `Server ceilings: total $${s.ceilings.totalUsd}, per match $${s.ceilings.perMatchUsd} (ARENA_MAX_SPEND_* in .env). ` : "") +
        "Each call reserves its worst case (estimated prompt + full output cap) before it is sent. Prices in server/pricing.json are unverified placeholders: check them.";
    }
    const c = state.lastCall;
    if (c) {
      const u = c.usage;
      el.querySelector("#apiLastCall").innerHTML = `<dl>
        <dt>Requested model</dt><dd>${esc(c.provider)}/${esc(c.requestedModel)}</dd>
        <dt>Model reported by provider</dt><dd>${esc(c.modelId || "not reported")}</dd>
        <dt>Response ID</dt><dd><code>${esc(c.responseId || "not reported")}</code></dd>
        <dt>Tokens in / out</dt><dd>${u ? `${u.inputTokens} / ${u.outputTokens}${u.reasoningTokens ? ` (${u.reasoningTokens} reasoning)` : ""}` : "not reported by provider"}</dd>
        <dt>Cost</dt><dd>${fmtUsd(c.costUsd)}${c.costEstimated ? " (worst-case estimate: usage missing)" : ""}</dd>
        <dt>Prompt SHA-256</dt><dd><code title="${esc(c.promptHash)}">${esc(String(c.promptHash).slice(0, 16))}…</code></dd>
        <dt>Route</dt><dd>${esc(c.via)} · ${esc(c.latencyMs)} ms · stop: ${esc(c.finishReason || "n/a")}</dd></dl>`;
    }
  }
  async function refreshSpend() { try { state.lastSpend = await getSpend(state.matchId || window.activeExperimentId || null); } catch { /* ignore */ } renderPanel(); }
  async function renderRecoverable() {
    const el = ensurePanel(); if (!el || state.mode === "read-only") return;
    let runs = [];
    try { runs = (await runStore.listRecoverable()).filter(r => r.kind && r.kind !== "event-log").slice(0, 5); } catch { return; }
    const box = el.querySelector("#apiRecoverable");
    box.hidden = !runs.length;
    if (!runs.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<h3>Interrupted runs</h3><ul>${runs.map(r => `<li><span>${esc(r.kind)} · ${esc(r.id)} · ${esc(r.status)} · ${esc(r.eventCount)} events · ${esc(new Date(r.updatedAt).toLocaleString())}</span>
      <button type="button" data-resume="${esc(r.id)}">Resume</button></li>`).join("")}</ul>`;
    box.querySelectorAll("button[data-resume]").forEach(b => b.addEventListener("click", async () => {
      b.disabled = true; b.textContent = "Resuming…";
      try { document.dispatchEvent(new CustomEvent("arena-resume-run", { detail: await runStore.getRun(b.dataset.resume) })); }
      catch (e) { b.disabled = false; b.textContent = "Resume"; b.title = "Could not read the run: " + e.message; }
    }));
  }
  function updateSecurityNote() {
    const note = document.querySelector("#setup .security-note");
    if (!note) return;
    // In browser-direct mode the mode panel below already carries the full warning; do not repeat it here.
    note.hidden = state.mode !== "server-proxy";
    note.textContent = "Provider keys are held by the local server and never reach this page or any export.";
  }

  function init() {
    ensurePanel(); renderPanel();
    ready.then(() => {
      document.documentElement.dataset.apiMode = state.mode;
      applyKeyFields(); applyReadOnly(); updateSecurityNote(); refreshSpend(); renderRecoverable();
      if (state.mode === "read-only") {
        document.addEventListener("click", e => {
          if (e.target.closest?.(RUN_BUTTONS)) { e.preventDefault(); e.stopImmediatePropagation(); }
        }, true);
        // Tournament entry rows and provider switches add or reveal fields after load.
        document.addEventListener("change", applyReadOnly);
        document.addEventListener("click", applyReadOnly);
      }
      document.addEventListener("arena-runs-changed", () => renderRecoverable());
      document.addEventListener("change", e => { if (e.target?.classList?.contains("prov")) { const side = e.target.closest(".side"); if (side) applyKeyField(side); } });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();

  window.SpendLimitError = SpendLimitError;
  window.callModelDetailed = callModelDetailed;
  window.runStore = runStore;
  window.persistEvent = persistEvent;
  window.arenaApi = { ready, mode: () => state.mode, refreshSession, session: () => state.session, getSpend, setLimits, refreshSpend, flushEvents, sha256Hex, promptHash,
    lastCall: () => state.lastCall, stats: () => ({ persisted: persistedCount, persistFailures, ...unsaved(), lastPersistError }),
    SERVER_KEY_SENTINEL: SERVER_SENTINEL, DEFAULT_PRICING, ProviderError };
})();

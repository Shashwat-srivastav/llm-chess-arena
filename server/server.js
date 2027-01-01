#!/usr/bin/env node
"use strict";
// LLM Chess Arena local server: static files + model proxy + persistent run store + spend limits.
// Zero dependencies. Start with `npm start` (adds --experimental-sqlite for Node < 22.13).
//
// Security model
//  - Provider keys come from process env / .env only, live in a closure, and are never returned,
//    logged, stored or exported. The browser never sends or receives a key in server mode.
//  - Binds to 127.0.0.1 by default. Host header must be a loopback name (DNS-rebinding guard).
//  - Every /api route except GET /api/session needs the per-process token (X-Arena-Token) and, for
//    writes, a same-origin Origin header; there is no CORS, so other sites cannot read or drive the API.
//  - Upstream targets are fixed per provider (operator env may override, e.g. for tests); custom
//    OpenAI-compatible endpoints must exactly match ARENA_CUSTOM_ENDPOINTS. Redirects are refused.
//  - Static serving is an allowlist (index.html, label.html, guide.html, js/, css/, vendor/, assets/, docs/), no dotfiles.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { loadEnvFile } = require("./env");
const { openDatabase } = require("./db");
const P = require("../js/provider-adapters.js");
const { createEvaluator } = require("./evaluate");
const { createCouncilGames } = require("./council-games");

const ROOT = path.resolve(__dirname, "..");

function loadConfig(env) {
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
  const host = env.ARENA_HOST || "127.0.0.1";
  const customEndpoints = (env.ARENA_CUSTOM_ENDPOINTS ?? "http://localhost:11434/v1,http://127.0.0.1:11434/v1")
    .split(",").map(s => s.trim().replace(/\/+$/, "")).filter(Boolean);
  const baseUrls = {};
  for (const p of P.PROVIDER_IDS) if (p !== "custom") {
    const override = env[`ARENA_${p.toUpperCase()}_BASE_URL`];
    baseUrls[p] = (override || P.DEFAULT_BASE_URLS[p]).replace(/\/+$/, "");
  }
  return {
    host, port: Math.floor(num(env.ARENA_PORT ?? env.PORT, 8787)),
    allowRemote: env.ARENA_ALLOW_REMOTE === "1",
    // Needed with ARENA_ALLOW_REMOTE=1: a visitor from another machine opens the page once with ?access=<key>.
    accessKey: env.ARENA_ACCESS_KEY || "",
    allowedHosts: (env.ARENA_ALLOWED_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
    dbFile: env.ARENA_DB_FILE ? path.resolve(env.ARENA_DB_FILE) : path.join(ROOT, "data", "arena.sqlite"),
    pricingFile: env.ARENA_PRICING_FILE ? path.resolve(env.ARENA_PRICING_FILE) : path.join(__dirname, "pricing.json"),
    ceilings: { totalUsd: num(env.ARENA_MAX_SPEND_TOTAL_USD, 5), perMatchUsd: num(env.ARENA_MAX_SPEND_PER_MATCH_USD, 0.5) },
    outputLimits: {
      defaultMaxOutputTokens: Math.floor(num(env.ARENA_MAX_OUTPUT_TOKENS, P.OUTPUT_LIMITS.defaultMaxOutputTokens)),
      hardMaxOutputTokens: Math.min(P.OUTPUT_LIMITS.hardMaxOutputTokens, Math.floor(num(env.ARENA_HARD_MAX_OUTPUT_TOKENS, P.OUTPUT_LIMITS.hardMaxOutputTokens))),
      reasoningEffort: P.REASONING_EFFORTS.includes(env.ARENA_REASONING_EFFORT) ? env.ARENA_REASONING_EFFORT : P.OUTPUT_LIMITS.reasoningEffort,
    },
    customEndpoints, baseUrls,
    timeoutMs: Math.floor(num(env.ARENA_UPSTREAM_TIMEOUT_MS, 120000)),
    csp: env.ARENA_CSP !== "off",
    quiet: env.ARENA_QUIET === "1",
  };
}

/** Commit of the running code ("-dirty" when tracked files have uncommitted edits), or null outside a git checkout. */
const appCommit = require("./code-version.js").codeVersion;

class HttpError extends Error {
  constructor(status, name, message, extra) { super(message); this.status = status; this.name = name; this.extra = extra; }
}

function createServer(options = {}) {
  const env = options.env || process.env;
  const cfg = loadConfig(env);
  // Keys: read once into a closure-scoped Map; nothing outside this function can enumerate them.
  const keys = new Map();
  for (const [p, name] of Object.entries(P.KEY_ENV_NAMES)) {
    const v = env[name] || (p === "gemini" ? env.GOOGLE_API_KEY : "");
    if (v && String(v).trim()) keys.set(p, String(v).trim());
  }
  const secretList = () => [...keys.values()];
  const redact = s => P.redactSecrets(s, secretList());
  const db = options.db || openDatabase(cfg.dbFile);
  const token = crypto.randomBytes(24).toString("hex");
  // bootId changes on every start; pageBuild is the newest change time of the page's own files. js/auto-update.js
  // reads both from /api/session, so an open page takes the new token after a restart and reloads for new files.
  const bootId = crypto.randomBytes(6).toString("hex");
  let buildCache = { at: 0, value: 0 };
  function pageBuild() {
    if (Date.now() - buildCache.at < 1000) return buildCache.value;
    let newest = 0;
    const visit = p => { let st; try { st = fs.statSync(p); } catch { return; }
      if (st.isDirectory()) { for (const n of fs.readdirSync(p)) if (!n.startsWith(".")) visit(path.join(p, n)); } else newest = Math.max(newest, st.mtimeMs); };
    for (const f of ["index.html", "guide.html", "label.html", "js", "css", "docs/guide"]) visit(path.join(ROOT, f));
    buildCache = { at: Date.now(), value: Math.round(newest) };
    return buildCache.value;
  }
  const reservations = { total: 0, byMatch: new Map() };
  // The commit stamped on each model call, read again at most every 10 s: the page and its prompt files can change while
  // the server runs (the watcher does not restart for them), and a call must not carry an older, clean commit.
  let commitAt = 0, commitValue = null;
  const commit = () => { if (Date.now() - commitAt > 10_000) { commitValue = appCommit(); commitAt = Date.now(); } return commitValue; };
  const startedAt = new Date().toISOString();
  // Stored prompts and replies must stay verbatim, so only the configured keys themselves are removed from them
  // (the key-shape patterns used for error messages also match ordinary words).
  const scrub = v => {
    if (typeof v === "string") return secretList().reduce((s, k) => (k.length >= 6 ? s.split(k).join("[redacted]") : s), v);
    if (Array.isArray(v)) return v.map(scrub);
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k), scrub(x)])) : v;
  };
  const log = (...a) => { if (!cfg.quiet) console.log(new Date().toISOString(), ...a.map(x => redact(String(x)))); };

  function pricing() {
    try { return JSON.parse(fs.readFileSync(cfg.pricingFile, "utf8")); }
    catch (e) { throw new HttpError(500, "ConfigError", "pricing.json is missing or invalid: " + e.message); }
  }
  function limits() {
    const saved = db.getSetting("limits") || {};
    const clamp = (v, ceiling) => (Number.isFinite(v) && v >= 0 ? Math.min(v, ceiling) : ceiling);
    return { totalUsd: clamp(saved.totalUsd, cfg.ceilings.totalUsd), perMatchUsd: clamp(saved.perMatchUsd, cfg.ceilings.perMatchUsd), ceilings: cfg.ceilings };
  }
  function spendSnapshot(matchId) {
    const s = db.spend(matchId), l = limits();
    return { totalUsd: s.totalUsd, totalCalls: s.totalCalls, matchId: s.matchId, matchUsd: s.matchUsd, matchCalls: s.matchCalls,
      reservedUsd: reservations.total, limits: { totalUsd: l.totalUsd, perMatchUsd: l.perMatchUsd }, ceilings: l.ceilings,
      pricing: pricingCaveat() };
  }
  // A $0 total says nothing when prices are zero, missing or unchecked, so the report says so.
  function pricingCaveat() {
    const counts = db.priceBasisCounts();
    let verified = false;
    try { verified = !!pricing().verified; } catch { /* reported by the call itself */ }
    return { pricesVerified: verified, zeroPricedCalls: counts.zero || 0, unpricedCalls: counts.unpriced || 0, unrecordedBasisCalls: counts.unrecorded || 0,
      note: "Spend is computed from server/pricing.json, not from provider bills. Calls priced at zero or with no price add $0, so the limits do not bound them." };
  }

  // ---------- request guards ----------
  // Remote access (ARENA_ALLOW_REMOTE=1). /api/session hands out the session token, so from another machine every /api
  // route also needs the access cookie, which opening the page with ?access=<ARENA_ACCESS_KEY> sets (HttpOnly, SameSite
  // Strict). Requests from this machine are unchanged. options.isLoopback replaces the address check in tests.
  const ACCESS_COOKIE = "arena_access";
  const isLoopback = options.isLoopback || (req => /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || "")));
  const sameSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const accessCookie = req => (String(req.headers.cookie || "").split(/;\s*/).find(c => c.startsWith(ACCESS_COOKIE + "=")) || "").slice(ACCESS_COOKIE.length + 1);
  function accessGranted(req) {
    if (isLoopback(req)) return true;
    return !!cfg.accessKey && sameSecret(decodeURIComponent(accessCookie(req)), cfg.accessKey);
  }
  function hostAllowed(req) {
    const h = String(req.headers.host || "").toLowerCase();
    const name = h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.split(":")[0];
    if (["localhost", "127.0.0.1", "[::1]"].includes(name)) return true;
    return cfg.allowedHosts.includes(h) || cfg.allowedHosts.includes(name);
  }
  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // same-origin GETs and non-browser clients
    return origin === `http://${req.headers.host}`;
  }
  function requireToken(req) {
    const t = req.headers["x-arena-token"];
    if (typeof t !== "string" || t.length !== token.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token)))
      throw new HttpError(401, "AuthError", "Missing or invalid X-Arena-Token (reload the page served by this server)");
  }
  async function readJson(req, maxBytes = 2_000_000) {
    const type = String(req.headers["content-type"] || "");
    if (!type.startsWith("application/json")) throw new HttpError(415, "BadRequest", "Content-Type must be application/json");
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > maxBytes) throw new HttpError(413, "BadRequest", "Request body too large"); chunks.push(c); }
    let value;
    try { value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
    catch { throw new HttpError(400, "BadRequest", "Malformed JSON"); }
    if (value === null || typeof value !== "object") throw new HttpError(400, "BadRequest", "Body must be a JSON object or array");
    return value;
  }
  function send(res, status, body, headers = {}) {
    const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" }, headers));
    res.end(data);
  }
  const idOk = id => typeof id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(id);
  const strOrNull = v => (v == null ? null : String(v).slice(0, 160));

  // ---------- model proxy ----------
  const RAW_LIMIT = 200_000; // characters of a provider response kept per call
  const keepRaw = rawText => scrub(rawText).slice(0, RAW_LIMIT);
  /** Where a request goes, as a host only (never a URL, which could carry a token), and what kind of host that is. */
  function upstreamOf(provider, baseUrl) {
    const u = new URL(baseUrl);
    const official = P.DEFAULT_BASE_URLS[provider];
    const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/.test(u.hostname);
    return { upstreamHost: u.host, upstreamKind: local ? "local" : official && new URL(official).host === u.host ? "official" : "other_host" };
  }
  function readAccept(list) {
    if (list == null) return [];
    if (!Array.isArray(list) || list.length > 20 || !list.every(x => typeof x === "string" && P.MODEL_NAME_RE.test(x)))
      throw bad("acceptModels must be an array of at most 20 model names");
    return list;
  }

  function resolveTarget(body) {
    const provider = body.provider;
    if (!P.PROVIDER_IDS.includes(provider)) throw new HttpError(400, "BadRequest", "Unknown provider");
    if (provider === "custom") {
      if (typeof body.customUrl !== "string") throw new HttpError(400, "BadRequest", "customUrl is required for the custom provider");
      let u;
      try { u = new URL(body.customUrl); } catch { throw new HttpError(400, "BadRequest", "customUrl is not a valid URL"); }
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.hash || u.search) throw new HttpError(400, "BadRequest", "customUrl must be http(s) without credentials, query or fragment");
      const normalized = (u.origin + u.pathname).replace(/\/+$/, "");
      if (!cfg.customEndpoints.includes(normalized))
        throw new HttpError(403, "EndpointNotAllowed", `Custom endpoint ${normalized} is not in ARENA_CUSTOM_ENDPOINTS on the server`);
      return { provider, baseUrl: normalized, key: keys.get("custom") || "" };
    }
    const key = keys.get(provider);
    if (!key) throw new HttpError(412, "KeyNotConfigured", `${P.KEY_ENV_NAMES[provider]} is not set in the server's .env`);
    return { provider, baseUrl: cfg.baseUrls[provider], key };
  }

  const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const bad = message => new HttpError(400, "BadRequest", message);
  function readHistory(history) {
    if (history == null) return [];
    if (!Array.isArray(history) || history.length > 200) throw bad("history must be an array of at most 200 turns");
    return history.map(t => {
      if (!isObject(t) || (t.role !== "user" && t.role !== "assistant") || typeof t.content !== "string") throw bad('history turns must be {role: "user"|"assistant", content: string}');
      return { role: t.role, content: t.content };
    });
  }
  function readParams(params) {
    if (params == null) return {};
    if (!isObject(params) || Object.keys(params).some(k => !P.PARAM_NAMES.includes(k))) throw bad("params may only contain " + P.PARAM_NAMES.join(", "));
    const within = (v, max) => typeof v === "number" && v >= 0 && v <= max;
    if (params.temperature !== undefined && !within(params.temperature, 2)) throw bad("params.temperature must be a number from 0 to 2");
    if (params.topP !== undefined && !within(params.topP, 1)) throw bad("params.topP must be a number from 0 to 1");
    if (params.seed !== undefined && !Number.isSafeInteger(params.seed)) throw bad("params.seed must be an integer");
    return params;
  }
  function readMeta(meta) {
    if (meta == null) return null;
    if (!isObject(meta)) throw bad("meta must be an object");
    if (Buffer.byteLength(JSON.stringify(meta)) > 4096) throw bad("meta is over 4 KB");
    return meta;
  }

  // Model and TypeSafe calls in progress. The auto-restart watcher (server/start.js) waits for 0 calls and 0 council games,
  // so a restart never drops a billed call; council games report each start and end (council-games.js onChange).
  let inFlight = 0;
  const counted = async work => { inFlight++; tellWatcher(); try { return await work(); } finally { inFlight--; tellWatcher(); } };
  const tellWatcher = () => { try { process.send?.({ type: "busy", modelCalls: inFlight, councilGames: council.runningCount() }); } catch { /* no watcher */ } };
  async function handleModel(req, res) {
    inFlight++; tellWatcher();
    try { return await modelCall(req, res); } finally { inFlight--; tellWatcher(); }
  }
  async function modelCall(req, res) {
    const body = await readJson(req, 1_000_000);
    const { model, system, user } = body;
    if (typeof system !== "string" || typeof user !== "string") throw new HttpError(400, "BadRequest", "system and user must be strings");
    const history = readHistory(body.history), params = readParams(body.params), meta = readMeta(body.meta), accept = readAccept(body.acceptModels);
    if (system.length + user.length + history.reduce((n, t) => n + t.content.length, 0) > 400_000) throw new HttpError(413, "BadRequest", "Prompt too large");
    if (!P.MODEL_NAME_RE.test(String(model || ""))) throw new HttpError(400, "BadRequest", "Invalid model name");
    const target = resolveTarget(body);
    const matchId = body.matchId == null ? null : strOrNull(body.matchId), runId = body.runId == null ? null : strOrNull(body.runId);
    const promptHash = crypto.createHash("sha256").update(P.promptHashInput(system, user, history)).digest("hex");
    let request;
    try { request = P.buildRequest({ provider: target.provider, model, system, user, history, params, key: target.key, baseUrl: target.baseUrl, maxOutputTokens: body.maxOutputTokens, reasoningEffort: body.reasoningEffort, limits: cfg.outputLimits }); }
    catch (e) { throw new HttpError(400, "BadRequest", e.message); }
    const configHash = crypto.createHash("sha256").update(P.configHashInput({ provider: target.provider, model, system, history, user, params, settings: P.requestSettings(request) })).digest("hex");

    // Spend gate: reserve the worst case (estimated input + full output cap) before calling.
    const table = pricing(), price = P.lookupPrice(table, target.provider, model);
    if (!price && !table.allowUnpriced) throw new HttpError(402, "SpendLimitError", `No price for ${target.provider}/${model} in server/pricing.json; add one (or set allowUnpriced) before spending`, { scope: "pricing" });
    const worst = P.worstCaseCostUsd(price, system, user, request.maxOutputTokens, history) || 0;
    const l = limits(), s = db.spend(matchId), matchKey = matchId || "";
    const matchReserved = reservations.byMatch.get(matchKey) || 0;
    if (s.totalUsd + reservations.total + worst > l.totalUsd + 1e-12)
      throw new HttpError(402, "SpendLimitError", `Total spend limit $${l.totalUsd.toFixed(4)} would be exceeded (spent $${s.totalUsd.toFixed(4)}, this call up to $${worst.toFixed(4)})`, { scope: "total", spend: spendSnapshot(matchId) });
    if (matchId && s.matchUsd + matchReserved + worst > l.perMatchUsd + 1e-12)
      throw new HttpError(402, "SpendLimitError", `Per-match spend limit $${l.perMatchUsd.toFixed(4)} would be exceeded for ${matchId} (spent $${s.matchUsd.toFixed(4)}, this call up to $${worst.toFixed(4)})`, { scope: "match", spend: spendSnapshot(matchId) });
    reservations.total += worst; reservations.byMatch.set(matchKey, matchReserved + worst);

    const callId = "call_" + crypto.randomUUID();
    const started = Date.now();
    const priceBasis = !price ? "unpriced" : price.inputPerMTok || price.outputPerMTok ? "priced" : "zero";
    const upstream = upstreamOf(target.provider, target.baseUrl);
    const record = { id: callId, runId, matchId, provider: target.provider, requestedModel: model, promptHash, maxOutputTokens: request.maxOutputTokens,
      ...upstream, priceBasis, reservedUsd: worst,
      settings: { ...P.requestSettings(request), node: process.version, ...(accept.length ? { acceptModels: accept } : {}) },
      request: scrub({ system, history, user, reasoningEffort: body.reasoningEffort ?? null }), paramsSent: request.paramsSent, paramsDropped: request.paramsDropped,
      meta: scrub(P.stripSecrets(meta)), configHash, appCommit: commit(), serverStartedAt: startedAt, modelAliasFloating: P.isFloatingAlias(model) };
    try {
      db.recordModelCall({ ...record, status: "pending" });
      let r, j, rawText;
      try {
        r = await fetch(request.url, { method: "POST", headers: request.headers, body: JSON.stringify(request.body), redirect: "error", signal: AbortSignal.timeout(cfg.timeoutMs) });
        rawText = await r.text();
      } catch (e) {
        const timedOut = e.name === "TimeoutError";
        const msg = timedOut ? "Upstream timed out" : "Upstream request failed: " + redact(e.cause?.code || e.message);
        // A timed-out request may still be processed and billed by the provider: charge the reserved worst case, marked
        // as an estimate, so the spend ceiling errs on the safe side. A connection that never opened costs nothing.
        db.recordModelCall(Object.assign(record, { status: "network_error", error: msg, latencyMs: Date.now() - started, costUsd: timedOut ? worst : 0, costEstimated: timedOut }));
        throw new HttpError(502, "ProviderError", msg, { callId });
      }
      if (rawText.length > 2_000_000) {
        db.recordModelCall(Object.assign(record, { status: "invalid_response", httpStatus: r.status, error: "response over 2 MB", latencyMs: Date.now() - started,
          costUsd: worst, costEstimated: true, rawResponse: keepRaw(rawText) }));
        throw new HttpError(502, "ProviderError", "Provider response exceeded the 2 MB safety limit", { callId });
      }
      // The mock provider names itself, so its replies cannot later be read as a real model's.
      if (r.headers.get("x-arena-mock")) record.upstreamKind = "mock";
      record.rawResponse = keepRaw(rawText);
      record.providerRequestId = strOrNull(r.headers.get("x-request-id") || r.headers.get("request-id"));
      try { j = JSON.parse(rawText); } catch { j = null; }
      if (!r.ok || !j) {
        const msg = redact(j ? P.providerErrorMessage(j, r.status) : `HTTP ${r.status}: malformed JSON`);
        db.recordModelCall(Object.assign(record, { status: "provider_error", httpStatus: r.status, error: msg, latencyMs: Date.now() - started, costUsd: 0 }));
        const extra = { callId, providerStatus: r.status };
        if (r.status === 429) extra.retryAfterMs = P.parseRetryAfterMs(r.headers, msg, j);
        throw new HttpError(502, "ProviderError", msg, extra);
      }
      const parsed = P.parseResponse(target.provider, j);
      const match = P.modelMatch(model, parsed.modelId, accept);
      let status = P.replyStatus(target.provider, j, parsed);
      if (status === "provider_error") {
        const msg = redact(j.error || j.message ? P.providerErrorMessage(j, r.status) : `HTTP ${r.status}: no reply in the response body`);
        const billed = parsed.usage?.providerReportedCostUsd ?? P.costUsd(price, parsed.usage) ?? 0;
        db.recordModelCall(Object.assign(record, { status, httpStatus: r.status, error: msg, usage: parsed.usage, modelId: parsed.modelId, modelMatch: match,
          finishReason: parsed.finishReason, latencyMs: Date.now() - started, costUsd: billed }));
        throw new HttpError(502, "ProviderError", msg, { callId, providerStatus: r.status });
      }
      if (match === "mismatch") status = "model_mismatch";
      let cost = parsed.usage?.providerReportedCostUsd ?? P.costUsd(price, parsed.usage), costEstimated = false;
      if (cost == null && price) { cost = worst; costEstimated = true; } // provider omitted usage: charge the worst case
      const latencyMs = Date.now() - started;
      const rawReasoning = parsed.reasoning ? redact(parsed.reasoning) : null;
      db.recordModelCall(Object.assign(record, { modelId: parsed.modelId, responseId: parsed.responseId, usage: parsed.usage, costUsd: cost, costEstimated,
        latencyMs, status, modelMatch: match, httpStatus: r.status, finishReason: parsed.finishReason, rawReasoning, responseText: scrub(parsed.text) }));
      send(res, 200, { status, technicalFailure: status !== "ok", modelMatch: match, upstreamKind: record.upstreamKind, upstreamHost: record.upstreamHost,
        priceBasis, text: parsed.text, usage: parsed.usage, responseId: parsed.responseId, modelId: parsed.modelId, requestedModel: model,
        promptHash, costUsd: cost, costEstimated, priced: !!price, provider: target.provider, latencyMs, finishReason: parsed.finishReason,
        maxOutputTokens: request.maxOutputTokens, callId, matchId, runId, rawReasoning, configHash, paramsSent: request.paramsSent, paramsDropped: request.paramsDropped, via: "server-proxy", spend: spendSnapshot(matchId), raw: P.stripSecrets(j) });
    } finally {
      reservations.total = Math.max(0, reservations.total - worst);
      const left = (reservations.byMatch.get(matchKey) || 0) - worst;
      if (left > 1e-12) reservations.byMatch.set(matchKey, left); else reservations.byMatch.delete(matchKey);
    }
  }

  const evaluator = createEvaluator(env, { redact, HttpError, timeoutMs: cfg.timeoutMs });

  const council = createCouncilGames({ spawn: options.spawn, env, redact, HttpError, onChange: () => tellWatcher() });
  function ownUrl() {
    const a = server.address();
    return `http://${a.address === "::1" ? "[::1]" : "127.0.0.1"}:${a.port}`;
  }

  // ---------- router ----------
  async function api(req, res, url) {
    const parts = url.pathname.split("/").filter(Boolean).slice(1); // drop "api"
    const m = req.method;
    if (m === "GET" && parts[0] === "session" && parts.length === 1) {
      return send(res, 200, { arena: true, token, mode: "server-proxy", bootId, pageBuild: pageBuild(),
        providers: Object.fromEntries(P.PROVIDER_IDS.map(p => [p, { keyConfigured: p === "custom" ? true : keys.has(p), keyEnv: P.KEY_ENV_NAMES[p] }])),
        upstreams: Object.fromEntries(Object.entries(cfg.baseUrls).map(([p, u]) => [p, upstreamOf(p, u)])),
        customEndpoints: cfg.customEndpoints, outputLimits: Object.assign({}, P.OUTPUT_LIMITS, cfg.outputLimits), spend: spendSnapshot(null),
        pricing: (() => { try { const t = pricing(); return { verified: !!t.verified, allowUnpriced: !!t.allowUnpriced, note: t._note || "" }; } catch { return null; } })() });
    }
    requireToken(req);
    if (m !== "GET" && !originAllowed(req)) throw new HttpError(403, "OriginError", "Cross-origin request refused");
    if (parts[0] === "model" && parts.length === 1 && m === "POST") return handleModel(req, res);
    if (parts[0] === "council") {
      if (parts[1] === "start" && parts.length === 2 && m === "POST") return send(res, 200, council.start(await readJson(req, 10_000), ownUrl()));
      if (parts[1] === "stop" && parts.length === 3 && m === "POST") {
        const s = council.stop(parts[2]);
        return s ? send(res, 200, s) : send(res, 404, { error: { name: "NotFound", message: "No such council game" } });
      }
      // A whole council game as a file: the readable transcript (md or html, private notes and abandoned attempts
      // included) or every stored event as JSON. Sent as an attachment, never rendered by this origin.
      if (parts[1] === "export" && parts.length === 3 && m === "GET") {
        const id = decodeURIComponent(parts[2]), format = url.searchParams.get("format") || "md";
        if (!idOk(id)) throw new HttpError(400, "BadRequest", "Invalid run id");
        if (!["md", "html", "json"].includes(format)) throw new HttpError(400, "BadRequest", "format must be md, html or json");
        const events = [];
        for (let after = 0; ;) { const page = db.listEvents(id, after, 5000); events.push(...page); if (page.length < 5000) break; after = page[page.length - 1]._seq; }
        if (!events.some(e => e.eventType === "council_message" || e.eventType === "council_ply")) return send(res, 404, { error: { name: "NotFound", message: "No council events for this run" } });
        const X = require("../tools/export-council.js");
        const body = format === "json" ? JSON.stringify({ runId: id, exportedAt: new Date().toISOString(), run: db.getRun(id), events }, null, 2)
          : (format === "html" ? X.toHtml : X.toMarkdown)(events, id, { abandoned: true });
        const type = { md: "text/markdown", html: "text/html", json: "application/json" }[format];
        return send(res, 200, body, { "content-type": type + "; charset=utf-8", "content-disposition": `attachment; filename="${id}.${format}"` });
      }
      if (parts[1] === "status" && parts.length === 3 && m === "GET") {
        const s = council.status(parts[2]);
        return s ? send(res, 200, s) : send(res, 404, { error: { name: "NotFound", message: "No such council game" } });
      }
    }
    if (parts[0] === "evaluate" && parts.length === 1) {
      if (m === "GET") return send(res, 200, evaluator.status());
      if (m === "POST") return counted(async () => send(res, 200, await evaluator.evaluate(await readJson(req, 50_000))));
    }
    if (parts[0] === "spend" && parts.length === 1 && m === "GET") return send(res, 200, spendSnapshot(strOrNull(url.searchParams.get("matchId"))));
    if (parts[0] === "pricing" && parts.length === 1 && m === "GET") return send(res, 200, pricing());
    if (parts[0] === "limits" && parts.length === 1) {
      if (m === "GET") return send(res, 200, limits());
      if (m === "PUT") {
        const b = await readJson(req, 10_000), next = {};
        for (const k of ["totalUsd", "perMatchUsd"]) if (b[k] != null) { const v = Number(b[k]); if (!Number.isFinite(v) || v < 0) throw new HttpError(400, "BadRequest", k + " must be a non-negative number"); next[k] = v; }
        db.setSetting("limits", Object.assign({}, db.getSetting("limits") || {}, next));
        return send(res, 200, limits());
      }
    }
    if (parts[0] === "model-calls" && parts.length === 1 && m === "GET")
      return send(res, 200, db.listModelCalls({ runId: strOrNull(url.searchParams.get("runId")), matchId: strOrNull(url.searchParams.get("matchId")), limit: Math.min(5000, Number(url.searchParams.get("limit")) || 500) }));
    if (parts[0] === "model-calls" && parts.length === 2 && m === "GET") {
      const id = decodeURIComponent(parts[1]);
      if (!idOk(id)) throw new HttpError(400, "BadRequest", "Invalid model call id");
      const record = db.getModelCall(id);
      return record ? send(res, 200, record) : send(res, 404, { error: { name: "NotFound", message: "No such model call" } });
    }
    if (parts[0] === "runs") {
      if (parts.length === 1 && m === "GET") return send(res, 200, db.listRuns());
      const id = decodeURIComponent(parts[1] || "");
      if (!idOk(id)) throw new HttpError(400, "BadRequest", "Invalid run id");
      if (parts.length === 2 && m === "GET") { const r = db.getRun(id); return r ? send(res, 200, r) : send(res, 404, { error: { name: "NotFound", message: "No such run" } }); }
      if (parts.length === 2 && m === "PUT") {
        const { attempt, takeOver, ...b } = await readJson(req);
        leaseGuard(id, attempt, takeOver);
        return send(res, 200, db.saveRun(Object.assign(P.stripSecrets(b), { id })));
      }
      if (parts.length === 3 && parts[2] === "events") {
        if (m === "GET") return send(res, 200, db.listEvents(id, Number(url.searchParams.get("after")) || 0, Math.min(20000, Number(url.searchParams.get("limit")) || 5000)));
        if (m === "POST") {
          const b = await readJson(req, 8_000_000), list = Array.isArray(b) ? b : Array.isArray(b.events) ? b.events : [b];
          if (!Array.isArray(b)) leaseGuard(id, b.attempt, false);
          return send(res, 200, { added: db.appendEvents(id, list.map(e => P.stripSecrets(e))) });
        }
      }
      if (parts.length === 3 && parts[2] === "matches" && m === "GET") return send(res, 200, db.listMatches(id));
    }
    if (parts[0] === "matches" && parts.length === 2) {
      const id = decodeURIComponent(parts[1]);
      if (!idOk(id)) throw new HttpError(400, "BadRequest", "Invalid match id");
      if (m === "GET") { const r = db.getMatch(id); return r ? send(res, 200, r) : send(res, 404, { error: { name: "NotFound", message: "No such match" } }); }
      if (m === "PUT") { const b = await readJson(req); return send(res, 200, db.saveMatch(Object.assign(P.stripSecrets(b), { id }))); }
    }
    throw new HttpError(404, "NotFound", "No such API route");
  }

  // Run lease as compare-and-set (tools/run-council.js): a write that names an attempt is refused while a different
  // attempt holds a lease renewed in the last LEASE_MS, unless it takes the run over. The check and the write are one
  // synchronous step, so two runners cannot both pass it. Writes that name no attempt (the page) are not fenced.
  const LEASE_MS = 3 * 60 * 1000;
  function leaseGuard(id, attempt, takeOver) {
    if (!attempt || takeOver) return;
    const held = db.getRun(id)?.lease;
    if (held && held.attemptId !== attempt && Date.now() - Date.parse(held.heartbeatAt) < LEASE_MS)
      throw new HttpError(409, "LeaseHeld", `Run ${id} is being written by another runner (attempt ${held.attemptId})`);
  }

  const STATIC_DIRS = ["js", "css", "vendor", "assets", "docs"];
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp",
    ".ico": "image/x-icon", ".wasm": "application/wasm", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8" };
  // Inline scripts run only if their SHA-256 is listed (no 'unsafe-inline' for scripts), so an injected <script> or on*=
  // attribute does not run. The hashes are of the page as it is on disk, computed when the page is served; the browser
  // hashes the script after turning CR LF and lone CR into LF, so the same is done here.
  const cspFor = html => {
    const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash("sha256").update(m[1].replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`);
    return `default-src 'self'; script-src 'self' ${hashes.join(" ")}${hashes.length ? " " : ""}'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; ` +
      "font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
  };
  function serveStatic(req, res, url) {
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: { name: "MethodNotAllowed", message: "GET only" } });
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: { name: "BadRequest", message: "Bad path" } }); }
    if (rel === "/" || rel === "/index.html") rel = "/index.html";
    const segs = rel.split("/").filter(Boolean);
    const allowed = rel === "/index.html" || rel === "/label.html" || rel === "/guide.html" || (segs.length >= 2 && STATIC_DIRS.includes(segs[0]));
    if (!allowed || segs.some(s => s.startsWith(".") || s.includes("\\") || s.includes("\0"))) return send(res, 404, { error: { name: "NotFound", message: "Not found" } });
    const file = path.resolve(ROOT, ...segs);
    if (!file.startsWith(ROOT + path.sep)) return send(res, 404, { error: { name: "NotFound", message: "Not found" } });
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) return send(res, 404, { error: { name: "NotFound", message: "Not found" } });
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, { error: { name: "NotFound", message: "Not found" } });
      const headers = { "content-type": type, "content-length": st.size, "cache-control": "no-cache", "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer", "x-frame-options": "DENY", "cross-origin-opener-policy": "same-origin" };
      if (cfg.csp && type.startsWith("text/html")) {
        // Read the page once and send those same bytes, so the hashes always match what the browser runs.
        return fs.readFile(file, (e, buf) => {
          if (e) return send(res, 404, { error: { name: "NotFound", message: "Not found" } });
          res.writeHead(200, { ...headers, "content-length": buf.length, "content-security-policy": cspFor(buf.toString("utf8")) });
          res.end(req.method === "HEAD" ? undefined : buf);
        });
      }
      res.writeHead(200, headers);
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    let url;
    try { url = new URL(req.url, "http://localhost"); } catch { return send(res, 400, { error: { name: "BadRequest", message: "Bad URL" } }); }
    res.on("finish", () => log(req.method, url.pathname, res.statusCode, (Date.now() - started) + "ms"));
    try {
      if (!hostAllowed(req)) throw new HttpError(421, "HostError", "Host header not allowed");
      if (!isLoopback(req) && url.searchParams.has("access")) {
        if (!cfg.accessKey || !sameSecret(url.searchParams.get("access"), cfg.accessKey)) throw new HttpError(403, "AccessError", "Wrong access key");
        url.searchParams.delete("access");
        res.writeHead(303, { location: url.pathname + url.search, "set-cookie": `${ACCESS_COOKIE}=${encodeURIComponent(cfg.accessKey)}; HttpOnly; SameSite=Strict; Path=/`, "cache-control": "no-store" });
        return res.end();
      }
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        if (req.method === "OPTIONS") throw new HttpError(403, "OriginError", "CORS is not supported");
        if (!accessGranted(req)) throw new HttpError(403, "AccessError", "Remote access needs the access key: open the page once with ?access=<ARENA_ACCESS_KEY>");
        return await api(req, res, url);
      }
      return serveStatic(req, res, url);
    } catch (e) {
      // A badly encoded path or a value the store refuses is the caller's error, not the server's.
      if (e instanceof URIError || e.code === "ARENA_INVALID") e = new HttpError(400, "BadRequest", e instanceof URIError ? "Bad path" : e.message);
      const status = e instanceof HttpError ? e.status : 500;
      if (!(e instanceof HttpError)) log("internal error:", e && e.stack);
      if (!res.headersSent) send(res, status, { error: Object.assign({ name: e.name || "Error", message: redact(e instanceof HttpError ? e.message : "Internal server error") }, e.extra || {}) });
      else res.end();
    }
  });
  server.headersTimeout = 30000;

  return {
    server, db, config: cfg,
    keyConfigured: p => keys.has(p),
    listen() {
      return new Promise((resolve, reject) => {
        const loopback = ["127.0.0.1", "localhost", "::1"].includes(cfg.host);
        if (!loopback && !cfg.allowRemote) return reject(new Error(`Refusing to bind ${cfg.host}: set ARENA_ALLOW_REMOTE=1 to expose the key-holding proxy beyond this machine`));
        if (cfg.allowRemote && cfg.accessKey.length < 24) return reject(new Error("ARENA_ALLOW_REMOTE=1 needs ARENA_ACCESS_KEY, a secret of at least 24 characters that remote visitors give once as ?access=<key>"));
        server.once("error", reject);
        server.listen(cfg.port, cfg.host, () => {
          server.off("error", reject);
          // Only once the port is ours, so a second start that fails does not touch the running server's calls.
          const abandoned = db.abandonPendingCalls();
          if (abandoned) log(`${abandoned} model call(s) left unfinished by an earlier server are recorded as abandoned and charged`);
          resolve(server.address());
        });
      });
    },
    close() { council.killAll(); return new Promise(r => server.close(() => { try { db.close(); } catch {} r(); })); },
  };
}

if (require.main === module) {
  const envFile = process.env.ARENA_ENV_FILE || path.join(ROOT, ".env");
  const loaded = loadEnvFile(envFile, process.env);
  const app = createServer({ env: process.env });
  app.listen().then(addr => {
    const configured = Object.keys(P.KEY_ENV_NAMES).filter(p => p !== "custom" && app.keyConfigured(p));
    console.log(`LLM Chess Arena server on http://${addr.address === "::1" ? "[::1]" : addr.address}:${addr.port}/`);
    console.log(`  .env: ${loaded ? envFile : "not found (keys only from the process environment)"}`);
    console.log(`  provider keys configured: ${configured.length ? configured.join(", ") : "none"}`);
    console.log(`  database: ${app.config.dbFile}`);
    console.log(`  spend ceilings: total $${app.config.ceilings.totalUsd}, per match $${app.config.ceilings.perMatchUsd}`);
  }).catch(e => { console.error(e.message); process.exit(1); });
  const stop = () => app.close().then(() => process.exit(0));
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}

module.exports = { createServer, loadConfig };

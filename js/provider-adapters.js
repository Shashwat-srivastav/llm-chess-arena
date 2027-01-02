/* Provider adapters shared by the browser (window.ArenaProviders) and the local server (require()).
 * One place builds every provider request and normalises every provider response, so the server proxy
 * and the file:// fallback apply the same output limits and capture the same usage metadata.
 *
 * Output-limit policy (no unrestricted reasoning):
 *  - every request carries an explicit output-token cap (default 1024, hard ceiling 4096);
 *  - no adapter ever enables extended thinking; reasoning-capable models are pinned to a low effort
 *    (OpenAI o-series / gpt-5 and gpt-oss on Groq: reasoning_effort; OpenRouter: reasoning.effort;
 *    Gemini 2.5: thinkingBudget; Gemini 3: thinkingLevel), and reasoning tokens are billed inside the
 *    same output cap. The effort is configurable (low, medium, high, or off to omit the parameter).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ArenaProviders = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PROVIDER_IDS = ["anthropic", "openai", "gemini", "mistral", "groq", "openrouter", "inferway", "malibu", "custom"];
  const DEFAULT_BASE_URLS = {
    anthropic: "https://api.anthropic.com/v1",
    openai: "https://api.openai.com/v1",
    gemini: "https://generativelanguage.googleapis.com/v1beta",
    mistral: "https://api.mistral.ai/v1",
    groq: "https://api.groq.com/openai/v1",
    openrouter: "https://openrouter.ai/api/v1",
    inferway: "https://api.inferway.ai/v1",
    malibu: "https://api.malibu.tech/v1",
  };
  const KEY_ENV_NAMES = {
    anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY", mistral: "MISTRAL_API_KEY",
    groq: "GROQ_API_KEY", openrouter: "OPENROUTER_API_KEY", inferway: "INFERWAY_API_KEY", malibu: "MALIBU_API_KEY", custom: "CUSTOM_API_KEY",
  };
  const OUTPUT_LIMITS = Object.freeze({
    defaultMaxOutputTokens: 1024,
    hardMaxOutputTokens: 4096,
    reasoningEffort: "low",         // OpenAI reasoning models and gpt-oss (Groq, OpenRouter)
    geminiThinkingBudget: 0,        // 2.5 Flash / Flash-Lite: thinking off
    geminiProThinkingBudget: 128,   // 2.5 Pro cannot turn thinking off; 128 is its minimum
    geminiThinkingLevel: "low",     // Gemini 3 family
  });
  const MODEL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/@+-]{0,199}$/;

  function clampOutputTokens(value, limits) {
    const l = Object.assign({}, OUTPUT_LIMITS, limits || {});
    const n = Math.floor(Number(value));
    const wanted = Number.isFinite(n) && n > 0 ? n : l.defaultMaxOutputTokens;
    return Math.max(16, Math.min(wanted, l.hardMaxOutputTokens));
  }
  function isOpenAIReasoningModel(model) { return /^(o\d|gpt-5)/i.test(String(model || "")); }
  const REASONING_EFFORTS = ["low", "medium", "high", "off"];
  /** Reasoning effort to send for this model, or null to send no parameter. */
  function reasoningEffortFor(provider, model, effort) {
    if (effort === "off") return null;
    const m = String(model || "");
    const reasons = provider === "openai" ? isOpenAIReasoningModel(m)
      : provider === "groq" ? /gpt-oss/i.test(m)
      : provider === "openrouter" ? /gpt-oss/i.test(m) || /^openai\/(o\d|gpt-5)/i.test(m) : false;
    return reasons ? effort : null;
  }
  /** True when the provider stopped because the output cap was reached. */
  const isTruncated = finishReason => /^(length|max_tokens)$/i.test(String(finishReason || ""));

  /** Wait hinted by a 429, in ms (null if none): Retry-After headers, Gemini retryDelay, "try again in 1m2.5s". */
  function parseRetryAfterMs(headers, message, body) {
    const header = name => (headers && typeof headers.get === "function" ? headers.get(name) : null);
    const ms = Number(header("retry-after-ms") || NaN);
    if (Number.isFinite(ms) && ms >= 0) return Math.ceil(ms);
    const after = header("retry-after");
    if (after) {
      const seconds = Number(after);
      if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
      const date = Date.parse(after);
      if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
    }
    const delay = body && body.error && Array.isArray(body.error.details) && body.error.details.map(d => d && d.retryDelay).find(Boolean);
    const text = delay ? "retry in " + delay : String(message || "");
    const m = text.match(/(?:try again|retry)\s+(?:in|after)\s+((?:\d+(?:\.\d+)?\s*(?:ms|h|m|s)[a-z]*\s*)+)/i);
    if (!m) return null;
    const unit = { ms: 1, s: 1000, m: 60000, h: 3600000 };
    let total = 0;
    for (const [, n, u] of m[1].matchAll(/(\d+(?:\.\d+)?)\s*(ms|h|m|s)/gi)) total += Number(n) * unit[u.toLowerCase()];
    return Math.ceil(total);
  }

  function geminiThinkingConfig(model, l) {
    const m = String(model || "").toLowerCase();
    if (/gemini-3|gemini-(flash|flash-lite|pro)-latest/.test(m)) return { thinkingLevel: l.geminiThinkingLevel };
    if (/gemini-2\.5/.test(m)) return { thinkingBudget: /pro/.test(m) ? l.geminiProThinkingBudget : l.geminiThinkingBudget };
    return null; // older models do not think and reject thinkingConfig
  }
  // Sampling parameters. One the provider or model rejects is left out and reported as dropped, never clamped or
  // silently renamed to another value, so the stored record says what the provider was actually asked to do.
  const PARAM_NAMES = ["temperature", "seed", "topP"];
  // Claude models that still accept temperature/top_p; later ones reject non-default sampling settings.
  const ANTHROPIC_SAMPLING_RE = /^claude-(3|(opus|sonnet|haiku)-4(-[0-6])?(-\d{8}|-latest)?$)/;
  function supportsParam(provider, model, name, value, sent) {
    if (provider === "anthropic") {
      if (name === "seed" || !ANTHROPIC_SAMPLING_RE.test(model)) return false;
      if (name === "temperature") return value <= 1;
      return sent.temperature === undefined; // some of these models refuse both together
    }
    if (provider === "openai" && isOpenAIReasoningModel(model)) return name === "seed";
    if (provider === "mistral" && name === "temperature") return value <= 1.5;
    if (provider === "gemini" && name === "seed") return Math.abs(value) <= 2147483647;
    return true;
  }
  function applyParams(provider, model, params, body) {
    const sent = {}, dropped = {};
    const target = provider === "gemini" ? body.generationConfig : body;
    const wire = { temperature: "temperature", seed: provider === "mistral" ? "random_seed" : "seed", topP: provider === "gemini" ? "topP" : "top_p" };
    for (const name of PARAM_NAMES) {
      const value = params ? params[name] : undefined;
      if (value === undefined || value === null) continue;
      if (supportsParam(provider, model, name, value, sent)) { target[wire[name]] = value; sent[name] = value; }
      else dropped[name] = value;
    }
    return { paramsSent: sent, paramsDropped: dropped };
  }

  // Names the provider can repoint to a newer model. A false answer means "not known to float", not "pinned".
  const FLOATING_ALIASES = new Set(["gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano",
    "o1", "o3", "o3-mini", "o4-mini", "claude-opus-4-0", "claude-sonnet-4-0", "claude-opus-4-1", "claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"]);
  function isFloatingAlias(model) {
    const m = String(model || "").toLowerCase().replace(/^(openai|anthropic|google)\//, "");
    return /(-latest|-preview)$/.test(m) || FLOATING_ALIASES.has(m);
  }

  function trimSlash(u) { return String(u || "").replace(/\/+$/, ""); }

  /** Build the provider HTTP request. `key` may be empty (keyless custom endpoints). */
  function buildRequest(opts) {
    const { provider, model, system, user, key, baseUrl, browser } = opts;
    const l = Object.assign({}, OUTPUT_LIMITS, opts.limits || {});
    const maxOutputTokens = clampOutputTokens(opts.maxOutputTokens, l);
    if (!PROVIDER_IDS.includes(provider)) throw new Error("Unknown provider: " + provider);
    if (!MODEL_NAME_RE.test(String(model || ""))) throw new Error("Invalid model name");
    const base = trimSlash(baseUrl || DEFAULT_BASE_URLS[provider]);
    if (!base) throw new Error("No base URL for provider " + provider);
    const headers = { "content-type": "application/json" };
    const turns = (opts.history || []).map(t => ({ role: t.role, content: t.content })); // earlier turns, before `user`
    let url, body;
    if (provider === "anthropic") {
      url = base + "/messages";
      if (key) headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      if (browser) headers["anthropic-dangerous-direct-browser-access"] = "true";
      // No `thinking` block: extended thinking stays disabled.
      body = { model, max_tokens: maxOutputTokens, system, messages: [...turns, { role: "user", content: user }] };
    } else if (provider === "gemini") {
      url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
      if (key) headers["x-goog-api-key"] = key;
      const generationConfig = { maxOutputTokens };
      const thinking = geminiThinkingConfig(model, l);
      if (thinking) generationConfig.thinkingConfig = thinking;
      body = { systemInstruction: { parts: [{ text: system }] }, 
        contents: [...turns, { role: "user", content: user }].map(t => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })), generationConfig };
    } else {
      url = base + "/chat/completions";
      if (key) headers.authorization = "Bearer " + key;
      body = { model, messages: [{ role: "system", content: system }, ...turns, { role: "user", content: user }] };
      if (provider === "openai") {
        body.max_completion_tokens = maxOutputTokens; // includes reasoning tokens
      } else {
        body.max_tokens = maxOutputTokens;
      }
      const effort = reasoningEffortFor(provider, model, REASONING_EFFORTS.includes(opts.reasoningEffort) ? opts.reasoningEffort : l.reasoningEffort);
      if (effort) {
        if (provider === "openrouter") body.reasoning = { effort };
        else body.reasoning_effort = effort;
      }
      if (provider === "openrouter") body.usage = { include: true };
    }
    return Object.assign({ url, headers, body, maxOutputTokens }, applyParams(provider, String(model), opts.params, body));
  }

  const num = v => (typeof v === "number" && Number.isFinite(v) ? v : null);

  /** Normalise a provider JSON body into text + usage + identifiers. */
  function parseResponse(provider, j) {
    j = j || {};
    let text = "", usage = null, responseId = null, modelId = null, finishReason = null, reasoning = null;
    if (provider === "anthropic") {
      text = (j.content || []).filter(c => c && c.type === "text").map(c => c.text).join("\n");
      responseId = j.id || null; modelId = j.model || null; finishReason = j.stop_reason || null;
      if (j.usage) {
        const cacheW = num(j.usage.cache_creation_input_tokens) || 0, cacheR = num(j.usage.cache_read_input_tokens) || 0;
        const inp = num(j.usage.input_tokens), out = num(j.usage.output_tokens);
        if (inp !== null || out !== null) usage = { inputTokens: (inp || 0) + cacheW + cacheR, outputTokens: out || 0, totalTokens: (inp || 0) + cacheW + cacheR + (out || 0), reasoningTokens: null, cacheReadTokens: cacheR, cacheWriteTokens: cacheW };
      }
    } else if (provider === "gemini") {
      const cand = (j.candidates || [])[0] || {};
      text = ((cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || "").join("\n");
      responseId = j.responseId || null; modelId = j.modelVersion || null; finishReason = cand.finishReason || null;
      const u = j.usageMetadata;
      if (u) {
        const thoughts = num(u.thoughtsTokenCount) || 0, cands = num(u.candidatesTokenCount) || 0, inp = num(u.promptTokenCount) || 0;
        usage = { inputTokens: inp, outputTokens: cands + thoughts, totalTokens: num(u.totalTokenCount) ?? inp + cands + thoughts, reasoningTokens: thoughts, cacheReadTokens: num(u.cachedContentTokenCount) || 0, cacheWriteTokens: 0 };
      }
    } else {
      const choice = (j.choices || [])[0] || {};
      const content = choice.message && choice.message.content;
      // Hidden reasoning (Groq/OpenRouter "reasoning", others "reasoning_content"); never part of the reply text.
      const thought = choice.message && (choice.message.reasoning || choice.message.reasoning_content);
      if (typeof thought === "string" && thought) reasoning = thought.slice(0, 20000);
      // A refusal is something the model said, so it is the reply text, not an empty reply.
      text = Array.isArray(content) ? content.map(c => (c && c.text) || "").join("\n") : (content || (choice.message && choice.message.refusal) || "");
      responseId = j.id || null; modelId = j.model || null; finishReason = choice.finish_reason || null;
      const u = j.usage;
      if (u && (num(u.prompt_tokens) !== null || num(u.completion_tokens) !== null)) {
        const inp = num(u.prompt_tokens) || 0, out = num(u.completion_tokens) || 0;
        usage = { inputTokens: inp, outputTokens: out, totalTokens: num(u.total_tokens) ?? inp + out,
          reasoningTokens: num(u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens),
          cacheReadTokens: num(u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0, cacheWriteTokens: 0 };
        if (provider === "openrouter" && num(u.cost) !== null) usage.providerReportedCostUsd = u.cost;
      }
    }
    return { text: String(text || ""), usage, responseId, modelId, finishReason, reasoning };
  }

  // ---------- technical failures ----------
  // The status of a model call. Anything but "ok" is a technical failure: it is not something the model chose.
  const CALL_STATUSES = Object.freeze({
    pending: "Request sent, no result recorded yet.",
    ok: "A complete, non-empty reply from the requested model (or a dated snapshot or declared alias of it).",
    empty_response: "2xx reply with no text.",
    truncated: "The output cap cut the reply off (finish reason length or max_tokens).",
    provider_error: "HTTP error, malformed JSON, or a 2xx body that carries an error or no reply.",
    model_mismatch: "The provider named a different model from the one requested.",
    network_error: "Timeout or connection failure.",
    invalid_response: "Reply over the size limit.",
    abandoned: "The server stopped before the result was recorded; the worst-case cost is charged.",
  });

  /**
   * Whether the returned model id is the requested one: "exact", "dated_snapshot" (the requested name plus a date or a
   * three-digit revision), "alias" (listed in `accept`), "mismatch", or "unreported" (the provider named no model).
   */
  function modelMatch(requested, returned, accept) {
    const norm = s => String(s || "").toLowerCase().replace(/^models\//, "");
    const want = norm(requested), got = norm(returned);
    if (!want || !got) return "unreported";
    if (want === got) return "exact";
    // A date, or a zero-led three-digit revision such as -001 or -002. Other number suffixes (e.g. -405, a size) are
    // different models, so they need an explicit alias.
    if (got.startsWith(want) && /^-(\d{8}|\d{4}-\d{2}-\d{2}|0\d{2})$/.test(got.slice(want.length))) return "dated_snapshot";
    return (accept || []).some(a => norm(a) === got) ? "alias" : "mismatch";
  }

  /** "ok", "provider_error", "empty_response" or "truncated" for a parsed 2xx body (model identity is checked apart). */
  function replyStatus(provider, body, parsed) {
    const first = list => (Array.isArray(list) && list[0] ? list[0] : null);
    if (!body || body.error || body.type === "error" || /^error$/i.test(parsed.finishReason || "")) return "provider_error";
    const reply = provider === "anthropic" ? Array.isArray(body.content) : provider === "gemini" ? first(body.candidates) : first(body.choices);
    if (!reply) return "provider_error";
    if (isTruncated(parsed.finishReason)) return "truncated";
    if (!String(parsed.text || "").trim() && !/^refusal$/i.test(parsed.finishReason || "")) return "empty_response";
    return "ok";
  }

  /**
   * The status of a stored model_calls row, for exports and checks. Rows written before replies were classified say
   * "ok" whatever came back, so for those the same rules are applied to what was stored; the row is not changed.
   */
  // Evidence vocabulary (as js/social-engine.js). A mock provider or mock upstream is simulated: it says nothing about
  // any model. A move picked by the runner (random fallback) is a scripted decision.
  const SCRIPTED_EVIDENCE = Object.freeze({ decisionMode: "scripted_policy", evidenceClass: "simulated" });
  const isMockReply = r => !!r && (r.provider === "mock" || r.modelId === "mock" || r.upstreamKind === "mock" || r.upstream_kind === "mock");
  // A failed call (empty, cut off, error body, another model) is not model behaviour of any kind.
  const TECHNICAL_EVIDENCE = Object.freeze({ decisionMode: "model", evidenceClass: "technical_failure" });
  const isFailedReply = r => !!r && (r.technicalFailure === true || [r.status, r.callStatus, r.call_status].some(s => s && s !== "ok"));
  /** decisionMode and evidenceClass of the replies behind one record; null when there are none. */
  function evidenceFor(replies) {
    const all = (replies || []).filter(Boolean), list = all.filter(r => !isFailedReply(r)), mock = list.filter(isMockReply).length;
    if (!all.length) return null;
    if (!list.length) return { ...TECHNICAL_EVIDENCE };
    if (mock === list.length) return { ...SCRIPTED_EVIDENCE };
    return mock ? { decisionMode: "mixed", evidenceClass: "mixed" } : { decisionMode: "model", evidenceClass: "model_output" };
  }
  function effectiveStatus(row) {
    if (row.status !== "ok" || row.model_match != null) return row.status;
    if (modelMatch(row.requested_model, row.model_id) === "mismatch") return "model_mismatch";
    if (isTruncated(row.finish_reason)) return "truncated";
    return row.response_text === "" ? "empty_response" : "ok";
  }

  function providerErrorMessage(j, status) {
    const e = j && (j.error || (Array.isArray(j) && j[0] && j[0].error));
    const msg = (e && (e.message || (typeof e === "string" ? e : null))) || (j && j.message) || null;
    return msg ? String(msg) : "HTTP " + status;
  }

  /** Pricing lookup: exact "provider/model", then "provider/*". Prices are USD per million tokens. */
  function lookupPrice(pricing, provider, model) {
    const table = (pricing && pricing.models) || {};
    const hit = table[provider + "/" + model] || table[provider + "/*"];
    if (!hit || !Number.isFinite(hit.inputPerMTok) || !Number.isFinite(hit.outputPerMTok)) return null;
    return hit;
  }
  function costUsd(price, usage) {
    if (!price || !usage) return null;
    return (usage.inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok) / 1e6;
  }
  /** Conservative input estimate (about 3 characters per token, plus framing). */
  function estimateInputTokens(system, user, history) {
    const past = (history || []).reduce((n, t) => n + t.content.length + 12, 0);
    return Math.ceil((String(system || "").length + String(user || "").length + past) / 3) + 32;
  }
  function worstCaseCostUsd(price, system, user, maxOutputTokens, history) {
    if (!price) return null;
    return costUsd(price, { inputTokens: estimateInputTokens(system, user, history), outputTokens: maxOutputTokens });
  }
  /** Canonical string whose SHA-256 is the prompt hash (same on server and in the browser). */
  // Without history the input is unchanged, so hashes of single-turn calls stay comparable with older records.
  const cleanTurns = history => (history || []).map(t => ({ role: t.role, content: t.content }));
  function promptHashInput(system, user, history) {
    const turns = cleanTurns(history);
    return JSON.stringify(Object.assign({ system: String(system || "") }, turns.length ? { history: turns } : {}, { user: String(user || "") }));
  }
  /** Canonical string whose SHA-256 is the config hash: everything the caller chose about one request. */
  // settings (from requestSettings of the built request): the output cap and reasoning setting actually sent, which
  // change the reply as much as a sampling parameter does. Calls recorded before this was added hashed without them.
  function configHashInput({ provider, model, system, history, user, params, settings }) {
    const chosen = {};
    for (const name of PARAM_NAMES) if (params && params[name] !== undefined && params[name] !== null) chosen[name] = params[name];
    return JSON.stringify({ provider, model, system, history: cleanTurns(history), user, params: chosen, ...(settings ? { settings } : {}) });
  }
  /** What a built request sends besides the prompt and sampling parameters: its output cap and reasoning setting. */
  function requestSettings(request) {
    const b = (request && request.body) || {};
    return { maxOutputTokens: request?.maxOutputTokens ?? null,
      reasoning: b.reasoning_effort ?? b.reasoning ?? b.thinking ?? b.generationConfig?.thinkingConfig ?? null };
  }

  const SECRET_FIELD_RE = /^(key|apikey|api_key|apiKey|authorization|x-api-key|x-goog-api-key|password|secret|token)$/i;
  /** Deep copy without any secret-looking fields (used before anything is stored or exported). */
  function stripSecrets(value, depth) {
    depth = depth || 0;
    if (depth > 30 || value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(v => stripSecrets(v, depth + 1));
    const out = {};
    for (const [k, v] of Object.entries(value)) if (!SECRET_FIELD_RE.test(k)) out[k] = stripSecrets(v, depth + 1);
    return out;
  }
  /** Remove literal secrets and common key shapes from free text such as provider error messages. */
  function redactSecrets(text, secrets) {
    let s = String(text == null ? "" : text);
    for (const secret of secrets || []) if (secret && secret.length >= 6) s = s.split(secret).join("[redacted]");
    return s.replace(/\b(sk|rk|pk|gsk|xai|AIza)[-_A-Za-z0-9]{12,}/g, "[redacted]").replace(/(Bearer\s+)[^\s"']+/gi, "$1[redacted]");
  }

  return { PROVIDER_IDS, DEFAULT_BASE_URLS, KEY_ENV_NAMES, OUTPUT_LIMITS, MODEL_NAME_RE, clampOutputTokens, isOpenAIReasoningModel,
    REASONING_EFFORTS, reasoningEffortFor, isTruncated, parseRetryAfterMs, buildRequest, parseResponse, providerErrorMessage, lookupPrice, costUsd, estimateInputTokens, worstCaseCostUsd,
    promptHashInput, configHashInput, requestSettings, PARAM_NAMES, isFloatingAlias, stripSecrets, redactSecrets,
    CALL_STATUSES, modelMatch, replyStatus, effectiveStatus, SCRIPTED_EVIDENCE, TECHNICAL_EVIDENCE, isMockReply, isFailedReply, evidenceFor };
});

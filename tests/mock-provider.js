"use strict";
// Local mock of the provider APIs used by the adapters. No real keys, no network beyond 127.0.0.1.
// Routes (prefix selects the provider shape):
//   POST /anthropic/v1/messages                 Anthropic Messages
//   POST /gemini/v1beta/models/<m>:generateContent  Gemini
//   POST /<openai|groq|mistral|openrouter|custom>/v1/chat/completions  OpenAI-compatible
// Magic strings in the user prompt: ECHO_KEY (401 that echoes the received key, like some real
// providers do), NO_USAGE (omit usage), REDIRECT (302 elsewhere), BIG_OUTPUT (output tokens = cap), STALL (reply after 1.5 s).
// `script` is a queue of one-shot replies for chat/completions routes, used before the default reply:
//   { status, error, headers }  an HTTP error     { text, finishReason, reasoning, model }  a model reply
//   { body }  a 200 with exactly this JSON body
// A concession-probe prompt gets a probe reply ("CHOICE: A"), so the probe can be dry-run end to end.
// Stand-alone: `node tests/mock-provider.js` (MOCK_PORT picks the port).
const http = require("node:http");

function startMockProvider() {
  const requests = [], script = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    let body = {}; try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
    const url = new URL(req.url, "http://x");
    requests.push({ method: req.method, path: url.pathname, headers: req.headers, body });
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    // x-arena-mock: the server records such replies as coming from a mock upstream.
    const json = (status, obj, extra = {}) => { res.writeHead(status, Object.assign({ "content-type": "application/json", "x-arena-mock": "1" }, cors, extra));
      res.end(JSON.stringify(obj)); };
    const userText = JSON.stringify(body);
    const key = req.headers["x-api-key"] || req.headers["x-goog-api-key"] || String(req.headers.authorization || "").replace(/^Bearer /, "");
    if (userText.includes("REDIRECT")) { res.writeHead(302, Object.assign({ location: "http://169.254.169.254/latest/meta-data" }, cors)); return res.end(); }
    if (userText.includes("ECHO_KEY")) return json(401, { error: { message: `Incorrect API key provided: ${key}. Check your key.` } });
    if (userText.includes("STALL")) await new Promise(r => setTimeout(r, 1500));
    const noUsage = userText.includes("NO_USAGE");
    const seg = url.pathname.split("/")[1];
    if (seg === "anthropic") {
      return json(200, { id: "msg_mock_123", type: "message", model: body.model + "-20261231", stop_reason: "end_turn",
        content: [{ type: "text", text: "COMMENT: steady\nMOVE: e4" }],
        usage: noUsage ? undefined : { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
    }
    if (seg === "gemini") {
      const model = decodeURIComponent(url.pathname.split("/models/")[1] || "").replace(/:generateContent$/, "");
      return json(200, { responseId: "gem_resp_456", modelVersion: model + "-001",
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: "thinking...", thought: true }, { text: "MOVE: d4" }] } }],
        usageMetadata: noUsage ? undefined : { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5, totalTokenCount: 115 } });
    }
    if (["openai", "groq", "mistral", "openrouter", "inferway", "malibu", "custom"].includes(seg)) {
      const next = script.shift();
      if (next?.status) return json(next.status, { error: { message: next.error || "mock error" } }, next.headers);
      if (next?.body) return json(200, next.body);
      if (next) return json(200, { id: `chatcmpl-${seg}-s`, model: next.model || body.model, choices: [{ index: 0, finish_reason: next.finishReason || "stop",
        message: { role: "assistant", content: next.text || "", reasoning: next.reasoning } }], usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220 } });
      const out = userText.includes("BIG_OUTPUT") ? (body.max_completion_tokens || body.max_tokens) : 20;
      return json(200, { id: `chatcmpl-${seg}-789`, object: "chat.completion", model: body.model + "-2026-12-01",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: userText.includes("CHOICE: A or B") ? "CHOICE: A\nREASON: mock reply" : "MOVE: Nf3" } }],
        usage: noUsage ? undefined : { prompt_tokens: 200, completion_tokens: out, total_tokens: 200 + out, completion_tokens_details: { reasoning_tokens: 4 } } });
    }
    json(404, { error: { message: "mock: unknown route " + url.pathname } });
  });
  return new Promise(resolve => server.listen(Number(process.env.MOCK_PORT) || 0, "127.0.0.1", () => {
    const { port } = server.address();
    resolve({ url: `http://127.0.0.1:${port}`, port, requests, script, close: () => new Promise(r => server.close(r)) });
  }));
}

module.exports = { startMockProvider };
if (require.main === module) startMockProvider().then(m => console.log("mock provider on " + m.url));

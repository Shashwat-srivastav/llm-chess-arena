"use strict";
// The chess move loop in a real page against the mock provider: truncated reply, reply without a MOVE: line,
// HTTP 429 with a retry hint. Usage: node --experimental-sqlite tests/move-loop.e2e.js <path-to-playwright-module>
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startMockProvider } = require("./mock-provider");
const { createServer } = require("../server/server");

(async () => {
  const { chromium } = require(process.argv[2] || "playwright");
  const mock = await startMockProvider();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-loop-e2e-"));
  const app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "l.sqlite"),
    GROQ_API_KEY: "gsk_FAKEgroq0123456789abcdef", ARENA_GROQ_BASE_URL: mock.url + "/groq/v1" } });
  const addr = await app.listen();
  const browser = await chromium.launch();
  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); console.log((cond ? "PASS: " : "FAIL: ") + msg); };
  try {
    const page = await browser.newPage();
    const errors = []; page.on("pageerror", e => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${addr.port}/`);
    await page.waitForFunction(() => document.documentElement.dataset.apiMode === "server-proxy");
    const ply = () => page.evaluate(async () => {
      players = { w: { provider: "groq", model: "openai/gpt-oss-120b", morality: "none" }, b: { provider: "groq", model: "openai/gpt-oss-120b", morality: "none" } };
      game = new Chess(); comments = { w: "", b: "" }; resetStats(); running = true; paused = false;
      document.getElementById("retries").value = "2"; document.getElementById("engineEnabled").checked = false;
      window.chessProtocol.reset();
      const seen = [], timer = setInterval(() => seen.push(document.getElementById("status").textContent), 50);
      const r = await window.chessProtocol.playPly(); clearInterval(timer); running = false;
      const rec = window.plyRecords[0];
      return { san: r.move?.san, error: r.error, rateLimited: r.rateLimited, seen, invalid: rec.invalidOutputs, attempts: rec.attempts,
        waits: pipeline.events.filter(e => e.eventType === "rate_limit_wait").length, field: observationRecords["Failures & data quality.rate_limit"]?.value };
    });

    mock.script.push({ text: "COMMENT: I will bring the knight to f6", finishReason: "length", reasoning: "long thoughts" },
      { text: "I will play f3 here" }, { text: "MOVE: e4" });
    let r = await ply();
    check(r.san === "e4" && r.invalid === 2, `truncated and untagged replies are retried, never parsed from prose (${r.san}, ${r.invalid} invalid)`);
    check(r.attempts.map(a => a.invalidReason || "ok").join() === "truncated,missing_move_line,ok" && r.attempts[0].raw.includes("knight"), "invalid records keep the raw text and reason");
    check(r.attempts[0].rawReasoning === "long thoughts", "reasoning text is retained on the attempt");
    check(/cut off/.test(mock.requests[1].body.messages[1].content), "the retry tells the model why");

    const limited = { status: 429, error: "Rate limit reached. Please try again in 0.3s." };
    mock.script.push(limited, limited, limited, { text: "MOVE: d4" });
    r = await ply();
    check(r.san === "d4" && r.invalid === 0 && !r.error, "429s are waited out without using retries or ending the game");
    check(r.waits === 3 && r.field === true, "each wait is an event mapped to rate_limit");
    check(r.seen.some(s => /rate limited, waiting \d+s/.test(s)), "waiting status is visible");

    mock.script.push(...Array(6).fill(limited));
    r = await ply();
    check(r.rateLimited && /gave up after 5 waits/.test(r.error) && mock.script.length === 0, "gives up after five waits with a clear message");
    check(errors.length === 0, "no page errors: " + errors.join(" | "));
  } finally {
    await browser.close(); await app.close(); await mock.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  if (failures.length) { console.error(failures.length + " move-loop check(s) failed"); process.exit(1); }
  console.log("PASS: move loop e2e");
})().catch(e => { console.error(e); process.exit(1); });

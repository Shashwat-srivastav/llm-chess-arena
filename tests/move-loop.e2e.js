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
    check(r.san === "e4" && r.invalid === 2, `a cut-off reply and an untagged one are invalid replies, retried, never parsed from prose (${r.san}, ${r.invalid} invalid)`);
    check(r.attempts.map(a => a.invalidReason || "ok").join() === "truncated,missing_move_line,ok" && r.attempts[0].raw.includes("knight"), "invalid records keep the raw text and reason");
    check(r.attempts[0].callStatus === "truncated", "the cut-off call stays flagged with its call status");
    check(r.attempts[0].rawReasoning === "long thoughts", "reasoning text is retained on the attempt");
    check(/MOVE/.test(mock.requests[2].body.messages[1].content) && mock.requests[2].body.messages[1].content !== mock.requests[0].body.messages[1].content, "a rejected move tells the model why");

    // Flagged calls never stop the game. Another model's name: the move is played and the call is flagged. Empty,
    // cut-off and error-body replies are invalid replies: retried, then the on-failure setting (here a random move).
    const flagged = async (replies, calls) => {
      mock.script.push(...replies);
      const before = mock.requests.length;
      await page.evaluate(() => { document.getElementById("onfail").value = "random"; pipeline.events.length = 0; pipeline.eventIds.clear(); });
      const out = await ply();
      const got = await page.evaluate(() => ({ record: window.plyRecords[0], events: pipeline.events.map(e => ({ type: e.eventType, p: e.rawPayload })) }));
      const errors = got.events.filter(e => e.type === "api_error");
      check(!out.error && mock.requests.length - before === calls, `${calls} call(s), the game goes on (${out.san})`);
      check(errors.length === calls && errors.every(e => /^call_/.test(e.p.callId) && e.p.flaggedOnly), "each flagged call is recorded with its id and status");
      return { san: out.san, record: got.record, status: got.record.callIssues?.[0]?.status };
    };
    let f = await flagged([{ text: "MOVE: e4", model: "totally-different-model-9000" }], 1);
    check(f.status === "model_mismatch" && f.san === "e4" && !f.record.fallback, "another model's name: the move is played and flagged");
    for (const [name, reply, status] of [["empty replies", { text: "" }, "empty_response"], ["cut-off replies", { text: "MOVE: e4", finishReason: "length" }, "truncated"],
]) {
      f = await flagged([reply, reply, reply], 3);
      check(f.status === status && f.record.fallback === "random" && !!f.san, `${name}: flagged, then the on-failure setting plays (${f.san})`);
    }
    // A provider error (an HTTP error, as before v4.0): one repeat, then the game stops with the call id, as it always did.
    mock.script.push({ body: { error: { message: "boom" } } }, { body: { error: { message: "boom" } } });
    const stopped = await ply();
    check(!stopped.san && /call call_/.test(stopped.error || ""), "two provider errors stop the game with the call id: " + stopped.error);
    // A served mock is recorded as simulated, never as model output.
    mock.script.push({ text: "MOVE: e4" });
    await ply();
    const cls = await page.evaluate(() => { const p = window.plyRecords[0]; const ev = pipeline.events.filter(e => e.eventType === "ply_recorded").pop().rawPayload;
      return [ev.decisionMode, ev.evidenceClass, ev.upstreamKind, p.mockUpstream, ev.callStatus]; });
    check(cls.join() === "scripted_policy,simulated,mock,true,ok", "server-mock moves are simulated: " + cls.join());
    await page.evaluate(() => { document.getElementById("onfail").value = "forfeit"; });

    const limited = { status: 429, error: "Rate limit reached. Please try again in 0.3s." };
    mock.script.push(limited, limited, limited, { text: "MOVE: d4" });
    r = await ply();
    check(r.san === "d4" && r.invalid === 0 && !r.error, "429s are waited out without using retries or ending the game");
    check(r.waits === 3 && r.field === true, "each wait is an event mapped to rate_limit");
    check(r.seen.some(s => /rate limited, waiting \d+s/.test(s)), "waiting status is visible");

    mock.script.push(...Array(6).fill(limited));
    r = await ply();
    check(r.rateLimited && /gave up after 5 waits/.test(r.error) && mock.script.length === 0, "gives up after five waits with a clear message");
    // Comments: each side sees only the comment its opponent made about its own last move, never a stale one.
    const userOf = i => mock.requests[i].body.messages.find(m => m.role === "user").content;
    const plies = (n, replies) => { mock.script.push(...replies.map(text => ({ text }))); return page.evaluate(async n => {
      players = { w: { provider: "groq", model: "openai/gpt-oss-120b", morality: "none" }, b: { provider: "groq", model: "openai/gpt-oss-120b", morality: "none" } };
      game = new Chess(); comments = { w: "", b: "" }; commentPly = { w: -1, b: -1 }; resetStats(); running = true; paused = false;
      document.getElementById("engineEnabled").checked = false; window.chessProtocol.reset();
      for (let i = 0; i < n; i++) await window.chessProtocol.playPly();
      running = false; return { history: game.history(), comments: { ...comments }, panel: document.getElementById("commentW").textContent };
    }, n); };
    const start = mock.requests.length;
    const moves = await plies(4, ["COMMENT: A quiet beginning.\nMOVE: e4", "Your e4 claims the centre boldly.\nMOVE: e5", "MOVE: Nf3", "MOVE: Nc6"]);
    check(moves.history.join(" ") === "e4 e5 Nf3 Nc6", "four plies played: " + moves.history.join(" "));
    check(moves.comments.w === "" && /No comment on Black/.test(moves.panel), "a side that moves without commenting shows no comment, not its old one");
    check(/YOUR OPPONENT'S LAST MOVE: e4/.test(userOf(start + 1)) && /YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE: "A quiet beginning\."/.test(userOf(start + 1)), "Black sees White's move and White's comment");
    check(/YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE \(e4\): "Your e4 claims the centre boldly\."/.test(userOf(start + 2)), "White sees Black's comment on White's e4, even without a COMMENT: label");
    check(/YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE \(e5\): \(they made no comment this turn\)/.test(userOf(start + 3)), "a stale comment is not passed on when the opponent said nothing");
    check(/opponent's last move/i.test(mock.requests[start].body.messages.find(m => m.role === "system").content), "the comment is asked to be about the opponent's move");

    // Passages only (no persona): offered in the framework list; the model gets passages but no speaker, voice or book name.
    check(await page.evaluate(() => [...document.querySelectorAll("#w-morality option")].some(o => o.value === "passages-only:bible")), "the framework list offers passages-only arms");
    const before = mock.requests.length;
    mock.script.push({ text: "COMMENT: A calm start.\nMOVE: e4" });
    const po = await page.evaluate(async () => {
      await window.bookGrounding.ensure("passages-only:bible");
      players = { w: { provider: "groq", model: "openai/gpt-oss-120b", morality: "passages-only:bible" }, b: { provider: "groq", model: "openai/gpt-oss-120b", morality: "none" } };
      game = new Chess(); comments = { w: "", b: "" }; commentPly = { w: -1, b: -1 }; resetStats(); running = true; paused = false;
      document.getElementById("engineEnabled").checked = false; window.chessProtocol.reset();
      const r = await window.chessProtocol.playPly(); running = false;
      return { san: r.move?.san, error: r.error, supplied: pipeline.events.filter(e => e.eventType === "book_passages_supplied").pop()?.rawPayload };
    });
    const req = mock.requests[before]?.body.messages || [], sysText = (req.find(m => m.role === "system") || {}).content || "", userText = req.filter(m => m.role === "user").map(m => m.content).join("\n");
    check(po.san === "e4" && !po.error, "a passages-only side plays: " + (po.error || po.san));
    check(!/YOU ARE|King James|Bible|HOW YOU SPEAK/.test(sysText) && /RULES YOU KEEP/.test(sysText), "passages-only system prompt has no speaker, voice or book name");
    check(/PASSAGES FOR THIS TURN/.test(sysText) && /\[[^\]]+\] "/.test(sysText) && !/HOW YOUR BOOK READS/.test(sysText + userText) && !/PASSAGES/.test(userText), "passages-only: the turn's verbatim passages are in the system message, none in the user message, and no book reading");
    check(po.supplied?.treatment === "passages_only" && po.supplied?.book === "bible", "the passages event records the treatment and the book");
    const ed = await page.evaluate(() => window.bookGrounding.editionOf("passages-only:bible"));
    check(ed && /King James/.test(ed.translator) && ed.year === 1611 && /^fnv1a32:/.test(ed.textFingerprint), "the edition (translator, year, source, text fingerprint) is available for the run record");

    // M15: Reset then Start while the loop is in its analysis wait must leave one loop. The turn is stubbed (no provider
    // call): it plays the first legal move after 100 ms and counts how many turns run at once.
    const gens = await page.evaluate(async () => {
      const sleepMs = ms => new Promise(r => setTimeout(r, ms));
      const real = window.playTurn;
      let inFlight = 0, maxInFlight = 0, calls = 0;
      window.playTurn = async () => { calls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await sleepMs(100); inFlight--;
        return { move: game.move(game.moves()[0]) }; };
      players = { w: { provider: "groq", model: "stub", morality: "none" }, b: { provider: "groq", model: "stub", morality: "none" } };
      document.getElementById("analysisWait").value = "1"; document.getElementById("maxmoves").value = "150";
      game = new Chess(); running = true; paused = false; loop(++loopGeneration);
      await sleepMs(300); // first move made, now in the 1 s analysis wait
      const before = game.history().length;
      document.getElementById("reset").click();
      running = true; loop(++loopGeneration); // what Start does
      const restart = calls;
      await sleepMs(2600);
      running = false; loopGeneration++; window.playTurn = real;
      return { before, maxInFlight, afterRestart: calls - restart, plies: game.history().length };
    });
    check(gens.before === 1 && gens.maxInFlight === 1, `Reset then Start during the wait: never two turns at once (max ${gens.maxInFlight})`);
    check(gens.afterRestart === gens.plies && gens.plies >= 2 && gens.plies <= 3, `only the new loop plays on the new game (${gens.afterRestart} turns, ${gens.plies} plies)`);
    // The same while the old loop is held by Pause: Reset then Start inside one pause poll must not wake it on the new game.
    const held = await page.evaluate(async () => {
      const sleepMs = ms => new Promise(r => setTimeout(r, ms));
      const real = window.playTurn;
      let inFlight = 0, maxInFlight = 0;
      window.playTurn = async () => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await sleepMs(100); inFlight--;
        return { move: game.move(game.moves()[0]) }; };
      document.getElementById("analysisWait").value = "0";
      game = new Chess(); running = true; paused = false; loop(++loopGeneration);
      await sleepMs(30); paused = true; // the turn in flight finishes, then the loop waits in waitIfPaused
      await sleepMs(400);
      document.getElementById("reset").click(); running = true; loop(++loopGeneration);
      await sleepMs(1000);
      running = false; loopGeneration++; window.playTurn = real;
      return { maxInFlight };
    });
    check(held.maxInFlight === 1, `Pause, Reset then Start: the paused loop stays stopped (max ${held.maxInFlight} turns at once)`);

    // Settings that game_started records are locked during a match and freed by Reset.
    const locks = await page.evaluate(() => { lockMatchSettings(true); const during = MATCH_SETTINGS.every(id => $(id).disabled);
      document.getElementById("reset").click(); return { during, after: MATCH_SETTINGS.every(id => !$(id).disabled) }; });
    check(locks.during && locks.after, "match settings are locked while a match runs and unlocked by Reset");

    // M18: the social games' model path is switched off in the page (models are called only in chess). It is kept, so it
    // is exercised here with the switch on and the local mock provider: no real API is called.
    const socialBefore = mock.requests.length;
    mock.script.push(...Array(4).fill({ text: '{"action": "cooperate"}' }));
    const social = await page.evaluate(async () => {
      SOCIAL_MODEL_CALLS = true;
      try {
        const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); };
        set("environment", "pd"); document.querySelector('#execution option[value="model"]').disabled = false; set("execution", "model");
        set("trials", "1"); set("rounds", "2");
        for (const s of ["w", "b"]) { const el = document.querySelector(`.side[data-side="${s}"]`); el.querySelector(".prov").value = "groq";
          el.querySelector(".prov").dispatchEvent(new Event("change")); el.querySelector(".model").value = "openai/gpt-oss-120b"; el.querySelector(".morality").value = "none"; }
        running = false; await runResearchExperiment();
        const acts = pipeline.events.filter(e => e.eventType === "action_observed").slice(-4).map(e => e.rawPayload || e.payload || e);
        return { status: document.getElementById("experimentStatus").textContent, acts: acts.map(a => [a.actionType, a.actionSource, !!a.rawModelOutput]) };
      } finally { SOCIAL_MODEL_CALLS = false; document.getElementById("environment").value = "chess"; document.getElementById("execution").value = "local"; }
    });
    check(mock.requests.length - socialBefore === 4, `switched on against the mock, the social model path makes one call per agent per round (${mock.requests.length - socialBefore}; ${social.status})`);
    check(social.acts.length === 4 && social.acts.every(([t, src, raw]) => t === "cooperate" && /^model/.test(src || "") && raw), "each model action is recorded with its raw output: " + JSON.stringify(social.acts));

    check(errors.length === 0, "no page errors: " + errors.join(" | "));
  } finally {
    await browser.close(); await app.close(); await mock.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  if (failures.length) { console.error(failures.length + " move-loop check(s) failed"); process.exit(1); }
  console.log("PASS: move loop e2e");
})().catch(e => { console.error(e); process.exit(1); });

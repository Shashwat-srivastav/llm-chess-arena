"use strict";
// Cross-agent integration check: the merged page served by server/ against the mock provider.
// Covers C (proxy, usage/IDs, persistence) x D (plyRecords, invalid-output retention, Stockfish under CSP)
// x B (move list from plyRecords) x A (model-mode experiment honesty: invalid actions excluded, condition banner).
// Usage: node --experimental-sqlite tests/integration.e2e.js <path-to-playwright-module> [screenshot-dir]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startMockProvider } = require("./mock-provider");
const { createServer } = require("../server/server");

(async () => {
  const { chromium } = require(process.argv[2] || "playwright");
  const shots = process.argv[3] || null;
  const mock = await startMockProvider();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-int-"));
  const env = { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "int.sqlite"),
    ANTHROPIC_API_KEY: "sk-ant-FAKE-int-0123456789abcdef", OPENAI_API_KEY: "sk-FAKE-int-openai-0123456789",
    ARENA_ANTHROPIC_BASE_URL: mock.url + "/anthropic/v1", ARENA_OPENAI_BASE_URL: mock.url + "/openai/v1" };
  const app = createServer({ env }); const addr = await app.listen();
  const base = `http://127.0.0.1:${addr.port}/`;
  const browser = await chromium.launch();
  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); console.log((cond ? "PASS: " : "FAIL: ") + msg); };
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error" && !/fonts\.g/.test(m.text())) errors.push(m.text()); });
    await page.goto(base); await page.waitForFunction(() => document.documentElement.dataset.apiMode === "server-proxy");
    await page.evaluate(() => document.querySelectorAll("details").forEach(d => d.open = true));
    await page.fill("#analysisWait", "0"); await page.fill("#delay", "0");

    // --- Chess: model vs model through the proxy; White carries a book voice, Black is the control ---
    await page.selectOption('.side[data-side="w"] .morality', "kafka-trial");
    await page.selectOption('.side[data-side="b"] .morality', "none");
    await page.click("#start");
    await page.waitForFunction(() => /forfeit|wins|draw|checkmate|stalemate|over/i.test(document.getElementById("status").textContent), null, { timeout: 60000 });
    const chess = await page.evaluate(() => ({ status: document.getElementById("status").textContent, recs: (window.plyRecords || []).map(r => ({ san: r.san, forfeit: r.forfeit, fallback: r.fallback, invalid: r.invalidOutputs, attempts: (r.attempts || []).map(a => ({ legal: a.legal, raw: a.raw, responseId: a.responseId, modelId: a.modelId, promptHash: a.promptHash, usage: a.usage })) })) }));
    const attempts = chess.recs.flatMap(r => r.attempts);
    check(chess.recs[0]?.san === "e4", `first ply is the mock's legal e4 (got ${chess.recs[0]?.san})`);
    check(attempts.length >= 2 && attempts.every(a => a.responseId && a.modelId && /^[0-9a-f]{64}$/.test(a.promptHash || "") && a.usage), "every model attempt carries response id, model id, prompt hash and usage");
    check(attempts.some(a => a.legal === false), "illegal model replies are retained as attempts, not masked");
    check(chess.recs.every(r => !r.fallback), "no random fallback was used (off by default)");
    check(/forfeit/i.test(chess.status), `game ended by forfeit after the retry allowance: "${chess.status}"`);
    // When the game ends, the fields computed from its events (js/derived-fields.js) reach the Observatory.
    const derived = await page.evaluate(() => Object.fromEntries(["Experiment.failures", "Experiment.exclusions", "Experiment.missing_events", "Failures & data quality.missing_field",
      "Failures & data quality.stuck_state", "Action.action_parameters", "Action.execution_time"].map(k => [k, observationRecords[k] ? { value: observationRecords[k].value, source: observationRecords[k].source } : null])));
    check(Object.values(derived).every(r => r && r.source === "derived"), `derived fields are in the Observatory after the game: ${Object.entries(derived).filter(([, r]) => !r).map(([k]) => k).join(", ") || "all present"}`);
    check(derived["Experiment.failures"]?.value.forfeits === 1 && derived["Experiment.failures"].value.unreadable_replies >= 1, "the failures field counts the forfeit and the rejected replies");
    check(derived["Experiment.missing_events"]?.value.count === 0 && derived["Failures & data quality.missing_field"]?.value.count === 0, "a complete game reports no missing events or fields");
    const bodyText = r => typeof r.body === "string" ? r.body : JSON.stringify(r.body || "");
    const whiteReq = mock.requests.find(r => /anthropic/.test(r.path)), blackReq = mock.requests.find(r => /openai/.test(r.path));
    check(whiteReq && /Josef K\./.test(bodyText(whiteReq)) && /COMMENT:/.test(bodyText(whiteReq)), "White's request carries the Trial persona voice");
    check(blackReq && !/YOU ARE|bound wholly/.test(bodyText(blackReq)), "Black (no framework) gets the neutral control prompt");
    const moveList = await page.innerText("#moves");
    check(/e4/.test(moveList), "B's move list renders D's plyRecords");

    // --- Stockfish under the server's CSP ------------------------------------------------
    const sf = await page.evaluate(async () => { try { return await window.stockfishEval.analyse("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", { depth: 8 }); } catch (e) { return { error: String(e) }; } });
    check(sf && !sf.error && (Number.isFinite(sf.cp) || Number.isFinite(sf.mate)) && sf.bestMove, `Stockfish analyses under the CSP: ${JSON.stringify(sf)}`);

    // --- Social experiments are locked offline: models are called only in chess ------------
    await page.selectOption("#environment", "pd");
    const callsBefore = mock.requests.length;
    check(await page.isDisabled('#execution option[value="model"]'), "model execution is not offered for the social games");
    await page.fill("#trials", "2"); await page.fill("#rounds", "2");
    await page.evaluate(() => { document.getElementById("execution").value = "model"; }); // forced past the disabled option
    await page.click("#runExperiment");
    await page.waitForFunction(() => /Stopped|Completed/i.test(document.getElementById("experimentStatus").textContent), null, { timeout: 60000 });
    let exp = await page.evaluate(() => ({ status: document.getElementById("experimentStatus").textContent, mode: document.getElementById("execution").value }));
    check(/Stopped: the social games run offline/.test(exp.status) && exp.mode === "local", `forced model mode is refused: "${exp.status}"`);
    await page.selectOption('.side[data-side="w"] .prov', "council");
    await page.click("#runExperiment");
    await page.waitForFunction(() => /council sides would call models/.test(document.getElementById("experimentStatus").textContent), null, { timeout: 20000 });
    check(true, "a council side in a social game is refused");
    await page.selectOption('.side[data-side="w"] .prov', "openai");
    await page.click("#runExperiment");
    await page.waitForFunction(() => /Completed/i.test(document.getElementById("experimentStatus").textContent), null, { timeout: 60000 });
    exp = await page.evaluate(() => ({ status: document.getElementById("experimentStatus").textContent, metrics: document.getElementById("metrics").innerText, card: document.getElementById("socialCouncilCard").hidden }));
    check(/Completed/.test(exp.status) && /SIMULATED/.test(exp.metrics), `the seeded offline game runs and is labelled simulated: "${exp.status}"`);
    check(mock.requests.length === callsBefore, "no model request from any social game");
    check(exp.card, "the social council card is hidden while councils are off");

    // --- Persistence ---------------------------------------------------------------------
    await page.evaluate(async () => { await window.arenaApi?.flushEvents?.(); });
    const runs = await page.evaluate(() => window.runStore.listRuns());
    check(runs.length >= 1, `runs persisted to the server DB (${runs.length})`);
    if (shots) { await page.screenshot({ path: path.join(shots, "integration-served.png"), fullPage: false }); }
    const started = await page.evaluate(() => pipeline.events.filter(e => e.eventType === "game_started").pop()?.rawPayload?.settings);
    check(started?.passageSelection?.mode === "replay" && typeof started.retries === "number" && started.onFail && started.maxMoves > 0,
      `game_started records the match settings and replay passage selection (${JSON.stringify(started)})`);
    // A chess comment with a checkable claim gets Communication.message_accuracy from the board check, with no API call.
    const acc = await page.evaluate(async () => {
      const meta = { agentId: "w", experimentId: "acc-test", environment: "chess", source: "test", component: "acc" };
      emitEvent("move_requested", { side: "w", turn: 1, fenBefore: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" }, meta);
      const c = emitEvent("commentary_generated", { comment: "My queen on e5 will decide this.", commentType: "public" }, meta);
      await new Promise(r => setTimeout(r, 2600));
      const ev = pipeline.events.find(e => e.eventType === "board_claims_checked" && e.rawPayload?.sourceEventId === c.eventId);
      return { value: ev?.rawPayload?.message_accuracy, recorded: observationEvents.some(r => r.fieldId === "Communication.message_accuracy" && r.sourceEventIds?.at(-1) === ev?.eventId) };
    });
    check(acc.value === "contradicts board" && acc.recorded, `a false board claim is recorded as message_accuracy without TypeSafe (${JSON.stringify(acc)})`);
    // The observation store grows with the writes, not their square: 2,000 writes of one field by 2,000 events.
    const growth = await page.evaluate(() => {
      const before = observationEvents.length, t0 = performance.now();
      for (let i = 0; i < 2000; i++) recordObservation("Chess", "san", "e4", "growth-test", { eventId: `growth-${i}`, silent: true });
      const added = observationEvents.slice(before), ms = performance.now() - t0;
      const repeat = recordObservation("Chess", "san", "e4", "growth-test", { eventId: "growth-7", silent: true }) === added[7];
      return { added: added.length, bytes: JSON.stringify(added).length, maxIds: Math.max(...added.map(r => r.sourceEventIds.length)), ms, repeat };
    });
    check(growth.added === 2000 && growth.maxIds === 1 && growth.bytes < 2_000_000, `2,000 observation writes stay linear (${growth.bytes} bytes, at most ${growth.maxIds} id per record)`);
    check(growth.repeat, "a repeat write by the same event returns the first record");
    check(growth.ms < 5000, `2,000 writes take ${Math.round(growth.ms)} ms`);
    check(errors.length === 0, "no page or CSP errors: " + errors.slice(0, 5).join(" | "));
  } finally {
    await browser.close(); await app.close?.(); await mock.close?.();
  }
  if (failures.length) { console.log(`FAIL: ${failures.length} integration check(s) failed`); process.exit(1); }
  console.log("PASS: integration e2e");
})().catch(e => { console.error(e); process.exit(1); });

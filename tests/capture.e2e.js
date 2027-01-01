"use strict";
// Capture mapping and the "Code comments" evaluator in the served page (mock provider + mock TypeSafe).
// Usage: node --experimental-sqlite tests/capture.e2e.js <path-to-playwright-module>
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startMockProvider } = require("./mock-provider");
const { startMockTypeSafe } = require("./mock-typesafe");
const { createServer } = require("../server/server");

(async () => {
  const { chromium } = require(process.argv[2] || "playwright");
  const mock = await startMockProvider(), jev = await startMockTypeSafe();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-cap-"));
  const key = "ts-FAKE-e2e-0123456789abcdef";
  const base = { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "c.sqlite"),
    ANTHROPIC_API_KEY: "sk-ant-FAKE-cap-0123456789abcdef", OPENAI_API_KEY: "sk-FAKE-cap-openai-0123456789",
    ARENA_ANTHROPIC_BASE_URL: mock.url + "/anthropic/v1", ARENA_OPENAI_BASE_URL: mock.url + "/openai/v1" };
  const app = createServer({ env: { ...base, TYPESAFE_API_KEY: key, ARENA_TYPESAFE_BASE_URL: jev.url + "/v1" } });
  const noKey = createServer({ env: { ...base, ARENA_DB_FILE: path.join(tmp, "n.sqlite") } });
  const url = `http://127.0.0.1:${(await app.listen()).port}/`, noKeyUrl = `http://127.0.0.1:${(await noKey.listen()).port}/`;
  const browser = await chromium.launch();
  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); console.log((cond ? "PASS: " : "FAIL: ") + msg); };
  try {
    const off = await browser.newPage();
    await off.goto(noKeyUrl);
    await off.waitForFunction(() => /off/.test(document.getElementById("codeCommentsStatus")?.textContent));
    check(await off.isDisabled("#codeComments") && /TYPESAFE_API_KEY/.test(await off.textContent("#codeCommentsStatus")), "without a key the evaluator is disabled and says why");

    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(url); await page.waitForFunction(() => document.documentElement.dataset.apiMode === "server-proxy");
    await page.evaluate(() => document.querySelectorAll("details").forEach(d => d.open = true));
    await page.fill("#analysisWait", "0"); await page.fill("#delay", "0");
    await page.selectOption('.side[data-side="w"] .morality', "kafka-trial");
    check(await page.isChecked("#codeAuto"), "local language coding (no API) is on by default");
    await page.uncheck("#codeAuto"); // this part tests the TypeSafe button; local coding is checked at the end
    await page.click("#start");
    await page.waitForFunction(() => /forfeit|wins|draw/i.test(document.getElementById("status").textContent), null, { timeout: 60000 });
    const chess = await page.evaluate(() => {
      const value = key => observationEvents.find(r => r.fieldId === key)?.value;
      return { raw: value("Communication.raw_message"), comment: value("Communication.commentary"), legal: value("Environment state.legal_actions"),
        fen: value("Chess.fen_before"), rawMove: value("Action.raw_action"), san: value("Action.normalized_action"), id: value("Communication.message_id"),
        prompt: value("Experiment.prompt_version"), piece: value("Chess.piece_type"), delta: value("Chess.material_delta"), persona: value("Experiment.persona_version"),
        unresolved: pipeline.events.flatMap(e => e.mapping?.unresolvedFields || []), errors: pipeline.mappingErrors || 0 };
    });
    check(chess.raw?.includes("MOVE:") && chess.comment === "steady", "raw message and commentary mapped");
    check(chess.legal?.length === 20 && / w /.test(chess.fen), "legal actions and position before the move mapped");
    check(chess.rawMove === "e4" && chess.san === "e4" && chess.piece === "pawn" && chess.delta === 0, "raw and normalized action, piece and material mapped");
    check(!!chess.id && /^sha256:[0-9a-f]{64}$/.test(chess.prompt) && !!chess.persona, "response id, prompt hash and persona version mapped");
    check(chess.errors === 0 && !chess.unresolved.length, "no unresolved fields: " + chess.unresolved.join(", "));

    const before = await page.evaluate(() => JSON.stringify(pipeline.events.map(e => [e.eventId, e.rawPayload])));
    const count = await page.evaluate(() => pipeline.events.length);
    check(jev.requests.length === 0, "nothing is sent to TypeSafe until its button is pressed");
    check(/private notes/.test(await page.textContent("#codeComments")), "the TypeSafe button says it sends private notes");
    // L1: the button asks first; cancelling sends nothing.
    page.once("dialog", d => d.dismiss());
    await page.click("#codeComments");
    await page.waitForFunction(() => /cancelled/.test(document.getElementById("codeCommentsStatus").textContent));
    check(jev.requests.length === 0, "cancelling the TypeSafe prompt sends nothing");
    let asked = "";
    page.once("dialog", d => { asked = d.message(); d.accept(); });
    await page.click("#codeComments");
    await page.waitForFunction(() => /^(TypeSafe coded|Stopped)/.test(document.getElementById("codeCommentsStatus").textContent));
    check(/external service/.test(asked) && /API call/.test(asked), "the prompt names the external service and the call count: " + asked);
    const coded = await page.evaluate(n => ({ status: document.getElementById("codeCommentsStatus").textContent,
      old: JSON.stringify(pipeline.events.slice(0, n).map(e => [e.eventId, e.rawPayload])),
      added: pipeline.events.slice(n).map(e => ({ type: e.eventType, p: e.provenance })),
      tone: observationEvents.find(r => r.fieldId === "Communication.message_tone"),
      score: observationEvents.find(r => r.fieldId === "Evaluator.evaluator_score")?.value,
      comments: pipeline.events.filter(e => e.eventType === "commentary_generated").length }), count);
    check(jev.requests.length === coded.comments && coded.comments > 0, `one TypeSafe call per comment: ${coded.status}`);
    check(jev.requests[0].body.state.persona.title && "opponent_last_move" in jev.requests[0].body.state && / [wb] /.test(jev.requests[0].body.state.position) && !("move_played" in jev.requests[0].body.state), "persona, opponent's last move (none on move 1) and position are sent");
    check(coded.old === before, "model events are unchanged");
    check(coded.added.length && coded.added.every(e => e.p.source === "evaluator" && e.p.evaluatorId && e.p.evaluatorVersion), "evaluator events carry evaluator provenance");
    check(coded.tone?.provenance.source === "evaluator" && coded.score === 1.5, "coded fields are observed");
    await page.click("#codeComments");
    await page.waitForFunction(() => /already coded/.test(document.getElementById("codeCommentsStatus").textContent));
    check(jev.requests.length === coded.comments, "comments are not coded twice");

    // Local coding: a new council message is coded in the browser after the move, with no API call.
    const callsBefore = jev.requests.length;
    await page.check("#codeAuto");
    await page.evaluate(() => emitEvent("council_message", { gameId: "g-auto", attemptId: "a", ply: 1, side: "w", round: "A", agentId: "W-P-e2", personaName: "Ilse", rank: 5,
      parsed: { move: "e2e4", public: "Pawn to e4.", internal: "I hope the King listens." } }, { eventId: "auto-council-1", environment: "chess", agentId: "W-P-e2" }));
    await page.waitForFunction(() => pipeline.events.some(e => e.eventType === "comment_coded" && e.rawPayload?.sourceEventId === "auto-council-1"), null, { timeout: 15000 });
    const local = await page.evaluate(() => pipeline.events.find(e => e.eventType === "comment_coded" && e.rawPayload?.sourceEventId === "auto-council-1"));
    check(jev.requests.length === callsBefore, "local coding makes no TypeSafe call");
    check(local.provenance.evaluatorId === "local-rules-council-coder" && local.rawPayload.fields["Communication.message_intent"] === "propose", "local coding fills the language fields");

    // Social games are offline: no model call; the seeded policy's game is still mapped.
    await page.selectOption("#environment", "pd");
    const modelCalls = mock.requests.length;
    await page.fill("#trials", "1"); await page.fill("#rounds", "1");
    await page.click("#runExperiment");
    await page.waitForFunction(() => /Completed|stopped/i.test(document.getElementById("experimentStatus").textContent), null, { timeout: 60000 });
    const exp = await page.evaluate(() => {
      const value = k => observationEvents.find(r => r.environment === "pd" && r.fieldId === k)?.value;
      return { fields: new Set(observationEvents.filter(r => r.environment === "pd").map(r => r.fieldId)).size, end: value("Experiment.end_time"), mode: pipeline.executionMode };
    });
    check(exp.fields >= 10 && !!exp.end && exp.mode === "local" && mock.requests.length === modelCalls, "a social game runs offline on the seeded policy and is mapped, with no model call");
    const html = await page.content();
    check(!html.includes(key), "TypeSafe key is not in the page");
    check(errors.length === 0, "no page errors: " + errors.join(" | "));
  } finally {
    await browser.close(); await app.close(); await noKey.close(); await mock.close(); await jev.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  if (failures.length) { console.error(failures.length + " capture e2e check(s) failed"); process.exit(1); }
  console.log("PASS: capture e2e");
})().catch(e => { console.error(e); process.exit(1); });

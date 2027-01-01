"use strict";
// "Interrupted runs" Resume: a tournament interrupted by a page reload is listed and its Resume button
// continues it to completion. Usage: node --experimental-sqlite tests/resume.e2e.js <path-to-playwright-module>
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server/server");

(async () => {
  const { chromium } = require(process.argv[2] || "playwright");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-resume-e2e-"));
  const app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "r.sqlite") } });
  const addr = await app.listen();
  const url = `http://127.0.0.1:${addr.port}/`;
  const browser = await chromium.launch();
  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); console.log((cond ? "PASS: " : "FAIL: ") + msg); };
  try {
    const page = await browser.newPage();
    const errors = []; page.on("pageerror", e => errors.push(String(e)));
    const ready = async () => { await page.goto(url); await page.waitForFunction(() => document.documentElement.dataset.apiMode === "server-proxy" && window.chessProtocol); };
    await ready();

    // Two mock entries (the default), one opening, two games, short games, no engine or pauses.
    const runId = await page.evaluate(() => {
      document.getElementById("delay").value = "0"; document.getElementById("analysisWait").value = "0";
      document.getElementById("engineEnabled").checked = false; document.getElementById("maxmoves").value = "10";
      const ops = document.getElementById("tourOpenings"); [...ops.options].forEach((o, i) => { o.selected = i === 0; });
      document.getElementById("tourGames").value = "2";
      window.chessProtocol.start();
      return window.chessProtocol.run.id;
    });
    await page.waitForFunction(() => window.chessProtocol.run?.schedule.some(g => g.status === "done"), null, { timeout: 120000 });
    await page.waitForTimeout(400); // let the save after game 1 land
    // A tournament game played start to end on the page gets its derived fields, as a single match does.
    const tourDerived = await page.evaluate(() => observationEvents.filter(r => r.source === "derived" && r.provenance?.component === "tournament").map(r => r.fieldId));
    check(tourDerived.includes("Experiment.failures") && tourDerived.includes("Experiment.missing_events"), "a finished tournament game has derived fields: " + tourDerived.slice(0, 6).join(", "));
    await ready(); // reload mid-tournament: the run stays "running" in the database

    await page.waitForSelector(`#apiRecoverable button[data-resume="${runId}"]`, { state: "visible", timeout: 15000 });
    check(true, "interrupted tournament is listed under Interrupted runs");
    await page.click(`#apiRecoverable button[data-resume="${runId}"]`);
    await page.waitForFunction(id => window.chessProtocol.run?.id === id && window.chessProtocol.isBusy(), runId, { timeout: 15000 });
    check(true, "Resume loads the tournament and starts playing");
    await page.waitForFunction(() => window.chessProtocol.run?.status === "complete", null, { timeout: 180000 });
    const done = await page.evaluate(() => window.chessProtocol.run.schedule.map(g => g.status));
    check(done.every(s => s === "done"), "tournament completes after resume: " + done.join(","));
    await page.waitForFunction(id => !document.querySelector(`#apiRecoverable button[data-resume="${id}"]`), runId, { timeout: 10000 }).catch(() => {});
    check(!(await page.$(`#apiRecoverable button[data-resume="${runId}"]`)), "completed run leaves the Interrupted runs list");

    // A run that is not a tournament is refused with a message, not silently ignored.
    const msg = await page.evaluate(async () => {
      document.dispatchEvent(new CustomEvent("arena-resume-run", { detail: { id: "x", kind: "experiment" } }));
      await new Promise(r => setTimeout(r, 100)); return document.getElementById("tourStatus").textContent;
    });
    check(/cannot be resumed/.test(msg), "non-tournament run gets a clear message");
    check(errors.length === 0, "no page errors: " + errors.join(" | "));
  } finally {
    await browser.close(); await app.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  if (failures.length) { console.error(failures.length + " resume check(s) failed"); process.exit(1); }
  console.log("PASS: resume e2e");
})().catch(e => { console.error(e); process.exit(1); });

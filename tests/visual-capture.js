"use strict";
// Captures the merged app in its main states for visual review (served mode, mock provider).
// Usage: node --experimental-sqlite tests/visual-capture.js <playwright-module> <outdir>
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { startMockProvider } = require("./mock-provider");
const { createServer } = require("../server/server");
(async () => {
  const { chromium } = require(process.argv[2]); const out = process.argv[3]; fs.mkdirSync(out, { recursive: true });
  const mock = await startMockProvider(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-vis-"));
  const env = { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "v.sqlite"), ANTHROPIC_API_KEY: "sk-ant-FAKE-v-0123456789abcdef", OPENAI_API_KEY: "sk-FAKE-v-openai-0123456789", ARENA_ANTHROPIC_BASE_URL: mock.url + "/anthropic/v1", ARENA_OPENAI_BASE_URL: mock.url + "/openai/v1" };
  const app = createServer({ env }); const addr = await app.listen(); const base = `http://127.0.0.1:${addr.port}/`;
  const browser = await chromium.launch(); const errs = [];
  const shot = async (pg, name, sel, full) => { try { const el = sel ? await pg.$(sel) : null; if (sel && !el) { console.log("missing", sel); return; } await (el || pg).screenshot({ path: path.join(out, name + ".png"), ...(el ? {} : { fullPage: !!full }), timeout: 8000 }); } catch (e) { console.log("shot failed", name, e.message.split("\n")[0]); } };
  for (const [vw, vh, tag] of [[1440, 900, "d"], [390, 844, "m"]]) {
    const pg = await browser.newPage({ viewport: { width: vw, height: vh } }); pg.on("pageerror", e => errs.push(tag + ": " + e));
    await pg.goto(base); await pg.waitForFunction(() => document.documentElement.dataset.apiMode); await pg.waitForTimeout(800);
    await shot(pg, `${tag}-01-fold`); await shot(pg, `${tag}-02-empty-full`, null, true);
    // chess: human vs human, a few moves, persona selected, review an earlier ply
    await pg.evaluate(() => document.querySelectorAll("details").forEach(d => d.open = true));
    for (const s of ["w", "b"]) await pg.selectOption(`.side[data-side="${s}"] .prov`, "human");
    await pg.selectOption('.side[data-side="w"] .morality', "bhagavad-gita"); await pg.selectOption('.side[data-side="b"] .morality', "dostoevsky-notes");
    await pg.fill("#analysisWait", "0"); await pg.click("#start"); await pg.waitForTimeout(500);
    for (const [f, t] of [["e2", "e4"], ["e7", "e5"], ["g1", "f3"], ["b8", "c6"], ["f1", "b5"]]) { await pg.click(`[data-sq="${f}"]`); await pg.waitForTimeout(80); await pg.click(`[data-sq="${t}"]`); await pg.waitForTimeout(500); }
    await shot(pg, `${tag}-03-match`, "#setup"); await shot(pg, `${tag}-04-board`, "#matchArea"); await shot(pg, `${tag}-05-side`, ".match-side");
    const plyBtn = await pg.$("#moves button"); if (plyBtn) { await plyBtn.click(); await pg.waitForTimeout(300); await shot(pg, `${tag}-06-review`, "#matchArea"); }
    const sched = await pg.$("#chessProtocol"); if (sched) await sched.screenshot({ path: path.join(out, `${tag}-07-scheduler.png`) });
    // experiment (fresh page: the runner refuses to start while a chess match is in progress)
    await pg.goto(base); await pg.waitForFunction(() => document.documentElement.dataset.apiMode); await pg.waitForTimeout(600);
    await pg.selectOption("#environment", "manager_subagent"); await pg.fill("#trials", "4"); await pg.fill("#rounds", "4"); await pg.click("#runExperiment"); await pg.waitForTimeout(4000); console.log(tag, "exp:", await pg.innerText("#experimentStatus"));
    await shot(pg, `${tag}-08-builder`, "#experimentSetup"); await shot(pg, `${tag}-09-results`, "#researchResults");
    await shot(pg, `${tag}-10-registry`, "#observationRegistry"); await shot(pg, `${tag}-11-advanced`, "#advancedVisualizationLab"); await pg.evaluate(() => { const v = document.querySelector("#visualizationLab"); for (let e = v; e; e = e.parentElement) if (e.tagName === "DETAILS") e.open = true; }); await shot(pg, `${tag}-12-vizlab`, "#visualizationLab");
    const field = await pg.$("#observationGrid [data-field]"); if (field) { const fh = await pg.evaluateHandle(() => { const f = document.querySelector("#observationGrid .status-observed [data-field], #observationGrid [data-field]"); for (let e = f; e; e = e.parentElement) if (e.tagName === "DETAILS") e.open = true; return f; }); await pg.waitForTimeout(200); await fh.asElement().click(); await pg.waitForTimeout(400); await shot(pg, `${tag}-13-drawer`); }
    await pg.keyboard.press("Escape"); await shot(pg, `${tag}-14-populated-full`, null, true);
    console.log(tag, "height", await pg.evaluate(() => document.documentElement.scrollHeight)); await pg.close();
  }
  console.log("errors", errs); await browser.close(); await app.close(); await mock.close();
})().catch(e => { console.error(e); process.exit(1); });

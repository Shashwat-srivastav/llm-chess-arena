"use strict";
// End-to-end check of the page served by server/ against the mock provider, plus the file:// fallback.
// Usage: node --experimental-sqlite tests/browser-server.e2e.js [path-to-playwright-module] [screenshot-dir]
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { startMockProvider } = require("./mock-provider");
const { createServer } = require("../server/server");

(async () => {
  const { chromium } = require(process.argv[2] || "playwright");
  const shots = process.argv[3] || null;
  const mock = await startMockProvider();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-e2e-"));
  const env = { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "e2e.sqlite"),
    ANTHROPIC_API_KEY: "sk-ant-FAKE-e2e-0123456789abcdef", OPENAI_API_KEY: "sk-FAKE-e2e-openai-0123456789",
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
    const providerHits = [];
    page.on("request", r => { if (!r.url().startsWith(base) && !/fonts\.(googleapis|gstatic)/.test(r.url())) providerHits.push(r.url()); });
    await page.goto(base); await page.waitForFunction(() => document.documentElement.dataset.apiMode);
    check(await page.evaluate(() => document.documentElement.dataset.apiMode) === "server-proxy", "served page detects server-proxy mode");
    const keyState = await page.evaluate(() => [...document.querySelectorAll(".side")].map(s => ({ v: s.querySelector(".key").value, d: s.querySelector(".key").disabled })));
    check(keyState.every(k => k.v === "server-managed" && k.d), "key fields are server-managed and disabled");
    check(await page.isVisible("#apiSpendPanel"), "spend panel rendered");
    const result = await page.evaluate(async () => {
      const text = await callModel(readPlayer("w"), "SYS", "USER");
      return { text, last: window.lastModelCall };
    });
    check(result.text.includes("MOVE:"), "legacy callModel returns text through the proxy");
    check(!!(result.last && result.last.responseId && result.last.modelId && result.last.usage && /^[0-9a-f]{64}$/.test(result.last.promptHash)), "lastModelCall has response id, model id, usage, prompt hash");
    check(mock.requests.at(-1).headers["x-api-key"] === env.ANTHROPIC_API_KEY, "upstream received the server-side key");
    check(providerHits.length === 0, "browser made no direct provider requests: " + providerHits.join(","));
    const html = await page.content();
    check(!html.includes(env.ANTHROPIC_API_KEY) && !html.includes(env.OPENAI_API_KEY), "no key anywhere in the DOM");
    await page.evaluate(async () => { window.activeExperimentId = "e2e-run"; emitEvent("e2e_probe", { ok: true }, { experimentId: "e2e-run" }); await window.arenaApi.flushEvents(); });
    const runs = await page.evaluate(() => window.runStore.listRuns());
    check(runs.some(r => r.id === "e2e-run" && r.eventCount >= 1), "emitEvent hook persisted the event to the server DB");
    await page.evaluate(() => window.runStore.saveRun({ id: "rr-1", kind: "round-robin", status: "running" }));
    await page.reload(); await page.waitForFunction(() => document.documentElement.dataset.apiMode);
    await page.waitForSelector("#apiRecoverable:not([hidden])", { timeout: 3000 }).catch(() => {});
    check(await page.isVisible("#apiRecoverable button[data-resume='rr-1']"), "interrupted run is offered for resume after reload");
    if (shots) await (await page.$("#setup")).screenshot({ path: path.join(shots, "setup-server-mode.png") });
    check(errors.length === 0, "no page errors in server mode: " + errors.join(" | "));

    const filePage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const fileErrors = []; filePage.on("pageerror", e => fileErrors.push(String(e)));
    await filePage.goto("file:///" + path.resolve(__dirname, "..", "index.html").replace(/\\/g, "/"));
    await filePage.waitForFunction(() => document.documentElement.dataset.apiMode);
    check(await filePage.evaluate(() => document.documentElement.dataset.apiMode) === "browser-direct", "file:// uses the labelled browser-direct fallback");
    check((await filePage.innerText("#apiMode")).includes("Insecure fallback"), "fallback is labelled insecure");
    check(await filePage.evaluate(() => [...document.querySelectorAll(".key")].every(k => !k.disabled && k.type === "password")), "file:// keeps editable password key fields");
    if (shots) await (await filePage.$("#setup")).screenshot({ path: path.join(shots, "setup-file-mode.png") });
    check(fileErrors.length === 0, "no page errors in file mode: " + fileErrors.join(" | "));

    // A static host: the same files, no /api. Bring your own key; nothing leaves the host until a model is asked.
    const root = path.resolve(__dirname, ".."), types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
    const host = http.createServer((req, res) => {
      const file = path.join(root, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" }); fs.createReadStream(file).pipe(res);
    });
    await new Promise(r => host.listen(0, "127.0.0.1", r));
    const hosted = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const hostedUrl = `http://127.0.0.1:${host.address().port}/`, outside = [], hostedErrors = [];
    hosted.on("request", r => { if (!r.url().startsWith(hostedUrl) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
    hosted.on("pageerror", e => hostedErrors.push(String(e)));
    await hosted.goto(hostedUrl); await hosted.waitForFunction(() => document.documentElement.dataset.apiMode);
    check(await hosted.evaluate(() => document.documentElement.dataset.apiMode) === "browser-direct", "a static host gives bring-your-own-key mode");
    check(await hosted.isVisible("#apiMode") && (await hosted.innerText("#apiMode")).includes("Bring your own key") && !(await hosted.$("#hostedNotice")),
      "the key panel says keys are the visitor's own, once (no second banner)");
    check(await hosted.evaluate(() => [...document.querySelectorAll(".key")].every(k => !k.disabled && k.type === "password" && k.autocomplete === "off")),
      "a visitor can paste a key into a password field that is not autofilled");
    check(!(await hosted.isDisabled("#start")) && !(await hosted.isDisabled("#tourStart")), "matches and tournaments can be started");
    await hosted.selectOption("#environment", "pd");
    check(!(await hosted.isDisabled("#runExperiment")), "the seeded social games can be run without a key");
    check(outside.length === 0, "no request left the static host: " + outside.join(","));
    check(hostedErrors.length === 0, "no page errors on a static host: " + hostedErrors.join(" | "));
    await new Promise(r => { host.close(r); host.closeAllConnections(); });

    // Chess mode hides what chess does not read; the social games show it again.
    await page.selectOption("#environment", "chess");
    for (const id of ["#textCorpus", "#observationLens", "#hypothesis", "#trials", "#variant", "#w-policy"])
      check(!(await page.isVisible(id)), `${id} is hidden in chess mode`);
    check(await page.isVisible("#chessBuilderNote"), "chess mode says why the fields are hidden");
    await page.selectOption("#w-morality", "tao-te-ching");
    check(await page.isVisible('.side[data-side="w"] .persona-review'), "a book carries the unreviewed-interpretation notice");
    await page.selectOption("#environment", "pd");
    check(await page.isVisible("#bPolicy-w") && await page.isVisible("#studyNotes"), "the social games show the policy pickers and the study notes");
    await page.click("#studyNotes summary");
    check(await page.isVisible("#hypothesis"), "the hypothesis is inside the study notes");
    await page.selectOption("#bPolicy-b", "self_interested");
    check(await page.$eval("#b-policy", e => e.value) === "self_interested", "the builder's policy is the Players panel's policy");
    check(await page.$eval('#variant option[value="exit_request"]', o => o.disabled), "manager-only variants are not offered in the prisoner's dilemma");
    check((await page.innerText(".hero-band")).includes("exports as CSV or JSON"), "the landing offers the tool for your own studies and exports");
    for (const link of await page.$$eval(".hero-band a[href^='docs/']", as => as.map(a => a.getAttribute("href").split("#")[0])))
      check((await page.request.get(base + link)).ok(), link + " is served");
  } finally {
    await browser.close(); await app.close(); await mock.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  if (failures.length) { console.error(failures.length + " e2e check(s) failed"); process.exit(1); }
  console.log("PASS: browser e2e");
})().catch(e => { console.error(e); process.exit(1); });

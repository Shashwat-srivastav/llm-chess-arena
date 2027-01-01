#!/usr/bin/env node
"use strict";
// Codes the model replies of pilot games with TypeSafe through the local arena server (which holds TYPESAFE_API_KEY),
// asking exactly what the page's "Code with TypeSafe" button asks (js/evaluator.js councilRequest). One API call per
// message. Answers are appended to internal/evidence/<db>/typesafe-cache.jsonl, so a message is never coded twice and an
// interrupted run resumes. tools/pilot-evidence.js then adds them as machine labels next to the local coder's.
// Games played with tools/run-council.js --model-prompt browser are coded as the page codes a chess comment (the comment
// coder, which sees the opponent's move and comment); their council_message copies are not coded a second time.
// Usage: node --experimental-sqlite tools/typesafe-code-pilot.js --db data/pilot.sqlite --runs id1,id2 [--server URL] [--limit N] [--dry-run]
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const evaluator = require("../js/evaluator.js");
const { personaFor, typesafeCachePath, browserItems, browserRequest } = require("./pilot-evidence.js");
const { BROWSER_PROTOCOL } = require("./browser-chess.js");

function args(argv) {
  const o = { server: "http://127.0.0.1:8787", limit: Infinity, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === "--db") o.db = v(); else if (a === "--runs") o.runs = v().split(",").filter(Boolean);
    else if (a === "--server") o.server = v().replace(/\/+$/, ""); else if (a === "--limit") o.limit = Number(v());
    else if (a === "--dry-run") o.dryRun = true; else throw new Error("Unknown argument " + a);
  }
  if (!o.db || !o.runs?.length) throw new Error("--db and --runs are required");
  return o;
}

async function main() {
  const o = args(process.argv.slice(2));
  const db = new DatabaseSync(path.resolve(o.db), { readOnly: true });
  const cacheFile = typesafeCachePath(o.db);
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  const done = new Set(fs.existsSync(cacheFile) ? fs.readFileSync(cacheFile, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(r => r.response).map(r => r.event_id) : []);
  const todo = [];
  for (const runId of o.runs) {
    const envs = db.prepare("SELECT data FROM events WHERE run_id = ? ORDER BY seq").all(runId).map(r => JSON.parse(r.data));
    for (const item of evaluator.councilItems(envs))
      if (item.event.rawPayload?.protocol !== BROWSER_PROTOCOL && !done.has(item.event.eventId)) todo.push({ runId, item, body: () => evaluator.councilRequest(item, personaFor(item.framework)) });
    for (const item of browserItems(envs)) if (!done.has(item.event.eventId)) todo.push({ runId, item, body: () => browserRequest(item) });
  }
  const batch = todo.slice(0, o.limit);
  console.log(`${done.size} already coded; ${todo.length} to code; this run: ${batch.length} API call(s)${o.dryRun ? " (dry run: none sent)" : ""}.`);
  if (o.dryRun || !batch.length) return;
  const session = await (await fetch(o.server + "/api/session")).json();
  const status = await (await fetch(o.server + "/api/evaluate", { headers: { "x-arena-token": session.token } })).json();
  if (!status.configured) throw new Error("The server has no TYPESAFE_API_KEY.");
  let ok = 0, failed = 0;
  for (const { runId, item, body: build } of batch) {
    const body = build();
    const started = Date.now();
    const r = await fetch(o.server + "/api/evaluate", { method: "POST", headers: { "x-arena-token": session.token, "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    const rec = { event_id: item.event.eventId, run_id: runId, ply: item.event.rawPayload?.ply ?? item.event.roundId ?? null, at: new Date().toISOString(), latency_ms: Date.now() - started };
    if (r.ok && j?.answers) { rec.response = j; ok++; } else { rec.error = j?.error?.message || "HTTP " + r.status; failed++; }
    fs.appendFileSync(cacheFile, JSON.stringify(rec) + "\n");
    if (rec.error) console.log(`ply ${rec.ply} ${runId}: ${rec.error}`);
    if (failed >= 5 && !ok) throw new Error("Stopping: the first 5 calls failed.");
  }
  console.log(`Coded ${ok}, failed ${failed}. Answers in ${cacheFile}`);
}

main().catch(e => { console.error(e.message); process.exit(1); });

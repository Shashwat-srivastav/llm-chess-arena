#!/usr/bin/env node
"use strict";
// Read-only integrity check of an arena database (the schema has no foreign keys or CHECKs, so this does that work).
//   node --experimental-sqlite tools/check-db.js [db file]
// Exit code 1 when there are errors. Warnings are things to report with the data, not damage.
const fs = require("node:fs");
const { DEFAULT_DB } = require("./probe-events");
const { RUN_STATUSES, EVENT_TYPE_RE } = require("../server/db");
const { CALL_STATUSES, effectiveStatus } = require("../js/provider-adapters.js");

function checkDatabase(file) {
  if (!fs.existsSync(file)) throw new Error("No database file at " + file);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  const errors = [], warnings = [];
  try {
    const all = sql => db.prepare(sql).all();
    for (const r of all("PRAGMA integrity_check")) if (r.integrity_check !== "ok") errors.push("sqlite: " + r.integrity_check);
    const tables = new Set(all("SELECT name FROM sqlite_master WHERE type = 'table'").map(r => r.name));
    for (const t of ["runs", "matches", "events", "model_calls"]) if (!tables.has(t)) errors.push("missing table " + t);
    if (errors.length) return { errors, warnings };
    if (!tables.has("schema_version")) warnings.push("no schema_version table: the database predates it (the server adds it on start)");
    for (const table of ["runs", "matches"]) for (const r of all(`SELECT id, status, data FROM ${table}`)) {
      if (r.status != null && !RUN_STATUSES.includes(r.status)) errors.push(`${table} ${r.id}: unknown status ${r.status}`);
      try { JSON.parse(r.data); } catch { errors.push(`${table} ${r.id}: data is not JSON`); }
    }
    for (const r of all("SELECT m.id FROM matches m LEFT JOIN runs r ON r.id = m.run_id WHERE m.run_id IS NOT NULL AND r.id IS NULL"))
      warnings.push(`match ${r.id}: its run is not stored`);
    const calls = new Map(all("SELECT * FROM model_calls").map(c => [c.id, c]));
    for (const c of calls.values()) {
      if (!Object.hasOwn(CALL_STATUSES, c.status)) errors.push(`call ${c.id}: unknown status ${c.status}`);
      else if (c.status === "pending") warnings.push(`call ${c.id}: still pending (a request in flight, or a server that stopped)`);
      else if (effectiveStatus(c) !== c.status) warnings.push(`call ${c.id}: stored as ${c.status} but is ${effectiveStatus(c)}`);
    }
    const runs = new Set(all("SELECT id FROM runs").map(r => r.id));
    for (const e of all("SELECT run_id, event_id, event_type, data FROM events ORDER BY seq")) {
      const at = `event ${e.run_id}/${e.event_id}`;
      if (!runs.has(e.run_id)) errors.push(`${at}: its run is not stored`);
      if (e.event_type != null && !EVENT_TYPE_RE.test(e.event_type)) errors.push(`${at}: invalid event type`);
      let data;
      try { data = JSON.parse(e.data); } catch { errors.push(`${at}: data is not JSON`); continue; }
      const callId = data.rawPayload?.callId;
      if (callId && !calls.has(callId)) warnings.push(`${at}: names call ${callId}, which is not stored here`);
    }
    return { errors, warnings };
  } finally { db.close(); }
}

if (require.main === module) {
  try {
    const { errors, warnings } = checkDatabase(process.argv[2] || DEFAULT_DB);
    for (const w of warnings) console.log("warning: " + w);
    for (const e of errors) console.log("error: " + e);
    console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exitCode = errors.length ? 1 : 0;
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}
module.exports = { checkDatabase };

"use strict";
// Persistent store on node:sqlite (Node 22; run with --experimental-sqlite before 22.13).
// Tables: runs, matches, events, model_calls, settings. No API key is ever written here: callers pass
// objects through stripSecrets() first and model_calls has no column that could hold one.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { CALL_STATUSES } = require("../js/provider-adapters.js");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, kind TEXT, status TEXT, data TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS runs_status ON runs(status);
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY, run_id TEXT, status TEXT, data TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS matches_run ON matches(run_id);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, event_id TEXT NOT NULL,
  event_type TEXT, ts TEXT, data TEXT NOT NULL, UNIQUE(run_id, event_id));
CREATE INDEX IF NOT EXISTS events_run ON events(run_id, seq);
CREATE TABLE IF NOT EXISTS model_calls (
  id TEXT PRIMARY KEY, run_id TEXT, match_id TEXT, provider TEXT NOT NULL, requested_model TEXT,
  model_id TEXT, response_id TEXT, prompt_hash TEXT NOT NULL, max_output_tokens INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER, reasoning_tokens INTEGER,
  cost_usd REAL, cost_estimated INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER, status TEXT NOT NULL,
  http_status INTEGER, finish_reason TEXT, error TEXT, created_at TEXT NOT NULL, raw_reasoning TEXT);
CREATE INDEX IF NOT EXISTS model_calls_match ON model_calls(match_id);
CREATE INDEX IF NOT EXISTS model_calls_run ON model_calls(run_id);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
`;
// 1: the unversioned schema. 2: schema_version, call provenance columns, pending calls.
const SCHEMA_VERSION = 2;
// Run statuses the page and the runners write. A run or match may also have none.
const RUN_STATUSES = Object.freeze(["pending", "running", "in_progress", "paused", "interrupted", "complete", "completed", "finished", "done", "stopped",
  "skipped", "error", "failed", "aborted", "cancelled"]);
const EVENT_TYPE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

// Columns added after the first release. CREATE TABLE IF NOT EXISTS does not alter existing databases.
// Rows written before a column existed keep NULL in it: nothing is back-filled or guessed.
const ADDED_COLUMNS = { raw_reasoning: "TEXT", request: "TEXT", params_sent: "TEXT", params_dropped: "TEXT", response_text: "TEXT",
  meta: "TEXT", config_hash: "TEXT", app_commit: "TEXT", server_started_at: "TEXT", model_alias_floating: "INTEGER",
  upstream_kind: "TEXT", upstream_host: "TEXT", model_match: "TEXT", raw_response: "TEXT", settings: "TEXT",
  provider_request_id: "TEXT", price_basis: "TEXT", reserved_usd: "REAL", completed_at: "TEXT" };
const JSON_COLUMNS = ["request", "params_sent", "params_dropped", "meta", "settings"];
// Column order of recordModelCall's values.
const CALL_COLUMNS = ["id", "run_id", "match_id", "provider", "requested_model", "model_id", "response_id", "prompt_hash", "max_output_tokens",
  "input_tokens", "output_tokens", "total_tokens", "reasoning_tokens", "cost_usd", "cost_estimated", "latency_ms", "status", "http_status",
  "finish_reason", "error", "created_at", ...Object.keys(ADDED_COLUMNS)];
function migrate(db) {
  const have = new Set(db.prepare("PRAGMA table_info(model_calls)").all().map(c => c.name));
  for (const [name, type] of Object.entries(ADDED_COLUMNS)) if (!have.has(name)) db.exec(`ALTER TABLE model_calls ADD COLUMN ${name} ${type}`);
}

function openDatabase(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // busy_timeout: a second writer (the runner and the page share the server, tools open the file too) waits up to 5 s
  // for a lock instead of failing at once. synchronous FULL: a committed event survives a power cut, not only a crash.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  migrate(db);
  db.prepare("INSERT OR IGNORE INTO schema_version (version, applied_at) VALUES (?, ?)").run(SCHEMA_VERSION, new Date().toISOString());
  const now = () => new Date().toISOString();
  const parse = row => (row ? JSON.parse(row.data) : null);
  const json = v => (v == null ? null : JSON.stringify(v));

  const q = {
    getRun: db.prepare("SELECT data FROM runs WHERE id = ?"),
    upsertRun: db.prepare(`INSERT INTO runs (id, kind, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`),
    ensureRun: db.prepare(`INSERT OR IGNORE INTO runs (id, kind, status, data, created_at, updated_at) VALUES (?, 'event-log', 'running', ?, ?, ?)`),
    touchRun: db.prepare("UPDATE runs SET updated_at = ? WHERE id = ?"),
    listRuns: db.prepare(`SELECT r.id, r.kind, r.status, r.created_at, r.updated_at,
      (SELECT COUNT(*) FROM events e WHERE e.run_id = r.id) AS event_count FROM runs r ORDER BY r.updated_at DESC LIMIT ?`),
    getMatch: db.prepare("SELECT data FROM matches WHERE id = ?"),
    upsertMatch: db.prepare(`INSERT INTO matches (id, run_id, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id, status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`),
    listMatches: db.prepare("SELECT data FROM matches WHERE run_id = ? ORDER BY created_at"),
    addEvent: db.prepare("INSERT OR IGNORE INTO events (run_id, event_id, event_type, ts, data) VALUES (?, ?, ?, ?, ?)"),
    listEvents: db.prepare("SELECT seq, data FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?"),
    // A row is written as "pending" before the request and completed afterwards; a completed row is never rewritten.
    addCall: db.prepare(`INSERT INTO model_calls (${CALL_COLUMNS.join(", ")}) VALUES (${CALL_COLUMNS.map(() => "?").join(", ")})
      ON CONFLICT(id) DO UPDATE SET ${CALL_COLUMNS.filter(c => c !== "id" && c !== "created_at").map(c => `${c} = excluded.${c}`).join(", ")}
      WHERE model_calls.status IN ('pending', 'abandoned')`),
    abandonPending: db.prepare(`UPDATE model_calls SET status = 'abandoned', cost_usd = COALESCE(reserved_usd, 0), cost_estimated = 1,
      error = 'The server stopped before the result was recorded' WHERE status = 'pending'`),
    priceBasis: db.prepare("SELECT price_basis AS basis, COUNT(*) AS calls FROM model_calls GROUP BY price_basis"),
    getCall: db.prepare("SELECT * FROM model_calls WHERE id = ?"),
    // The list leaves out the large request and response texts; GET one call by id for those.
    listCalls: db.prepare(`SELECT id, run_id, match_id, provider, requested_model, model_id, response_id, prompt_hash, max_output_tokens,
      input_tokens, output_tokens, total_tokens, reasoning_tokens, cost_usd, cost_estimated, latency_ms, status, http_status, finish_reason,
      error, created_at, raw_reasoning, config_hash, app_commit, model_alias_floating, upstream_kind, upstream_host, model_match, price_basis
      FROM model_calls WHERE (:run IS NULL OR run_id = :run) AND (:match IS NULL OR match_id = :match) ORDER BY created_at DESC LIMIT :limit`),
    spendTotal: db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS usd, COUNT(*) AS calls FROM model_calls"),
    spendMatch: db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS usd, COUNT(*) AS calls FROM model_calls WHERE match_id = ?"),
    getSetting: db.prepare("SELECT value FROM settings WHERE key = ?"),
    setSetting: db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"),
  };

  return {
    raw: db,
    close: () => db.close(),
    saveRun(run) {
      checkStatus(run.status);
      const t = now(), existing = parse(q.getRun.get(run.id));
      const merged = Object.assign({ createdAt: t }, existing || {}, run, { updatedAt: t });
      q.upsertRun.run(run.id, merged.kind || null, merged.status || null, JSON.stringify(merged), merged.createdAt, t);
      return merged;
    },
    getRun: id => parse(q.getRun.get(id)),
    listRuns: (limit = 200) => q.listRuns.all(limit).map(r => ({ id: r.id, kind: r.kind, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at, eventCount: r.event_count })),
    saveMatch(match) {
      checkStatus(match.status);
      const t = now(), existing = parse(q.getMatch.get(match.id));
      const merged = Object.assign({ createdAt: t }, existing || {}, match, { updatedAt: t });
      q.upsertMatch.run(match.id, merged.runId || null, merged.status || null, JSON.stringify(merged), merged.createdAt, t);
      return merged;
    },
    getMatch: id => parse(q.getMatch.get(id)),
    listMatches: runId => q.listMatches.all(runId).map(parse),
    appendEvents(runId, events) {
      const t = now();
      for (const e of events) if (e.eventType != null && !EVENT_TYPE_RE.test(e.eventType)) throw invalid("Invalid eventType");
      q.ensureRun.run(runId, JSON.stringify({ id: runId, kind: "event-log", status: "running", createdAt: t }), t, t);
      let added = 0;
      db.exec("BEGIN");
      try {
        for (const e of events) {
          const id = String(e.eventId || e.id || "");
          if (!id) continue;
          added += Number(q.addEvent.run(runId, id, e.eventType || null, e.timestamp || t, JSON.stringify(e)).changes);
        }
        q.touchRun.run(t, runId);
        db.exec("COMMIT");
      } catch (err) { db.exec("ROLLBACK"); throw err; }
      return added;
    },
    listEvents: (runId, after = 0, limit = 5000) => q.listEvents.all(runId, after, limit).map(r => Object.assign(JSON.parse(r.data), { _seq: r.seq })),
    recordModelCall(c) {
      if (!Object.hasOwn(CALL_STATUSES, c.status)) throw invalid("Unknown model call status " + c.status);
      q.addCall.run(c.id, c.runId ?? null, c.matchId ?? null, c.provider, c.requestedModel ?? null, c.modelId ?? null, c.responseId ?? null,
        c.promptHash, c.maxOutputTokens ?? null, c.usage?.inputTokens ?? null, c.usage?.outputTokens ?? null, c.usage?.totalTokens ?? null,
        c.usage?.reasoningTokens ?? null, c.costUsd ?? null, c.costEstimated ? 1 : 0, c.latencyMs ?? null, c.status, c.httpStatus ?? null,
        c.finishReason ?? null, c.error ?? null, now(),
        // ADDED_COLUMNS order
        c.rawReasoning ?? null, json(c.request), json(c.paramsSent), json(c.paramsDropped),
        c.responseText ?? null, json(c.meta), c.configHash ?? null, c.appCommit ?? null, c.serverStartedAt ?? null, c.modelAliasFloating ? 1 : 0,
        c.upstreamKind ?? null, c.upstreamHost ?? null, c.modelMatch ?? null, c.rawResponse ?? null, json(c.settings),
        c.providerRequestId ?? null, c.priceBasis ?? null, c.reservedUsd ?? null, c.status === "pending" ? null : now());
    },
    /** Calls a previous server left as "pending" may have been billed: charge the reserved worst case. */
    abandonPendingCalls: () => Number(q.abandonPending.run().changes),
    priceBasisCounts: () => Object.fromEntries(q.priceBasis.all().map(r => [r.basis ?? "unrecorded", r.calls])),
    getModelCall(id) {
      const row = q.getCall.get(id);
      if (!row) return null;
      for (const k of JSON_COLUMNS) if (row[k] != null) row[k] = JSON.parse(row[k]);
      if (row.model_alias_floating != null) row.model_alias_floating = !!row.model_alias_floating;
      return row;
    },
    listModelCalls: ({ runId = null, matchId = null, limit = 500 } = {}) => q.listCalls.all({ run: runId, match: matchId, limit }),
    spend(matchId) {
      const total = q.spendTotal.get(), match = matchId ? q.spendMatch.get(matchId) : null;
      return { totalUsd: total.usd, totalCalls: total.calls, matchId: matchId || null, matchUsd: match ? match.usd : null, matchCalls: match ? match.calls : null };
    },
    getSetting: key => { const r = q.getSetting.get(key); return r ? JSON.parse(r.value) : null; },
    setSetting: (key, value) => q.setSetting.run(key, JSON.stringify(value)),
  };
}

const invalid = message => Object.assign(new Error(message), { code: "ARENA_INVALID" });
function checkStatus(status) {
  if (status != null && !RUN_STATUSES.includes(status)) throw invalid("Unknown status " + String(status).slice(0, 40));
}

module.exports = { openDatabase, SCHEMA_VERSION, RUN_STATUSES, EVENT_TYPE_RE };

"use strict";
// Read-only, deterministic dataset export from server SQLite files and/or social pipeline JSONL logs.
// Usage: node --experimental-sqlite tools/export-dataset.js [--out dir] [--labels labels.json]... [--rule-coder] <db.sqlite | log.jsonl | log-dir>...
//        node tools/export-dataset.js --dictionary internal/DATA_DICTIONARY.md
// Records follow schemas/dataset-*.schema.json. Default output: data/exports/export-<hash of inputs>. No network, no API call.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { canonical, readLog } = require("../social/pipeline.js");
const { classify } = require("../js/observation-schema.js");

const EXPORTER_VERSION = "dataset-export-v2"; // v2: decision_mode and evidence_class
const TYPES = ["run", "event", "message", "label"];
const ORIGINS = ["human", "machine", "synthetic"];
const SCHEMAS = Object.fromEntries(TYPES.map(t => [t, require(`../schemas/dataset-${t}.schema.json`)]));

const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
const uid = (prefix, ...parts) => `${prefix}-${sha256(canonical(parts)).slice(0, 20)}`;
const text = v => (v == null || v === "" ? null : typeof v === "object" ? canonical(v) : String(v));
const int = v => (Number.isInteger(v) ? v : null);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniq = list => [...new Set(list.filter(v => v != null && v !== ""))].map(String).sort();
const parseJson = s => { try { return JSON.parse(s); } catch { return null; } };

/** The subset of JSON Schema the dataset schemas use. Returns a list of problems. */
function validate(record, type) {
  const schema = SCHEMAS[type], problems = [];
  const is = (v, t) => t === "null" ? v === null : t === "integer" ? Number.isInteger(v) : t === "array" ? Array.isArray(v) : typeof v === t;
  for (const k of schema.required) if (record[k] === undefined) problems.push(`${k} is required`);
  for (const [k, v] of Object.entries(record)) {
    const p = schema.properties[k];
    if (!p) { problems.push(`${k} is not in the schema`); continue; }
    if (p.type && ![].concat(p.type).some(t => is(v, t))) problems.push(`${k} has the wrong type`);
    if (p.const !== undefined && v !== p.const) problems.push(`${k} must be ${p.const}`);
    if (p.enum && !p.enum.includes(v)) problems.push(`${k} is not an allowed value`);
    if (p.items && Array.isArray(v) && !v.every(x => is(x, p.items.type))) problems.push(`${k} has a wrong item`);
  }
  return problems;
}

// ---------- origin ----------
const SYNTHETIC = /^(mock|local[-_]policy|policy)\b/i;
/** label_origin of a recorded event, with the evidence it rests on. */
function originOf(e, mode, side = null) {
  const p = e.rawPayload || {}, from = e.provenance?.source;
  const yes = (label_origin, origin_basis) => ({ label_origin, origin_basis });
  if (p.human === true || e.eventType === "human_move" || from === "human" || (e.eventType === "council_ply" && p.source === "human")) return yes("human", "human player or person recorded on the event");
  // Page chess records the provider on ply_recorded and agent_assigned only; the other events of that side follow it.
  if (p.provider === "human" && e.eventType === "ply_recorded" || side === "human" && (e.eventType === "move_accepted" || e.eventType === "commentary_generated")) return yes("human", "the side was played by a human");
  if (p.decisionMode === "scripted_policy") return yes("synthetic", "recorded decisionMode scripted_policy");
  if (side === "mock" || p.provider === "mock") return yes("synthetic", "the side was played by the mock provider");
  if (mode === "MOCK" || mode === "LOCAL_POLICY") return yes("synthetic", `social pipeline mode ${mode}`);
  if (from === "evaluator") return SYNTHETIC.test(e.provenance.evaluatorId || "") ? yes("synthetic", "mock coder") : yes("machine", "evaluator event");
  const marker = [e.executionMode === "local" ? "executionMode local" : null,
    ...[p.agentProvider, p.actionSource, p.modelIdentity, e.provenance?.provider].filter(v => SYNTHETIC.test(v || ""))].filter(Boolean);
  if (marker.length || /^(mock|local_policy)$/i.test(e.executionMode || "")) return yes("synthetic", `recorded ${marker[0] || "executionMode " + e.executionMode}`);
  return yes("machine", "recorded by software; no human, mock or local-policy marker");
}

/** decision_mode and evidence_class: what the record states, or scripted for synthetic ones; null when unclassified. */
function evidenceOf(payload, labelOrigin) {
  if (labelOrigin === "synthetic") return { decision_mode: "scripted_policy", evidence_class: "simulated" };
  return { decision_mode: payload.decisionMode ?? null, evidence_class: payload.evidenceClass ?? null };
}

// ---------- event -> records ----------
const ACTION = { move_accepted: p => p.san, council_ply: p => p.move, human_move: p => p.uci, probe_choice: p => p.chosenMove || p.choice, action_observed: p => (p.invalidOutput ? null : p.actionType) };

function eventRecords(runId, e, sequence, mode, side) {
  const p = e.rawPayload || {}, sourceId = String(e.eventId || e.id), run_uid = uid("run", runId), event_uid = uid("evt", runId, sourceId);
  const origin = originOf(e, mode, side), payload = { ...p };
  if (origin.label_origin === "human") { delete payload.name; delete payload.personaName; }
  const invalid = p.invalidOutput === true || e.quality?.status === "invalid" || p.valid === false || e.eventType === "illegal_move_rejected";
  const event = { record_type: "event", run_uid, event_uid, source_event_id: sourceId, sequence, event_type: text(e.eventType), timestamp: text(e.timestamp),
    trial_id: text(e.trialId), round: text(e.roundId ?? p.round), ply: int(p.ply), agent_id: text(e.agentId), environment: text(e.environment),
    execution_mode: text(mode || e.executionMode), action: text(ACTION[e.eventType]?.(p)), outcome: text(p.outcome),
    valid: invalid ? false : p.valid === true || p.invalidOutput === false || e.quality?.status === "valid" ? true : null,
    payload_json: canonical(payload), ...origin, ...evidenceOf(p, origin.label_origin) };
  const texts = [];
  if (e.eventType === "council_message") texts.push(["public", p.parsed?.public], ["private", p.parsed?.internal]);
  if (e.eventType === "commentary_generated" || e.eventType === "human_move") texts.push(["comment", p.comment]);
  if (e.eventType === "ply_recorded" && origin.label_origin === "human") texts.push(["comment", p.comment]); // recorded nowhere else
  if (e.eventType === "probe_choice") texts.push(["comment", p.reason]);
  if (e.eventType === "action_observed") texts.push(["raw_reply", p.rawModelOutput]);
  const messages = texts.filter(([, t]) => typeof t === "string" && t).map(([channel, t]) => ({ record_type: "message", run_uid, message_uid: uid("msg", event_uid, channel), event_uid,
    agent_id: text(e.agentId), channel, text: t, model: text(p.modelReported || p.modelId || p.requestedModel || p.modelIdentity), ...origin, ...evidenceOf(p, origin.label_origin) }));
  return { event, messages };
}

function label(fields) {
  const raw = fields.value, state = classify(raw === undefined || raw === "" ? null : raw).state;
  const record = { record_type: "label", ...fields, value: state === "unavailable" ? null : typeof raw === "object" ? canonical(raw) : String(raw), status: state === "observed" || state === "unavailable" ? state : "invalid" };
  record.label_uid = uid("lbl", record.event_uid || record.source_item_id, record.field_id, record.coder_id, record.coder_version, record.label_origin);
  return record;
}

/** Labels already recorded as evaluator events. */
function evaluatorLabels(e, event) {
  const p = e.rawPayload || {}, prov = e.provenance || {};
  if (prov.source !== "evaluator" || !p.fields) return [];
  const subject = String(p.sourceEventId || prov.sourceEventId || e.eventId);
  return Object.entries(p.fields).filter(([k]) => !k.startsWith("Evaluator.evaluator_id") && !k.startsWith("Evaluator.evaluator_version")).map(([field_id, value]) => ({
    subject, field_id, value, coder_id: String(prov.evaluatorId || "unknown-evaluator"), coder_version: text(prov.evaluatorVersion), codebook_version: null,
    derived_at_export: false, label_origin: SYNTHETIC.test(prov.evaluatorId || "") ? "synthetic" : "machine", origin_basis: "evaluator event " + event.source_event_id }));
}

// ---------- sources ----------
const fileHash = file => (fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null);
function sourceHashes(file) {
  const wal = file + "-wal";
  return { name: path.basename(file), sha256: fileHash(file), wal_sha256: fs.existsSync(wal) && fs.statSync(wal).size ? fileHash(wal) : null };
}

/** Reads one SQLite file in a read-only connection and one transaction. */
function readDatabase(file) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("BEGIN");
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name));
    if (!tables.has("events")) throw new Error(`${file} has no events table`);
    const all = (table, sql) => (tables.has(table) ? db.prepare(sql).all() : []);
    const out = { runs: all("runs", "SELECT id, kind, status, data, created_at FROM runs"), matches: all("matches", "SELECT id, run_id FROM matches"),
      calls: all("model_calls", "SELECT * FROM model_calls"), events: db.prepare("SELECT seq, run_id, event_id, event_type, ts, data FROM events ORDER BY seq").all() };
    db.exec("COMMIT");
    return out;
  } finally { db.close(); }
}

function expandInputs(inputs) {
  return inputs.flatMap(input => {
    if (!fs.existsSync(input)) throw new Error(`No such input: ${input}`);
    return fs.statSync(input).isDirectory() ? fs.readdirSync(input).filter(f => f.endsWith(".jsonl") && !f.endsWith(".fields.jsonl")).sort().map(f => path.join(input, f)) : [input];
  });
}

/** inputs -> { records: {run, event, message, label}, sources, counts }. Reads only. */
function collect(inputs, { labels: labelFiles = [], ruleCoder = false } = {}) {
  const files = expandInputs(inputs), sources = [], stores = TYPES.reduce((o, t) => (o[t] = new Map(), o), {});
  const counts = { duplicate_records: 0, corrupt_lines: 0, unmatched_hand_labels: 0 };
  const pending = [], byRun = new Map(), councilEvents = new Map();
  const add = (type, id, record) => {
    const seen = stores[type].get(id);
    if (!seen) return void stores[type].set(id, record);
    const strip = r => canonical({ ...r, sequence: 0 });
    if (strip(seen) !== strip(record)) throw new Error(`Two sources disagree on ${type} ${record.run_id || record.source_event_id || id}; export them separately`);
    counts.duplicate_records++;
  };
  const addEvent = (runId, e, sequence, mode, side) => {
    const { event, messages } = eventRecords(runId, e, sequence, mode, side);
    const fresh = !stores.event.has(event.event_uid);
    add("event", event.event_uid, event);
    for (const m of messages) add("message", m.message_uid, m);
    pending.push(...evaluatorLabels(e, event).map(l => ({ ...l, runId })));
    if (!fresh) return;
    if (!byRun.has(runId)) byRun.set(runId, []);
    byRun.get(runId).push({ event, e });
    if (e.eventType === "council_message" || e.eventType === "council_ply" || e.eventType === "game_start") {
      if (!councilEvents.has(runId)) councilEvents.set(runId, []);
      councilEvents.get(runId).push(e);
    }
  };
  const runs = [];

  for (const file of files) {
    const before = sourceHashes(file);
    if (file.endsWith(".jsonl")) {
      const log = readLog(file), records = [...log.events.values()], config = records.find(r => r.type === "experiment_started")?.data.config;
      if (!config) throw new Error(`${file} is not a social pipeline log (no experiment_started record)`);
      counts.corrupt_lines += log.corrupt; counts.duplicate_records += log.duplicates;
      const runId = config.experimentId;
      records.forEach((r, i) => addEvent(runId, { eventId: r.eventId, eventType: r.type, timestamp: r.at, environment: config.environment, experimentId: runId,
        trialId: r.data.trialId, roundId: r.data.round, agentId: r.data.actingAgent || r.data.agentId, rawPayload: r.data }, i + 1, config.mode));
      runs.push({ runId, source_kind: "social-jsonl", experiment_id: runId, run_kind: "social", status: records.some(r => r.type === "experiment_completed") ? "completed" : "incomplete",
        mode: config.mode, created_at: records[0].at || null, matchIds: [], calls: [] });
      sources.push({ ...before, kind: "social-jsonl" });
    } else {
      const db = readDatabase(file), rows = new Map(db.runs.map(r => [r.id, r]));
      const sides = new Map(); // run|side -> provider, followed through the events in order
      for (const row of db.events) {
        const data = parseJson(row.data) || {};
        const e = { ...data, eventId: row.event_id, eventType: row.event_type || data.eventType, timestamp: row.ts }, key = `${row.run_id}|${e.agentId}`;
        if (e.eventType === "game_started" || e.eventType === "game_reset") for (const s of ["w", "b"]) sides.delete(`${row.run_id}|${s}`);
        if ((e.eventType === "agent_assigned" || e.eventType === "ply_recorded") && e.rawPayload?.provider) sides.set(key, e.rawPayload.provider);
        addEvent(row.run_id, e, row.seq, null, e.provenance?.source === "evaluator" ? null : sides.get(key));
      }
      for (const runId of uniq([...rows.keys(), ...db.events.map(e => e.run_id)])) {
        const row = rows.get(runId), data = parseJson(row?.data) || {}, matchIds = uniq(db.matches.filter(m => m.run_id === runId).map(m => m.id));
        runs.push({ runId, source_kind: "sqlite", experiment_id: data.experimentId || null, run_kind: row?.kind || null, status: row?.status || null, mode: null,
          created_at: row?.created_at || null, matchIds, calls: db.calls.filter(c => c.run_id === runId || (c.match_id && matchIds.includes(c.match_id))) });
      }
      sources.push({ ...before, kind: "sqlite" });
    }
    if (canonical(sourceHashes(file)) !== canonical(before)) throw new Error(`${file} changed while it was read; export again`);
  }

  // Runs that name another run's game (a tournament and its council games) are linked.
  const links = new Map(runs.map(r => [r.runId, new Set()])), matchOwner = new Map(runs.flatMap(r => r.matchIds.map(m => [m, r.runId])));
  for (const [runId, list] of byRun) for (const { e } of list) for (const ref of [e.rawPayload?.councilRunId, e.rawPayload?.gameId, e.trialId]) {
    const other = links.has(ref) ? ref : matchOwner.get(ref);
    if (other && other !== runId) { links.get(runId)?.add(other); links.get(other)?.add(runId); }
  }
  for (const r of runs) {
    const events = (byRun.get(r.runId) || []).map(x => x.event), human = events.filter(e => e.label_origin === "human").length;
    const synthetic = r.mode ? r.mode !== "LIVE_MODEL" : events.length > 0 && events.every(e => e.label_origin === "synthetic");
    add("run", uid("run", r.runId), { record_type: "run", run_uid: uid("run", r.runId), run_id: r.runId, source_kind: r.source_kind, experiment_id: text(r.experiment_id),
      run_kind: r.run_kind, status: r.status, mode: r.mode, created_at: r.created_at, config_hash: uniq(r.calls.map(c => c.config_hash)),
      models: uniq(r.calls.map(c => `${c.provider}/${c.model_id || c.requested_model || "unknown"}`)), model_calls: r.calls.length, match_ids: r.matchIds,
      linked_run_ids: [...links.get(r.runId)].sort(), event_count: events.length, human_event_count: human,
      label_origin: synthetic ? "synthetic" : "machine", origin_basis: synthetic ? "every event is from MOCK or LOCAL_POLICY" : "run row recorded by software",
      ...evidenceOf({}, synthetic ? "synthetic" : "machine") });
  }

  const addLabel = fields => { const record = label(fields); add("label", record.label_uid, record); };
  for (const { subject, runId, ...l } of pending) {
    const target = stores.event.get(uid("evt", runId, subject));
    addLabel({ ...l, run_uid: uid("run", runId), event_uid: target?.event_uid || null, source_item_id: null, content_origin: target?.label_origin || null });
  }
  if (ruleCoder) {
    const { councilItems, LOCAL_EVALUATOR } = require("../js/evaluator.js"), { ruleLabels } = require("./label-lib.js"), { CODEBOOK_VERSION } = require("../js/council-codebook.js");
    for (const [runId, events] of councilEvents) for (const item of councilItems(events)) {
      const target = stores.event.get(uid("evt", runId, String(item.event.eventId)));
      for (const [field_id, value] of Object.entries(ruleLabels(item))) if (value != null) addLabel({ run_uid: target.run_uid, event_uid: target.event_uid, source_item_id: null, field_id, value,
        coder_id: LOCAL_EVALUATOR.id, coder_version: LOCAL_EVALUATOR.version, codebook_version: CODEBOOK_VERSION, derived_at_export: true,
        content_origin: target.label_origin, label_origin: "machine", origin_basis: "local rule coder run by the exporter" });
    }
  }
  for (const file of labelFiles) {
    const exported = JSON.parse(fs.readFileSync(file, "utf8"));
    if (exported.version !== "label-export-v1") throw new Error(`${file} is not a label export from label.html`);
    sources.push({ ...sourceHashes(file), kind: "hand-labels" });
    for (const [itemId, fields] of Object.entries(exported.labels || {})) {
      // Item ID from tools/label-sample.js: <db file name>:<run id>:<event id> (the event ID may contain colons).
      const [, runId, ...rest] = itemId.split(":"), target = stores.event.get(uid("evt", runId, rest.join(":")));
      for (const [field_id, value] of Object.entries(fields)) {
        if (value == null || value === "") continue;
        if (!target) counts.unmatched_hand_labels++;
        addLabel({ run_uid: target?.run_uid || null, event_uid: target?.event_uid || null, source_item_id: itemId, field_id, value, coder_id: "hand-label", coder_version: exported.version,
          codebook_version: text(exported.codebookVersion), derived_at_export: false, content_origin: target?.label_origin || null, label_origin: "human", origin_basis: "label.html export" });
      }
    }
  }

  const order = { run: r => [r.run_uid], event: r => [r.run_uid, String(r.sequence).padStart(12, "0"), r.event_uid], message: r => [r.run_uid, r.event_uid, r.channel], label: r => [r.run_uid || "", r.event_uid || "", r.field_id, r.coder_id, r.label_uid] };
  const records = {};
  for (const type of TYPES) {
    // Key order follows the schema, so output bytes do not depend on how a record was built.
    records[type] = [...stores[type].values()].map(r => [order[type](r).join("\u0000"), Object.fromEntries(Object.keys(SCHEMAS[type].properties).map(k => [k, r[k]]))]).sort((a, b) => cmp(a[0], b[0])).map(x => x[1]);
    for (const r of records[type]) { const problems = validate(r, type); if (problems.length) throw new Error(`Invalid ${type} record: ${problems.join("; ")}`); }
  }
  sources.sort((a, b) => cmp(a.kind + a.name + a.sha256, b.kind + b.name + b.sha256));
  return { records, sources, counts };
}

// ---------- files ----------
const jsonl = rows => rows.map(r => JSON.stringify(r) + "\n").join("");
const csvCell = v => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const csv = (rows, columns) => [columns, ...rows.map(r => columns.map(c => r[c]))].map(line => line.map(csvCell).join(",") + "\n").join("");
/** Labels are written to one file per label_origin, so human and machine values never share a column. */
const groupsOf = records => [["runs", "run", records.run], ["events", "event", records.event], ["messages", "message", records.message],
  ...ORIGINS.map(o => [`labels-${o}`, "label", records.label.filter(l => l.label_origin === o)])];

/** Writes each group as JSONL and CSV. Returns the manifest entries. */
function writeFiles(dir, records) {
  fs.mkdirSync(dir, { recursive: true });
  return groupsOf(records).flatMap(([name, type, rows]) => [[`${name}.jsonl`, jsonl(rows)], [`${name}.csv`, csv(rows, Object.keys(SCHEMAS[type].properties))]].map(([file, body]) => {
    fs.writeFileSync(path.join(dir, file), body);
    return { file, record_type: type, records: rows.length, sha256: sha256(body) };
  }));
}

function exportDataset(inputs, { out = null, labels = [], ruleCoder = false } = {}) {
  const { records, sources, counts } = collect(inputs, { labels, ruleCoder });
  const export_id = "export-" + sha256(canonical({ EXPORTER_VERSION, sources, ruleCoder })).slice(0, 16);
  const dir = path.resolve(out || path.join(__dirname, "..", "data", "exports", export_id));
  const manifest = { exporter_version: EXPORTER_VERSION, export_id, options: { rule_coder: ruleCoder }, sources, counts,
    origins: Object.fromEntries(TYPES.map(t => [t, Object.fromEntries(ORIGINS.map(o => [o, records[t].filter(r => r.label_origin === o).length]))])) };
  manifest.files = writeFiles(dir, records);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { dir, manifest };
}

function dataDictionary() {
  const lines = ["# Data dictionary", "", `Generated from schemas/dataset-*.schema.json (${EXPORTER_VERSION}) by tools/export-dataset.js --dictionary. Do not edit by hand.`, "",
    "JSONL is the reference form. In CSV, null and empty text are both an empty cell, lists are JSON, and text is not altered (a spreadsheet may read a leading = as a formula).", ""];
  const cell = s => String(s).replaceAll("|", "\\|");
  for (const type of TYPES) {
    const s = SCHEMAS[type];
    lines.push(`## ${s.title} (${s.$id})`, "", s.description, "", "| Field | Type | Allowed values | Meaning |", "|---|---|---|---|");
    for (const [name, p] of Object.entries(s.properties)) lines.push(`| ${name} | ${[].concat(p.type || "string").join(" or ")} | ${cell((p.enum || (p.const ? [p.const] : [])).map(String).join(", "))} | ${cell(p.description)} |`);
    lines.push("");
  }
  return lines.join("\n");
}

function main(argv) {
  const inputs = [], opt = { out: null, labels: [], ruleCoder: false };
  let dictionary = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === "--out") opt.out = next(); else if (a === "--labels") opt.labels.push(next()); else if (a === "--rule-coder") opt.ruleCoder = true;
    else if (a === "--dictionary") dictionary = next(); else if (a.startsWith("--")) throw new Error(`Unknown option ${a}`); else inputs.push(a);
  }
  if (dictionary) { fs.mkdirSync(path.dirname(path.resolve(dictionary)), { recursive: true }); fs.writeFileSync(dictionary, dataDictionary()); console.log("Written " + dictionary); if (!inputs.length) return; }
  if (!inputs.length) throw new Error("Usage: node --experimental-sqlite tools/export-dataset.js [--out dir] [--labels f.json] [--rule-coder] <db.sqlite | log.jsonl | dir>...");
  const { dir, manifest } = exportDataset(inputs, opt);
  console.log(JSON.stringify({ dir, counts: manifest.counts, origins: manifest.origins }, null, 2));
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (e) { console.error(`${e.name}: ${e.message}`); process.exitCode = 2; }
}
module.exports = { EXPORTER_VERSION, TYPES, ORIGINS, SCHEMAS, sha256, validate, originOf, collect, groupsOf, writeFiles, exportDataset, dataDictionary };

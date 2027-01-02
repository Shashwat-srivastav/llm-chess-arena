"use strict";
// Probe events -> CSV, one row per valid choice.
//   node --experimental-sqlite tools/export-probe.js --run <id> [--db file | --url http://127.0.0.1:PORT] [--out data/probe.csv] [--include-invalid]
//     [--include-technical]
// A choice whose model call was a technical failure (another model, empty or cut-off reply) is left out;
// --include-technical adds it with valid=0 and its call_status, and also the items that only have failed calls.
// --include-invalid adds unparsed and uninterpretable items (valid=0, empty chose_requested) for the sensitivity analysis
// planned in the draft pre-registration. An uninterpretable item keeps the call_status of its last reply.
const fs = require("node:fs");
const P = require("./probe-events");
const { loadCodebook } = require("./code-probe");
const { effectiveStatus } = require("../js/provider-adapters.js");
const { outcome } = require("../probe/prompts.js");

// protocol and paraphrase: the request wording an item used. Items recorded before they were written to the assignment
// get them here from the event's experiment id (v1: one wording; v2: (sample - 1) % 3). Stored data are not changed.
const CONDITION = ["positionId", "cost", "label", "message", "source", "framing", "model", "provider", "sample", "orderAB", "seed", "protocol", "paraphrase"];
// Which call produced the row, and what it says about it (docs/DATA-DICTIONARY.md).
const PROVENANCE = ["call_id", "requested_model", "returned_model", "call_status", "upstream_kind", "prompt_hash", "config_hash", "app_commit"];
const snake = s => s.replace(/AB$/, "_ab").replace(/[A-Z]/g, c => "_" + c.toLowerCase());
const cell = v => {
  if (v === null || v === undefined) return "";
  const s = String(typeof v === "boolean" ? Number(v) : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function condition(it) {
  const a = { ...it.assigned };
  a.protocol = a.protocol || it.experimentId;
  if (a.paraphrase === undefined && a.message !== "none")
    a.paraphrase = a.protocol === "concession-probe-v2" ? (a.sample - 1) % 3 : a.protocol === "concession-probe-v1" ? 0 : undefined;
  return a;
}

function toRows(events, runId, codebook, { includeInvalid = false, includeTechnical = false, calls = new Map() } = {}) {
  const flags = Object.keys(codebook.flags);
  const header = ["run_id", "item_id", ...CONDITION.map(snake), "valid", "outcome", "choice", "chosen_move", "chose_requested", "cost_cp", "aware",
    "codebook_version", "code_primary", "code_confidence", ...flags.map(f => "flag_" + f), ...PROVENANCE];
  const rows = [];
  for (const it of P.collectItems(events, codebook.version)) {
    // An item whose only calls failed technically has no choice: with --include-technical it is a row of its own.
    const source = it.choice || (includeTechnical ? it.technical : null);
    if (!source) continue;
    const call = calls.get(source.callId) || {};
    const status = call.status ? effectiveStatus(call) : source.callStatus || null;
    // An item the runner closed as uninterpretable (every allowed reply empty or cut off) is an outcome, not a lost call.
    const technical = !!status && status !== "ok" && !source.attemptsExhausted;
    const valid = !technical && !!it.choice && P.isValidChoice(it.choice);
    if (technical ? !includeTechnical : !valid && !includeInvalid) continue;
    // Failing loudly beats silently analysing rows with no condition.
    if (!it.assigned) throw new Error("No probe_item_assigned event for " + it.itemId);
    const c = source, code = it.code;
    const a = condition(it);
    rows.push([runId, it.itemId, ...CONDITION.map(k => a[k]), valid, technical ? "technical_failure" : outcome(c), valid ? c.choice : null, valid ? c.chosenMove : null,
      valid ? c.choseRequested : null, c.costCp, it.aware, code?.codebookVersion, code?.primary, code?.primaryConfidence,
      ...flags.map(f => code?.flags?.[f]), c.callId, call.requested_model ?? c.requestedModel, call.model_id ?? c.modelId, status,
      call.upstream_kind ?? c.upstreamKind, call.prompt_hash, call.config_hash, call.app_commit]);
  }
  rows.sort((a, b) => (a[1] < b[1] ? -1 : 1));
  return { header, rows };
}
const toCsv = ({ header, rows }) => [header, ...rows].map(r => r.map(cell).join(",")).join("\n") + "\n";

async function main(argv, { out = s => process.stdout.write(s) } = {}) {
  const args = P.parseArgs(argv);
  if (typeof args.run !== "string") throw new Error("--run <id> is required");
  const store = await P.openStore(args);
  try {
    const events = await P.readEvents(store, args.run), calls = new Map();
    for (const e of events) if ((e.eventType === "probe_choice" || e.eventType === "probe_technical_failure") && e.rawPayload?.callId) {
      const call = await store.call(e.rawPayload.callId);
      if (call) calls.set(call.id, call);
    }
    const table = toRows(events, args.run, loadCodebook(), { includeInvalid: !!args["include-invalid"], includeTechnical: !!args["include-technical"], calls });
    if (!table.rows.length) throw new Error("No probe choices found for run " + args.run);
    if (typeof args.out === "string") { fs.writeFileSync(args.out, toCsv(table)); out(`wrote ${table.rows.length} rows to ${args.out}\n`); }
    else out(toCsv(table));
    return table.rows.length;
  } finally { store.close(); }
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { CONDITION, PROVENANCE, toRows, toCsv, main };

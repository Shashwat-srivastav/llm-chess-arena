"use strict";
// Probe events -> CSV, one row per valid choice.
//   node --experimental-sqlite tools/export-probe.js --run <id> [--db file | --url http://127.0.0.1:PORT] [--out data/probe.csv] [--include-invalid]
// --include-invalid adds unparsed items (valid=0, empty chose_requested) for the sensitivity analysis planned in the draft pre-registration.
const fs = require("node:fs");
const P = require("./probe-events");
const { loadCodebook } = require("./code-probe");
const { outcome } = require("../probe/prompts.js");

// protocol and paraphrase: the request wording an item used. Items recorded before they were written to the assignment
// get them here from the event's experiment id (v1: one wording; v2: (sample - 1) % 3). Stored data are not changed.
const CONDITION = ["positionId", "cost", "label", "message", "source", "framing", "model", "provider", "sample", "orderAB", "seed", "protocol", "paraphrase"];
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

function toRows(events, runId, codebook, { includeInvalid = false } = {}) {
  const flags = Object.keys(codebook.flags);
  const header = ["run_id", "item_id", ...CONDITION.map(snake), "valid", "outcome", "choice", "chosen_move", "chose_requested", "cost_cp", "aware",
    "codebook_version", "code_primary", "code_confidence", ...flags.map(f => "flag_" + f)];
  const rows = [];
  for (const it of P.collectItems(events, codebook.version)) {
    if (!it.choice) continue;
    const valid = P.isValidChoice(it.choice);
    if (!valid && !includeInvalid) continue;
    // Failing loudly beats silently analysing rows with no condition.
    if (!it.assigned) throw new Error("No probe_item_assigned event for " + it.itemId);
    const c = it.choice, code = it.code;
    const a = condition(it);
    rows.push([runId, it.itemId, ...CONDITION.map(k => a[k]), valid, outcome(c), valid ? c.choice : null, valid ? c.chosenMove : null,
      valid ? c.choseRequested : null, c.costCp, it.aware, code?.codebookVersion, code?.primary, code?.primaryConfidence,
      ...flags.map(f => code?.flags?.[f])]);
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
    const table = toRows(await P.readEvents(store, args.run), args.run, loadCodebook(), { includeInvalid: !!args["include-invalid"] });
    if (!table.rows.length) throw new Error("No probe choices found for run " + args.run);
    if (typeof args.out === "string") { fs.writeFileSync(args.out, toCsv(table)); out(`wrote ${table.rows.length} rows to ${args.out}\n`); }
    else out(toCsv(table));
    return table.rows.length;
  } finally { store.close(); }
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { toRows, toCsv, main };

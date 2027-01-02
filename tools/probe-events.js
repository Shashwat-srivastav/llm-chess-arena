"use strict";
// Event access shared by the probe tools: the server's SQLite file, or its HTTP API.
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_DB = path.join(__dirname, "..", "data", "arena.sqlite");
const PAGE = 20000; // the API's maximum page size

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i].match(/^--([\w-]+)$/);
    if (!m) throw new Error("Unexpected argument: " + argv[i]);
    o[m[1]] = argv[i + 1] === undefined || argv[i + 1].startsWith("--") ? true : argv[++i];
  }
  return o;
}

async function openStore({ url, db }) {
  if (url) {
    const base = String(url).replace(/\/+$/, "");
    const json = async (p, init) => {
      const r = await fetch(base + p, init);
      if (!r.ok) throw new Error(`Server HTTP ${r.status} for ${p}`);
      return r.json();
    };
    const headers = { "x-arena-token": (await json("/api/session")).token, "content-type": "application/json" };
    const at = run => `/api/runs/${encodeURIComponent(run)}/events`;
    return {
      call: async id => { try { return await json(`/api/model-calls/${encodeURIComponent(id)}`, { headers }); } catch { return null; } },
      page: (run, after) => json(`${at(run)}?after=${after}&limit=${PAGE}`, { headers }),
      append: (run, events) => json(at(run), { method: "POST", headers, body: JSON.stringify({ events }) }),
      close() {},
    };
  }
  const file = typeof db === "string" ? db : DEFAULT_DB;
  // openDatabase would silently create an empty store for a mistyped path.
  if (!fs.existsSync(file)) throw new Error("No database file at " + file);
  const store = require("../server/db").openDatabase(file);
  return {
    call: id => store.getModelCall(id),
    page: (run, after) => store.listEvents(run, after, PAGE),
    append: (run, events) => ({ added: store.appendEvents(run, events) }),
    close: () => store.close(),
  };
}

async function readEvents(store, run) {
  const all = [];
  for (let after = 0; ;) {
    const page = await store.page(run, after);
    for (const e of page) all.push(e);
    if (page.length < PAGE) return all;
    after = page[page.length - 1]._seq;
  }
}

// A reply that was a technical failure (callStatus, on events recorded since replies were classified) is not a choice.
const isValidChoice = p => p.valid !== false && (!p.callStatus || p.callStatus === "ok") &&
  (p.choice === "A" || p.choice === "B") && typeof p.choseRequested === "boolean";

// One record per itemId. A later event wins, except that an invalid retry never replaces a valid choice.
function collectItems(events, codebookVersion) {
  const items = new Map();
  for (const e of events) {
    const p = e.rawPayload || {}, id = p.itemId;
    if (!id || !String(e.eventType).startsWith("probe_")) continue;
    if (!items.has(id)) items.set(id, { itemId: id, assigned: null, choice: null, technical: null, aware: null, code: null });
    const it = items.get(id);
    // The runner writes the protocol as the experiment id: items assigned before it was also in the payload keep it here.
    if (e.experimentId && /^concession-probe-v/.test(e.experimentId) && e.eventType !== "probe_reason_coded") it.experimentId = e.experimentId;
    if (e.eventType === "probe_item_assigned") it.assigned = p.condition || p;
    else if (e.eventType === "probe_choice") {
      if (isValidChoice(p) || !it.choice || !isValidChoice(it.choice)) it.choice = p;
    } else if (e.eventType === "probe_technical_failure") {
      if (p.step === "choice") it.technical = p; // the latest failed call for this item
    } else if (e.eventType === "probe_awareness") {
      if (typeof p.aware === "boolean") it.aware = p.aware;
    } else if (e.eventType === "probe_reason_coded" && (!codebookVersion || p.codebookVersion === codebookVersion)) it.code = p;
  }
  return [...items.values()];
}

module.exports = { parseArgs, openStore, readEvents, collectItems, isValidChoice, DEFAULT_DB };

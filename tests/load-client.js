"use strict";
// Loads js/provider-adapters.js + js/api-client.js into a VM context that imitates a page opened from
// disk (file://, no IndexedDB, no #setup element) so the browser-direct fallback can be tested in Node.
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function loadClient({ protocol = "file:", fetchImpl = fetch } = {}) {
  const store = new Map();
  const listeners = {};
  const document = {
    readyState: "complete", documentElement: { dataset: {} },
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], contains: () => false,
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    dispatchEvent: e => { for (const f of listeners[e.type] || []) f(e); return true; },
  };
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const ctx = { console, document, localStorage, location: { protocol }, fetch: fetchImpl, TextEncoder, URL, URLSearchParams, AbortController,
    CustomEvent, performance, setTimeout, clearTimeout, crypto: globalThis.crypto, addEventListener: () => {} };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ["provider-adapters.js", "api-client.js"])
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8"), ctx, { filename: f });
  return { window: ctx, localStorage: store, document };
}
module.exports = { loadClient };

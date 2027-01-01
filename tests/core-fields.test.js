"use strict";
// Core fields (js/core-fields.js): every id is a real registry field, every entry is complete, and the generated
// document matches the data.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { CORE_FIELDS, DERIVED } = require("../js/core-fields.js");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const registry = new Set();
for (const m of html.slice(html.indexOf("const OBSERVATION_REGISTRY = {"), html.indexOf("};", html.indexOf("const OBSERVATION_REGISTRY = {"))).matchAll(/"([^"]+)": \[([^\]]*)\]/g))
  for (const f of m[2].matchAll(/"([a-z_]+)"/g)) registry.add(`${m[1]}.${f[1]}`);

test("every core field is a registry field, listed once, with every part written", () => {
  assert.ok(registry.size > 200, "registry parsed: " + registry.size);
  assert.equal(CORE_FIELDS.length, 20);
  assert.equal(new Set(CORE_FIELDS.map(f => f.id)).size, CORE_FIELDS.length);
  for (const f of CORE_FIELDS) {
    assert.ok(registry.has(f.id), f.id + " is not in OBSERVATION_REGISTRY");
    for (const k of ["role", "unit", "source", "definition", "missing", "status"]) assert.ok(f[k] && String(f[k]).length > 2, `${f.id}.${k}`);
    assert.ok(["config", "deterministic", "engine", "coder"].includes(f.source), f.id);
    if (f.source === "coder") assert.match(f.status, /agreement/, "coder fields wait for hand-label agreement");
  }
  for (const f of DERIVED) assert.match(f.id, /^derived\./);
});

test("docs/CORE-FIELDS.md is generated from the data and up to date", () => {
  const { build } = require("../tools/core-fields-doc.js");
  const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "CORE-FIELDS.md"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(doc, build(), "run node tools/core-fields-doc.js");
});

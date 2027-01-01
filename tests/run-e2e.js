#!/usr/bin/env node
"use strict";
// Runs every tests/*.e2e.js in turn with the same arguments (e.g. the Playwright module path), and stops at the first
// failure. Usage: npm run test:e2e [-- <path-to-playwright-module>]
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const files = fs.readdirSync(__dirname).filter(f => f.endsWith(".e2e.js")).sort();
for (const f of files) {
  console.log(`\n=== ${f}`);
  const r = spawnSync(process.execPath, ["--experimental-sqlite", "--no-warnings=ExperimentalWarning", path.join(__dirname, f), ...process.argv.slice(2)], { stdio: "inherit" });
  if (r.status !== 0) { console.error(`${f} failed (exit ${r.status})`); process.exit(r.status || 1); }
}
console.log(`\nAll ${files.length} browser test files passed.`);

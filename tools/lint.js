#!/usr/bin/env node
"use strict";
// Repository checks for the kinds of rot this project has had. No dependencies; run by `npm run lint` and by
// tests/lint.test.js (so `npm test` fails on any of them).
//  1. every tracked .js file parses;
//  2. no function is declared twice at the top level of a page's inline scripts (the later one silently wins);
//  3. no tool or test cuts shared code out of index.html (require the module in js/ instead);
//  4. no comment or document cites another file by line number (they go stale at the next edit);
//  5. every tests/*.test.js runs in `npm test` and every tests/*.e2e.js in `npm run test:e2e` (tests/run-e2e.js finds them);
//  6. every <script src> of a page exists;
//  7. no top-level function of a page's script is declared again in a later script of that page (inline or src), since the
//     later one silently replaces it; an empty stub (`function name() {}`) that a later module defines is allowed.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");

function tracked() {
  try { return execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean); }
  catch { return null; } // not a git checkout: the file checks are skipped
}

// Code that lives in a module; a tool or test that searches index.html for it is cutting it out of the page.
const MOVED = {
  "var Chess = function": "js/chess.js",
  "const OBSERVATION_REGISTRY = {": "js/observation-registry.js",
  "function fixedReadPath(": "js/observation-map.js",
  "function fixedResolveEventField(": "js/observation-map.js",
  "function captureFields(": "js/field-capture.js",
  "const RUNTIME_FIELDS = new Set(": "js/capture-routes.js",
  "// ---------- prompting ----------": "js/chess-prompt.js",
  "function extractMove(text)": "js/chess-prompt.js",
  "function buildPrompt(side, feedback)": "js/chess-prompt.js"
};

function check() {
  const problems = [], files = tracked();
  if (!files) return ["not a git checkout: nothing checked"];
  const exists = new Set(files);
  const js = files.filter(f => f.endsWith(".js") && fs.existsSync(path.join(ROOT, f)));

  for (const f of js) { // 1
    // Parsed as Node wraps a module, so a top-level return (allowed in CommonJS) is not an error.
    try { new vm.Script("(function (exports, require, module, __filename, __dirname) {" + read(f).replace(/^#!.*/, "") + "\n})", { filename: f }); }
    catch (e) { problems.push(`${f}: does not parse: ${e.message}`); }
  }

  for (const page of files.filter(f => f.endsWith(".html"))) { // 2 and 6
    const html = read(page);
    for (const [, body] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const seen = new Map();
      for (const [, name] of body.matchAll(/^(?:async )?function ([A-Za-z0-9_$]+)\s*\(/gm)) seen.set(name, (seen.get(name) || 0) + 1);
      for (const [name, n] of seen) if (n > 1) problems.push(`${page}: function ${name} is declared ${n} times in one script; only the last one runs`);
    }
    const declared = new Map(); // 7: name -> [script, stub]
    for (const [, src, body] of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)) {
      const where = src || "inline script", file = src && path.posix.join(path.posix.dirname(page), src).replace(/^\.\//, "");
      const text = src ? (exists.has(file) ? read(file) : "") : body;
      if (src && /^https?:/.test(src)) continue;
      for (const [line, name] of text.matchAll(/^(?:async )?function ([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{?.*$/gm)) {
        const was = declared.get(name);
        if (was && was.where !== where && !was.stub) problems.push(`${page}: function ${name} of ${was.where} is declared again in ${where}; the later one replaces it, so delete the earlier one`);
        declared.set(name, { where, stub: /\)\s*\{\s*\}\s*$/.test(line) });
      }
    }
    for (const [, src] of html.matchAll(/<script src="([^"]+)"/g))
      if (!/^https?:/.test(src) && !exists.has(path.posix.join(path.posix.dirname(page), src).replace(/^\.\//, "")))
        problems.push(`${page}: <script src="${src}"> does not exist`);
  }

  for (const f of js.filter(f => /^(tools|tests)\//.test(f) && f !== "tools/lint.js")) { // 3
    const src = read(f);
    if (!/index\.html/.test(src)) continue;
    for (const [marker, module] of Object.entries(MOVED))
      if (src.includes(JSON.stringify(marker).slice(1, -1)) || src.includes(marker.replace(/[()]/g, "\\$&")))
        problems.push(`${f}: looks for "${marker}" in index.html; require ${module} instead`);
  }

  for (const f of files.filter(f => /\.(js|md|html)$/.test(f) && f !== "tools/lint.js")) { // 4
    const lines = read(f).split("\n");
    lines.forEach((line, i) => {
      const m = line.match(/\b[\w./-]+\.(?:html|js|css|md):\d{2,}\b/);
      if (m && !/https?:\/\//.test(line)) problems.push(`${f}:${i + 1}: cites ${m[0]} by line number; name the function or section instead`);
    });
  }

  const scripts = JSON.parse(read("package.json")).scripts || {}; // 5
  for (const f of files.filter(f => /^tests\/[^/]+\.test\.js$/.test(f))) if (!(scripts.test || "").includes(f)) problems.push(`${f} is not run by npm test`);
  if (!/tests\/run-e2e\.js/.test(scripts["test:e2e"] || "")) problems.push("npm run test:e2e must run tests/run-e2e.js, which runs every tests/*.e2e.js");
  return problems;
}

if (require.main === module) {
  const problems = check();
  for (const p of problems) console.log(p);
  console.log(problems.length ? `${problems.length} problem(s)` : "lint: no problems");
  process.exit(problems.length ? 1 : 0);
}
module.exports = { check, MOVED };

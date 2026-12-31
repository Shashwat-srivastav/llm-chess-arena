"use strict";
// Minimal .env reader (KEY=VALUE, # comments, optional quotes). Existing environment variables win.
// Values are never printed.
const fs = require("node:fs");

function parseEnv(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

function loadEnvFile(file, target) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return false; }
  for (const [k, v] of Object.entries(parseEnv(text))) if (target[k] === undefined) target[k] = v;
  return true;
}

module.exports = { parseEnv, loadEnvFile };

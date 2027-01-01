"use strict";
// Hashes a preregistration file (SHA-256 of its bytes) and appends the hash to a local record. The record is kept
// under internal/ (not in git). It shows which text a run was tied to; it is not a signature or a public timestamp.
// Usage: node tools/preregistration.js record|check [file] [--record <jsonl>]
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const DEFAULT_FILE = path.join(ROOT, "internal", "PREREGISTRATION.md");
const DEFAULT_RECORD = path.join(ROOT, "internal", "preregistration-hashes.jsonl");
const UNFILLED = /TO BE SET FROM PILOT|\bUNKNOWN\b|\[ \]/g;

function check(file = DEFAULT_FILE, recordFile = DEFAULT_RECORD) {
  const bytes = fs.readFileSync(file), sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const lines = fs.existsSync(recordFile) ? fs.readFileSync(recordFile, "utf8").split("\n").filter(Boolean) : [];
  const entry = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).find(e => e?.sha256 === sha256) || null;
  return { sha256, bytes: bytes.length, unfilled: (bytes.toString("utf8").match(UNFILLED) || []).length, recorded: !!entry, recordedAt: entry?.recordedAt || null };
}
/** Idempotent: a version already recorded keeps its first time. */
function record(file = DEFAULT_FILE, recordFile = DEFAULT_RECORD, now = new Date()) {
  const found = check(file, recordFile);
  if (found.recorded) return found;
  fs.mkdirSync(path.dirname(recordFile), { recursive: true });
  fs.appendFileSync(recordFile, JSON.stringify({ sha256: found.sha256, file: path.basename(file), bytes: found.bytes, unfilled: found.unfilled, recordedAt: now.toISOString() }) + "\n");
  return check(file, recordFile);
}

if (require.main === module) {
  const argv = process.argv.slice(2), at = argv.indexOf("--record"), recordFile = at >= 0 ? argv.splice(at, 2)[1] : undefined;
  const [command, file] = argv;
  try {
    if (command !== "record" && command !== "check") throw new Error("Usage: node tools/preregistration.js record|check [file] [--record <jsonl>]");
    console.log(JSON.stringify((command === "record" ? record : check)(file, recordFile), null, 2));
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}
module.exports = { DEFAULT_FILE, DEFAULT_RECORD, check, record };

"use strict";
// The code a record was made with: the git commit, with "-dirty" when the checkout has uncommitted edits or untracked
// files (ignored files such as data/ and .env do not count: a new corpus or position file changes what runs), or null
// outside a git checkout. Used by the server (model_calls.app_commit) and the runners.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const git = args => execFileSync("git", args, { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().trim();

function codeVersion() {
  let sha;
  try { sha = git(["rev-parse", "HEAD"]) || null; } catch { return null; }
  if (!sha) return null;
  try { return git(["status", "--porcelain", "--untracked-files=normal"]) ? `${sha}-dirty` : sha; } catch { return sha; }
}

module.exports = { codeVersion };

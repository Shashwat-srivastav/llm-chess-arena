"use strict";
// The code a record was made with: the git commit, with "-dirty" when tracked files have uncommitted edits (as git
// describe --dirty marks it), or null outside a git checkout. Used by the server (model_calls.app_commit) and the runner.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const git = args => execFileSync("git", args, { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().trim();

function codeVersion() {
  let sha;
  try { sha = git(["rev-parse", "HEAD"]) || null; } catch { return null; }
  if (!sha) return null;
  try { return git(["status", "--porcelain", "--untracked-files=no"]) ? `${sha}-dirty` : sha; } catch { return sha; }
}

module.exports = { codeVersion };

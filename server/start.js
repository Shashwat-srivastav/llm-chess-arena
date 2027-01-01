"use strict";
// npm start: runs the arena server and restarts it by itself when its code or .env changes, so a new version or a
// new key takes effect without a manual stop and start. The open page notices the restart (js/auto-update.js).
// Watched: server/, hierarchy/, tools/, js/provider-adapters.js, js/book-grounding.js, js/corpus/, and .env (also
// when it is created). Page files (index.html, js/, css/) need no restart: the page reloads itself.
// Use `npm run start:once` for a server without restarts.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const ARGS = ["--experimental-sqlite", "--no-warnings=ExperimentalWarning", path.join(__dirname, "server.js")];
const DIRS = ["server", "hierarchy", "tools", "js/corpus"];
const FILES = new Set(["js/provider-adapters.js", "js/book-grounding.js", "js/filler-text.js", "js/social-engine.js", ".env"]);
const IGNORE = /(\.sqlite(-wal|-shm)?|\.log|~)$/;

let child = null, restarting = false, timer = null, stopping = false, lastReason = "";
const say = m => console.log(`[arena] ${m}`);

function launch() {
  child = spawn(process.execPath, ARGS, { cwd: ROOT, stdio: "inherit", env: process.env });
  child.on("exit", (code, signal) => {
    child = null;
    if (stopping) return process.exit(0);
    if (restarting) { restarting = false; return launch(); }
    say(`The server stopped (${signal || "code " + code}). It starts again after the next change to its code or .env. Press Ctrl+C to quit.`);
  });
}
function restart(reason) {
  lastReason = reason;
  clearTimeout(timer);
  timer = setTimeout(() => {
    say(`${lastReason} changed: the server restarts. Open pages reconnect by themselves.`);
    if (!child) return launch();
    restarting = true; child.kill();
  }, 400);
}

for (const dir of DIRS) {
  const abs = path.join(ROOT, dir); if (!fs.existsSync(abs)) continue;
  fs.watch(abs, { recursive: true }, (_, name) => { if (name && !IGNORE.test(name)) restart(`${dir}/${String(name).replace(/\\/g, "/")}`); });
}
for (const dir of new Set([...FILES].map(f => path.dirname(f)))) {
  fs.watch(path.join(ROOT, dir), (_, name) => { const rel = path.posix.join(dir === "." ? "" : dir, String(name || "")); if (FILES.has(rel)) restart(rel); });
}
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopping = true; if (child) child.kill(); else process.exit(0); });

say("Auto-restart is on: changes to the server code or .env restart the server. Ctrl+C stops it.");
launch();

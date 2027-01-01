"use strict";
// Council games started from the browser: each one is a child process running tools/run-council.js against this
// server. Output is kept in memory only, redacted line by line.
const path = require("node:path");
const crypto = require("node:crypto");
const childProcess = require("node:child_process");
const P = require("../js/provider-adapters.js");
const { loadOpenings } = require("../tools/find-positions.js");
const { frameworkIds, isFramework } = require("../hierarchy/books.js");

const ROOT = path.resolve(__dirname, "..");
const RUNNER = path.join(ROOT, "tools", "run-council.js");
const MAX_RUNNING = 2, MAX_KEPT = 50, LOG_LINES = 20, MAX_LINE = 2000, MAX_PARTIAL = 100_000;
const MODEL_SPEC_RE = /^[a-z]+\/[A-Za-z0-9._:\/-]{1,120}$/;
const SEED_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const FIELDS = ["white", "black", "whiteModel", "blackModel", "plies", "speakers", "opening", "seed", "onFail", "whiteFramework", "blackFramework", "resume"];
const RUN_ID_RE = /^council-\d{10,16}-[0-9a-f]{8}$/;

/** onChange: called after a game starts, ends or is stopped (the server tells the restart watcher). */
function createCouncilGames({ spawn = childProcess.spawn, env, redact, HttpError, onChange = () => {} }) {
  const games = new Map();
  const bad = message => new HttpError(400, "BadRequest", message);
  const running = () => [...games.values()].filter(g => g.state === "running");

  /** Runner arguments for a validated request body. */
  function runnerArgs(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Body must be a JSON object");
    if (Object.keys(body).some(k => !FIELDS.includes(k))) throw bad("Only these fields are allowed: " + FIELDS.join(", "));
    const { white, black, whiteModel, blackModel, plies = 20, speakers = 6, opening, seed, onFail, whiteFramework = "none", blackFramework = "none" } = body;
    const books = frameworkIds();
    for (const [name, v] of [["whiteFramework", whiteFramework], ["blackFramework", blackFramework]])
      if (String(v).startsWith("passages-only:")) throw bad(`${name}: passages only is a chess treatment for single-model sides; a council's prompts carry no passages`);
      else if (v !== "none" && !isFramework(v)) throw bad(`${name} must be none, neutral, length-matched:<book> or one of: ${books.join(", ")}`);
    for (const [name, v] of [["white", white], ["black", black]]) if (!["council", "model", "human"].includes(v)) throw bad(`${name} must be council, model or human`);
    if (white !== "council" && black !== "council") throw bad("at least one side must be a council");
    for (const [name, v, kind] of [["whiteModel", whiteModel, white], ["blackModel", blackModel, black]]) {
      if (kind === "human") continue;
      if (typeof v !== "string" || !MODEL_SPEC_RE.test(v)) throw bad(name + " must be written provider/model");
      const slash = v.indexOf("/"), provider = v.slice(0, slash);
      // The runner has no way to pass a custom endpoint URL, so "custom" cannot be used here.
      if (provider === "custom" || !P.PROVIDER_IDS.includes(provider)) throw bad(name + " has an unknown provider");
      if (!P.MODEL_NAME_RE.test(v.slice(slash + 1))) throw bad(name + " has an invalid model name");
    }
    for (const [name, v, max] of [["plies", plies, 1000], ["speakers", speakers, 16]])
      if (!Number.isInteger(v) || v < 1 || v > max) throw bad(`${name} must be an integer from 1 to ${max}`);
    const openings = loadOpenings().map(o => o.id);
    if (!openings.includes(opening)) throw bad("opening must be one of: " + openings.join(", "));
    if (seed !== undefined && (typeof seed !== "string" || !SEED_RE.test(seed))) throw bad("seed may only use letters, digits and . _ : - (80 at most)");
    const args = ["--white", white, "--black", black, "--white-model", white === "human" ? "human" : whiteModel, "--black-model", black === "human" ? "human" : blackModel,
      "--plies", String(plies), "--speakers", String(speakers), "--opening", opening,
      "--white-framework", whiteFramework, "--black-framework", blackFramework];
    if (seed !== undefined) args.push("--seed", seed);
    if (onFail !== undefined) { if (!["forfeit", "random"].includes(onFail)) throw bad("onFail must be forfeit or random"); args.push("--on-fail", onFail); }
    return args;
  }

  /** Keeps the last lines of a stream. Only whole lines are stored, so a key split across chunks is still redacted. */
  function collect(stream, lines) {
    if (!stream) return () => {};
    let partial = "";
    const push = line => {
      lines.push(redact(line.replace(/\r$/, "")).slice(0, MAX_LINE));
      if (lines.length > LOG_LINES) lines.shift();
    };
    stream.setEncoding("utf8");
    stream.on("data", chunk => {
      const parts = (partial + chunk).split("\n");
      partial = parts.pop();
      parts.forEach(push);
      if (partial.length > MAX_PARTIAL) { push(partial); partial = ""; }
    });
    return () => { if (partial) push(partial); partial = ""; };
  }

  /** body.resume (optional) continues a stopped or failed game under its own run id; the runner checks the settings match. */
  function start(body, serverUrl) {
    const { resume, ...rest } = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const args = runnerArgs(body && typeof body === "object" && !Array.isArray(body) ? rest : body);
    if (resume !== undefined && (typeof resume !== "string" || !RUN_ID_RE.test(resume))) throw bad("resume must be a council run id");
    if (resume !== undefined && games.get(resume)?.state === "running") throw new HttpError(409, "AlreadyRunning", "That council game is still running");
    if (running().length >= MAX_RUNNING) throw new HttpError(429, "TooManyGames", `At most ${MAX_RUNNING} council games can run at once`);
    const runId = resume || `council-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    // The runner only talks to this server, so it is not given any provider key.
    const childEnv = { ...env };
    for (const name of [...Object.values(P.KEY_ENV_NAMES), "GOOGLE_API_KEY", "TYPESAFE_API_KEY"]) delete childEnv[name];
    // A game this server ran and saw end has no live runner, so its run lease can be taken over at once.
    const takeOver = resume !== undefined && games.has(resume) && games.get(resume).state !== "running" ? ["--take-over"] : [];
    const child = spawn(process.execPath, ["--experimental-sqlite", "--no-warnings=ExperimentalWarning", RUNNER, ...args, "--server", serverUrl, "--run-id", runId, ...takeOver],
      { cwd: ROOT, env: childEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const game = { state: "running", exitCode: null, lines: [], child };
    games.set(runId, game);
    for (const [id, g] of games) { if (games.size <= MAX_KEPT) break; if (g.state !== "running") games.delete(id); }
    const flush = [collect(child.stdout, game.lines), collect(child.stderr, game.lines)];
    const finish = code => {
      if (game.state !== "running") return;
      flush.forEach(f => f());
      game.exitCode = code;
      game.state = code === 0 ? "finished" : "failed";
      game.child = null;
      onChange();
    };
    child.on("error", e => { game.lines.push(redact("Could not run the council runner: " + e.message)); finish(null); });
    child.on("close", finish);
    onChange();
    return { runId, resumed: !!resume };
  }

  function status(runId) {
    const g = games.get(runId);
    return g ? { state: g.state, exitCode: g.exitCode, lastLines: g.lines.slice(-LOG_LINES) } : null;
  }

  /** Kills the runner of one game. A game that has already ended keeps its state. */
  function stop(runId) {
    const g = games.get(runId);
    if (!g) return null;
    if (g.state === "running") {
      g.child.kill();
      g.state = "stopped";
      g.child = null;
      onChange();
    }
    return { state: g.state };
  }

  function killAll() { for (const g of running()) g.child.kill(); }

  const runningCount = () => [...running()].length;
  return { start, status, stop, killAll, runningCount };
}

module.exports = { createCouncilGames };

"use strict";
// Starting council games over the API. The runner is never really spawned and no model is called.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createServer } = require("../server/server");

const KEY = "gsk_FAKEgroq0123456789abcdef", PLAIN_KEY = "FAKE-mistral-0123456789abcdef";
const GOOD = { white: "council", black: "model", whiteModel: "groq/openai/gpt-oss-120b", blackModel: "mistral/ministral-14b-latest", opening: "start" };
const spawned = [];
let app, base, token, tmp;

function fakeSpawn(command, args, options) {
  const child = new EventEmitter();
  Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), killed: false, kill() { this.killed = true; } });
  spawned.push({ command, args, options, child });
  return child;
}
const call = (method, route, body, headers = { "x-arena-token": token }) => fetch(base + route, { method,
  headers: { ...headers, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
const start = body => call("POST", "/api/council/start", body);
const status = async runId => (await call("GET", "/api/council/status/" + runId)).json();
async function exit(child, code) {
  child.stdout.end(); child.stderr.end();
  await new Promise(r => setImmediate(r));
  child.emit("close", code);
}

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-council-"));
  app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(tmp, "arena.sqlite"), GROQ_API_KEY: KEY, MISTRAL_API_KEY: PLAIN_KEY }, spawn: fakeSpawn });
  base = `http://127.0.0.1:${(await app.listen()).port}`;
  token = (await (await fetch(base + "/api/session")).json()).token;
});
test.after(async () => { await app?.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

test("council routes need the session token and a same-origin write", async () => {
  for (const headers of [{}, { "x-arena-token": "0".repeat(48) }]) {
    assert.equal((await call("POST", "/api/council/start", GOOD, headers)).status, 401);
    assert.equal((await call("GET", "/api/council/status/council-1-ab", undefined, headers)).status, 401);
  }
  assert.equal((await call("POST", "/api/council/start", GOOD, { "x-arena-token": token, origin: "http://evil.example" })).status, 403);
  assert.equal(spawned.length, 0);
});

test("bad input is rejected and nothing is spawned", async () => {
  const bad = [
    { whiteModel: "groq/x; rm -rf /" }, { whiteModel: "groq/$(whoami)" }, { blackModel: "groq/a|b" }, { blackModel: "groq/a b" },
    { whiteModel: "nobody/model" }, { whiteModel: "custom/llama3.1" }, { whiteModel: "groq" }, { whiteModel: "groq/--plies" },
    { whiteModel: "groq/" + "a".repeat(121) }, { whiteModel: ["groq/a"] }, { white: "human" }, { black: undefined },
    { plies: 0 }, { plies: 201 }, { plies: 1.5 }, { plies: "20" }, { speakers: 0 }, { speakers: 17 },
    { opening: "nope" }, { opening: undefined }, { whiteFramework: "made-up" }, { blackFramework: "../server" }, { whiteFramework: 3 }, { seed: "a b" }, { seed: "--dry-run" }, { seed: 5 }, { server: "http://evil.example" },
  ];
  for (const change of bad) assert.equal((await start({ ...GOOD, ...change })).status, 400, JSON.stringify(change));
  assert.equal((await start([GOOD])).status, 400);
  assert.equal(spawned.length, 0);
});

test("a start spawns the runner with an argument array, and status follows it to finished", async () => {
  const r = await start({ ...GOOD, seed: "s-1" });
  assert.equal(r.status, 200);
  const { runId } = await r.json();
  assert.match(runId, /^council-\d+-[0-9a-f]{8}$/);
  const { command, args, options, child } = spawned.at(-1);
  assert.equal(command, process.execPath);
  assert.deepEqual(args, ["--experimental-sqlite", "--no-warnings=ExperimentalWarning", path.resolve(__dirname, "..", "tools", "run-council.js"),
    "--white", "council", "--black", "model", "--white-model", GOOD.whiteModel, "--black-model", GOOD.blackModel,
    "--plies", "20", "--speakers", "6", "--opening", "start", "--white-framework", "none", "--black-framework", "none",
    "--seed", "s-1", "--server", base, "--run-id", runId]);
  assert.ok(!options.shell);
  assert.equal(options.env.GROQ_API_KEY, undefined);
  assert.equal(options.env.MISTRAL_API_KEY, undefined);
  assert.deepEqual(await status(runId), { state: "running", exitCode: null, lastLines: [] });

  for (let i = 1; i <= 25; i++) child.stdout.write(`line ${i}\n`);
  child.stderr.write(`error with ${PLAIN_KEY.slice(0, 9)}`);
  child.stderr.write(`${PLAIN_KEY.slice(9)} and ${KEY}\nAuthorization: Bearer abc.def\n`);
  child.stdout.write("last, no newline");
  await exit(child, 0);
  const done = await status(runId);
  assert.equal(done.state, "finished");
  assert.equal(done.exitCode, 0);
  assert.equal(done.lastLines.length, 20);
  assert.ok(done.lastLines.includes("error with [redacted] and [redacted]"), done.lastLines.join("\n"));
  assert.ok(done.lastLines.includes("Authorization: Bearer [redacted]"));
  assert.ok(done.lastLines.includes("last, no newline"));
  assert.ok(!done.lastLines.includes("line 1"));
});

test("two games at most; a non-zero exit is failed; unknown runId is 404", async () => {
  const ids = [];
  for (let i = 0; i < 2; i++) ids.push((await (await start(GOOD)).json()).runId);
  assert.equal((await start(GOOD)).status, 429);
  await exit(spawned.at(-2).child, 1);
  assert.deepEqual(await status(ids[0]), { state: "failed", exitCode: 1, lastLines: [] });
  assert.equal((await start(GOOD)).status, 200);
  assert.equal((await call("GET", "/api/council/status/council-unknown")).status, 404);
});

test("stop kills the runner of one game, frees its slot and keeps the state of an ended one", async () => {
  await exit(spawned.at(-1).child, 0);
  const { runId } = await (await start(GOOD)).json();
  const { child } = spawned.at(-1);
  assert.equal((await call("POST", `/api/council/stop/${runId}`, undefined, {})).status, 401);
  assert.equal((await call("POST", `/api/council/stop/${runId}`, undefined, { "x-arena-token": token, origin: "http://evil.example" })).status, 403);
  assert.ok(!child.killed);
  const stopped = await call("POST", `/api/council/stop/${runId}`);
  assert.equal(stopped.status, 200);
  assert.deepEqual(await stopped.json(), { state: "stopped" });
  assert.ok(child.killed);
  await exit(child, null); // the killed process closing does not turn it into "failed"
  assert.equal((await status(runId)).state, "stopped");
  assert.equal((await start(GOOD)).status, 200);
  assert.deepEqual(await (await call("POST", `/api/council/stop/${runId}`)).json(), { state: "stopped" });
  assert.equal((await call("POST", "/api/council/stop/council-unknown")).status, 404);
});

test("closing the server kills the games still running", async () => {
  const live = spawned.slice(-2).map(s => s.child);
  await app.close();
  app = null;
  assert.ok(live.every(c => c.killed));
  assert.ok(!spawned[0].child.killed, "a finished game is left alone");
});

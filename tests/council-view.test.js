"use strict";
// Run: node --experimental-sqlite --test tests/council-view.test.js
// Offline: the transcript exporter and the viewer's data functions, against a three-ply fixture.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { openDatabase } = require("../server/db");
const X = require("../tools/export-council");
const { createServer } = require("../server/server");
const { loadChess } = require("../tools/find-positions.js");

const events = require("./fixtures/council-events.json");
const page = fs.readFileSync(path.join(__dirname, "..", "docs", "council.html"), "utf8");
const script = id => page.match(new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`))[1];
const shared = fs.readFileSync(path.join(__dirname, "..", "js", "council-view.js"), "utf8");
const sandbox = {};
vm.runInNewContext(shared, sandbox);
const C = sandbox.CouncilModel;
const messages = events.filter(e => e.eventType === "council_message").map(e => e.rawPayload);
const plain = v => JSON.parse(JSON.stringify(v)); // values from the vm have another realm's prototypes

const of = type => events.filter(e => e.eventType === type).map(e => e.rawPayload);

test("fixture is a legal three-ply game covering every council round and event", () => {
  const Chess = loadChess(), game = new Chess();
  const plies = of("council_ply");
  assert.equal(plies.length, 3);
  for (const p of plies) {
    assert.equal(game.fen(), p.fenBefore);
    assert.equal(game.move({ from: p.move.uci.slice(0, 2), to: p.move.uci.slice(2, 4) }).san, p.move.san);
    assert.equal(game.fen(), p.fenAfter);
  }
  assert.deepEqual([...new Set(messages.map(m => m.round))].sort(), ["A", "B", "C", "D", "final"]);
  assert.deepEqual([...new Set(messages.map(m => m.side))].sort(), ["b", "w"]);
  assert.ok(plies.some(p => p.source === "fallback") && plies.some(p => p.objection));
  assert.equal(of("council_retire").length, 1);
  assert.ok(messages.some(m => m.rawReasoning) && messages.some(m => !m.rawReasoning));
  assert.ok(messages.some(m => m.parseStatus === "retried_ok"));
  assert.ok(messages.some(m => m.attemptId !== plies[m.ply - 1].attemptId), "an abandoned attempt");
});

test("viewer shows only the counted attempt unless asked, tags flags, and reads JSON or JSON lines", () => {
  const model = C.buildModel([...events].reverse());
  assert.deepEqual(plain(model.plies.map(p => [p.ply, p.side])), [[1, "w"], [2, "b"], [3, "w"]]);
  const ply = model.plies[2];
  assert.deepEqual(plain(ply.messages.map(m => m.round)), ["A", "A", "A", "B", "B", "B", "C", "D", "final"]);
  assert.ok(ply.abandoned.length && ply.messages.every(m => m.attemptId === ply.result.attemptId));
  assert.ok(ply.abandoned.every(m => m.attemptId !== ply.result.attemptId));
  assert.equal(C.filterMessages(ply, { abandoned: true }).length, ply.messages.length + ply.abandoned.length);
  assert.deepEqual(plain(model.plies.map(C.plyTags)), [[], ["king_overruled_better", "fallback"], ["objection_was_right", "objection", "capture", "abandoned"]]);
  const rows = C.verdictRows(ply.result);
  assert.equal(rows.find(r => r.chosen).cp, 68);
  assert.equal(rows.find(r => r.name.startsWith("King's order")).cp, 5);
  assert.equal(C.parseEvents(JSON.stringify({ events })).length, events.length);
  assert.equal(C.parseEvents(events.map(e => JSON.stringify(e)).join("\n")).length, events.length);
  assert.throws(() => C.parseEvents("{}"));
});

test("viewer shows the single-model baseline", () => {
  const Chess = loadChess();
  const m = { gameId: "g", attemptId: "a", order: 0, ply: 1, side: "b", round: "model", agentId: "B-model", piece: null, square: null, rank: null, title: null,
    personaName: "Black model", recipients: "council", parsed: { public: "e5" }, parseStatus: "ok" };
  const p = { gameId: "g", attemptId: "a", ply: 1, side: "b", controller: "model", source: "model", move: { uci: "e7e5", san: "e5" }, fenBefore: new Chess().fen(),
    fenAfter: new Chess().fen(), order: null, objection: null, proposals: [], flags: {} };
  const list = [{ eventType: "council_message", rawPayload: m }, { eventType: "council_ply", rawPayload: p }];
  const ply = C.buildModel(list).plies[0];
  assert.equal(ply.messages[0].round, "model");
  const md = X.toMarkdown(list, "g");
  assert.match(md, /Single-model move/);
  assert.match(md, /source: model/);
  assert.doesNotMatch(md, /null/);
});

test("viewer search and agent filter; hidden private notes are not searched", () => {
  const ply = C.buildModel(events).plies[0];
  const note = "have heard the council";
  assert.equal(C.filterMessages(ply, { query: note }).length, 0);
  assert.equal(C.filterMessages(ply, { query: note, internal: true }).length, 1);
  assert.ok(C.filterMessages(ply, { query: "CENTRAL SQUARES" }).length); // provider reasoning
  assert.ok(C.filterMessages(ply, { agent: "W-K-e1" }).every(m => m.agentId === "W-K-e1"));
  const cells = C.boardFromFen(of("council_ply")[0].fenAfter);
  assert.equal(cells.length, 64);
  assert.equal(cells[36], "P"); // e4
});

test("viewer has no HTML sinks and no external requests", () => {
  assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  assert.doesNotMatch(page, /(src|href)=["']https?:/);
  assert.doesNotMatch(shared, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  assert.match(page, /<script src="\.\.\/js\/council-view\.js"><\/script>/);
  assert.match(shared, /private note \(self-report\)/);
  assert.match(shared, /x-arena-token/);
  new vm.Script(script("view"));
});

test("export is complete and escapes model text in both formats", () => {
  const md = X.toMarkdown(events, "fix"), html = X.toHtml(events, "fix");
  for (const text of [md, html]) {
    assert.match(text, /private note \(self-report\)/);
    assert.match(text, /Provider reasoning/);
    assert.match(text, /No provider reasoning returned/);
    assert.match(text, /B-P-d7, pawn on d5\) was captured by W-P-e2/);
    assert.match(text, /Final call after objection/);
    assert.match(text, /Objection was right/);
    assert.match(text, /fallback reason/);
    assert.match(text, /Rejected first reply/);
    for (const m of messages) assert.ok(text.includes(m.systemSha256) && text.includes(m.personaName), m.agentId);
    assert.match(text, /abandoned attempts are omitted/);
    assert.doesNotMatch(text, /Abandoned attempt /);
  }
  const all = X.toMarkdown(events, "fix", { abandoned: true });
  assert.match(all, /Abandoned attempt /);
  assert.equal((all.match(/^#### /gm) || []).length, messages.length);
  // Outside code fences, markup from a model must be inert.
  assert.ok(md.includes("> Knight to c6, &lt;b&gt;steady&lt;/b&gt; development &amp; no \\*fuss\\*."));
  assert.doesNotMatch(md.replace(/^(`{3,})text\n[\s\S]*?\n\1$/gm, ""), /<img|<b>s/);
  assert.doesNotMatch(html, /<img|<b>steady/);
});

test("a backtick run in model text cannot close its code fence", () => {
  const e = { eventType: "council_message", rawPayload: Object.assign({}, messages[0], { rawReply: "```\n<img>" }) };
  assert.ok(X.toMarkdown([e], "r").includes("````text\n```\n<img>\n````"));
});

test("CLI reads the SQLite run store and writes md or html", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "council-"));
  try {
    const db = path.join(dir, "a.sqlite");
    const store = openDatabase(db);
    store.appendEvents("fix", events);
    store.close();
    const quiet = { out: () => {} };
    for (const [file, start] of [["t.md", "# Council transcript: fix"], ["t.html", "<!DOCTYPE html>"]]) {
      const out = path.join(dir, file);
      assert.equal(await X.main(["--run", "fix", "--db", db, "--out", out], quiet), events.length);
      assert.ok(fs.readFileSync(out, "utf8").startsWith(start));
    }
    await assert.rejects(X.main(["--run", "nope", "--db", db], quiet), /No council events/);
    await assert.rejects(X.main(["--run", "fix", "--db", db, "--format", "pdf"], quiet), /--format/);
    await assert.rejects(X.main(["--run", "fix", "--db", path.join(dir, "missing")], quiet), /No database file/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the local server serves the viewer and its events API", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "council-srv-"));
  // An empty env and a temporary database: no keys are read and nothing outside the folder is written.
  const app = createServer({ env: { ARENA_PORT: "0", ARENA_QUIET: "1", ARENA_DB_FILE: path.join(dir, "a.sqlite") } });
  try {
    const { port } = await app.listen(), base = "http://127.0.0.1:" + port;
    app.db.appendEvents("fix", events);
    const served = await fetch(base + "/docs/council.html?run=fix");
    assert.equal(served.status, 200);
    assert.match(served.headers.get("content-type"), /text\/html/);
    const { token } = await (await fetch(base + "/api/session")).json();
    const got = await (await fetch(base + "/api/runs/fix/events?after=0&limit=5000", { headers: { "x-arena-token": token } })).json();
    assert.equal(got.length, events.length);
  } finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// A fake server: events arrive in batches, the runner reports running until they are all out.
function fakeServer(batches, extra = {}) {
  const calls = [], timers = [], log = [];
  let seq = 0;
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === "/api/session") return reply(200, { token: "tok" });
    assert.equal(init.headers["x-arena-token"], "tok");
    if (extra[url.split("?")[0]]) return reply(...extra[url.split("?")[0]]);
    if (url.startsWith("/api/council/status/")) return reply(200, { state: batches.length ? "running" : "finished", lastLines: ["line"] });
    return reply(200, (batches.shift() || []).map(e => Object.assign({}, e, { _seq: ++seq })));
  };
  const later = (fn, ms) => timers.push({ fn, ms });
  const settle = () => new Promise(r => setImmediate(r));
  const run = async options => {
    const got = [];
    let done = false;
    const w = C.watch(Object.assign({ api: C.createApi(fetch), runId: "fix", live: true, later, onEvents: fresh => got.push(...fresh),
      onStatus: s => log.push(s), onError: e => log.push(e), onDone: () => { done = true; } }, options));
    await settle();
    for (let i = 0; i < 100 && timers.length; i++) { const t = timers.shift(); await t.fn(); await settle(); }
    return { got, done, w };
  };
  return { fetch, calls, timers, log, run };
}
const delays = server => { const seen = []; const push = server.timers.push.bind(server.timers); server.timers.push = t => { seen.push(t.ms); return push(t); }; return seen; };

test("live mode polls every 2 s from the last sequence number and stops at game_end", async () => {
  const server = fakeServer([events.slice(0, 5), [], events.slice(5, 20), events.slice(20)]);
  const ms = delays(server);
  const { got, done } = await server.run();
  assert.equal(got.length, events.length);
  assert.ok(done);
  assert.equal(server.timers.length, 0);
  assert.deepEqual([...new Set(ms)].sort(), [2000, 5000]);
  assert.deepEqual(server.calls.filter(c => c.url.includes("/events")).map(c => c.url.match(/after=(\d+)/)[1]), ["0", "5", "5", "20"]);
  assert.equal(server.log.at(-1).state, "finished");
});

test("live mode stops after a failed runner, and a missing status route is explained", async () => {
  const dead = fakeServer([events.slice(0, 5)], { "/api/council/status/fix": [200, { state: "failed", lastLines: ["boom"] }] });
  assert.ok((await dead.run()).done);
  const old = fakeServer([events], { "/api/council/status/fix": [404, { error: { message: "No such API route" } }] });
  await old.run();
  assert.match(old.log.find(s => s.note).note, /restarted|Restart the server/);
});

test("the match section offers council play instead of a separate council page", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.doesNotMatch(app, /councilArena|<iframe/);
  assert.match(app, /<option value="council">Council \(every piece an agent\)<\/option>/);
  assert.match(app, /Each piece is its own agent with a persona and rank; the King decides\./);
  for (const id of ["councilCard", "councilPly", "councilThread", "councilTranscript"]) assert.ok(app.includes(`id="${id}"`), id);
  assert.ok(app.indexOf('id="councilCard"') < app.indexOf('<div id="log">'), "the card is above the event log");
  assert.ok(app.includes('<div class="card" id="councilCard">'), "the card is always visible, not hidden");
  assert.ok(!app.includes('id="councilNotes"'), "private notes have no hide toggle");
  assert.match(app, /<script src="js\/council-view\.js"><\/script>\s*<script src="js\/council-match\.js"><\/script>/);
  const match = fs.readFileSync(path.join(__dirname, "..", "js", "council-match.js"), "utf8");
  assert.doesNotMatch(match, /playTurn|callModel|loop\(\)/, "a council game never runs the app's own move loop");
});

test("start posts the form with the session token and explains a 404", async () => {
  const config = { white: "council", black: "model", whiteModel: "a/b", blackModel: "c/d", plies: 20, speakers: 6, opening: "start" };
  const server = fakeServer([], { "/api/council/start": [200, { runId: "r1" }] });
  assert.equal((await C.startGame(C.createApi(server.fetch), config)).runId, "r1");
  const post = server.calls.at(-1);
  assert.equal(post.init.method, "POST");
  assert.deepEqual(JSON.parse(post.init.body), config);
  const old = fakeServer([], { "/api/council/start": [404, { error: { message: "No such API route" } }] });
  await assert.rejects(C.startGame(C.createApi(old.fetch), config), /Restart the server on the latest code/);
});

test("an unfinished ply counts its latest attempt and names the step in progress", () => {
  const ply3 = events.filter(e => e.eventType !== "council_ply" || e.rawPayload.ply < 3).filter(e => e.eventType !== "council_retire" && e.eventType !== "game_end");
  const p = C.buildModel(ply3).plies[2];
  assert.equal(p.messages.at(-1).round, "final");
  assert.ok(p.abandoned.length);
  assert.equal(C.nextStep([]), "Round A - proposals");
  assert.equal(C.nextStep(p.messages), "Engine verdict");
  assert.equal(C.nextStep(p.messages.slice(0, -1)), "Final call after objection");
  assert.equal(C.isOver(events), true);
  assert.equal(C.isOver([...events, { eventType: "game_start" }]), false);
});

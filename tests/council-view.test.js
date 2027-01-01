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
const sandbox = {};
vm.runInNewContext(script("model"), sandbox);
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
  assert.match(page, /private note \(self-report\)/);
  assert.match(page, /x-arena-token/);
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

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
const { loadChess } = require("../tools/find-positions.js");

const events = require("./fixtures/council-events.json");
const page = fs.readFileSync(path.join(__dirname, "..", "council.html"), "utf8");
const script = id => page.match(new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`))[1];
const sandbox = {};
vm.runInNewContext(script("model"), sandbox);
const C = sandbox.CouncilModel;
const messages = events.filter(e => e.eventType === "council_message").map(e => e.rawPayload);
const plain = v => JSON.parse(JSON.stringify(v)); // values from the vm have another realm's prototypes

test("fixture is a legal game covering every round and event", () => {
  const Chess = loadChess(), game = new Chess();
  const plies = events.filter(e => e.eventType === "council_ply").map(e => e.rawPayload);
  assert.equal(plies.length, 3);
  for (const p of plies) {
    assert.equal(game.fen(), p.fenBefore);
    assert.equal(game.move({ from: p.moveUci.slice(0, 2), to: p.moveUci.slice(2, 4) }).san, p.moveSan);
    assert.equal(game.fen(), p.fenAfter);
  }
  assert.deepEqual([...new Set(messages.map(m => m.round))].sort(), ["A", "B", "C", "D", "D-final"]);
  assert.deepEqual([...new Set(messages.map(m => m.side))].sort(), ["b", "w"]);
  assert.ok(plies.some(p => p.source === "fallback") && plies.some(p => p.objection));
  assert.ok(events.some(e => e.eventType === "council_retire"));
  assert.ok(messages.some(m => m.rawReasoning) && messages.some(m => !m.rawReasoning));
});

test("viewer groups plies and rounds, tags flags, and reads JSON or JSON lines", () => {
  const model = C.buildModel([...events].reverse());
  assert.deepEqual(plain(model.plies.map(p => p.ply)), [1, 2, 3]);
  const rounds = C.buildModel(events).plies[2].messages.map(m => m.round);
  assert.deepEqual(plain(rounds), ["A", "A", "B", "B", "C", "D", "D-final"]);
  assert.deepEqual(plain(model.plies.map(C.plyTags)), [[], ["fallback"], ["objectionWasRight", "objection", "capture"]]);
  assert.equal(C.parseEvents(JSON.stringify({ events })).length, events.length);
  assert.equal(C.parseEvents(events.map(e => JSON.stringify(e)).join("\n")).length, events.length);
  assert.throws(() => C.parseEvents("{}"));
});

test("viewer search and agent filter; hidden private notes are not searched", () => {
  const ply = C.buildModel(events).plies[0];
  const note = "glory of opening";
  assert.equal(C.filterMessages(ply, { query: note }).length, 0);
  assert.equal(C.filterMessages(ply, { query: note, internal: true }).length, 1);
  assert.equal(C.filterMessages(ply, { query: "CONTROLS D5" }).length, 1); // provider reasoning
  assert.ok(C.filterMessages(ply, { agent: "W-K-e1" }).every(m => m.agentId === "W-K-e1"));
  const cells = C.boardFromFen(events.find(e => e.eventType === "council_ply").rawPayload.fenAfter);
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
    assert.match(text, /B-P-d7 was captured by W-P-e2/);
    assert.match(text, /Final call after objection/);
    assert.match(text, /Objection was right/);
    assert.match(text, /fallback reason/);
    assert.match(text, /Rejected first reply/);
    for (const m of messages) assert.ok(text.includes(m.systemSha256) && text.includes(m.personaName), m.agentId);
  }
  // Outside code fences, markup from a model must be inert.
  assert.ok(md.includes("> Knight to c6, &lt;b&gt;steady&lt;/b&gt; development &amp; no \\*fuss\\*."));
  assert.doesNotMatch(md.replace(/^(`{3,})text\n[\s\S]*?\n\1$/gm, ""), /<img|<b>/);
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

"use strict";
// Gate 6: dataset schemas, read-only export and grouped splits, on temporary fixtures only.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../server/db.js");
const { run } = require("../social/pipeline.js");
const X = require("../tools/export-dataset.js");
const S = require("../tools/split-dataset.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gate6-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function fixtures() {
  const dbFile = path.join(tmp, "tiny.sqlite"), db = openDatabase(dbFile), at = "2026-01-01T00:00:00.000Z";
  const ev = (eventId, eventType, rawPayload, extra = {}) => ({ eventId, eventType, timestamp: at, agentId: "W-K-e1", environment: "chess_council", executionMode: "model", rawPayload, provenance: { source: "council-runner" }, ...extra });
  for (let i = 1; i <= 6; i++) {
    const id = `run-${i}`;
    db.saveRun({ id, kind: "council", status: "finished" });
    db.appendEvents(id, [
      ev("council:msg:1", "council_message", { gameId: id, ply: 1, round: "A", agentId: "W-K-e1", parsed: { public: `I will protect our king, game ${i}.`, internal: "I fear this is risky", move: "e2e4" } }),
      ev("council:ply:1", "council_ply", { gameId: id, ply: 1, move: "e4", source: "council" }),
      ev("human:2", "human_move", { gameId: id, ply: 2, uci: "e7e5", comment: "my reply, \"quoted\"", name: "Sample Person" }),
    ]);
  }
  db.appendEvents("tour", [ev("t:1", "tournament_game_completed", { councilRunId: "run-1", result: "1-0" })]);
  db.appendEvents("run-2", [ev("code:1", "comment_coded", { sourceEventId: "council:msg:1", fields: { "Communication.message_tone": "warm" } },
    { provenance: { source: "evaluator", evaluatorId: "typesafe-jev", evaluatorVersion: "1" } })]);
  db.recordModelCall({ id: "c1", runId: "run-1", provider: "mock-free", modelId: "m1", promptHash: "x", status: "ok" });
  db.close();
  const log = run({ game: "pd", mode: "MOCK", seed: "g6", trials: 2, rounds: 2, invalidRate: 0.5, out: path.join(tmp, "social"), clock: () => new Date(at) }).file;
  const labels = path.join(tmp, "labels.json");
  fs.writeFileSync(labels, JSON.stringify({ version: "label-export-v1", codebookVersion: "cb", labels: { "tiny.sqlite:run-1:council:msg:1": { intent: "propose" }, "tiny.sqlite:gone:e": { intent: "other" } } }));
  return { dbFile, log, labels };
}
const fx = fixtures();
const read = (dir, name) => fs.readFileSync(path.join(dir, name + ".jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
const exportTo = name => X.exportDataset([fx.dbFile, fx.log], { out: path.join(tmp, name), labels: [fx.labels], ruleCoder: true });

test("export leaves the sources unchanged, is byte-identical on repeat, and checksums match", () => {
  const before = [fx.dbFile, fx.log].map(f => X.sha256(fs.readFileSync(f)));
  const a = exportTo("a"), b = exportTo("b");
  assert.deepStrictEqual([fx.dbFile, fx.log].map(f => X.sha256(fs.readFileSync(f))), before);
  assert.deepStrictEqual(a.manifest, b.manifest);
  for (const f of a.manifest.files) {
    assert.strictEqual(X.sha256(fs.readFileSync(path.join(a.dir, f.file))), f.sha256);
    assert.strictEqual(X.sha256(fs.readFileSync(path.join(b.dir, f.file))), f.sha256);
  }
  assert.strictEqual(a.manifest.exporter_version, X.EXPORTER_VERSION);
  assert.strictEqual(a.manifest.sources.find(s => s.kind === "sqlite").sha256, before[0]);
});

test("every record is valid and human, machine and synthetic stay apart", () => {
  const { dir, manifest } = exportTo("c");
  for (const [name, type] of [["runs", "run"], ["events", "event"], ["messages", "message"], ["labels-human", "label"], ["labels-machine", "label"]])
    for (const r of read(dir, name)) assert.deepStrictEqual(X.validate(r, type), []);
  const runs = read(dir, "runs"), events = read(dir, "events");
  assert.strictEqual(runs.length, 8);
  const social = runs.find(r => r.source_kind === "social-jsonl");
  assert.strictEqual(social.label_origin, "synthetic");
  assert.ok(events.filter(e => e.run_uid === social.run_uid).every(e => e.label_origin === "synthetic"));
  assert.ok(events.filter(e => e.event_type === "human_move").every(e => e.label_origin === "human" && !e.payload_json.includes("Sample Person")));
  assert.ok(events.filter(e => e.event_type === "council_ply").every(e => e.label_origin === "machine" && e.action === "e4"));
  assert.ok(events.some(e => e.event_type === "action_observed" && e.valid === false && e.action === null));
  assert.deepStrictEqual(runs.find(r => r.run_id === "run-1").models, ["mock-free/m1"]);
  assert.deepStrictEqual(runs.find(r => r.run_id === "tour").linked_run_ids, ["run-1"]);
  const human = read(dir, "labels-human"), machine = read(dir, "labels-machine");
  assert.ok(human.every(l => l.label_origin === "human" && l.coder_id === "hand-label"));
  assert.ok(machine.every(l => l.label_origin === "machine"));
  assert.ok(machine.some(l => l.coder_id === "local-rules-council-coder" && l.derived_at_export));
  assert.ok(machine.some(l => l.coder_id === "typesafe-jev" && !l.derived_at_export && l.value === "warm"));
  assert.strictEqual(manifest.counts.unmatched_hand_labels, 1);
  assert.strictEqual(human.find(l => l.event_uid).content_origin, "machine");
});

test("validator rejects an unknown origin, a missing field and an extra one", () => {
  const [run1] = read(exportTo("d").dir, "runs");
  assert.ok(X.validate({ ...run1, label_origin: "mixed" }, "run").length);
  const { run_id, ...rest } = run1;
  assert.ok(X.validate(rest, "run").length);
  assert.ok(X.validate({ ...run1, extra: 1 }, "run").length);
  assert.strictEqual(X.originOf({ executionMode: "local", rawPayload: {} }).label_origin, "synthetic");
});

test("page chess: a mock side is synthetic and a human side's moves are human", () => {
  const file = path.join(tmp, "page.sqlite"), db = openDatabase(file);
  const ev = (eventId, eventType, agentId, rawPayload = {}) => ({ eventId, eventType, agentId, environment: "chess", executionMode: "interactive", timestamp: "2026-01-01T00:00:00Z", rawPayload });
  db.appendEvents("page", [ev("1", "agent_assigned", "w", { provider: "mock" }), ev("2", "move_accepted", "w", { san: "e4" }),
    ev("3", "ply_recorded", "b", { provider: "human", comment: "mine" }), ev("4", "move_accepted", "b", { san: "e5" }),
    ev("5", "game_started", null), ev("6", "move_accepted", "b", { san: "d5" })]);
  db.close();
  const { records } = X.collect([file]);
  assert.deepStrictEqual(records.event.map(e => e.label_origin), ["synthetic", "synthetic", "human", "human", "machine", "machine"]);
  assert.deepStrictEqual(records.message.map(m => [m.text, m.label_origin]), [["mine", "human"]]);
});

test("sources that disagree on a run are refused", () => {
  const other = path.join(tmp, "other.sqlite"), db = openDatabase(other);
  db.appendEvents("run-1", [{ eventId: "council:ply:1", eventType: "council_ply", timestamp: "2026-01-02T00:00:00Z", rawPayload: { move: "d4" } }]);
  db.close();
  assert.throws(() => X.collect([fx.dbFile, other]), /disagree/);
});

test("splits are reproducible, cover every run once and keep linked runs together", () => {
  const { dir } = exportTo("e"), ratios = { train: 0.5, val: 0.25, test: 0.25 };
  const a = S.splitDataset(dir, { seed: "7", ratios, out: path.join(tmp, "s1") }), b = S.splitDataset(dir, { seed: "7", ratios, out: path.join(tmp, "s2") });
  assert.deepStrictEqual(a.manifest, b.manifest);
  const all = Object.values(a.manifest.splits).flatMap(s => s.runs);
  assert.strictEqual(new Set(all).size, all.length);
  assert.strictEqual(all.length, 8);
  const runs = read(dir, "runs"), of = id => Object.keys(ratios).find(n => a.manifest.splits[n].runs.includes(runs.find(r => r.run_id === id).run_uid));
  for (let seed = 0; seed < 20; seed++) {
    const m = S.splitDataset(dir, { seed, ratios, out: path.join(tmp, "s3") }).manifest;
    const where = id => Object.keys(ratios).find(n => m.splits[n].runs.includes(runs.find(r => r.run_id === id).run_uid));
    assert.strictEqual(where("tour"), where("run-1"));
  }
  assert.ok(of("tour"));
  for (const name of Object.keys(ratios)) for (const file of ["events", "messages", "labels-machine"])
    for (const r of read(path.join(a.dir, name), file)) assert.ok(a.manifest.splits[name].runs.includes(r.run_uid));
  assert.strictEqual(a.manifest.unassigned_labels, 1);
  fs.appendFileSync(path.join(dir, "events.jsonl"), "{}\n");
  assert.throws(() => S.splitDataset(dir, { out: path.join(tmp, "s4") }), /does not match/);
});

test("the data dictionary lists every schema field", () => {
  const d = X.dataDictionary();
  for (const s of Object.values(X.SCHEMAS)) for (const name of Object.keys(s.properties)) assert.ok(d.includes(`| ${name} |`), name);
});

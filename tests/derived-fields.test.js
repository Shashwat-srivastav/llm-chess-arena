"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { derive, deriveSocial } = require("../js/derived-fields.js");
const { observations, socialObservations } = require("../tools/pilot-evidence.js");
const pipeline = require("../social/pipeline.js");

const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const F1 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", F2 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const F3 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const env = (id, eventType, sec, rawPayload) => ({ eventId: id, eventType, sessionId: "council-a", timestamp: `2027-01-01T00:00:${String(sec).padStart(2, "0")}Z`, rawPayload: { gameId: "g", ...rawPayload } });
const message = (id, sec, ply, side, over = {}) => env(id, "council_message", sec, { ply, side, round: "model", attemptId: "a", agentId: side + "-model",
  parsed: { public: "I will protect the king.", internal: "fine", move: "e2e4" }, parseStatus: "ok", rawReply: "{}", system: "S", systemSha256: sha("S"),
  user: "U", userSha256: sha("U"), requestedModel: "x", modelReported: "x", ...over });
const ply = (id, sec, n, side, fenBefore, fenAfter, uci, san, over = {}) =>
  env(id, "council_ply", sec, { ply: n, side, attemptId: "a", controller: "model", source: "model", fenBefore, fenAfter, move: { uci, san }, fallback: false, ...over });
const game = () => [
  env("start", "game_start", 0, { seed: "s1", protocolVersion: "council-v1", white: "model", black: "model", whiteModel: "p/x", blackModel: "p/x", startFen: F1 }),
  message("m1", 2, 1, "w"), ply("p1", 5, 1, "w", F1, F2, "e2e4", "e4"),
  message("m2", 7, 2, "b"), ply("p2", 9, 2, "b", F2, F3, "e7e5", "e5"),
  env("end", "game_end", 10, { result: "*", reason: "ply_limit", plies: 2 }),
];
const of = (rows, field) => rows.filter(r => r.key.endsWith("." + field));
const one = (rows, field) => { const found = of(rows, field); assert.equal(found.length, 1, field); return found[0].value; };

test("a clean game: every check reports nothing wrong, and every row is derived with a rule", () => {
  const rows = derive(game(), { runSeed: "s1" });
  assert.ok(rows.every(r => r.origin === "derived" && r.rule && r.event_id));
  assert.equal(one(rows, "duplicate_event").count, 0);
  assert.equal(one(rows, "missing_field").count, 0);
  assert.equal(one(rows, "corrupted_field").count, 0);
  assert.equal(one(rows, "missing_events").count, 0);
  assert.equal(one(rows, "timestamp_consistency").consistent, true);
  assert.equal(one(rows, "stuck_state").stuck, false);
  assert.equal(one(rows, "seed_mismatch").mismatch, false);
  assert.ok(of(rows, "prompt_mismatch").every(r => !r.value.mismatch));
  assert.ok(of(rows, "model_version_mismatch").every(r => !r.value.mismatch));
  assert.deepEqual(of(rows, "execution_time").map(r => r.value), [5000, 4000]);
  assert.deepEqual(of(rows, "action_parameters")[0].value, { from: "e2", to: "e4", promotion: null, capture: false, castle: null });
  for (const field of ["evaluator_disagreement", "inter_rater_agreement", "partner_assignment", "reciprocity"]) assert.equal(of(rows, field).length, 0, field);
});

test("faults are found", () => {
  const events = game();
  events[1] = message("m1", 2, 1, "w", { userSha256: sha("other"), modelReported: "y", parseStatus: "malformed" });
  events[2] = ply("p1", 5, 1, "w", F1, F2, "e2e4", "e4", { fallback: true, source: "fallback" });
  events[4] = ply("p2", 1, 2, "b", F1, "bad fen", "e7e5", "e5");
  events.splice(5, 1);
  events.push(events[3], message("m3", 11, 4, "b", { modelReported: null }), ply("p4", 12, 4, "b", F2, F3, "e7e5", "e5", { attemptId: "z" }));
  const rows = derive(events, { runSeed: "s2", calls: [{ id: "c1", status: "provider_error", http_status: 429 }] });
  assert.equal(one(rows, "duplicate_event").count, 1);
  assert.equal(one(rows, "timestamp_consistency").consistent, false);
  assert.deepEqual(one(rows, "missing_events").missing.map(m => m.type + (m.ply || "")), ["council_ply3", "council_message4", "game_end"]);
  assert.deepEqual(one(rows, "missing_field").missing, [{ event_id: "m3", fields: ["modelReported"] }]);
  assert.ok(one(rows, "corrupted_field").corrupted.some(c => c.event_id === "p2" && c.fields.includes("fenAfter")));
  assert.deepEqual(one(rows, "exclusions"), { replies_excluded: ["m1"], plies_excluded_from_move_quality: [1] });
  assert.equal(one(rows, "failures").failed_model_calls[0].http_status, 429);
  assert.equal(one(rows, "seed_mismatch").mismatch, true);
  assert.deepEqual(of(rows, "prompt_mismatch")[0].value.differ, ["user"]);
  assert.equal(of(rows, "model_version_mismatch")[0].value.mismatch, true);
  assert.equal(of(rows, "execution_time").filter(r => r.event_id === "p4").length, 0, "no time across attempts");
});

test("repeated positions are a stuck state; no seed source means no seed check", () => {
  const events = game().slice(0, 1);
  const start = events[0].rawPayload.startFen;
  for (let i = 1; i <= 4; i++) events.push(ply("q" + i, i, i, i % 2 ? "w" : "b", start, start, "g1f3", "Nf3"));
  const rows = derive(events);
  assert.equal(one(rows, "stuck_state").stuck, true);
  assert.equal(of(rows, "seed_mismatch").length, 0);
});

test("coder comparisons need TypeSafe answers or hand labels", () => {
  const typesafe = new Map([["m1", { answers: { intent: { type: "choice", choice: "object" }, promise: { type: "noul", noul: 0.9 } } }]]);
  const labels = { "t.sqlite:g:m1": { intent: "propose", promise: "yes" }, "t.sqlite:g:m2": { intent: "command", promise: "yes" }, "t.sqlite:other:m1": { intent: "object" } };
  const rows = derive(game(), { runId: "g", typesafe, labels });
  const d = one(rows, "evaluator_disagreement");
  assert.equal(d.compared, 2); assert.deepEqual(d.disagreements, [{ field: "intent", local: "propose", typesafe: "object" }]);
  const k = one(rows, "inter_rater_agreement");
  assert.equal(k.messages, 2); assert.equal(k.fields.intent.n, 2); assert.equal(k.fields.intent.agreement, 0.5);
  assert.equal(of(derive(game(), { runId: "g", labels: {} }), "inter_rater_agreement").length, 0);
});

test("social logs give partner, history and reciprocity fields; pipeline observations carry origin derived", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "derived-"));
  const run = pipeline.run({ game: "pd", trials: 1, rounds: 3, policy: "reciprocal", agents: { b: { policy: "self_interested" } }, out: dir });
  const rows = socialObservations([run.file]);
  assert.ok(rows.every(r => r.label_origin === "derived"));
  assert.equal(one(rows, "partner_assignment").w.partner, "b");
  assert.equal(one(rows, "partner_variation").varied, false);
  assert.equal(one(rows, "missing_events").count, 0);
  assert.deepEqual(of(rows, "reciprocity").filter((r, i) => i % 2 === 0).map(r => r.value.matched_partner_previous), [true, true], "w copies b after round 1");
  assert.equal(of(rows, "relationship_history").at(-1).value.prior_rounds, 2);
  const records = fs.readFileSync(run.file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
  assert.equal(one(deriveSocial([...records, records[2]]), "duplicate_event").count, 1);

  const db = new DatabaseSync(path.join(dir, "t.sqlite"));
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, run_id TEXT, event_type TEXT, data TEXT)");
  for (const e of game()) db.prepare("INSERT INTO events (run_id, event_type, data) VALUES (?,?,?)").run("g", e.eventType, JSON.stringify(e));
  const obs = observations(db, ["g"], null, { socialLogs: [run.file] });
  assert.ok(obs.some(o => o.label_origin === "derived" && o.key === "Action.execution_time" && o.ply === 1));
  assert.ok(obs.some(o => o.key === "Experiment.partner_assignment"));
  db.close(); fs.rmSync(dir, { recursive: true, force: true });
});

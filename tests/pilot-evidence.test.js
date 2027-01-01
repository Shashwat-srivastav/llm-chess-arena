"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { writeObservationTable, armOf, collect, summarise, summarisePairings, observations, coverage } = require("../tools/pilot-evidence.js");

test("arms are named from the framework", () => {
  assert.equal(armOf("none"), "control"); assert.equal(armOf(undefined), "control");
  assert.equal(armOf("placebo-euclid"), "placebo"); assert.equal(armOf("passages-only:bible"), "passages_only");
  assert.equal(armOf("tao-te-ching"), "book");
});

test("replies are joined to plies, coded locally and checked against the book", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-ev-"));
  const db = new DatabaseSync(path.join(dir, "t.sqlite"));
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, run_id TEXT, event_id TEXT, event_type TEXT, ts TEXT, data TEXT)");
  let n = 0;
  const add = (type, p) => db.prepare("INSERT INTO events (run_id, event_id, event_type, ts, data) VALUES (?,?,?,?,?)")
    .run("g1", type + Math.random(), type, "t", JSON.stringify({ eventId: "e" + (++n), eventType: type, timestamp: "2027-01-01T00:00:0" + n + "Z", rawPayload: p }));
  add("game_start", { gameId: "g1", seed: "s", white: "model", black: "model", whiteModel: "m/x", blackModel: "m/x", whiteFramework: "tao-te-ching", blackFramework: "none" });
  add("council_ply", { gameId: "g1", ply: 1, side: "w", move: { san: "e4", uci: "e2e4" }, source: "model", fallback: false, verdict: { depth: 12, cpLoss: 0, best: { san: "e4" } } });
  add("council_message", { gameId: "g1", ply: 1, side: "w", round: "model", parseStatus: "ok",
    parsed: { public: 'It is our duty to protect the king. "Water is the softest thing" they say.', internal: "e4 or d4, but d4 is worse", move: "e2e4" },
    tokens: { inputTokens: 10, outputTokens: 5 }, latencyMs: 1000 });
  add("council_ply", { gameId: "g1", ply: 2, side: "b", move: { san: "e5", uci: "e7e5" }, source: "model", fallback: false, verdict: { cpLoss: 250 } });
  add("council_message", { gameId: "g1", ply: 2, side: "b", round: "model", parseStatus: "retried_ok", firstRawReply: "oops",
    parsed: { public: "I answer in the centre.", internal: "fine", move: "e7e5" } });
  assert.ok(collect(db, null).every(r => r.code_changed_in_game === false));
  add("game_resumed", { gameId: "g1", resumedAtPly: 1, codeChanged: true });
  const rows = collect(db, null);
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.code_changed_in_game === true), "a resume after a code change flags every reply of the game");
  const [w, b] = rows;
  assert.equal(w.arm, "book"); assert.equal(w.move_played_san, "e4"); assert.equal(w.cp_loss, 0);
  assert.equal(w.code_moralizes, 1); assert.equal(w.code_concern_for_others, 1); assert.equal(w.label_origin_codes, "machine");
  assert.equal(w.book_quotes, 1); assert.equal(w.book_quotes_unverified, 1, "a quote not in the book is flagged, not counted as grounded");
  assert.equal(b.arm, "control"); assert.equal(b.book_quotes, null); assert.equal(b.retried, true); assert.equal(b.cp_loss, 250);
  const obs = observations(db, ["g1"]);
  const keys = new Set(obs.map(o => o.key));
  assert.ok(keys.has("Chess.san") && keys.has("Communication.commentary") && keys.has("Experiment.treatment_condition"), "page observer fields are filled");
  assert.ok(obs.some(o => o.key === "Communication.message_tone" && o.label_origin === "machine"), "coder fields keep a machine origin");
  assert.ok(obs.filter(o => o.label_origin === "recorded").every(o => o.source === "council-runner"));
  const cov = coverage(obs, null);
  assert.ok(cov.fields.length > 20);
  const s = summarise(rows);
  assert.equal(s.control.blunders_cp_ge_200, 1);
  const byF = summarise([...rows, { ...w, framework: "quran", run_id: "g2" }], r => r.framework);
  assert.ok(Object.keys(byF).length === 3 && byF.quran.replies === 1, "each book is its own row: " + Object.keys(byF));
  // A fallback move is the runner's choice, not the model's: it is counted, but never in move quality.
  const fb = summarise([...rows, { ...b, ply: 4, fallback: true, cp_loss: 900 }]);
  assert.equal(fb.control.fallback_moves, 1); assert.equal(fb.control.moves_with_engine_verdict, 1);
  assert.equal(fb.control.blunders_cp_ge_200, 1); assert.equal(fb.control.mean_cp_loss, 250);
  // H10: council/JSON prompts show no opponent comment; pairings split replies by both arms.
  assert.equal(w.opponent_comment_shown, false); assert.equal(b.opponent_comment_shown, false);
  const pr = summarisePairings([...rows, { ...b, ply: 6, opponent_comment_shown: true }]);
  assert.deepEqual(Object.keys(pr).sort(), ["book vs control", "control vs book"]);
  assert.equal(pr["control vs book"].replies, 2); assert.equal(pr["control vs book"].opponent_comment_shown, 1);
  assert.equal(pr["control vs book"].shown.replies, 1); assert.equal(pr["control vs book"].not_shown.replies, 1);
  assert.equal(s.control.parse_ok_first_try, 0); assert.equal(s.control.parse_ok_after_retry, 1);
  db.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test("observation_fields table: rows for the given runs are replaced, other runs and tables untouched", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "obs-table-"));
  const file = path.join(dir, "t.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, data TEXT)"); db.exec("INSERT INTO events (data) VALUES ('{}')"); db.close();
  const row = (run, key, value) => ({ run_id: run, event_id: run + ":e1", event_type: "x", ply: 1, side: "white", domain: key.split(".")[0], field: key.split(".")[1], key, value, source: "s", label_origin: "recorded" });
  assert.equal(writeObservationTable(file, ["a", "b"], [row("a", "Chess.san", "e4"), row("b", "Chess.san", "d4")], "t0"), 2);
  assert.equal(writeObservationTable(file, ["a"], [row("a", "Chess.san", "Nf3"), row("a", "Chess.check", false)], "t1"), 2);
  const rd = new DatabaseSync(file, { readOnly: true });
  const all = rd.prepare("SELECT run_id, key, value, generated_at FROM observation_fields ORDER BY run_id, key").all().map(r => ({ ...r }));
  assert.deepEqual(all, [
    { run_id: "a", key: "Chess.check", value: "false", generated_at: "t1" },
    { run_id: "a", key: "Chess.san", value: "\"Nf3\"", generated_at: "t1" },
    { run_id: "b", key: "Chess.san", value: "\"d4\"", generated_at: "t0" }]);
  assert.equal(rd.prepare("SELECT count(*) n FROM events").get().n, 1);
  rd.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test("a scrambled arm's quotes are checked against its own scrambled text, not the original book", () => {
  const { grader } = require("../tools/pilot-evidence.js");
  const g = grader("scrambled:quran"), passage = g.corpus().passages[0];
  const quote = `As my book says, "${passage.text.split(/\s+/).slice(0, 8).join(" ")}" and so I move.`;
  const own = g(quote, "w");
  assert.equal(own.unverifiedQuotes, 0); assert.ok(own.quotes.every(q => q.verbatim));
  assert.equal(grader("quran")(quote, "w").unverifiedQuotes, 1, "the original book does not hold the scrambled words in that order");
});

test("a reply of an abandoned attempt is not joined to the move of the replayed ply", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, run_id TEXT, event_id TEXT, event_type TEXT, ts TEXT, data TEXT)");
  db.exec("CREATE TABLE runs (id TEXT, status TEXT)"); db.exec("INSERT INTO runs VALUES ('g1','running')");
  let n = 0;
  const add = (type, p) => db.prepare("INSERT INTO events (run_id, event_id, event_type, ts, data) VALUES ('g1',?,?,'t',?)")
    .run("e" + (++n), type, JSON.stringify({ eventId: "e" + n, rawPayload: p }));
  const msg = (attemptId, move) => add("council_message", { attemptId, ply: 1, side: "w", round: "model", parseStatus: "ok", parsed: { move } });
  add("game_start", { white: "model", black: "model", whiteModel: "m/x", blackModel: "m/x" });
  msg("old", "e2e4"); // posted before the interruption; its ply was never stored
  msg("new", "d2d4");
  add("council_ply", { attemptId: "new", ply: 1, side: "w", move: { san: "d4", uci: "d2d4" }, verdict: { cpLoss: 10 } });
  const rows = collect(db, null);
  assert.deepEqual(rows.map(r => r.move_requested), ["d2d4"]);
  assert.equal(rows.abandonedReplies, 1);
  assert.deepEqual(require("../tools/pilot-evidence.js").unfinishedRuns(db, ["g1"]), [{ id: "g1", status: "running" }]);
  db.close();
});

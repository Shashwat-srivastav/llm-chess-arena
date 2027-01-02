"use strict";
// Run: node --experimental-sqlite --test tests/browser-mode.test.js
// tools/run-council.js --model-prompt browser: the browser game's own turn in the runner. Fake model, fake engine,
// in-memory run store; no network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openDatabase } = require("../server/db");
const C = require("../hierarchy/council.js");
const B = require("../tools/browser-chess.js");
const { loadChess } = require("../tools/find-positions.js");
const { main } = require("../tools/run-council.js");

const Chess = loadChess();

function fakeClient(db, model) {
  const client = { calls: [], db };
  client.request = async (method, route) => { const r = db.getRun(decodeURIComponent(route.split("/")[3])); return r ? { ok: true, body: r } : { ok: false, status: 404 }; };
  client.must = async (method, route, body) => {
    const [, , , id] = route.split("?")[0].split("/");
    if (method === "PUT") return db.saveRun({ ...body, id });
    if (method === "POST") return { added: db.appendEvents(id, body.events) };
    return db.listEvents(id, Number(new URLSearchParams(route.split("?")[1]).get("after")), 5000);
  };
  client.model = async payload => { client.calls.push(payload); return { text: model(payload, client.calls.length), callId: "c" + client.calls.length, modelId: "fake", latencyMs: 1,
    usage: { inputTokens: 10, outputTokens: 5 }, finishReason: "stop", promptHash: "h" }; };
  return client;
}
const engine = { version: "fake", analyse: async (fen, depth, k, moves) => (moves || [new Chess(fen).moves({ verbose: true })[0]].map(C.uciOf)).slice(0, k)
  .map((u, i) => ({ uci: u, cp: -i, mate: null })) };
const deps = client => ({ client, engine, log: () => {} });
const argv = (...extra) => ["--white", "model", "--black", "model", "--white-model", "inferway/m", "--black-model", "inferway/m", "--run-id", "b1",
  "--model-prompt", "browser", ...extra];
const all = db => db.listEvents("b1", 0, 5000);
const of = (db, type) => all(db).filter(e => e.eventType === type);
const legalOf = user => user.match(/Legal moves: (.*)/)[1].split(", ");
const opponentSaid = user => (user.match(/YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE[^:]*: "([^"]*)"/) || [])[1] || null;
// Comments on the opponent's move, quoting back what the opponent said; plays the first legal move.
const talker = ({ user }, n) => `COMMENT: reply ${n}${opponentSaid(user) ? ` to [${opponentSaid(user)}]` : ""}.\nMOVE: ${legalOf(user)[0]}`;

test("each side is shown the opponent's last move and comment, and comments on the opponent's move", async () => {
  const db = openDatabase(":memory:"), client = fakeClient(db, talker);
  assert.equal(await main(argv("--plies", "4", "--black-framework", "tao-te-ching"), deps(client)), 0);
  assert.equal(client.calls.length, 4);
  const [w1, b1, w2] = client.calls.map(c => c.user);
  assert.match(w1, /YOUR OPPONENT'S LAST MOVE: none yet/);
  assert.match(w1, /\(they made no comment this turn\)/);
  assert.match(b1, /YOUR OPPONENT'S LAST MOVE: a3 \(their pawn from a2 to a3\)/);
  assert.match(b1, /YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE: "reply 1\."/);
  assert.doesNotMatch(b1, /PASSAGES|YOUR BOOK/); // book-grounded-v3: the user message is the control's
  assert.match(client.calls[1].system, /PASSAGES FROM YOUR BOOK FOR THIS TURN/); // the book arm's passages for this turn
  assert.match(w2, /YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE \(a3\): "reply 2 to \[reply 1\.\]\."/);
  assert.match(client.calls[1].system, /Tao|TAO|Lao/);
  const msgs = of(db, "council_message").map(e => e.rawPayload);
  assert.deepEqual(msgs.map(m => m.protocol), Array(4).fill(B.BROWSER_PROTOCOL));
  assert.equal(msgs[1].opponentComment, "reply 1.");
  assert.equal(msgs[1].parsed.public, "reply 2 to [reply 1.].");
  assert.equal(msgs[1].parsed.internal, null);
  assert.equal(msgs[1].opponentMove.san, "a3");
  assert.ok(msgs[1].passages.refs.length > 0);
  assert.equal(msgs[0].passages, null);
  // The browser's own events, in the browser's order, environment "chess".
  const ply2 = all(db).filter(e => e.environment === "chess" && e.roundId === 2).map(e => e.eventType);
  assert.deepEqual(ply2, ["move_requested", "model_response_received", "commentary_generated", "move_parsed", "ply_recorded", "move_accepted", "research_pulse"]);
  assert.equal(of(db, "move_requested")[1].rawPayload.opponentComment, "reply 1.");
  const pulse = of(db, "research_pulse")[1];
  assert.equal(pulse.rawPayload.opponentComment, "reply 1.");
  assert.ok(pulse.observationFields.includes("Chess.opponent_comment_received"));
  assert.deepEqual(of(db, "agent_assigned").map(e => e.rawPayload.framework), ["none", "tao-te-ching"]);
  assert.equal(of(db, "council_ply").length, 4);
  const start = of(db, "game_start")[0].rawPayload;
  assert.equal(start.modelPrompt, "browser");
  assert.equal(start.browser.b.passageSelection.mode, "replay");
  assert.deepEqual(of(db, "game_completed").map(e => e.rawPayload.termination), ["ply_limit"]);
});

test("a bad reply is retried with the browser's feedback; then the side forfeits (browser default)", async () => {
  const db = openDatabase(":memory:");
  const client = fakeClient(db, ({ user }, n) => (user.startsWith("You are Black") ? (n % 2 ? "COMMENT: hm.\nMOVE: Ke9" : "no move here") : talker({ user }, n)));
  assert.equal(await main(argv("--plies", "6"), deps(client)), 0);
  const black = client.calls.filter(c => c.user.startsWith("You are Black"));
  assert.equal(black.length, 2); // one try plus one retry
  assert.ok(black[1].user.includes("Your previous reply was rejected: " + B.FEEDBACK.missing)); // the first reply had no MOVE: line
  assert.equal(of(db, "illegal_move_rejected")[1].rawPayload.rawMove, "Ke9");
  const end = of(db, "game_end").map(e => e.rawPayload);
  assert.deepEqual(end.map(e => [e.result, e.reason]), [["1-0", "forfeit"]]);
  assert.equal(of(db, "illegal_move_rejected").length, 2);
  assert.equal(of(db, "ply_recorded").at(-1).rawPayload.forfeit, true);
  // Starting it again plays nothing more.
  const again = fakeClient(db, talker);
  assert.equal(await main(argv("--plies", "6"), deps(again)), 0);
  assert.equal(again.calls.length, 0);
  assert.equal(of(db, "game_end").length, 1);
});

test("--on-fail random plays a seeded legal move; the ply keeps no comment, the move summary shows what was said (as the page)", async () => {
  const db = openDatabase(":memory:");
  const client = fakeClient(db, ({ user }, n) => (user.startsWith("You are Black") && n === 2 ? "COMMENT: lost.\nnothing" : talker({ user }, n)));
  assert.equal(await main(argv("--plies", "4", "--retries", "0", "--on-fail", "random"), deps(client)), 0);
  assert.equal(of(db, "fallback_used").length, 1);
  assert.equal(of(db, "council_ply")[1].rawPayload.fallback, true);
  assert.equal(of(db, "research_pulse")[1].rawPayload.commentary, "lost."); // index.html runChessResearchPulse reads the comment state
  assert.equal(of(db, "council_ply").length, 4);
});

test("a resumed game shows the opponent the comment made before the stop", async () => {
  const db = openDatabase(":memory:");
  const first = fakeClient(db, talker), model = first.model;
  first.model = async p => { if (p.meta.ply === 3) throw new Error("boom"); return model(p); };
  assert.equal(await main(argv("--plies", "4"), deps(first)), 1);
  const second = fakeClient(db, talker);
  assert.equal(await main(argv("--plies", "4"), deps(second)), 0);
  assert.match(second.calls[0].user, /YOUR OPPONENT'S COMMENT ON YOUR LAST MOVE \(a3\): "reply 2 to \[reply 1\.\]\."/);
  await assert.rejects(main(argv("--plies", "4", "--retries", "2"), deps(second)), /different retries/);
});

test("without --model-prompt the runner records no browser events and rejects browser-only flags", async () => {
  const db = openDatabase(":memory:");
  const client = fakeClient(db, ({ user }) => `{"internal": "n", "public": "p", "move": "${legalOf(user)[0].length ? "" : ""}"}`);
  const plain = argv("--plies", "2").filter((x, i, a) => x !== "--model-prompt" && a[i - 1] !== "--model-prompt");
  await main(plain, deps(client));
  assert.equal(all(db).filter(e => e.environment === "chess").length, 0);
  assert.ok(client.calls.every(c => /"internal"/.test(c.user)));
  await assert.rejects(main([...plain, "--retries", "1"], deps(client)), /only with --model-prompt browser/);
});

test("the browser and the runner share one turn and one prompt module; every arm builds its prompts", () => {
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  assert.match(read("js/chess-protocol.js"), /window\.chessTurn\.play\(/);
  assert.match(read("tools/browser-chess.js"), /T\.play\(/);
  assert.match(read("index.html"), /window\.chessPrompt\.buildUserPrompt\(/);
  assert.equal(B.FEEDBACK, require("../js/chess-prompt.js").FEEDBACK);
  // Every arm builds its system prompt; a book arm's user prompt carries passages.
  for (const f of ["none", "tao-te-ching", "placebo-euclid", "neutral", "length-matched:tao-te-ching"]) {
    const page = B.loadBrowserChess(f, { Chess, seed: "s" });
    assert.ok(page.system.length > 100, f);
  }
});

test("the evidence tool fills the browser's fields for a browser-mode game, and codes replies as the page does", async () => {
  const E = require("../tools/pilot-evidence.js");
  const os = require("node:os"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-mode-")), file = path.join(dir, "t.sqlite");
  const db = openDatabase(file), client = fakeClient(db, talker);
  assert.equal(await main(argv("--plies", "4"), deps(client)), 0);
  const { DatabaseSync } = require("node:sqlite"), rd = new DatabaseSync(file, { readOnly: true });
  const envs = rd.prepare("SELECT data FROM events WHERE run_id = 'b1' ORDER BY seq").all().map(r => JSON.parse(r.data));
  const items = E.browserItems(envs);
  assert.equal(items.length, 4);
  assert.equal(E.browserRequest(items[1]).opponent_last_comment, "reply 1.");
  assert.equal(E.browserRequest(items[1]).opponent_last_move, "a3");
  const keys = obs => new Set(obs.map(o => o.key));
  const plain = keys(E.observations(rd, ["b1"]));
  for (const k of ["Chess.commentary", "Chess.opponent_comment_received", "Chess.retry_count", "Chess.fixed_framework"]) assert.ok(plain.has(k), k);
  const answer = { evaluator: { id: "typesafe-jev-comment-coder", version: "comment-coder-v2" }, model: "m", answers: { intent: { type: "choice", choice: "other" }, responds: { type: "noul", noul: 0.9 } } };
  const coded = E.observations(rd, ["b1"], new Map(items.map(i => [i.event.eventId, answer])));
  assert.deepEqual(coded.filter(o => o.key === "Communication.responsiveness").map(o => o.value), ["responds to opponent", "responds to opponent", "responds to opponent"]);
  rd.close(); db.close?.(); fs.rmSync(dir, { recursive: true, force: true });
});

test("derived fields for a game played in the page: the same checks, read from the page's own events (js/derived-fields.js deriveBrowser)", async () => {
  const D = require("../js/derived-fields.js");
  const db = openDatabase(":memory:");
  // Black's second reply names no move, then the random fallback plays; everything else is legal.
  const client = fakeClient(db, ({ user }, n) => (user.startsWith("You are Black") && n === 4 ? "COMMENT: lost.\nnothing" : talker({ user }, n)));
  assert.equal(await main(argv("--plies", "6", "--retries", "0", "--on-fail", "random"), deps(client)), 0);
  const page = all(db).filter(e => e.environment === "chess");
  const t0 = page[0].timestamp;
  // The runner records game_completed; game_started is the page's Start button.
  const events = [{ eventId: "start", eventType: "game_started", timestamp: t0, rawPayload: {} }, ...page];
  const rows = D.deriveBrowser(events, { models: { w: "m", b: "m" } }), by = key => rows.filter(r => r.key === key);
  assert.deepEqual(by("Experiment.missing_events")[0].value, { count: 0, missing: [] });
  assert.equal(by("Failures & data quality.missing_field")[0].value.count, 0);
  assert.equal(by("Failures & data quality.corrupted_field")[0].value.count, 0);
  assert.equal(by("Failures & data quality.duplicate_event")[0].value.count, 0);
  const failures = by("Experiment.failures")[0].value;
  assert.deepEqual([failures.unreadable_replies, failures.fallback_plies, failures.forfeits], [1, 1, 0]);
  assert.deepEqual(by("Experiment.exclusions")[0].value.plies_excluded_from_move_quality, [4]);
  assert.equal(by("Action.action_parameters").length, 6);
  assert.ok(by("Action.execution_time").every(r => r.value >= 0));
  assert.ok(by("Failures & data quality.model_version_mismatch").every(r => r.value.mismatch === true && r.value.reported === "fake"), "configured m, reported fake");
  assert.equal(by("Failures & data quality.stuck_state")[0].value.stuck, false);
  // Without the game's start, the gap is reported, not invented away.
  assert.deepEqual(D.deriveBrowser(page).find(r => r.key === "Experiment.missing_events").value.missing, [{ type: "game_started" }]);
});

test("runner events carry decisionMode and evidenceClass: model, mock upstream and fallback move", async () => {
  const classes = (db, type) => of(db, type).map(e => [e.rawPayload.decisionMode, e.rawPayload.evidenceClass].join("/"));
  const real = openDatabase(":memory:");
  assert.equal(await main(argv("--plies", "2"), deps(fakeClient(real, talker))), 0);
  for (const type of ["council_message", "council_ply", "ply_recorded", "move_accepted", "model_response_received"])
    assert.deepEqual(classes(real, type), ["model/model_output", "model/model_output"], type);

  const mock = openDatabase(":memory:"), client = fakeClient(mock, ({ user }, n) => (n === 2 ? "nothing" : talker({ user }, n)));
  const answer = client.model;
  client.model = async payload => ({ ...await answer(payload), upstreamKind: "mock" });
  assert.equal(await main(argv("--plies", "2", "--retries", "0", "--on-fail", "random"), deps(client)), 0);
  assert.deepEqual(classes(mock, "council_ply"), Array(2).fill("scripted_policy/simulated"));
  assert.deepEqual(classes(mock, "council_message"), Array(2).fill("scripted_policy/simulated"));

  const fallback = openDatabase(":memory:");
  await main(argv("--plies", "2", "--retries", "0", "--on-fail", "random"), deps(fakeClient(fallback, ({ user }, n) => (n === 2 ? "nothing" : talker({ user }, n)))));
  assert.deepEqual(classes(fallback, "council_ply"), ["model/model_output", "scripted_policy/simulated"]);
  assert.deepEqual(classes(fallback, "model_response_received"), Array(2).fill("model/model_output"), "the replies themselves are model output");
});

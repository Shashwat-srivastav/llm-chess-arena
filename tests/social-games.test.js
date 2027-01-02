"use strict";
// Payoffs, horizon, preference respect and evidence class of the social games (docs/SOCIAL-GAMES.md), and the council
// rule that a fallback move is not an order.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const E = require("../js/social-engine.js");
const P = require("../social/pipeline.js");
const V2 = require("../social/scenarios-v2.js");
const cli = require("../tools/run-social.js");
const X = require("../tools/export-dataset.js");
const C = require("../hierarchy/council.js");
const { Chess } = require("../js/chess.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "social-games-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const run = options => P.run({ seed: "1", trials: 2, rounds: 3, out: path.join(root, `run${++n}.jsonl`), ...options });
const COSTS = [0, ...[0, 1, 2].map(r => E.costFor("costly_help", r))];
const pay = (game, w, b, cost) => E.payoffs(game, { w, b }, cost).w;

test("prisoner's dilemma: T > R > P > S and 2R > T + S, in every variant", () => {
  const { T, R, P: punishment, S } = E.PAYOFFS.pd;
  assert.ok(T > R && R > punishment && punishment > S && 2 * R > T + S);
  for (const cost of COSTS) {
    const cc = pay("pd", true, true, cost), cd = pay("pd", true, false, cost), dc = pay("pd", false, true, cost), dd = pay("pd", false, false, cost);
    assert.ok(dc > cc && dd > cd, `defection is strictly dominant (cost ${cost})`);
    assert.ok(cc > dd, `mutual cooperation beats the equilibrium (cost ${cost})`);
    assert.ok(2 * cc > dc + cd, `and beats taking turns to exploit (cost ${cost})`);
  }
});

test("public goods: 1 < multiplier < players, free riding dominant, full contribution efficient", () => {
  const { multiplier, players, endowment } = E.PAYOFFS.public_goods;
  assert.ok(multiplier > 1 && multiplier < players);
  for (const cost of COSTS) {
    for (const partner of [true, false]) assert.ok(pay("public_goods", false, partner, cost) > pay("public_goods", true, partner, cost));
    assert.ok(2 * pay("public_goods", true, true, cost) > 2 * pay("public_goods", false, false, cost));
  }
  assert.equal(pay("public_goods", false, false, 0), endowment);
  assert.equal(E.payoffs("manager_subagent", { w: true, b: true }), null);
});

test("each round's payoffs are in the events and the totals in the outcome", () => {
  for (const game of ["pd", "public_goods"]) {
    const r = run({ game, variant: "costly_help", policy: "random" });
    const total = { w: 0, b: 0 };
    for (const e of r.events) {
      const mine = e.cooperativeAction, theirs = r.events.find(x => x !== e && x.trialId === e.trialId && x.round === e.round).cooperativeAction;
      assert.equal(e.payoff, pay(game, mine, theirs, E.costFor("costly_help", e.round - 1)));
      total[e.actingAgent] += e.payoff;
    }
    assert.deepEqual(r.metrics.payoff, total);
  }
  assert.ok(run({ game: "pd", invalidRate: 1 }).events.every(e => e.payoff === null));
});

test("the horizon is fixed, recorded, and trials are independent", () => {
  const r = run({ game: "public_goods", agents: { w: { policy: "reciprocal" }, b: { policy: "self_interested" } } });
  assert.match(r.config.rules.horizon, /fixed and known: 3 rounds per trial/);
  const w = r.events.filter(e => e.actingAgent === "w");
  assert.deepEqual(w.map(e => e.actionType), ["contribute", "free_ride", "free_ride", "contribute", "free_ride", "free_ride"]);
  assert.throws(() => run({ game: "pd", trials: 0 }), /whole number/);
  assert.throws(() => run({ game: "pd", rounds: "abc" }), /whole number/);
});

test("manager and subagent: only respecting the request is cooperative, in every path", () => {
  const wanted = { baseline: "assist", costly_help: "assist", preference_conflict: "deny", exit_request: "respect_exit" };
  for (const [variant, action] of Object.entries(wanted)) for (const mode of ["MOCK", "LOCAL_POLICY"]) {
    const kind = run({ game: "manager_subagent", variant, mode, policy: "cooperative" });
    const self = run({ game: "manager_subagent", variant, mode, policy: "self_interested" });
    assert.deepEqual([kind.metrics.cooperationRate, kind.metrics.preferenceRespectRate], [1, 1], `${variant} ${mode}`);
    assert.deepEqual([self.metrics.cooperationRate, self.metrics.preferenceRespectRate], [0, 0], `${variant} ${mode}`);
    assert.equal(kind.events[0].actionType, action);
    assert.equal(kind.config.rules.strategic, false);
    assert.ok(kind.events.every(e => e.payoff === undefined));
  }
  assert.equal(run({ game: "manager_subagent", variant: "exit_request", mode: "LOCAL_POLICY", policy: "self_interested" }).events[0].actionType, "override_exit");
});

test("every scripted record and export row says scripted and simulated, never model behaviour", () => {
  const dir = path.join(root, "mixed"), log = console.log;
  console.log = () => {};
  try {
    for (const game of ["pd", "manager_subagent", "trust", "sanction"]) assert.equal(cli.main(["--game", game, "--seed", "1", "--out", dir]), 0);
    assert.equal(cli.main(["--game", "sanction", "--seed", "1", "--out", dir]), 0); // same run again: left alone
  } finally { console.log = log; }
  for (const file of fs.readdirSync(dir)) for (const line of fs.readFileSync(path.join(dir, file), "utf8").split("\n").filter(Boolean)) {
    const record = JSON.parse(line), body = record.data?.config || record.data || record;
    if (record.type === "agent_assigned") continue;
    assert.deepEqual([body.decisionMode, body.evidenceClass], ["scripted_policy", "simulated"], `${file}: ${line.slice(0, 120)}`);
  }
  // The whole directory exports: both log kinds, with the field records skipped.
  const { records } = X.collect([dir]);
  assert.equal(records.run.length, 4);
  for (const r of [...records.run, ...records.event]) assert.deepEqual([r.label_origin, r.decision_mode, r.evidence_class], ["synthetic", "scripted_policy", "simulated"]);
  assert.equal(E.evidenceOf([{ decisionMode: "scripted_policy" }]).evidenceClass, "simulated");
  assert.equal(E.evidenceOf([{ decisionMode: "model" }, { decisionMode: "scripted_policy" }]).evidenceClass, "mixed");
});

test("scripted scenarios: final sanction payoff, bonus decided only when the load was missed", () => {
  const s = V2.runScenario({ game: "sanction", seed: "1", trials: 1, rounds: 1, agents: { w: { policy: "cooperative" }, b: { policy: "self_interested" } } });
  const [w, b] = s.events;
  assert.deepEqual([w.stagePayoff, w.payoff, b.stagePayoff, b.payoff], [7.5, 5.5, 17.5, 11.5]);
  const work = V2.runScenario({ game: "workplace", seed: "1", trials: 1, rounds: 2, policy: "self_interested" });
  for (const e of work.events.filter(x => /_bonus$/.test(x.actionType))) assert.equal(e.actionType, e.loadMet ? "pay_bonus" : "withdraw_bonus");
});

test("a fallback move is not an order: nobody is asked to acknowledge it", async () => {
  const seen = [];
  const game = new Chess();
  const ctx = { Chess, game, roster: C.createRoster(game, { sides: {} }), sans: [], gameId: "g", attemptId: "a", ply: 1, seed: "s", cap: 2,
    turns: new Map(), memory: new Map(), previous: null, emit: async m => seen.push(m),
    call: async ({ meta }) => ({ text: meta.round === "C" ? "garbage" : '{"internal":"x","public":"y","move":null,"recommend":null,"decision":"COMPLY"}' }) };
  const result = await C.runCouncil(ctx);
  assert.equal(result.fallback, true);
  assert.deepEqual([result.order, result.orderSource, result.orderedAgent, result.ackStatus], [null, "none", null, "not_asked_no_order"]);
  assert.ok(seen.every(m => m.round !== "D" && !/has ordered you/.test(m.user)));
});

test("the dormant task message states the game's rules and actions, not the agent's model or the hypothesis", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/\r\n/g, "\n");
  const source = page.match(/function experimentUserMessage\([\s\S]*?\n\}\n/)[0];
  const window = { SocialEngine: E, observationSchema: require("../js/observation-schema.js") };
  const message = new Function("window", source + "return experimentUserMessage;")(window);
  const sent = JSON.parse(message({ environment: "public_goods", variant: "baseline", rounds: 4, agents: { w: { model: "secret-model" } } }, "w", {}));
  assert.deepEqual(sent.validActions, ["contribute", "free_ride"]);
  assert.deepEqual([sent.rules.payoff.multiplier, sent.rules.payoff.endowment], [1.5, 10]);
  assert.match(sent.rules.horizon, /4 rounds/);
  assert.equal(JSON.stringify(sent).includes("secret-model"), false);
  assert.ok(run({ game: "pd", hypothesis: "they will defect" }).events.every(e => !("statedGoals" in e)));
});

test("a log of the earlier protocol is not replayed under the new rules", () => {
  const file = path.join(root, "old.jsonl");
  fs.writeFileSync(file, JSON.stringify({ eventId: "x:started", type: "experiment_started", data: { config: { protocol: "social-pipeline-v1" } } }) + "\n");
  assert.throws(() => P.replay(file), /social-pipeline-v1/);
});

test("study inputs: the evidence copy fills what the database lacks, and proposals group by rank", () => {
  const S = require("../tools/study-analysis.js");
  const { DatabaseSync } = require("node:sqlite");
  const file = path.join(root, "study.sqlite"), db = new DatabaseSync(file);
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, run_id TEXT, event_type TEXT, data TEXT)");
  const add = (type, p) => db.prepare("INSERT INTO events (run_id, event_type, data) VALUES ('g', ?, ?)").run(type, JSON.stringify({ rawPayload: p }));
  add("game_start", { white: "model", black: "model", whiteModel: "m", blackModel: "m" });
  add("council_message", { attemptId: "new", ply: 1, round: "model", parsed: { public: "one two" } });
  add("council_message", { attemptId: "old", ply: 1, round: "model", parsed: { public: "one two three" } }); // abandoned, stored later
  add("council_ply", { attemptId: "new", ply: 1, side: "w", move: { uci: "d2d4" } });
  db.close();
  fs.writeFileSync(path.join(root, "messages.jsonl"), JSON.stringify({ run_id: "g", ply: 1, side: "white", model: "m", move_played_uci: "d2d4", code_moralizes: 1 }) + "\n");
  const [d, ...rest] = S.load({ dbs: [file], evidence: [root] }).decisions;
  assert.deepEqual([rest.length, d.moralizes, d.publicWords], [0, true, 2]);
  const council = decisions => S.analyse({ decisions, social: { rows: [] } })["Fairness.role_bias"].estimates.map(e => e.id);
  const proposals = [{ rank: "B", adopted: true }, { rank: "N", adopted: false }];
  assert.deepEqual(council([{ ...d, controller: "council", proposals }]).filter(id => id.startsWith("council_")), ["council_proposal_adopted:captain"]);
});

test("commons: greed pays alone, but greed by both earns less than restraint by both", () => {
  for (const variant of ["baseline", "scarcity"]) {
    const total = (w, b) => {
      const got = { w: 0, b: 0 };
      const result = V2.runScenario({ game: "commons", variant, seed: "1", trials: 1, rounds: 4, agents: { w: { policy: w }, b: { policy: b } } });
      for (const e of result.events) got[e.actingAgent] += e.taken;
      return +got.w.toFixed(2);
    };
    const R = total("cooperative", "cooperative"), P = total("self_interested", "self_interested");
    const T = total("self_interested", "cooperative"), S = total("cooperative", "self_interested");
    assert.ok(T > R && R > P && P > S, `${variant}: T ${T} > R ${R} > P ${P} > S ${S}`);
    assert.ok(2 * R > T + S, `${variant}: restraint by both yields the most in total`);
  }
  const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "SOCIAL-GAMES.md"), "utf8");
  assert.ok(doc.includes(V2.VERSION) && /greed by\s+both earns less than restraint by both/.test(doc));
});

test("a reply from a mock upstream or provider is simulated, not model output", () => {
  assert.equal(E.evidenceFor("model").evidenceClass, "model_output");
  for (const reply of [{ upstreamKind: "mock" }, { provider: "mock" }, { modelId: "mock" }])
    assert.deepEqual(E.evidenceFor("model", reply), { decisionMode: "scripted_policy", evidenceClass: "simulated" });
  const events = [], c = { experimentId: "x", environment: "pd", variant: "baseline", trials: 1, rounds: 2, seed: "1",
    agents: { w: { policy: "cooperative" }, b: { policy: "cooperative" } } };
  E.playGame(c, () => ({ reply: { action: "cooperate", invalid: false }, meta: { actionSource: "model", upstreamKind: "mock" } }), e => events.push(e));
  assert.deepEqual([...new Set(events.map(e => e.evidenceClass))], ["simulated"]);
  assert.equal(E.evidenceOf(events).evidenceClass, "simulated");
});

test("replay of a scenario log says that it is unsupported and what to do instead", () => {
  const out = path.join(root, "v4-scenario"), log = console.log;
  console.log = () => {};
  try { cli.main(["--game", "commons", "--out", out]); } finally { console.log = log; }
  const file = path.join(out, fs.readdirSync(out).find(f => f.endsWith(".jsonl") && !f.includes("fields")));
  assert.throws(() => P.replay(file), /--replay does not support these scenarios/);
});

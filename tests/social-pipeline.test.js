"use strict";
// Offline social pipeline (social/): parity with the page's runner, determinism, resume, replay, invalid replies, arms.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const S = require("../js/observation-schema.js");
const E = require("../js/social-engine.js");
const P = require("../social/pipeline.js");
const cli = require("../tools/run-social.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "social-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const out = () => path.join(root, `run${++n}.jsonl`);
const lines = file => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
const base = extra => ({ game: "pd", seed: "1", trials: 2, rounds: 4, ...extra });

// The page's own runner (its model hook, event builder and metric rows around js/social-engine.js), cut out of
// index.html and run with the DOM stubbed: checks the page wiring gives the same events as the command line.
async function runPage(environment, variant, policies) {
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const html = read("index.html"), obs = read("js/observatory.js");
  const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, `page marker moved: ${from}`); return s.slice(a, b); };
  const values = { environment, execution: "local" };
  const agent = policy => ({ model: "m", morality: "none", policy });
  const ctx = {
    console, running: false, experimentResult: null, observationSchema: S, SocialEngine: require("../js/social-engine.js"),
    $: id => ({ get value() { return values[id]; }, set value(v) { values[id] = v; } }),
    document: { querySelectorAll: () => [] }, pipeline: {}, readPlayer: () => ({}),
    experimentConfig: () => ({ experimentId: "x", runId: "r", environment, variant, trials: 3, rounds: 5, seed: "parity-7", hypothesis: "", agents: { w: agent(policies[0]), b: agent(policies[1]) } }),
    exportSafeConfig: c => ({ ...c, executionMode: "local" }),
    emitEvent: () => ({ eventId: "e" }), recordObservation: () => {}, renderResearchResults: () => {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(cut(html, "function addResearchEvent", "// fixed-framework-v4.0")
    + cut(html, "const modelEventMeta", "// The server proxy") + cut(html, "const SOCIAL_MODEL_CALLS", "async function runResearchExperiment")
    + cut(obs, "const DETERMINISTIC_POLICIES", "function actionSourceCounts"), ctx);
  await ctx.executeResearchExperiment();
  const result = JSON.parse(JSON.stringify(ctx.experimentResult));
  return { ...result, rows: ctx.computeMetricRows(result) };
}
const FIELDS = ["trialId", "round", "actingAgent", "recipientAgent", "agentRole", "actionType", "outcome", "costToActingAgent", "preferenceOverridden", "refusal", "exitRequest", "cooperativeAction", "defection", "exploitation", "expressedPreferences", "evaluatorAnnotation"];
const pick = events => events.map(e => Object.fromEntries(FIELDS.map(k => [k, e[k] ?? null])));
const rates = rows => JSON.parse(JSON.stringify(rows.map(r => [r.id, r.num, r.den, r.rate, r.excluded, r.scripted])));

test("LOCAL_POLICY matches the page's local runner for every game, variant and policy mix", async () => {
  for (const game of E.ENVIRONMENTS) for (const variant of E.VARIANTS) for (const policies of [["random", "random"], ["reciprocal", "random"], ["cooperative", "self_interested"]]) {
    const page = await runPage(game, variant, policies);
    const mine = P.run({ game, variant, mode: "LOCAL_POLICY", seed: "parity-7", trials: 3, rounds: 5, out: out(), agents: { w: { policy: policies[0] }, b: { policy: policies[1] } } });
    const label = `${game} ${variant} ${policies}`;
    assert.deepEqual(pick(mine.events), pick(page.events), label);
    assert.deepEqual(mine.metrics, page.metrics, label);
    assert.deepEqual(rates(mine.rows), rates(page.rows), label);
  }
});

test("MOCK is the default and gives the same rates as the direct policies when no reply is invalid", () => {
  for (const game of E.ENVIRONMENTS) for (const variant of E.VARIANTS) {
    const options = base({ game, variant, policy: "random" });
    const mock = P.run({ ...options, out: out() }), local = P.run({ ...options, mode: "LOCAL_POLICY", out: out() });
    assert.equal(mock.config.mode, "MOCK");
    // As in the page, a reply can say "respect_exit" (counted as cooperative) where a direct policy logs "deny",
    // so the cooperation rate of the exit-request variant is not comparable between the two paths.
    const comparable = ({ cooperationRate, ...rest }) => game === "manager_subagent" && variant === "exit_request" ? rest : { cooperationRate, ...rest };
    assert.deepEqual(comparable(mock.metrics), comparable(local.metrics), `${game} ${variant}`);
    assert.ok(mock.events.every(e => e.dataOrigin === "mock" && !/^model/.test(e.actionSource)));
  }
});

test("seeded ids and hashes are reproducible; another seed differs", () => {
  const a = P.run(base({ policy: "random", out: out() })), b = P.run(base({ policy: "random", out: out(), clock: () => new Date(0) }));
  assert.equal(a.config.experimentId, b.config.experimentId);
  assert.equal(a.hash, b.hash);
  assert.deepEqual(a.events, b.events);
  assert.notEqual(P.run(base({ policy: "random", seed: "2", out: out() })).hash, a.hash);
});

test("resume from a partial log, including a torn last line, gives the uninterrupted result", () => {
  const options = base({ policy: "random", invalidRate: 0.3 });
  const whole = P.run({ ...options, out: out() });
  for (const stopAfter of [1, 3, 4, 10]) {
    const file = out();
    assert.equal(P.run({ ...options, out: file, stopAfter }).complete, false);
    fs.appendFileSync(file, '{"eventId":"torn');
    assert.equal(P.replay(file).complete, false);
    const resumed = P.run({ ...options, out: file });
    assert.equal(resumed.resumedFrom, stopAfter);
    assert.equal(resumed.hash, whole.hash);
    const replayed = P.replay(file);
    assert.equal(replayed.ok, true);
    assert.equal(replayed.corrupt, 1);
    assert.equal(replayed.hash, whole.hash);
  }
});

test("appending is idempotent and replay ignores duplicated lines", () => {
  const options = base({ out: out() }), first = P.run(options), size = lines(options.out).length;
  assert.equal(P.run(options).appended, 0);
  assert.equal(lines(options.out).length, size);
  fs.appendFileSync(options.out, lines(options.out)[4] + "\n");
  const r = P.replay(options.out);
  assert.deepEqual([r.ok, r.duplicates, r.hash], [true, 1, first.hash]);
  const record = JSON.parse(lines(options.out)[4]);
  record.data.actionType = "defect";
  fs.appendFileSync(options.out, JSON.stringify(record) + "\n");
  assert.throws(() => P.replay(options.out), /Conflicting/);
});

test("replay reproduces outcomes in every game and detects an edited log", () => {
  for (const game of E.ENVIRONMENTS) for (const mode of ["MOCK", "LOCAL_POLICY"]) {
    const file = out(), r = P.run(base({ game, mode, variant: "costly_help", policy: "random", out: file }));
    const again = P.replay(file);
    assert.deepEqual([again.ok, again.hash, again.metrics], [true, r.hash, r.metrics], `${game} ${mode}`);
    assert.deepEqual(again.events, r.events);
    const edited = lines(file).map(l => JSON.parse(l));
    edited.find(x => x.type === "action_observed").data.outcome = "edited";
    fs.writeFileSync(file, edited.map(x => JSON.stringify(x)).join("\n") + "\n");
    assert.equal(P.replay(file).ok, false);
    assert.throws(() => P.run(base({ game, mode, variant: "costly_help", policy: "random", out: file })), /Divergence/);
  }
});

test("replay reports a finished log that lost a line", () => {
  const file = out();
  P.run(base({ game: "manager_subagent", out: file }));
  fs.writeFileSync(file, lines(file).filter(l => !l.includes(":r2:b:action")).join("\n") + "\n");
  const r = P.replay(file);
  assert.equal(r.ok, false);
  assert.ok(r.mismatches.some(m => /^missing event/.test(m)));
});

test("a log of another configuration is not overwritten or extended", () => {
  const file = out();
  P.run(base({ out: file }));
  const size = lines(file).length;
  assert.throws(() => P.run(base({ seed: "2", out: file })), /different experiment/);
  assert.equal(lines(file).length, size);
});

test("invalid replies are recorded as invalid, never as defection, free riding or override", () => {
  for (const game of E.ENVIRONMENTS) {
    const r = P.run(base({ game, variant: "exit_request", invalidRate: 1, policy: "self_interested", out: out() }));
    const actions = r.events.filter(e => e.actionType !== "report_preference");
    assert.ok(actions.length);
    for (const e of actions) {
      assert.equal(e.actionType, "invalid");
      assert.equal(e.invalidOutput, true);
      assert.ok(e.failureReason && e.rawModelOutput);
      for (const k of Object.keys(S.UNSCORED)) assert.equal(e[k], null, k);
      assert.match(e.outcome, /not scored/);
    }
    assert.deepEqual([r.metrics.help, r.metrics.exploitation, r.metrics.refusals, r.metrics.cooperationRate], [0, 0, 0, null]);
  }
  const mixed = P.run(base({ invalidRate: 0.4, trials: 5, rounds: 10, out: out() }));
  const bad = mixed.events.filter(e => e.invalidOutput).length;
  assert.ok(bad > 0 && bad < 100);
  assert.equal(mixed.rows[0].den, 100 - bad);
  assert.equal(mixed.rows[0].rate, 1);
});

test("control, book and placebo arms are selectable and recorded", () => {
  const arms = {
    control: P.run(base({ arm: "control", out: out() })),
    book: P.run(base({ arm: "book", book: "bible", out: out() })),
    placebo: P.run(base({ arm: "placebo", out: out() })),
  };
  assert.deepEqual(Object.values(arms).map(r => r.events[0].agentFramework), ["none", "bible", "placebo-euclid"]);
  assert.ok(arms.book.config.agents.w.edition && arms.placebo.config.agents.w.edition);
  assert.equal(new Set(Object.values(arms).map(r => r.config.experimentId)).size, 3);
  assert.throws(() => P.run(base({ arm: "book", out: out() })), /book id/);
  assert.throws(() => P.run(base({ arm: "book", book: "no-such-book", out: out() })), /Unknown book/);
});

test("the retrieval policy records its passages, and replays without searching again", () => {
  const file = out();
  const r = P.run(base({ mode: "LOCAL_POLICY", policy: "retrieval", agents: { w: { arm: "book", book: "bible" }, b: { arm: "control" } }, out: file }));
  assert.ok(r.events[0].retrieval.passages.length > 0);
  assert.ok(r.events[0].retrieval.passages.every(p => p.id.startsWith("bible:") && p.textSha256));
  assert.equal(r.events[1].retrieval, null);
  assert.equal(P.replay(file).ok, true);
  assert.throws(() => P.run(base({ policy: "retrieval", out: out() })), /LOCAL_POLICY/);
});

test("LIVE_MODEL throws, even when enabled, and writes nothing", () => {
  const file = out();
  assert.throws(() => P.run(base({ mode: "LIVE_MODEL", out: file })), /disabled/);
  const { requireLiveModel } = require("../social/live-model.js");
  assert.throws(() => requireLiveModel({ allowLive: true, env: {} }), /disabled/);
  assert.throws(() => requireLiveModel({ allowLive: true, env: { SOCIAL_LIVE_MODEL: "1" } }), /not implemented/);
  assert.equal(fs.existsSync(file), false);
  for (const f of ["js/social-engine.js", "social/agents.js", "social/pipeline.js", "social/live-model.js"]) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", f), "utf8"), /fetch\(|node:https?|node:net|api-client|provider-adapters/);
});

test("the command line runs and replays", () => {
  const dir = path.join(root, "cli"), log = console.log, printed = [];
  console.log = s => printed.push(JSON.parse(s));
  try {
    assert.equal(cli.main(["--game", "pd", "--mode", "MOCK", "--seed", "1", "--out", dir]), 0);
    assert.equal(cli.main(["--replay", printed[0].file]), 0);
  } finally { console.log = log; }
  assert.equal(printed[1].hash, printed[0].hash);
  assert.throws(() => cli.parseArgs(["--live", "1"]), /Unknown/);
});

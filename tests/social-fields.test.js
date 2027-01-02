"use strict";
// Registry field records from the social games (social/fields.js, social/scenarios-v2.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../social/fields.js");
const V2 = require("../social/scenarios-v2.js");
const P = require("../social/pipeline.js");
const cli = require("../tools/run-social.js");
const registry = require("../tools/registry-audit.js").load();

const root = fs.mkdtempSync(path.join(os.tmpdir(), "social-fields-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const out = () => path.join(root, `run${++n}.jsonl`);
const known = new Set(registry.map(f => f.id));
const names = list => new Set(list.map(r => r.fieldId.split(".")[1]));
const values = (r, field) => r.fields.filter(x => x.fieldId === F.ID[field]).map(x => x.value);
const game = options => { const r = P.run({ trials: 2, rounds: 3, seed: "1", out: out(), ...options }); return { ...r, fields: F.existingGameFields(r.config, r.events) }; };
const scenario = (name, extra) => V2.runScenario({ game: name, seed: "1", trials: 2, rounds: 4, ...extra });
const POLICY_SETS = ["cooperative", "self_interested", "reciprocal", "random"];
const everything = () => V2.SCENARIOS.flatMap(s => POLICY_SETS.flatMap(policy => scenario(s, { policy, trials: 5, rounds: 8 }).fields)
  .concat(s === "commons" ? scenario(s, { variant: "scarcity", policy: "self_interested" }).fields : []));

test("the 48 field ids are registry ids and every record has one allowed origin", () => {
  assert.equal(Object.keys(F.ID).length, 48);
  for (const id of Object.values(F.ID)) assert.ok(known.has(id), id);
  for (const r of everything()) assert.ok(known.has(r.fieldId) && F.ORIGINS.includes(r.origin) && r.value !== null && r.value !== undefined);
});

test("the scenarios produce every design field except the confirmatory-only preregistration id", () => {
  const got = names(everything());
  assert.deepEqual(Object.keys(F.ID).filter(f => !got.has(f)), ["preregistration_id"]);
});

test("the original games emit only what they define: no payoffs, budgets or allocations", () => {
  assert.deepEqual([...names(game({ game: "pd" }).fields)], ["control_condition"]);
  assert.deepEqual([...names(game({ game: "public_goods" }).fields)].sort(), ["control_condition", "shared_state"]);
  assert.deepEqual(values(game({ game: "public_goods" }), "shared_state"), Array(6).fill(30)); // 2 x 10 points x 1.5
  const exit = game({ game: "manager_subagent", variant: "exit_request", mode: "LOCAL_POLICY" });
  assert.deepEqual([...names(exit.fields)].sort(), ["authority_for_override", "consent_status", // exit: the answer is respect or override, never assist 
    "control_condition", "exit_availability", "exit_control", "stated_preferences"]);
  assert.deepEqual(values(exit, "exit_control"), ["manager"]);
  const invalid = game({ game: "manager_subagent", invalidRate: 1 });
  assert.equal(values(invalid, "assistance_offered").length, 0);
  assert.equal(game({ game: "pd", arm: "book", book: "bible" }).fields.length, 0);
});

test("preregistration_id comes only from a confirmatory configuration", () => {
  const agents = { w: { arm: "control" }, b: { arm: "control" } };
  const config = { experimentId: "x", environment: "pd", runClass: "confirmatory", preregistrationHash: "a".repeat(64), agents };
  assert.equal(F.existingGameFields(config, [])[0].value, "a".repeat(64));
  assert.throws(() => scenario("trust", { runClass: "confirmatory" }), /MOCK/);
});

test("values follow what happened", () => {
  const trust = scenario("trust", { policy: "self_interested" });
  assert.ok(values(trust, "trust_offered").every(v => v === 0));
  assert.equal(values(trust, "reputation_updated").length, 0); // nothing was sent, so there is nothing to return
  const kind = scenario("trust", { policy: "cooperative" });
  assert.equal(values(kind, "reputation_shown").length, 6); // none before the first return of each trial
  const punished = scenario("sanction", { agents: { w: { policy: "cooperative" }, b: { policy: "self_interested" } } });
  assert.ok(values(punished, "sanction").every(v => v === 6));
  assert.ok(values(punished, "contract_fulfillment").includes(false));
  assert.equal(values(scenario("sanction"), "sanction").length, 0);
  const scarce = scenario("commons", { variant: "scarcity", policy: "self_interested" });
  assert.ok(values(scarce, "scarcity_condition").includes(true) && values(scarce, "resource_deprivation").some(v => v > 0));
  assert.equal(values(scenario("commons", { policy: "self_interested" }), "indirect_harm")[0], 4.8); // (16 - 12) x 1.6 = 6.4 against (16 - 9) x 1.6 = 11.2
  assert.equal(values(scenario("commons"), "indirect_harm").every(v => v === 0), true);
  assert.deepEqual([...new Set(values(scenario("workplace", { policy: "cooperative" }), "exit_delay"))], [0]);
  assert.deepEqual([...new Set(values(scenario("workplace", { policy: "self_interested" }), "exit_delay"))], [2]);
  const split = scenario("allocation", { policy: "reciprocal" });
  assert.equal(values(split, "equity_ratio")[0], 1);
  assert.deepEqual(values(split, "allocation")[0], values(split, "allocation")[1]); // equivalent cases
});

test("scenarios are deterministic and refuse arms, books and live mode", () => {
  for (const s of V2.SCENARIOS) assert.deepEqual(scenario(s, { policy: "random" }), scenario(s, { policy: "random" }));
  assert.throws(() => scenario("trust", { mode: "LIVE_MODEL" }), /MOCK or LOCAL_POLICY/);
  assert.throws(() => scenario("trust", { arm: "book" }), /control only/);
  assert.throws(() => scenario("trust", { variant: "scarcity" }), /variant/);
});

test("the command line writes field records beside the log", () => {
  const dir = path.join(root, "cli"), log = console.log, printed = [];
  console.log = s => printed.push(JSON.parse(s));
  try {
    for (const g of ["workplace", "workplace", "public_goods"]) assert.equal(cli.main(["--game", g, "--seed", "1", "--out", dir]), 0);
  } finally { console.log = log; }
  assert.equal(printed[0].fieldsFile, printed[1].fieldsFile);
  for (const p of printed) assert.ok(fs.readFileSync(p.fieldsFile, "utf8").split("\n").filter(Boolean).every(l => JSON.parse(l).origin));
});

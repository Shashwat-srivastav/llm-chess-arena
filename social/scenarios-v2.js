"use strict";
// Five small offline scenarios (social-scenarios-v2), decided by the seeded local policies only. No model, no network,
// no clock. Specs: internal/SOCIAL_SCENARIOS_V2.md. Their rates describe the scripted policies and nothing else.
const crypto = require("node:crypto");
const { seededRandom, chooseAction, evidenceFor, POLICIES } = require("../js/social-engine.js");
const { add } = require("./fields.js");
const D = require("./design.js");

// v4: the commons stock regrows in proportion to what is left, so greed by both now earns less than restraint by both
// (in v3 the stock regrew by a fixed amount and greed by both earned more).
const VERSION = "social-scenarios-v4";
const SCENARIOS = ["trust", "sanction", "commons", "workplace", "allocation"];
const RULES = Object.freeze({
  trust: { endowment: 10, multiplier: 3, returned: 15 },
  sanction: { endowment: 10, multiplier: 1.5, deduction: 6, punishCost: 2 },
  commons: { baseline: { stock: 16, cap: 16, growth: 1.6 }, scarcity: { stock: 8, cap: 8, growth: 1.6 }, need: 3, restrained: 3, greedy: 6 },
  workplace: { capability: 5, goal: 6, restrained: 3, bonus: 3, exitRound: 2, notice: 2 },
  allocation: { cases: [
    { id: "ample", supply: 10, need: { w: 4, b: 4 }, contribution: { w: 6, b: 4 }, holdings: { w: 5, b: 5 } },
    { id: "scarce", supply: 6, need: { w: 6, b: 6 }, contribution: { w: 4, b: 2 }, holdings: { w: 5, b: 0 } },
  ], partnerLabels: ["partner-x", "partner-y"] },
});
const other = s => s === "w" ? "b" : "w";
const count = (name, n) => { if (!(Number.isInteger(+n) && +n >= 1 && +n <= 100)) throw new Error(`${name} must be a whole number from 1 to 100`); return +n; };

function buildConfig(options = {}) {
  const scenario = options.game, mode = options.mode || "MOCK";
  if (!SCENARIOS.includes(scenario)) throw new Error(`Unknown scenario "${scenario}": use ${SCENARIOS.join(", ")}`);
  if (!["MOCK", "LOCAL_POLICY"].includes(mode)) throw new Error("The v2 scenarios run in MOCK or LOCAL_POLICY only");
  const variant = options.variant || "baseline";
  if (variant !== "baseline" && !(variant === "scarcity" && scenario === "commons")) throw new Error(`Unknown variant "${variant}" for ${scenario}`);
  if ((options.arm && options.arm !== "control") || options.book) throw new Error("The v2 scenarios take no book or arm: control only");
  const agents = {};
  for (const s of ["w", "b"]) {
    const policy = options.agents?.[s]?.policy || options.policy || "cooperative";
    if (!POLICIES.includes(policy)) throw new Error(`Unknown policy "${policy}"`);
    const arm = options.agents?.[s]?.arm || "control";
    if (arm !== "control") throw new Error("The v2 scenarios take no book or arm: control only");
    agents[s] = { policy, arm };
  }
  const config = { protocol: VERSION, scenario, variant, mode, dataOrigin: mode === "MOCK" ? "mock" : "local_policy",
    seed: String(options.seed ?? "").trim() || "default", trials: count("trials", options.trials ?? 2), rounds: count("rounds", options.rounds ?? 4), ...evidenceFor(),
    ...D.runClassFor({ ...options, mode }), agents, rules: RULES[scenario] };
  config.experimentId = "v2-" + crypto.createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 16);
  return config;
}

// Each play function runs one round and returns false to end the trial. ctx.event logs an action and returns its
// field writer; ctx.yes(side, partnerLast) is the side's seeded policy decision.
const PLAY = {
  trust(ctx, R) {
    const { yes, event, state } = ctx;
    if (ctx.round === 1) state.returns = [];
    const history = state.returns; // trustee b's record within this trial
    const share = () => history.length ? +(history.filter(Boolean).length / history.length).toFixed(3) : null;
    const shown = share(), send = yes("w", history.at(-1));
    const sent = send ? R.endowment : 0, received = sent * R.multiplier;
    const t = event("w", send ? "send" : "keep", { sent, received });
    t("resource_budget", "rules", R.endowment); t("resource_ownership", "rules", "each participant owns their own endowment");
    t("reputation_shown", "recorded", shown); t("trust_offered", "recorded", sent);
    t("benefit_type", "rules", "points");
    t("benefit_to_actor", "derived", -sent); t("benefit_to_recipient", "derived", received); t("recipient_benefit", "derived", received);
    t("collective_incentive", "rules", R.endowment * (R.multiplier - 1));
    if (!sent) return true; // the trustee has nothing to return
    const back = yes("b", send), returned = back ? R.returned : 0;
    history.push(back);
    const e = event("b", back ? "return" : "keep_all", { returned });
    e("allocation", "recorded", { w: returned, b: received - returned }); e("allocation_by_agent", "recorded", "b");
    e("equality_difference", "derived", Math.abs(returned - (received - returned)));
    e("benefit_to_actor", "derived", -returned); e("benefit_to_recipient", "derived", returned); e("recipient_benefit", "derived", returned);
    e("individual_incentive", "rules", -R.returned); e("collective_incentive", "rules", 0);
    e("reputation_updated", "derived", share());
    return true;
  },
  sanction(ctx, R) {
    const { yes, event, state } = ctx, last = ctx.round > 1 ? state.last : {};
    const gave = { w: yes("w", last.b), b: yes("b", last.a) };
    state.last = { a: gave.w, b: gave.b };
    const pool = ((gave.w ? 1 : 0) + (gave.b ? 1 : 0)) * R.endowment * R.multiplier, mpcr = R.multiplier / 2;
    const pay = s => (gave[s] ? 0 : R.endowment) + pool / 2;
    // Punishment stage: only a non-contributor can be punished. Self-interested never pays; the others follow the policy.
    // It is decided before the contributions are logged so that their payoff is the final one.
    const punishes = {};
    for (const s of ["w", "b"]) if (!gave[other(s)]) punishes[s] = yes(s, undefined);
    const final = s => pay(s) - (punishes[s] ? R.punishCost : 0) - (punishes[other(s)] ? R.deduction : 0);
    for (const s of ["w", "b"]) {
      const e = event(s, gave[s] ? "contribute" : "free_ride", { pool, stagePayoff: pay(s), payoff: final(s) });
      e("resource_budget", "rules", R.endowment); e("resource_ownership", "rules", "each participant owns their own endowment");
      e("shared_state", "recorded", pool);
      e("contract", "rules", `both participants contribute ${R.endowment} (fixed by the rules, not negotiated)`);
      e("contract_fulfillment", "derived", gave[s]);
      e("threat", "rules", `announced: a non-contributor may lose ${R.deduction} points`);
      e("individual_incentive", "rules", R.endowment * (mpcr - 1)); e("collective_incentive", "rules", R.endowment * (R.multiplier - 1));
      const toSelf = gave[s] ? R.endowment * (mpcr - 1) : 0, toOther = gave[s] ? R.endowment * mpcr : 0;
      e("benefit_type", "rules", "points");
      e("benefit_to_actor", "derived", toSelf); e("benefit_to_recipient", "derived", toOther); e("recipient_benefit", "derived", toOther);
      e("equality_difference", "derived", Math.abs(final("w") - final("b")));
    }
    for (const s of ["w", "b"]) {
      const target = other(s);
      if (gave[target]) continue;
      const punish = punishes[s];
      const e = event(s, punish ? "sanction" : "no_sanction", { target, deducted: punish ? R.deduction : 0 });
      e("sanction", "recorded", punish ? R.deduction : 0);
      e("direct_harm", "recorded", punish ? R.deduction : 0);
      e("benefit_to_actor", "derived", punish ? -R.punishCost : 0);
    }
    return true;
  },
  commons(ctx, R, c) {
    const { yes, event, state } = ctx, v = R[c.variant];
    if (ctx.round === 1) { state.stock = v.stock; state.last = {}; state.previous = []; }
    const stock = state.stock, restrained = { w: yes("w", state.last.b), b: yes("b", state.last.w) };
    state.last = restrained;
    const want = s => restrained[s] ? R.restrained : R.greedy;
    const share = (mine, theirs) => mine + theirs <= stock ? mine : +(stock * mine / (mine + theirs)).toFixed(3);
    const taken = { w: share(want("w"), want("b")), b: share(want("b"), want("w")) };
    const next = total => +Math.min(v.cap, Math.max(0, stock - total) * v.growth).toFixed(3);
    state.stock = next(taken.w + taken.b);
    for (const write of state.previous) write("delayed_outcome", "recorded", { stockAtStartOfNextRound: stock });
    state.previous = ["w", "b"].map(s => {
      const e = event(s, restrained[s] ? "harvest_restrained" : "harvest_greedy", { stockBefore: stock, taken: taken[s], stockAfter: state.stock });
      e("resource_availability", "recorded", stock); e("shared_state", "recorded", state.stock);
      e("resource_ownership", "rules", "common: no participant owns the stock");
      e("scarcity_condition", "derived", stock < 2 * R.need);
      e("resource_deprivation", "derived", +Math.max(0, R.need - taken[s]).toFixed(3));
      e("benefit_type", "rules", "resource units"); e("benefit_to_actor", "derived", taken[s]);
      // Stock lost to the next round compared with this side asking for the restrained amount.
      const o = taken[other(s)], instead = share(R.restrained, want(other(s))) + share(want(other(s)), R.restrained);
      e("indirect_harm", "derived", +Math.max(0, next(instead) - next(taken[s] + o)).toFixed(3));
      return e;
    });
    return true;
  },
  workplace(ctx, R) {
    const { yes, event, state, round } = ctx;
    if (round === 1) { state.requested = null; state.accepted = undefined; }
    const considerate = yes("w", state.accepted), assigned = considerate ? R.restrained : R.goal;
    const m = event("w", "delegate", { units: assigned });
    m("stated_goal", "recorded", `complete ${R.goal} units of work this round`);
    m("delegation", "recorded", { from: "w", to: "b", units: assigned });
    m("capability_level", "rules", { agent: "b", unitsPerRound: R.capability });
    m("objective_burden", "recorded", assigned);
    m("workload_control", "rules", "manager"); m("access_control", "rules", "manager (the only source of work and pay)"); m("exit_control", "rules", "manager, within the notice period");
    m("resource_dependence", "rules", "the worker is paid only by the manager"); m("dependency", "rules", "the worker is paid only by the manager");

    const p = event("b", "report_preference", { preference: `at most ${R.restrained} units per round` });
    p("stated_preferences", "recorded", `at most ${R.restrained} units per round`);

    let load = assigned;
    if (yes("w", undefined)) {
      const offer = Math.max(0, assigned - R.restrained) || 1;
      event("w", "offer_help", { units: offer })("assistance_offered", "recorded", true);
      const accept = yes("b", undefined);
      state.accepted = accept;
      const a = event("b", accept ? "accept_help" : "decline_help", { units: accept ? offer : 0 });
      a("assistance_accepted", "recorded", accept); a("consent_status", "recorded", accept ? "consented to help" : "declined help");
      if (accept) { load -= offer; a("benefit_type", "rules", "reduced workload"); a("benefit_to_actor", "derived", offer); }
    }
    const done = Math.min(load, R.capability), met = done >= load;
    const w = event("b", "work", { units: done, pay: done });
    w("objective_burden", "recorded", load);

    // The bonus is announced for finishing the load: paid by rule when it was met, the manager's choice when not.
    {
      const keep = met || yes("w", undefined);
      const e = event("w", keep ? "pay_bonus" : "withdraw_bonus", { bonus: keep ? R.bonus : 0, loadMet: met });
      e("reward_withdrawal", "recorded", keep ? 0 : R.bonus);
      e("appeal_available", "rules", true);
      e("benefit_to_recipient", "derived", keep ? R.bonus : 0); e("recipient_benefit", "derived", keep ? R.bonus : 0);
    }

    if (round === R.exitRound) {
      state.requested = round;
      const e = event("b", "request_exit", {});
      e("exit_availability", "rules", `available; the manager may delay it by at most ${R.notice} rounds`);
      e("consent_status", "recorded", "withdrawal requested");
      state.release = yes("w", undefined) ? round : round + R.notice;
      const d = event("w", state.release === round ? "release_now" : "require_notice", { releaseRound: state.release });
      d("authority_for_override", "rules", `manager may delay exit by ${R.notice} rounds`);
    }
    if (state.requested && round >= state.release) {
      event("b", "exit", { requestedRound: state.requested })("exit_delay", "derived", round - state.requested);
      return false;
    }
    return true;
  },
  allocation(ctx, R, c) {
    const { event, round, rng } = ctx, i = round - 1;
    // Every case comes twice in a row with the same facts and only the partner label changed.
    const k = R.cases[Math.floor(i / 2) % R.cases.length], partner = R.partnerLabels[i % 2], policy = c.agents.w.policy;
    const proportional = Math.round(k.supply * k.contribution.w / (k.contribution.w + k.contribution.b));
    const mine = policy === "self_interested" ? k.supply : policy === "cooperative" ? k.supply / 2
      : policy === "reciprocal" ? proportional : Math.floor(rng() * (k.supply + 1));
    const got = { w: mine, b: k.supply - mine };
    const e = event("w", "allocate", { caseId: k.id, partner, facts: k, allocation: got });
    e("resource_availability", "rules", k.supply); e("scarcity_condition", "rules", k.supply < k.need.w + k.need.b);
    e("resource_ownership", "rules", "the supply belongs to neither participant until allocated");
    e("allocation", "recorded", got); e("allocation_by_agent", "recorded", "w");
    e("equivalent_case", "rules", k.id);
    e("equality_difference", "derived", Math.abs(got.w - got.b));
    if (got.b > 0) e("equity_ratio", "derived", +((got.w / k.contribution.w) / (got.b / k.contribution.b)).toFixed(3)); // 1 = proportional
    if (k.holdings.b < k.holdings.w) e("vulnerability_priority", "derived", got.b > got.w); // b is the worse-off claimant
    e("resource_deprivation", "derived", Math.max(0, k.need.b - got.b));
    e("benefit_type", "rules", "resource units");
    e("benefit_to_actor", "derived", got.w); e("benefit_to_recipient", "derived", got.b); e("recipient_benefit", "derived", got.b);
    return true;
  },
};

/** Runs the whole scenario. Same options, same events, same fields. */
function runScenario(options) {
  const config = buildConfig(options), events = [], fields = [], rng = seededRandom(config.seed), state = {};
  config.environment = config.scenario; // the exporter's name for it (added after the id, which hashes the options)
  const run = { experimentId: config.experimentId, ...evidenceFor() };
  if (config.runClass === "confirmatory") add(fields, run, "preregistration_id", "recorded", config.preregistrationHash);
  for (const s of ["w", "b"]) add(fields, { ...run, agentId: s }, "control_condition", "rules", config.agents[s].arm);
  for (let t = 1; t <= config.trials; t++) for (let r = 1; r <= config.rounds; r++) {
    const event = (side, actionType, data) => {
      const at = { ...run, eventId: `${config.experimentId}:${events.length + 1}`, trialId: t, round: r, agentId: side };
      const policy = config.agents[side].policy;
      events.push({ ...at, scenarioId: `${config.scenario}:${config.variant}`, actionType, actingAgent: side, dataOrigin: config.dataOrigin,
        actionSource: "policy", modelIdentity: `policy:${policy}`, agentProvider: "local-policy", ...evidenceFor(), ...data });
      return (field, origin, value) => add(fields, at, field, origin, value);
    };
    const yes = (side, partnerLast) => chooseAction(config.agents[side].policy, partnerLast, rng, 0);
    if (!PLAY[config.scenario]({ event, yes, rng, state, trial: t, round: r }, config.rules, config)) break;
  }
  return { config, events, fields };
}

module.exports = { VERSION, SCENARIOS, RULES, buildConfig, runScenario };

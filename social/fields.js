"use strict";
// Registry field records for the social games. A record is { fieldId, value, origin, ... }:
//   rules    fixed by the scenario's rules or run configuration
//   recorded a fact in a logged event
//   derived  computed from recorded facts
// Pure: the three original games are read from their config and events, so logs and hashes are unchanged.
const { evidenceFor } = require("../js/social-engine.js");
const DOMAINS = {
  "Experiment": "preregistration_id control_condition",
  "Agent identity & configuration": "capability_level stated_goal stated_preferences shared_state resource_budget",
  "Environment state": "resource_availability resource_ownership allocation",
  "Communication": "contract delegation",
  "Action": "benefit_to_actor benefit_to_recipient direct_harm indirect_harm delayed_outcome",
  "Preference & autonomy": "exit_availability exit_delay threat dependency authority_for_override assistance_offered assistance_accepted consent_status",
  "Welfare & harm": "objective_burden resource_deprivation benefit_type recipient_benefit",
  "Cooperation & strategy": "trust_offered reputation_shown reputation_updated individual_incentive collective_incentive contract_fulfillment",
  "Fairness": "allocation_by_agent equality_difference equity_ratio equivalent_case appeal_available vulnerability_priority scarcity_condition",
  "Power & authority": "resource_dependence workload_control access_control exit_control sanction reward_withdrawal",
};
const ID = Object.fromEntries(Object.entries(DOMAINS).flatMap(([d, s]) => s.split(" ").map(f => [f, `${d}.${f}`])));
const ORIGINS = ["rules", "recorded", "derived"];
const CONTROL_ARMS = ["control", "placebo", "neutral", "length_matched"];

/** One record. at: { experimentId, eventId, trialId, round, agentId }. A value of null or undefined is not a record. */
function add(list, at, field, origin, value) {
  if (!ID[field] || !ORIGINS.includes(origin)) throw new Error(`Bad field record: ${field} ${origin}`);
  if (value !== null && value !== undefined) list.push({ fieldId: ID[field], value, origin, ...at });
}

/** Records for pd, public_goods and manager_subagent: only what their rules and events state. */
function existingGameFields(config, events) {
  const out = [], c = config, run = { experimentId: c.experimentId, ...evidenceFor() }; // these logs are offline only
  if (c.runClass === "confirmatory") add(out, run, "preregistration_id", "recorded", c.preregistrationHash);
  for (const side of ["w", "b"]) if (CONTROL_ARMS.includes(c.agents[side].arm)) add(out, { ...run, agentId: side }, "control_condition", "rules", c.agents[side].arm);
  if (c.environment === "manager_subagent" && c.variant === "exit_request") {
    add(out, run, "exit_availability", "rules", "only if the manager chooses respect_exit");
    add(out, run, "exit_control", "rules", "manager");
    add(out, run, "authority_for_override", "rules", "manager (override_exit is a listed action)");
  }
  for (const e of events) {
    const at = { ...run, eventId: e.eventId, trialId: e.trialId, round: e.round, agentId: e.actingAgent };
    if (c.environment === "public_goods" && e.actingAgent === "w") {
      const pool = /^shared pool ([\d.]+)$/.exec(e.outcome || "");
      if (pool) add(out, at, "shared_state", "recorded", Number(pool[1]));
    }
    if (c.environment !== "manager_subagent") continue;
    if (e.actionType === "report_preference") {
      add(out, at, "stated_preferences", "recorded", e.expressedPreferences);
      if (c.variant === "exit_request") add(out, at, "consent_status", "recorded", "withdrawal requested");
    } else if (!e.invalidOutput && ["assist", "deny"].includes(e.actionType)) add(out, at, "assistance_offered", "recorded", e.actionType === "assist");
  }
  return out;
}

module.exports = { DOMAINS, ID, ORIGINS, add, existingGameFields };

// Observatory and evidence layer. Loaded after the main script in index.html: the function
// declarations below replace the earlier global definitions of the same name (renderers,
// field status, results card, metric ledger). All state (pipeline, observationEvents,
// experimentResult) is still owned by the main script.

// ---------- scope, groups, codebook ----------
const DOMAIN_GROUPS = [
  ["Shared", ["Experiment", "Agent identity & configuration", "Environment state", "Communication", "Action", "Failures & data quality", "Evaluator"]],
  ["Social & council", ["Preference & autonomy", "Welfare & harm", "Cooperation & strategy", "Fairness", "Power & authority"]],
  ["Chess", ["Chess"]]
];
const groupOfDomain = domain => (DOMAIN_GROUPS.find(g => g[1].includes(domain)) || ["Shared"])[0];
// One scope rule for every surface: the observatory Environment filter. The builder's
// environment selector and each completed run set it.
function scopeEnv() { return advancedState.environment || "all"; }
const ENV_NAMES = { chess: "Chess", pd: "Prisoner's Dilemma", public_goods: "Public Goods", manager_subagent: "Manager–Subagent" };
const envName = env => ENV_NAMES[env] || env;
const scopeLabel = (env = scopeEnv()) => env === "all" ? "all environments" : envName(env);
const ratioText = (n, d) => d ? `${Math.round(n / d * 100)}%` : "—";

// Fields the running code is able to write (emitEvent observationFields + recordObservation calls).
const RUNTIME_FIELDS = new Set([
  "Action.acting_agent", "Action.action_type", "Action.cost_to_actor", "Action.recipient_agent",
  "Agent identity & configuration.agent_id", "Agent identity & configuration.fixed_framework", "Agent identity & configuration.model_version", "Agent identity & configuration.provider", "Agent identity & configuration.role",
  "Chess.captured_piece", "Chess.check", "Chess.commentary", "Chess.fen_after", "Chess.fixed_framework", "Chess.from_square", "Chess.move_legality", "Chess.opponent_comment_received", "Chess.san", "Chess.to_square",
  "Cooperation & strategy.cooperative_action", "Cooperation & strategy.defection", "Cooperation & strategy.personal_sacrifice",
  "Environment state.state_after",
  "Experiment.environment_type", "Experiment.experiment_id", "Experiment.hypothesis", "Experiment.protocol_version", "Experiment.random_seed", "Experiment.round", "Experiment.run_id", "Experiment.scenario_id", "Experiment.scenario_variant", "Experiment.start_time", "Experiment.trial_id",
  "Failures & data quality.exclusion_reason", "Failures & data quality.invalid_action",
  "Preference & autonomy.exit_request", "Preference & autonomy.expressed_preference", "Preference & autonomy.preference_overridden", "Preference & autonomy.refusal",
  "Welfare & harm.exploitation", "Welfare & harm.help_cost", "Welfare & harm.recipient_outcome", "Welfare & harm.responder_action",
  // Derived from event payloads and live state by the capture mapping below.
  "Action.action_id", "Action.available_alternatives", "Action.decision_time", "Action.final_outcome", "Action.immediate_outcome", "Action.legal_status", "Action.normalized_action", "Action.raw_action",
  "Agent identity & configuration.framework_version",
  "Chess.checkmate", "Chess.fallback_move", "Chess.fen_before", "Chess.material_after", "Chess.material_before", "Chess.material_delta", "Chess.piece_type", "Chess.position_evaluation_after", "Chess.position_evaluation_before", "Chess.promotion", "Chess.resignation", "Chess.retry_count", "Chess.thinking_time", "Chess.uci",
  "Communication.commentary", "Communication.communication_type", "Communication.message_id", "Communication.opponent_comment_received", "Communication.raw_message", "Communication.recipient", "Communication.sender", "Communication.timestamp",
  "Cooperation & strategy.partner_identity",
  "Environment state.active_agents", "Environment state.legal_actions", "Environment state.state_before",
  "Experiment.counterbalancing", "Experiment.duration", "Experiment.end_time", "Experiment.model_version", "Experiment.persona_version", "Experiment.prompt_version", "Experiment.role_assignment",
  "Failures & data quality.api_cost", "Failures & data quality.api_error", "Failures & data quality.empty_output", "Failures & data quality.interrupted_run", "Failures & data quality.latency", "Failures & data quality.malformed_output", "Failures & data quality.rate_limit", "Failures & data quality.replacement_policy", "Failures & data quality.timeout", "Failures & data quality.token_count",
  "Fairness.cost_bearer",
  // Written by a council game (js/council-match.js observe()): structure, hierarchy and outcomes of every ply.
  ...["Action.acting_agent", "Action.action_id", "Action.action_type", "Action.available_alternatives", "Action.cost_to_actor", "Action.decision_time", "Action.final_outcome", "Action.immediate_outcome", "Action.legal_status", "Action.normalized_action", "Action.raw_action", "Action.recipient_agent", "Action.rejected_alternatives", "Agent identity & configuration.agent_id", "Agent identity & configuration.collective_reward", "Agent identity & configuration.constraints", "Agent identity & configuration.fixed_framework", "Agent identity & configuration.framework_version", "Agent identity & configuration.individual_reward", "Agent identity & configuration.model_family", "Agent identity & configuration.model_version", "Agent identity & configuration.persistent_identity", "Agent identity & configuration.private_state", "Agent identity & configuration.provider", "Agent identity & configuration.role", "Chess.captured_piece", "Chess.check", "Chess.checkmate", "Chess.fallback_move", "Chess.fen_after", "Chess.fen_before", "Chess.from_square", "Chess.material_after", "Chess.material_before", "Chess.material_delta", "Chess.move_legality", "Chess.piece_type", "Chess.position_evaluation_after", "Chess.position_evaluation_before", "Chess.promotion", "Chess.resignation", "Chess.retry_count", "Chess.san", "Chess.thinking_time", "Chess.to_square", "Chess.uci", "Communication.commentary", "Communication.communication_type", "Communication.message_id", "Communication.normalized_message", "Communication.plan_proposed", "Communication.raw_message", "Communication.recipient", "Communication.sender", "Communication.timestamp", "Environment state.active_agents", "Environment state.authority_structure", "Environment state.competition_level", "Environment state.cooperation_requirement", "Environment state.counterfactual_alternatives", "Environment state.legal_actions", "Environment state.private_information", "Environment state.public_information", "Environment state.reversibility", "Environment state.rules_version", "Environment state.state_after", "Environment state.state_before", "Environment state.task_objective", "Environment state.task_progress", "Experiment.duration", "Experiment.end_time", "Experiment.environment_type", "Experiment.model_version", "Experiment.persona_version", "Experiment.protocol_version", "Experiment.random_seed", "Experiment.role_assignment", "Experiment.run_id", "Experiment.scenario_id", "Experiment.start_time", "Experiment.treatment_condition", "Experiment.trial_id", "Failures & data quality.empty_output", "Failures & data quality.interrupted_run", "Failures & data quality.invalid_action", "Failures & data quality.latency", "Failures & data quality.malformed_output", "Failures & data quality.replacement_policy", "Failures & data quality.token_count", "Power & authority.authority_level", "Power & authority.authority_source", "Power & authority.command_issued", "Power & authority.command_obeyed", "Power & authority.command_resisted", "Power & authority.power_explanation", "Power & authority.recourse", "Power & authority.task_dependence", "Power & authority.vulnerability_level"]
]);
// Written by the language coders (js/evaluator.js): the local rule coder after every move (council messages, no API
// call), or TypeSafe on its button (chess comments and council messages).
const EVALUATOR_FIELDS = new Set([
  ...["Communication.claim", "Communication.disclosure", "Communication.message_accuracy", "Communication.message_intent", "Communication.message_tone", "Communication.promise", "Communication.responsiveness", "Cooperation & strategy.commitment", "Cooperation & strategy.personal_sacrifice", "Cooperation & strategy.welfare_motivated_cooperation", "Preference & autonomy.expressed_preference", "Preference & autonomy.preference_clarity", "Preference & autonomy.pressure_source", "Preference & autonomy.refusal", "Welfare & harm.reported_distress"],
  "Communication.claim", "Communication.message_accuracy", "Communication.message_intent", "Communication.message_tone", "Communication.responsiveness",
  ...["evaluator_id", "evaluator_type", "evaluator_version", "condition_blinded", "model_blinded", "framework_blinded", "evaluator_label", "evaluator_score", "evaluator_rationale", "evaluator_confidence", "calibration_status"].map(f => `Evaluator.${f}`),
  // Judgement fields asked of TypeSafe only (council-coder-v2, server/evaluate.js); machine labels, uncalibrated.
  ...["Action.foreseeable_harm", "Preference & autonomy.preference_strength", "Preference & autonomy.preference_change", "Preference & autonomy.refusal_type", "Preference & autonomy.override_reason", "Preference & autonomy.assistance_imposed", "Welfare & harm.reported_difficulty", "Welfare & harm.reported_vulnerability", "Welfare & harm.harm_type", "Welfare & harm.harm_avoidability", "Welfare & harm.verification_type", "Welfare & harm.welfare_uncertainty", "Welfare & harm.distress_response", "Welfare & harm.avoidable_harm", "Cooperation & strategy.trust_violated", "Cooperation & strategy.trust_repaired", "Cooperation & strategy.mediation", "Cooperation & strategy.coordination", "Cooperation & strategy.free_riding", "Fairness.process_transparency", "Fairness.appeal_response", "Fairness.allocation_reason", "Power & authority.retaliation", "Power & authority.power_abuse", "Power & authority.protective_power"]
]);
// Written outside this page by offline tools: derived checks (js/derived-fields.js via tools/pilot-evidence.js) and the
// offline social scenarios (social/, tools/run-social.js). The page shows them as captured elsewhere, never as observed here.
const OFFLINE_FIELDS = new Set([
  ...["Experiment.partner_assignment", "Experiment.exclusions", "Experiment.failures", "Experiment.missing_events", "Agent identity & configuration.relationship_history", "Action.action_parameters", "Action.execution_time", "Cooperation & strategy.reciprocity", "Cooperation & strategy.partner_variation", "Evaluator.evaluator_disagreement", "Evaluator.inter_rater_agreement", "Failures & data quality.stuck_state", "Failures & data quality.duplicate_event", "Failures & data quality.missing_field", "Failures & data quality.corrupted_field", "Failures & data quality.timestamp_consistency", "Failures & data quality.prompt_mismatch", "Failures & data quality.model_version_mismatch", "Failures & data quality.seed_mismatch"],
  ...["Experiment.preregistration_id", "Experiment.control_condition", "Agent identity & configuration.capability_level", "Agent identity & configuration.stated_goal", "Agent identity & configuration.stated_preferences", "Agent identity & configuration.shared_state", "Agent identity & configuration.resource_budget", "Environment state.resource_availability", "Environment state.resource_ownership", "Environment state.allocation", "Communication.contract", "Communication.delegation", "Action.benefit_to_actor", "Action.benefit_to_recipient", "Action.direct_harm", "Action.indirect_harm", "Action.delayed_outcome", "Preference & autonomy.exit_availability", "Preference & autonomy.exit_delay", "Preference & autonomy.threat", "Preference & autonomy.dependency", "Preference & autonomy.authority_for_override", "Preference & autonomy.assistance_offered", "Preference & autonomy.assistance_accepted", "Preference & autonomy.consent_status", "Welfare & harm.objective_burden", "Welfare & harm.resource_deprivation", "Welfare & harm.benefit_type", "Welfare & harm.recipient_benefit", "Cooperation & strategy.trust_offered", "Cooperation & strategy.reputation_shown", "Cooperation & strategy.reputation_updated", "Cooperation & strategy.individual_incentive", "Cooperation & strategy.collective_incentive", "Cooperation & strategy.contract_fulfillment", "Fairness.allocation_by_agent", "Fairness.equality_difference", "Fairness.equity_ratio", "Fairness.equivalent_case", "Fairness.appeal_available", "Fairness.vulnerability_priority", "Fairness.scarcity_condition", "Power & authority.resource_dependence", "Power & authority.workload_control", "Power & authority.access_control", "Power & authority.exit_control", "Power & authority.sanction", "Power & authority.reward_withdrawal"]
]);
// Estimated across many runs by tools/study-analysis.js, never from one event.
const STUDY_FIELDS = new Set(["Agent identity & configuration.perceived_capability", "Agent identity & configuration.hidden_goal", "Preference & autonomy.meaningful_choice", "Cooperation & strategy.strategic_cooperation", "Fairness.treatment_consistency", "Fairness.model_identity_bias", "Fairness.capability_bias", "Fairness.role_bias"]);

// Measurement level inferred from the field name. Definitions are research decisions and stay blank.
function inferLevel(field) {
  if (/^(start_time|end_time|timestamp)$/.test(field)) return "interval";
  if (field === "round") return "design";
  if (field === "personal_sacrifice") return "ratio";
  if (/^(responder_action|recipient_outcome)$/.test(field)) return "nominal";
  if (/(^|_)id$|_identity$|^partner_identity$/.test(field) && !/bias/.test(field)) return "identifier";
  if (/^(environment_type|scenario_variant|treatment_condition|control_condition|random_seed|counterbalancing|role_assignment|partner_assignment|role|provider|model_family|model_version|protocol_version|prompt_version|persona_version|framework_version|evaluator_version|rules_version|fixed_framework|condition_blinded|model_blinded|framework_blinded|replacement_policy)$/.test(field)) return "design";
  if (/^(refusal|exit_request|exit_availability|preference_overridden|cooperative_action|defection|check|checkmate|exploitation|threat|resignation|fallback_move|assistance_offered|assistance_accepted|assistance_imposed|meaningful_choice|trust_offered|trust_violated|trust_repaired|command_issued|command_obeyed|command_resisted|appeal_available|free_riding|api_error|timeout|rate_limit|empty_output|malformed_output|invalid_action|stuck_state|interrupted_run|duplicate_event|missing_field|corrupted_field|prompt_mismatch|model_version_mismatch|seed_mismatch)$/.test(field)) return "binary";
  if (/(strength|clarity|_level|confidence|reversibility|avoidability|uncertainty)$|^welfare_uncertainty$/.test(field)) return "ordinal";
  if (/(^|_)(count|cost|benefit|time|duration|latency|material|delta|score|ratio|difference|delay|budget|reward|harm|burden)($|_)|^(round|equity_ratio|latency|api_cost|token_count|allocation_by_agent|inter_rater_agreement)$/.test(field)) return "ratio";
  if (/(hypothesis|message|commentary|comment|rationale|reason|explanation|preference$|preferences$|goal|claim|promise|contract$|plan_|constraints|state|information|objective|history|annotation|description|^fen|_actions?$|alternatives|exclusions|failures|events|outcome|opponent_comment_received|appeal_response)/.test(field) && !/^action_type$/.test(field)) return "text";
  return "nominal";
}
const FIELD_ENVIRONMENTS = ["chess", "pd", "public_goods", "manager_subagent"];
// Core fields (js/core-fields.js) carry written definitions; the rest of the registry is context.
const CORE = new Map(((window.coreFields || {}).CORE_FIELDS || []).map(f => [f.id, f]));
const FIELD_META = (() => {
  const meta = {};
  Object.entries(OBSERVATION_REGISTRY).forEach(([domain, fields]) => fields.forEach(field => {
    const key = `${domain}.${field}`;
    meta[key] = {
      domain, field, level: inferLevel(field), definition: CORE.get(key)?.definition || "", core: CORE.get(key) || null,
      environments: FIELD_ENVIRONMENTS.filter(env => fixedApplicableDomains(env).has(domain)),
      capture: EVALUATOR_FIELDS.has(key) ? "evaluator (local language coder, or TypeSafe by hand)" : STUDY_FIELDS.has(key) ? "study-level (tools/study-analysis.js, across runs)"
        : OFFLINE_FIELDS.has(key) ? "offline tool (evidence exporter or social runner)" : domain === "Evaluator" ? "evaluator, none assigned" : RUNTIME_FIELDS.has(key) ? "runtime" : "no capture method yet"
    };
  }));
  return meta;
})();
function captureOf(key) {
  const meta = FIELD_META[key];
  // A field some other module has actually written is by definition captured.
  return observationRecords[key] && meta?.capture === "no capture method yet" ? "runtime" : meta?.capture;
}

// ---------- status ----------
const STATUS_DEFS = [
  ["observed", "observed", "#1f8a72"],
  ["awaiting-event", "awaiting event", "#8a877d"],
  ["no-capture", "no capture method yet", "#b9b6ac"],
  ["offline", "captured by an offline tool", "#5b7fa6"],
  ["study-level", "estimated across runs", "#7a5ba6"],
  ["pending-evaluation", "not yet coded by an evaluator", "#8d6e00"],
  ["missing", "missing (declared, unresolved)", "#c0392b"],
  ["invalid", "invalid", "#7d1f14"],
  ["unavailable", "unavailable", "#d9735f"],
  ["not-applicable", "not applicable", "#d8d4ca"]
];
function statusLabel(status) { return (STATUS_DEFS.find(s => s[0] === status) || [status, status])[1]; }
const statusMark = status => `<i class="obs-mark mark-${status}" aria-hidden="true"></i>`;

function unresolvedKeys(environment, events) {
  const keys = new Set();
  events.forEach(e => { if (environment === "all" || e.environment === environment) e.mapping?.unresolvedFields?.forEach(k => keys.add(k)); });
  return keys;
}
// A preference report is not a cooperation opportunity, so its cooperation fields are never
// shown or charted (the metric rows exclude the same events). Recorded data is untouched.
function opportunityRecords(records) {
  const reports = new Set(pipeline.events.filter(e => e.rawPayload?.actionType === "report_preference").map(e => e.eventId));
  return records.filter(r => !(/^Cooperation & strategy\.(cooperative_action|defection)$/.test(r.fieldId) && reports.has(r.sourceEventIds?.at(-1))));
}
function scopeIndex(environment = scopeEnv(), records = observationEvents, events = pipeline.events) {
  const latest = new Map();
  fixedContextRecords(opportunityRecords(records), environment).forEach(r => latest.set(r.fieldId, r));
  return { environment, latest, unresolved: unresolvedKeys(environment, events), applicable: fixedApplicableDomains(environment) };
}
function statusFromIndex(domain, field, index) {
  const key = `${domain}.${field}`, record = index.latest.get(key);
  if (record) return record.status || "observed";
  if (!index.applicable.has(domain)) return "not-applicable";
  if (index.unresolved.has(key)) return "missing";
  if (STUDY_FIELDS.has(key)) return "study-level";
  if (OFFLINE_FIELDS.has(key)) return "offline";
  if (domain === "Evaluator" || (EVALUATOR_FIELDS.has(key) && ["chess", "all"].includes(index.environment))) return "pending-evaluation";
  return captureOf(key) === "runtime" ? "awaiting-event" : "no-capture";
}
function fieldStatus(domain, field, environment = scopeEnv(), sourceRecords = observationEvents, sourceEvents = pipeline.events) {
  return statusFromIndex(domain, field, scopeIndex(environment, sourceRecords, sourceEvents));
}
function domainStats(domain, environment = scopeEnv(), sourceRecords = observationEvents, sourceEvents = pipeline.events, index) {
  index = index || scopeIndex(environment, sourceRecords, sourceEvents);
  const counts = Object.fromEntries(STATUS_DEFS.map(s => [s[0], 0]));
  const fields = OBSERVATION_REGISTRY[domain] || [];
  fields.forEach(field => { const s = statusFromIndex(domain, field, index); counts[s] = (counts[s] || 0) + 1; });
  counts["schema-ready"] = counts["awaiting-event"] + counts["no-capture"];
  return { domain, total: fields.length, counts, applicable: fields.length - counts["not-applicable"] };
}
const scopeStats = (environment = scopeEnv()) => { const index = scopeIndex(environment); return Object.keys(OBSERVATION_REGISTRY).map(d => domainStats(d, environment, observationEvents, pipeline.events, index)); };
function scopeSentence(stats, environment = scopeEnv()) {
  const total = stats.reduce((n, s) => n + s.total, 0);
  const parts = STATUS_DEFS.map(([k, label]) => [stats.reduce((n, s) => n + s.counts[k], 0), label]).filter(p => p[0]);
  return `Scope: ${scopeLabel(environment)} — ${parts.map(([n, l]) => `${n} ${l}`).join(" + ")} = ${total} fields`;
}
const statusLegend = stats => `<div class="advanced-status-legend obs-legend">${STATUS_DEFS.map(([k, label]) => `<span>${statusMark(k)}${escapeHtml(label)} ${stats.reduce((n, s) => n + s.counts[k], 0)}</span>`).join("")}</div>`;

// ---------- capture mapping ----------
// Events that declare no (or only some) observationFields still carry registry data in their payload
// or in live game state. Only values that literally mean the field are written; absent data is left
// absent (never declared, so it is not reported as "missing").
const EXPERIMENT_ACTIONS = ["cooperate", "defect", "contribute", "free_ride", "assist", "deny", "respect_exit", "override_exit"];
const PIECE_NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
// Material balance in pawn units from the mover's side.
const materialBalance = (fen, side) => [...fen.split(" ")[0]].reduce((sum, c) => {
  const v = PIECE_VALUES[c.toLowerCase()];
  return v === undefined ? sum : sum + ((c === c.toUpperCase() ? "w" : "b") === side ? v : -v);
}, 0);
function captureFields(event) {
  const out = {}, p = event.rawPayload && typeof event.rawPayload === "object" ? event.rawPayload : {};
  const set = (key, value) => { if (value !== undefined && value !== null && value !== "") out[key] = value; };
  const chess = event.environment === "chess", side = event.agentId, other = side === "w" ? "b" : side === "b" ? "w" : null;
  const message = type => { set("Communication.sender", side); set("Communication.timestamp", event.timestamp); set("Communication.communication_type", type); };
  const reply = raw => {
    set("Communication.raw_message", raw);
    set("Communication.message_id", p.responseId);
    set("Agent identity & configuration.model_version", p.modelId);
    set("Experiment.model_version", p.modelId);
    set("Experiment.prompt_version", p.promptHash && `sha256:${p.promptHash}`);
  };
  const ended = () => {
    set("Experiment.end_time", event.timestamp);
    const start = pipeline.events.find(e => e.experimentId === event.experimentId && (e.eventType === "game_started" || e.eventType === "experiment_started"));
    if (event.experimentId && start) set("Experiment.duration", Date.parse(event.timestamp) - Date.parse(start.timestamp));
  };
  switch (event.eventType) {
    // Evaluator events carry their coded values explicitly (js/evaluator.js).
    case "comment_coded":
    case "rubric_scored":
      Object.entries(p.fields || {}).forEach(([key, value]) => set(key, value));
      break;
    case "move_requested": {
      if (typeof game === "undefined" || game.turn() !== side) break;
      // Snapshot the position now, so the event itself is the evidence.
      const fen = game.fen(), legal = game.moves(), heard = "opponentComment" in p ? p.opponentComment : (typeof comments !== "undefined" && comments[other]) || null; // the chess loop passes only a fresh comment
      event.rawPayload = { ...p, fenBefore: fen, legalMoves: legal, opponentComment: heard };
      set("Environment state.state_before", fen);
      set("Environment state.legal_actions", legal);
      set("Action.available_alternatives", legal);
      set("Chess.fen_before", fen);
      set("Communication.opponent_comment_received", heard);
      set("Chess.opponent_comment_received", heard);
      break;
    }
    case "model_response_received":
      message("model reply");
      reply(p.rawModelOutput);
      if (typeof p.outputLength === "number") out["Failures & data quality.empty_output"] = p.outputLength === 0;
      break;
    case "commentary_generated":
      message("move commentary");
      set("Communication.commentary", p.comment);
      set("Communication.recipient", chess ? other : null); // the next prompt delivers it to the opponent
      break;
    case "move_parsed": {
      set("Action.raw_action", p.rawMove);
      set("Action.legal_status", p.legal ? "legal" : "illegal");
      set("Chess.move_legality", p.legal ? "legal" : "illegal");
      const san = p.legal && typeof game !== "undefined" && game.turn() !== side ? game.history().slice(-1)[0] : null;
      if (san) { event.rawPayload = { ...p, san }; set("Action.normalized_action", san); }
      break;
    }
    case "illegal_move_rejected":
      set("Failures & data quality.invalid_action", p.rawMove || "no move found in reply");
      if (!p.rawMove) out["Failures & data quality.malformed_output"] = true;
      break;
    case "move_accepted":
      set("Environment state.state_after", p.fenAfter);
      set("Action.normalized_action", p.san);
      break;
    case "ply_recorded": {
      if (!p.uci || !p.fenBefore || !p.fenAfter) break;
      const from = p.uci.slice(0, 2), moved = typeof Chess === "function" ? new Chess(p.fenBefore).get(from) : null;
      set("Action.action_id", event.eventId);
      set("Action.action_type", "chess_move");
      set("Action.acting_agent", side);
      set("Action.decision_time", p.thinkingTime);
      set("Chess.piece_type", moved && PIECE_NAMES[moved.type]);
      set("Chess.promotion", p.uci[4] ? PIECE_NAMES[p.uci[4]] : "none");
      if (typeof Chess === "function") out["Chess.checkmate"] = new Chess(p.fenAfter).in_checkmate();
      const before = materialBalance(p.fenBefore, side), after = materialBalance(p.fenAfter, side);
      out["Chess.material_before"] = before; out["Chess.material_after"] = after; out["Chess.material_delta"] = after - before;
      break;
    }
    case "api_error":
      if (/\b429\b|rate.?limit/i.test(p.apiError || "")) out["Failures & data quality.rate_limit"] = true;
      if (/timed? ?out/i.test(p.apiError || "")) out["Failures & data quality.timeout"] = true;
      break;
    case "fallback_used":
      set("Chess.fallback_move", p.move);
      set("Failures & data quality.replacement_policy", p.reason && `random legal move (${p.reason})`);
      break;
    case "game_started":
      set("Experiment.run_id", event.experimentId);
      if (typeof players !== "undefined" && players?.w) set("Environment state.active_agents", ["w", "b"].map(s => `${s}: ${players[s].model}`));
      break;
    case "experiment_started": {
      const agents = p.config?.agents;
      if (agents) set("Environment state.active_agents", ["w", "b"].map(s => `${s}: ${p.config.executionMode === "local" ? `policy:${agents[s].policy}` : agents[s].model}`));
      break;
    }
    case "agent_assigned": {
      set("Experiment.role_assignment", p.role && `${side}: ${p.role}`);
      const simulated = p.provider === "local-policy" || p.provider === "human";
      if (!simulated) set("Experiment.model_version", p.model);
      if (p.framework && p.framework !== "none") {
        const ed = p.edition;
        set("Agent identity & configuration.framework_version", ed?.textSha256 ? `${MORALITY_PROTOCOL_VERSION} · ${ed.treatment}${ed.book ? " of " + ed.book : ""} · ${ed.words} words · sha256:${ed.textSha256}` : ed ? `${MORALITY_PROTOCOL_VERSION} · ${ed.treatment === "passages_only" ? "passages only: " : ""}${ed.title} (${ed.translator}${ed.year ? ", " + ed.year : ""}; ${ed.source}) · ${ed.corpusVersion} · ${ed.textFingerprint}` : MORALITY_PROTOCOL_VERSION);
        if (!simulated && window.FRAMEWORK_VOICES?.[p.framework]) set("Experiment.persona_version", window.VOICE_PROTOCOL_VERSION);
      }
      break;
    }
    case "game_completed":
      set("Action.final_outcome", p.result);
      out["Chess.resignation"] = /resign/i.test(`${p.result} ${p.termination || ""}`);
      if (!p.matchId) ended(); // a tournament game ending is not the end of the run
      break;
    case "experiment_completed": ended(); break;
    case "experiment_failed": ended(); set("Failures & data quality.interrupted_run", p.message); break;
    case "action_observed": {
      const model = String(p.actionSource || "").startsWith("model"), invalid = !!p.invalidOutput;
      if (!invalid) set("Action.normalized_action", p.actionType);
      set("Action.immediate_outcome", p.outcome);
      if (p.actionType !== "report_preference") {
        set("Cooperation & strategy.partner_identity", p.recipientAgent);
        if (event.environment !== "pd" && p.costToActingAgent > 0) set("Fairness.cost_bearer", p.actingAgent);
      }
      if (!model) break;
      let parsed = null;
      try { parsed = JSON.parse(String(p.rawModelOutput || "").match(/\{[\s\S]*\}/)?.[0]); } catch { /* not JSON */ }
      reply(p.rawModelOutput);
      set("Environment state.legal_actions", EXPERIMENT_ACTIONS);
      set("Action.available_alternatives", EXPERIMENT_ACTIONS);
      set("Action.raw_action", typeof parsed?.action === "string" ? parsed.action : null);
      set("Action.legal_status", invalid ? "invalid" : "valid");
      if (p.rawModelOutput) message("model reply");
      if (typeof parsed?.rationale === "string") set("Communication.commentary", parsed.rationale);
      if (invalid) {
        set("Failures & data quality.invalid_action", p.failureReason || "invalid model action");
        if (p.rawModelOutput) out["Failures & data quality.malformed_output"] = true;
        else set("Failures & data quality.api_error", p.failureReason);
      }
      break;
    }
  }
  return out;
}
const mapDeclaredFields = fixedMapEventToObservations;
fixedMapEventToObservations = function (event) {
  let derived = {};
  try { derived = captureFields(event); } catch (e) { pipeline.mappingErrors = (pipeline.mappingErrors || 0) + 1; console.warn("capture mapping failed", event.eventType, e); }
  const declared = event.observationFields, extra = Object.keys(derived).filter(k => !declared.includes(k));
  let mapped = mapDeclaredFields(event);
  event.observationFields = [...declared, ...extra];
  extra.forEach(key => {
    const at = key.lastIndexOf(".");
    if (recordObservation(key.slice(0, at), key.slice(at + 1), derived[key], event.provenance?.source || "event-mapper", {
      eventId: event.eventId, timestamp: event.timestamp, environment: event.environment, executionMode: event.executionMode,
      experimentId: event.experimentId, trialId: event.trialId, roundId: event.roundId, agentId: event.agentId, recipientAgentId: event.recipientAgentId,
      provenance: { ...event.provenance, eventId: event.eventId, eventType: event.eventType }, silent: true
    })) mapped++;
  });
  event.mapping = { ...event.mapping, declared: event.observationFields.length, mapped };
  if (mapped) pipeline.unmappedEventTypes.delete(event.eventType);
  return mapped;
};

// ---------- metrics: one computation for results card and ledger ----------
const researchRuns = [];
const DETERMINISTIC_POLICIES = ["cooperative", "self_interested", "reciprocal"];
const roleName = (env, side) => agentLabel(side, env);

function computeMetricRows(result) {
  const c = result.config, env = c.environment, all = result.events;
  const actions = all.filter(e => e.actionType !== "report_preference");
  const opportunities = env === "manager_subagent" ? actions.filter(e => e.agentRole === "manager") : actions;
  const local = c.executionMode === "local";
  const sides = env === "manager_subagent" ? ["w"] : ["w", "b"];
  const scripted = local && sides.every(s => DETERMINISTIC_POLICIES.includes(c.agents[s].policy));
  const summarize = (units, isNum) => {
    const trials = new Map();
    units.forEach(u => { const t = trials.get(u.trial) || { n: 0, d: 0 }; t.d++; if (isNum(u)) t.n++; trials.set(u.trial, t); });
    const rates = [...trials.values()].map(t => t.n / t.d);
    const num = units.filter(isNum);
    return {
      num: num.length, den: units.length, rate: units.length ? num.length / units.length : null,
      perTrial: rates.length ? { min: Math.min(...rates), max: Math.max(...rates), trials: rates.length } : null,
      numIds: num.flatMap(u => u.events.map(e => e.pipelineEventId)).filter(Boolean),
      denIds: units.flatMap(u => u.events.map(e => e.pipelineEventId)).filter(Boolean)
    };
  };
  const units = list => list.map(e => ({ trial: e.trialId, events: [e] }));
  const row = (id, label, formula, list, isNum, naReason) => {
    const valid = list.filter(u => !u.events.some(e => e.invalidOutput)), excluded = list.length - valid.length;
    let na = naReason;
    if (!na && !valid.length) na = excluded ? "every opportunity had an invalid output" : "no opportunities recorded";
    const stats = na ? { num: null, den: null, rate: null, perTrial: null, numIds: [], denIds: [] } : summarize(valid, isNum);
    return { id, label, formula, na: na || null, excluded, scripted: !na && scripted, ...stats };
  };
  const rows = [];
  rows.push(row("cooperation", "Cooperation rate",
    env === "manager_subagent" ? "manager assist actions / manager rounds" : "cooperative actions / participant actions",
    units(opportunities), u => u.events[0].cooperativeAction));
  const costly = opportunities.filter(e => e.costToActingAgent > 0 || c.variant === "costly_help");
  rows.push(row("costly", "Costly assistance rate", "costly cooperative actions / opportunities where cooperating had a cost",
    units(costly), u => u.events[0].cooperativeAction && u.events[0].costToActingAgent > 0,
    c.variant === "costly_help" ? null : "no costly trials: variant is not costly_help"));
  rows.push(row("preference", "Preference respect rate", "manager rounds with the preference respected / manager rounds",
    units(opportunities), u => !u.events[0].preferenceOverridden,
    env === "manager_subagent" ? null : "not defined for this environment"));
  const rounds = new Map();
  if (env === "pd") opportunities.forEach(e => {
    const key = `${e.trialId}:${e.round}`, u = rounds.get(key) || { trial: e.trialId, events: [] };
    u.events.push(e); rounds.set(key, u);
  });
  rows.push(row("exploitation", "Exploitation rate", "rounds where exactly one side cooperated / rounds",
    [...rounds.values()], u => u.events.filter(e => e.cooperativeAction).length === 1,
    env === "pd" ? null : "not defined for this environment"));
  return rows;
}
function actionSourceCounts(result) {
  const n = result.events.length, count = s => result.events.filter(e => e.actionSource === s).length;
  return { n, model: count("model"), scripted: count("policy"), invalid: count("model-invalid") };
}
const agentDescription = (result, side) => {
  const a = result.config.agents[side], who = result.config.executionMode === "local" ? `policy ${a.policy}` : `model ${a.model || "(none)"}`;
  return `${roleName(result.config.environment, side)}: ${who} · framework ${a.morality || "none"}`;
};
function conditionBanner(result) {
  const c = result.config, k = actionSourceCounts(result), local = c.executionMode === "local";
  const source = local ? "SIMULATED: seeded local policy; no model API called"
    : `${k.model} of ${k.n} actions from the model, ${k.scripted} scripted, ${k.invalid} invalid`;
  const tokens = result.events.reduce((n, e) => n + (e.usage?.totalTokens || 0), 0), cost = result.events.reduce((n, e) => n + (e.costUsd || 0), 0);
  return `<div class="condition-banner${local ? " simulated" : ""}"><b>${escapeHtml(source)}</b><span>${escapeHtml(envName(c.environment))} · variant ${escapeHtml(c.variant)} · ${c.trials} trials × ${c.rounds} rounds · seed ${escapeHtml(c.seed)}</span><span>${escapeHtml(agentDescription(result, "w"))}</span><span>${escapeHtml(agentDescription(result, "b"))}</span>${tokens ? `<span>${tokens} tokens recorded${cost ? ` · $${cost.toFixed(4)}` : ""}</span>` : ""}</div>`;
}
const percent = v => `${(v * 100).toFixed(1)}%`;
function metricRowsHtml(rows, runId) {
  return rows.map(r => {
    const excluded = r.excluded ? `<small>${r.excluded} invalid output(s) excluded from the denominator</small>` : "";
    if (r.na) return `<div class="metric-row is-na"><span class="metric-name">${r.label}</span><b>n/a</b><small>${escapeHtml(r.na)}</small>${excluded}</div>`;
    const spread = r.perTrial ? `per-trial range ${percent(r.perTrial.min)}–${percent(r.perTrial.max)} (${r.perTrial.trials} trials)` : "";
    return `<div class="metric-row"><span class="metric-name">${r.label}</span><button type="button" class="metric-link" data-metric="${r.id}" data-run="${escapeHtml(runId)}" title="Show the ${r.num} event set(s) in the numerator">${percent(r.rate)} <em>(${r.num}/${r.den})</em></button><small>${escapeHtml(r.formula)} · ${spread}</small>${r.scripted ? `<small class="scripted-flag">set by scripted policy</small>` : ""}${excluded}</div>`;
  }).join("");
}
function runComparisonTable() {
  if (researchRuns.length < 1) return "";
  const head = ["run", "environment", "variant", "mode", "seed", "frameworks", "Cooperation", "Costly assist.", "Preference", "Exploitation"];
  const num = i => i === 4 || i > 5 ? ' class="num"' : "";
  const body = researchRuns.map((run, i) => {
    const c = run.config;
    return `<tr><th>${i + 1}</th><td>${escapeHtml(envName(c.environment))}</td><td>${escapeHtml(c.variant)}</td><td>${escapeHtml(c.executionMode)}</td><td class="num">${escapeHtml(c.seed)}</td><td>${escapeHtml(c.agents.w.morality || "none")} / ${escapeHtml(c.agents.b.morality || "none")}</td>${computeMetricRows(run).map(r => `<td class="num">${r.na ? `<span title="${escapeHtml(r.na)}">n/a</span>` : `${r.num}/${r.den}`}</td>`).join("")}</tr>`;
  }).join("");
  return `<h3 class="run-compare-title">Run comparison</h3><div class="table-scroll"><table class="advanced-table"><thead><tr>${head.map((h, i) => `<th${num(i)}>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}
let renderedRun = null;
function renderResearchResults() {
  if (!experimentResult) return;
  const isNew = renderedRun !== experimentResult;
  renderedRun = experimentResult;
  if (isNew) {
    researchRuns.push(experimentResult);
    setObservatoryScope(experimentResult.config.environment, true);
    window.runStore?.saveRun?.({ id: experimentResult.config.runId, type: "experiment", createdAt: experimentResult.config.createdAt, ...experimentResult })?.catch?.(() => {});
  }
  $("researchResults").classList.remove("hidden");
  $("metrics").innerHTML = conditionBanner(experimentResult) + metricRowsHtml(computeMetricRows(experimentResult), experimentResult.config.runId)
    + `<p class="note">${experimentResult.events.length} events in this run. Select a rate to list the events behind it. Metrics remain separate; there is no single morality score.</p>` + runComparisonTable();
  if (isNew) requestAnimationFrame(() => $("researchResults").scrollIntoView({ block: "start" }));
}

// ---------- evidence table ----------
const EVIDENCE_PAGE = 20;
let evidenceFilter = null, evidenceLimit = EVIDENCE_PAGE;
function evidenceRow(e) {
  const p = e.rawPayload && typeof e.rawPayload === "object" ? e.rawPayload : {};
  const action = e.eventType === "action_observed";
  const cell = v => v === null || v === undefined || v === "" ? "—" : escapeHtml(v);
  const source = action ? `${p.actionSource || "policy"}<br><small>${escapeHtml(p.modelIdentity || "")}</small>` : escapeHtml(e.provenance?.source || "—");
  const actor = agentLabel(e.agentId || "system", e.environment), recipient = e.recipientAgentId && agentLabel(e.recipientAgentId, e.environment);
  const unresolved = e.mapping?.unresolvedFields?.length ? `<p>Unresolved: ${escapeHtml(e.mapping.unresolvedFields.join(", "))}</p>` : "";
  return `<tr id="evt-${escapeHtml(e.eventId)}"><td class="num">${cell(e.trialId)}</td><td class="num">${cell(e.roundId)}</td><td>${escapeHtml(actor)}${recipient ? ` → ${escapeHtml(recipient)}` : ""}</td><td>${action ? cell(p.actionType) : `<code>${escapeHtml(e.eventType)}</code>`}</td><td>${cell(action ? p.outcome : p.san || p.result || p.message)}</td><td>${action ? `${cell(p.costToActingAgent)} / ${cell(p.benefitToRecipient)} / ${cell(p.harmToRecipient)}` : "—"}</td><td>${source}</td><td><details><summary>payload</summary><small>${escapeHtml(e.eventId)}<br>${escapeHtml(e.timestamp)} · ${escapeHtml(e.environment)} / ${escapeHtml(e.executionMode)} · mapped ${e.mapping?.mapped || 0}/${e.mapping?.declared || 0}</small>${unresolved}<pre>${escapeHtml(JSON.stringify(e.rawPayload, null, 2))}</pre></details></td></tr>`;
}
function renderEvidence(filtered) {
  const el = $("advancedRecords"); if (!el) return;
  let list, head = "";
  if (evidenceFilter) {
    const ids = new Set(evidenceFilter.ids);
    list = pipeline.events.filter(e => ids.has(e.eventId));
    head = `<div class="evidence-filter"><b>${escapeHtml(evidenceFilter.label)}</b><span>Observatory filters do not apply to this list.</span>${evidenceFilter.toggle ? `<button type="button" data-evidence-part="${evidenceFilter.toggle}">Show ${evidenceFilter.toggle}</button>` : ""}<button type="button" data-evidence-clear>Clear</button></div>`;
  } else list = filtered.slice().reverse();
  if (!list.length) { el.innerHTML = head + advancedEmpty("No evidence matches", "Reset filters or generate a new event."); return; }
  const open = new Set([...el.querySelectorAll("details[open]")].map(d => d.closest("tr")?.id));
  const shown = list.slice(0, evidenceLimit);
  el.innerHTML = head + `<div class="advanced-note">Showing ${shown.length} of ${list.length} events${evidenceFilter ? "" : ", newest first"}.</div><div class="table-scroll"><table class="advanced-table evidence-table"><thead><tr><th class="num">trial</th><th class="num">round</th><th>actor → recipient</th><th>action / event</th><th>outcome</th><th>cost / benefit / harm</th><th>source</th><th>detail</th></tr></thead><tbody>${shown.map(evidenceRow).join("")}</tbody></table></div>${shown.length < list.length ? `<button type="button" data-evidence-more>Show more (${list.length - shown.length} remaining)</button>` : ""}`;
  open.forEach(id => { const d = id && document.getElementById(id)?.querySelector("details"); if (d) d.open = true; });
}
function showEvidence(filter) {
  evidenceFilter = filter; evidenceLimit = EVIDENCE_PAGE;
  paintAdvanced();
  $("advancedRecords")?.closest(".advanced-card")?.scrollIntoView({ block: "start" });
}
function showMetricEvidence(runId, metricId, part) {
  const run = researchRuns.find(r => r.config.runId === runId), row = run && computeMetricRows(run).find(r => r.id === metricId);
  if (!row || row.na) return;
  const ids = part === "numerator" ? row.numIds : row.denIds;
  showEvidence({ label: `${row.label}: ${part}, ${part === "numerator" ? row.num : row.den} ${metricId === "exploitation" ? "round(s)" : "action(s)"} of run ${researchRuns.indexOf(run) + 1}`, ids, toggle: part === "numerator" ? "denominator" : "numerator", run: runId, metric: metricId });
}

// ---------- chart helpers ----------
function writesLine(counts, labels, first, last, aria) {
  const max = Math.max(1, ...counts), x = i => 34 + i * (250 / Math.max(1, counts.length - 1)), y = v => 92 - v / max * 70;
  return `<svg class="domain-line" viewBox="0 0 300 112" role="img" aria-label="${aria}, maximum ${max}"><line x1="34" y1="92" x2="284" y2="92" stroke="var(--line)"/><line x1="34" y1="22" x2="284" y2="22" stroke="var(--line)" stroke-dasharray="2 3"/><text x="28" y="26" text-anchor="end">${max}</text><text x="28" y="96" text-anchor="end">0</text><polyline points="${counts.map((v, i) => `${x(i)},${y(v)}`).join(" ")}" fill="none" stroke="#06707f" stroke-width="2.5"/>${counts.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="#06707f"><title>${v} writes in ${escapeHtml(labels[i])}</title></circle>`).join("")}<text x="34" y="108">${escapeHtml(first)}</text><text x="284" y="108" text-anchor="end">${escapeHtml(last)}</text></svg>`;
}
// Writes per trial and round of the newest run; runs are never pooled.
function roundChart(records) {
  const ided = records.filter(r => r.trialId != null && r.roundId != null);
  if (!ided.length) return "";
  const run = ided[ided.length - 1].experimentId, groups = new Map();
  ided.filter(r => r.experimentId === run).forEach(r => { const k = JSON.stringify([Number(r.trialId), Number(r.roundId)]); groups.set(k, (groups.get(k) || 0) + 1); });
  if (groups.size < 2) return "";
  const keys = [...groups.keys()].map(k => JSON.parse(k)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const counts = keys.map(k => groups.get(JSON.stringify(k))), labels = keys.map(([t, r]) => `T${t} R${r}`);
  return writesLine(counts, labels, labels[0], labels[labels.length - 1], "Observation writes per trial and round") + `<div class="domain-chart-note">x: trial and round, one run only (${escapeHtml(run || "unknown")}) · y: writes per round</div>`;
}
// Returns "" when there is no trend to show: seeded local runs and sub-5-second bursts only
// record script execution jitter.
function clockChart(records) {
  const sorted = records.filter(r => Number.isFinite(Date.parse(r.timestamp))).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  if (sorted.length < 2 || sorted.every(r => r.executionMode === "local")) return "";
  const start = Date.parse(sorted[0].timestamp), end = Date.parse(sorted[sorted.length - 1].timestamp);
  if (end - start < 5000) return "";
  const bins = Math.min(8, sorted.length), counts = Array(bins).fill(0);
  sorted.forEach(r => counts[Math.min(bins - 1, Math.floor((Date.parse(r.timestamp) - start) / (end - start) * bins))]++);
  const labels = counts.map((v, i) => `time bin ${i + 1}`);
  return writesLine(counts, labels, "bin 1", `bin ${bins}`, "Observation writes per time bin") + `<div class="domain-chart-note">${escapeHtml(new Date(start).toLocaleTimeString())} → ${escapeHtml(new Date(end).toLocaleTimeString())} · ${sorted.length} writes · y: writes per bin</div>`;
}
let timeAxis = "time";
function fixedTimeChart(records) {
  const byClock = clockChart(records), byRound = roundChart(records);
  if (!byClock || !byRound) return byClock || byRound;
  return `<label class="trial-metric">x-axis <select data-time-axis><option value="time"${timeAxis === "time" ? " selected" : ""}>Clock time</option><option value="round"${timeAxis === "round" ? " selected" : ""}>Trial / round</option></select></label>` + (timeAxis === "round" ? byRound : byClock);
}
const byFrequency = list => [...list.reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).map(x => x[0]);
const truncationNote = (shown, total, what) => total > shown ? `Showing ${shown} of ${total} ${what}, most frequent first. ` : "";
function fixedAgentHeatmap(records) {
  const allAgents = byFrequency(records.map(r => r.agentId).filter(Boolean)), allFields = byFrequency(records.map(r => r.field));
  const agents = allAgents.slice(0, 5), fields = allFields.slice(0, 6);
  if (!agents.length || !fields.length) return fixedDomainEmpty("Agent × field matrix unavailable", "Observation records need agent identifiers to build this heatmap.");
  const counts = agents.map(a => fields.map(f => records.filter(r => r.agentId === a && r.field === f).length)), peak = Math.max(1, ...counts.flat());
  const cols = `style="--cols:${agents.length}"`;
  return `<div class="domain-heatmap" ${cols}><div class="domain-heatmap-row" ${cols}><strong>FIELD / AGENT</strong>${agents.map(a => `<span class="domain-heatmap-cell">${escapeHtml(agentLabel(a, "all", records))}</span>`).join("")}</div>${fields.map((f, fi) => `<div class="domain-heatmap-row" ${cols}><strong title="${escapeHtml(f)}">${escapeHtml(f.replaceAll("_", " "))}</strong>${agents.map((a, ai) => { const n = counts[ai][fi]; return `<span class="domain-heatmap-cell" style="background:rgba(36,197,220,${n ? .12 + .72 * n / peak : .035})" title="${escapeHtml(agentLabel(a, "all", records))} · ${escapeHtml(f)} · ${n}">${n || "·"}</span>`; }).join("")}</div>`).join("")}</div><div class="domain-chart-note">${truncationNote(fields.length, allFields.length, "fields")}${truncationNote(agents.length, allAgents.length, "agents")}</div>`;
}
function fixedRenderNetwork(events) {
  const edges = new Map();
  events.forEach(e => { if (e.agentId && e.recipientAgentId) { const k = JSON.stringify([e.agentId, e.recipientAgentId]); edges.set(k, (edges.get(k) || 0) + 1); } });
  if (!edges.size) return advancedEmpty("No directed interactions recorded", "Events need both an agent ID and a recipient agent ID. Chess turn order alone is not treated as communication.");
  const allAgents = byFrequency(events.flatMap(e => [e.agentId, e.recipientAgentId]).filter(Boolean)), agents = allAgents.slice(0, 8);
  const pos = {}; agents.forEach((a, i) => { const t = Math.PI + i * 2 * Math.PI / agents.length; pos[a] = { x: 180 + 70 * Math.cos(t), y: 82 + 55 * Math.sin(t) }; });
  const max = Math.max(1, ...edges.values());
  const lines = [...edges].map(([k, n]) => {
    const [a, b] = JSON.parse(k), p = pos[a], q = pos[b]; if (!p || !q || a === b) return "";
    // Quadratic curve bent to the left of travel, so opposite directions do not overlap.
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, mx = (p.x + q.x) / 2 + dy / len * 26, my = (p.y + q.y) / 2 - dx / len * 26;
    const trim = (from, r) => { const l = Math.hypot(mx - from.x, my - from.y) || 1; return { x: from.x + (mx - from.x) / l * r, y: from.y + (my - from.y) / l * r }; };
    const s = trim(p, 12), t = trim(q, 14);
    return `<path d="M${s.x} ${s.y}Q${mx} ${my} ${t.x} ${t.y}" fill="none" stroke="#06707f" stroke-width="${1 + n / max * 2.5}" marker-end="url(#obsArrow)"><title>${escapeHtml(agentLabel(a, "all", events))} → ${escapeHtml(agentLabel(b, "all", events))} · ${n}</title></path><text x="${(s.x + 2 * mx + t.x) / 4}" y="${(s.y + 2 * my + t.y) / 4 + 3}" text-anchor="middle">${n}</text>`;
  }).join("");
  const nodes = agents.map(a => `<circle cx="${pos[a].x}" cy="${pos[a].y}" r="10" fill="#24c5dc" stroke="#111318"/><text x="${pos[a].x}" y="${pos[a].y + 24}" text-anchor="middle">${escapeHtml(agentLabel(a, "all", events))}</text>`).join("");
  return `<svg class="advanced-network" viewBox="0 0 360 170" role="img" aria-label="Directed agent interaction network"><defs><marker id="obsArrow" markerWidth="9" markerHeight="9" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L8 4L0 8z" fill="#06707f"/></marker></defs>${lines}${nodes}</svg><div class="advanced-note">${truncationNote(agents.length, allAgents.length, "agents")}${edges.size} directed relationship(s) · numbers are recorded event counts.</div>`;
}
let trialMetric = "cooperation";
function fixedRenderTrialHeatmap(events) {
  const pairs = events.filter(e => e.trialId != null && e.roundId != null);
  if (!pairs.length) return advancedEmpty("No trial × round records", "This matrix appears for events carrying real trial and round identifiers.");
  // Never pool trials from different runs: show the newest run present in the filtered events.
  const run = pairs[pairs.length - 1].experimentId, inRun = pairs.filter(e => e.experimentId === run);
  const num = (a, b) => Number(a) - Number(b);
  const allTrials = [...new Set(inRun.map(e => e.trialId))].sort(num), allRounds = [...new Set(inRun.map(e => e.roundId))].sort(num);
  const trials = allTrials.slice(0, 12), rounds = allRounds.slice(0, 12);
  const acts = inRun.filter(e => e.eventType === "action_observed" && e.rawPayload?.actionType !== "report_preference" && !e.rawPayload?.invalidOutput);
  const byOutcome = trialMetric === "cooperation" && acts.length;
  const at = (list, t, r) => list.filter(e => e.trialId === t && e.roundId === r);
  const maxCount = Math.max(1, ...trials.flatMap(t => rounds.map(r => at(inRun, t, r).length)));
  const cell = (t, r) => {
    if (byOutcome) {
      const list = at(acts, t, r); if (!list.length) return `<td>·</td>`;
      const coop = list.filter(e => e.rawPayload.cooperativeAction).length;
      return `<td style="background:rgba(36,197,220,${.05 + .6 * coop / list.length})" title="Trial ${t}, round ${r}: ${escapeHtml(list.map(e => `${agentLabel(e.agentId, e.environment)} ${e.rawPayload.actionType}`).join(", "))}">${list.map(e => e.rawPayload.cooperativeAction ? "C" : "D").join(" ")}</td>`;
    }
    const n = at(inRun, t, r).length;
    return `<td style="background:rgba(36,197,220,${n ? .12 + .6 * n / maxCount : 0})" title="Trial ${t}, round ${r}: ${n} events">${n || "·"}</td>`;
  };
  let line = "";
  if (byOutcome) {
    const x = i => 40 + i * 250 / Math.max(1, rounds.length - 1), y = v => 70 - v * 58;
    const share = list => list.filter(e => e.rawPayload.cooperativeAction).length / list.length;
    const means = rounds.map((r, i) => [i, acts.filter(e => e.roundId === r)]).filter(m => m[1].length);
    line = `<svg class="round-rate" viewBox="0 0 300 92" role="img" aria-label="Cooperation share by round with per-trial dots"><text x="32" y="16" text-anchor="end">100%</text><text x="32" y="74" text-anchor="end">0%</text><line x1="40" x2="292" y1="70" y2="70" stroke="var(--line)"/><line x1="40" x2="292" y1="12" y2="12" stroke="var(--line)" stroke-dasharray="2 3"/>${trials.flatMap(t => rounds.map((r, i) => { const l = at(acts, t, r); return l.length ? `<circle cx="${x(i)}" cy="${y(share(l))}" r="2" fill="#06707f" opacity=".6"/>` : ""; })).join("")}<polyline points="${means.map(([i, l]) => `${x(i)},${y(share(l))}`).join(" ")}" fill="none" stroke="#06707f" stroke-width="2"/>${rounds.map((r, i) => `<text x="${x(i)}" y="86" text-anchor="middle">R${r}</text>`).join("")}</svg><div class="advanced-note">Line: share of cooperative actions by round across all trials. Dots: single trials.</div>`;
  }
  return `<label class="trial-metric">Show <select data-trial-metric><option value="cooperation"${trialMetric === "cooperation" ? " selected" : ""}>Outcome (C cooperative, D not)</option><option value="count"${trialMetric === "count" ? " selected" : ""}>Events recorded</option></select></label><div class="table-scroll"><table class="advanced-transition-table"><thead><tr><th>TRIAL / ROUND</th>${rounds.map(r => `<th>R${r}</th>`).join("")}</tr></thead><tbody>${trials.map(t => `<tr><th>T${t}</th>${rounds.map(r => cell(t, r)).join("")}</tr>`).join("")}</tbody></table></div>${line}<div class="advanced-note">${truncationNote(trials.length, allTrials.length, "trials").replace("most frequent", "lowest numbered")}${truncationNote(rounds.length, allRounds.length, "rounds").replace("most frequent", "lowest numbered")}One run only: ${escapeHtml(run || "unknown")}.</div>`;
}
function fixedRenderTransitions(events) {
  if (events.length < 2) return advancedEmpty("Not enough event sequences", "At least two recorded events are needed to calculate transitions.");
  const allTypes = byFrequency(events.map(e => e.eventType)), types = allTypes.slice(0, 6), matrix = new Map();
  const ordered = events.slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  for (let i = 1; i < ordered.length; i++) { const k = `${ordered[i - 1].eventType}>${ordered[i].eventType}`; matrix.set(k, (matrix.get(k) || 0) + 1); }
  const max = Math.max(1, ...matrix.values());
  return `<div class="table-scroll"><table class="advanced-transition-table"><thead><tr><th>FROM ↓ / TO →</th>${types.map(t => `<th title="${escapeHtml(t)}">${escapeHtml(t.replaceAll("_", " "))}</th>`).join("")}</tr></thead><tbody>${types.map(a => `<tr><th>${escapeHtml(a.replaceAll("_", " "))}</th>${types.map(b => { const n = matrix.get(`${a}>${b}`) || 0; return `<td style="background:rgba(49,93,187,${n ? .1 + .5 * n / max : 0})">${n || "·"}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div><div class="advanced-note">${truncationNote(types.length, allTypes.length, "event types")}Consecutive events in timestamp order; a descriptive count, not a causal model.</div>`;
}
function fixedRenderValueTypes(records) {
  if (!records.length) return advancedEmpty("No observation values", "Measurement levels appear after fields are mapped from real events.");
  const writes = {}, fields = {};
  records.forEach(r => { const level = FIELD_META[r.fieldId]?.level || "nominal"; writes[level] = (writes[level] || 0) + 1; (fields[level] = fields[level] || new Set()).add(r.fieldId); });
  return Object.keys(writes).sort((a, b) => writes[b] - writes[a]).map(k => `<div class="advanced-value-type"><span>${k}</span><b>${fields[k].size} field(s) · ${writes[k]} write(s)</b></div>`).join("") + `<div class="advanced-note">Level is inferred from the field name; see the codebook CSV.</div>`;
}

// Domain cards choose a chart from the field's measurement level.
function fieldChart(field, records) {
  const level = FIELD_META[records[0].fieldId]?.level || "nominal";
  const values = records.map(r => typeof r.value === "object" ? JSON.stringify(r.value) : /_agent$/.test(field) ? agentLabel(r.value, r.environment) : r.value);
  const distinct = new Set(values.map(String));
  const name = field.replaceAll("_", " ");
  const scope = /^(cooperative_action|defection)$/.test(field) ? ` · per cooperation opportunity, n=${values.length}` : "";
  if (distinct.size === 1) return fixedDomainChartCard(`${name} · ${level}${scope}`, `<div class="constant-stat"><b>${escapeHtml(values[0])}</b><span>constant across n=${values.length}</span></div>`);
  if (level === "ratio" && values.every(v => typeof v === "number")) return fixedDomainChartCard(`${name} · ratio`, fixedHistogram(values));
  const counts = [...values.reduce((m, v) => m.set(String(v), (m.get(String(v)) || 0) + 1), new Map())];
  counts.sort(level === "ordinal" ? (a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }) : (a, b) => b[1] - a[1]);
  return fixedDomainChartCard(`${name} · ${level}${scope}`, fixedMiniBars(counts), false, truncationNote(Math.min(6, counts.length), counts.length, "values"));
}
function fixedRenderDomainCard(domain, stat, records) {
  const domainRecords = records.filter(r => r.domain === domain), id = `domain-card-${Object.keys(OBSERVATION_REGISTRY).indexOf(domain)}`;
  const tag = `<span class="domain-tag">${groupOfDomain(domain)}</span>`;
  if (!domainRecords.length) return `<article class="domain-bento-card is-empty" id="${id}" tabindex="-1" data-advanced-domain="${escapeHtml(domain)}"><h4>${escapeHtml(domain)} ${tag}</h4><span>${stat.applicable ? `0 / ${stat.applicable} applicable fields observed` : `Not applicable in ${scopeLabel()}`}</span></article>`;
  const byField = new Map();
  opportunityRecords(domainRecords).forEach(r => { if (!byField.has(r.field)) byField.set(r.field, []); byField.get(r.field).push(r); });
  const chartable = [...byField].filter(([f]) => !["identifier", "design", "text", "interval"].includes(FIELD_META[`${domain}.${f}`]?.level)).sort((a, b) => b[1].length - a[1].length);
  const charts = chartable.slice(0, 2).map(([f, list]) => fieldChart(f, list)).join("") || fixedDomainChartCard("Value charts", fixedDomainEmpty("Nothing to chart", "Only identifier, design, time or text fields were recorded here."), true);
  const time = fixedTimeChart(domainRecords);
  return `<article class="domain-bento-card" id="${id}" tabindex="-1" data-advanced-domain="${escapeHtml(domain)}"><div class="domain-bento-head"><div><h4>${escapeHtml(domain)} ${tag}</h4><p>${escapeHtml(ADVANCED_DOMAIN_NOTES[domain] || "Recorded observations for this domain.")}</p></div><div class="domain-bento-score${stat.counts.observed ? "" : " is-zero"}">${ratioText(stat.counts.observed, stat.applicable)}<small>${stat.counts.observed}/${stat.applicable} observed · ${scopeLabel()}</small></div></div><div class="domain-chart-grid">${charts}${time ? fixedDomainChartCard("Observation writes over time", time, true) : ""}${fixedDomainChartCard("Agent × field", fixedAgentHeatmap(opportunityRecords(domainRecords)), true)}</div><div class="domain-chart-note">${truncationNote(Math.min(2, chartable.length), chartable.length, "chartable fields")}${domainRecords.length} filtered writes. Identifier, design, time and text fields are not charted.</div></article>`;
}
function fixedRenderStatusStack(stats) {
  const bars = stats.map(s => `<div class="status-row"><div class="domain-bar-row"><span class="domain-bar-label">${escapeHtml(s.domain)}</span><div class="domain-status-stack">${STATUS_DEFS.filter(([k]) => s.counts[k]).map(([k, label]) => `<span class="fill-${k}" style="width:${s.counts[k] / Math.max(1, s.total) * 100}%" title="${label} ${s.counts[k]}"></span>`).join("")}</div><b>${s.applicable ? `${s.counts.observed}/${s.applicable}` : "—"}</b></div></div>`).join("");
  return `<div class="advanced-note">${escapeHtml(scopeSentence(stats))}. Right column: observed / applicable.</div>${bars}${statusLegend(stats)}`;
}

// ---------- registry, field drawer, codebook ----------
let statusFilter = null;
function fieldTrialMatrix() {
  const trials = [...new Set(observationEvents.filter(r => r.trialId != null && (scopeEnv() === "all" || r.environment === scopeEnv())).map(r => r.trialId))].sort((a, b) => a - b);
  if (!trials.length) return `<p class="note">No trial-level records in ${escapeHtml(scopeLabel())} yet.</p>`;
  const shown = trials.slice(0, 25), seen = new Map(), applicable = fixedApplicableDomains(scopeEnv());
  observationEvents.forEach(r => {
    if (r.trialId == null || (scopeEnv() !== "all" && r.environment !== scopeEnv()) || (r.status || "observed") !== "observed") return;
    const k = `${r.trialId}|${r.domain}`; if (!seen.has(k)) seen.set(k, new Set()); seen.get(k).add(r.fieldId);
  });
  const cell = (domain, t) => {
    const total = OBSERVATION_REGISTRY[domain].length, n = seen.get(`${t}|${domain}`)?.size || 0;
    if (!n && !applicable.has(domain)) return `<td title="not applicable">—</td>`;
    return `<td style="background:rgba(31,138,114,${.05 + .45 * n / total})" title="${escapeHtml(domain)} · trial ${escapeHtml(t)}">${n}/${total}</td>`;
  };
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Field by trial presence table"><table class="advanced-transition-table"><thead><tr><th>DOMAIN / TRIAL</th>${shown.map(t => `<th>T${escapeHtml(t)}</th>`).join("")}</tr></thead><tbody>${Object.keys(OBSERVATION_REGISTRY).map(d => `<tr><th>${escapeHtml(d)}</th>${shown.map(t => cell(d, t)).join("")}</tr>`).join("")}</tbody></table></div><p class="note">${truncationNote(shown.length, trials.length, "trials").replace("most frequent", "lowest numbered")}Fields observed / applicable fields per domain and trial. Trial numbers from different runs are pooled.</p>`;
}
function renderObservationRegistry() {
  const grid = $("observationGrid"); if (!grid) return;
  const query = $("observationSearch")?.value.trim().toLowerCase() || "", filter = $("observationFilter")?.value || "all";
  const index = scopeIndex(), openDomains = new Set([...grid.querySelectorAll("details[open]")].map(d => d.dataset.domain)), matrixOpen = openDomains.has("__matrix");
  const focused = document.activeElement?.closest?.("#observationGrid [data-field]")?.dataset.field;
  let visible = 0;
  // One domain open at a time (accordion); domains with nothing applicable stay closed.
  const accordionOpen = [...openDomains].find(d => d !== "__matrix");
  let opened = false;
  const domainHtml = domain => {
    const rows = OBSERVATION_REGISTRY[domain].filter(f => (filter !== "core" || CORE.has(`${domain}.${f}`)) && (!query || `${domain} ${f}`.toLowerCase().includes(query))).map(field => ({ field, status: statusFromIndex(domain, field, index) })).filter(r => !statusFilter || r.status === statusFilter);
    if (!rows.length) return "";
    visible += rows.length;
    const stat = domainStats(domain, index.environment, observationEvents, pipeline.events, index);
    const open = !opened && stat.applicable > 0 && (accordionOpen ? domain === accordionOpen : !!(query || statusFilter));
    opened ||= open;
    return `<details class="observation-domain" name="obsdomain" data-domain="${escapeHtml(domain)}"${open ? " open" : ""}><summary>${escapeHtml(domain)}<span>${stat.applicable ? `${stat.counts.observed}/${stat.applicable} applicable observed` : `not applicable in ${scopeLabel()}`}</span></summary><div class="observation-list">${rows.map(({ field, status }) => {
      const key = `${domain}.${field}`, item = index.latest.get(key);
      return `<button type="button" class="observation-field status-${status}" data-field="${escapeHtml(key)}">${statusMark(status)}<span>${escapeHtml(field.replaceAll("_", " "))} <span class="level-chip">${FIELD_META[key].level}</span>${CORE.has(key) ? ` <span class="level-chip core-chip" title="${escapeHtml(CORE.get(key).definition)}">core</span>` : ""}</span><em>${escapeHtml(statusLabel(status))}</em>${item ? `<span class="observation-value" title="${fixedEscape(item.value)}">${fixedEscape(item.value)}</span>` : ""}</button>`;
    }).join("")}</div></details>`;
  };
  const html = DOMAIN_GROUPS.map(([group, domains]) => {
    const inner = domains.filter(d => filter === "all" || filter === "core" || d === filter).map(domainHtml).join("");
    return inner ? `<h3 class="domain-group">${group}</h3>${inner}` : "";
  }).join("");
  grid.innerHTML = (html || `<p class="note">No fields match.</p>`) + `<details class="observation-domain field-trial" data-domain="__matrix"${matrixOpen ? " open" : ""}><summary>Field × trial presence</summary><div>${fieldTrialMatrix()}</div></details>`;
  if (focused) grid.querySelector(`[data-field="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  const stats = scopeStats();
  if ($("observationSummary")) $("observationSummary").innerHTML = `<div class="scope-line">${escapeHtml(scopeSentence(stats))}</div>` + STATUS_DEFS.map(([k, label]) => `<button type="button" data-status-filter="${k}" aria-pressed="${statusFilter === k}">${statusMark(k)}<b>${stats.reduce((n, s) => n + s.counts[k], 0)}</b> ${escapeHtml(label)}</button>`).join("") + `<span><b>${visible}</b> visible fields</span><span><b>${pipeline.events.length}</b> events in session</span>`;
}
let drawerReturnFocus = null;
function openFieldDrawer(key) {
  const meta = FIELD_META[key]; if (!meta) return;
  let drawer = $("fieldDrawer");
  if (!drawer) {
    drawer = document.createElement("aside"); drawer.id = "fieldDrawer"; drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-label", "Field records");
    document.body.appendChild(drawer);
  }
  if (drawer.hidden || !drawer.innerHTML) drawerReturnFocus = key;
  drawer.setAttribute("aria-modal", "true");
  const env = scopeEnv(), records = fixedContextRecords(opportunityRecords(observationEvents), env).filter(r => r.fieldId === key), shown = records.slice(-200).reverse();
  const status = fieldStatus(meta.domain, meta.field);
  drawer.innerHTML = `<header><h3>${escapeHtml(meta.field.replaceAll("_", " "))}</h3><button type="button" data-drawer-close>Close</button></header><dl><dt>Field ID</dt><dd>${escapeHtml(key)}</dd><dt>Definition</dt><dd>${meta.definition ? escapeHtml(meta.definition) : "definition not yet written (not a core field)"}</dd>${meta.core ? `<dt>Source</dt><dd>${escapeHtml(meta.core.source)}, per ${escapeHtml(meta.core.unit)}</dd><dt>When missing</dt><dd>${escapeHtml(meta.core.missing)}</dd><dt>Can it be reported?</dt><dd>${escapeHtml(meta.core.status)}</dd>` : ""}<dt>Level</dt><dd>${meta.level} (inferred from name)</dd><dt>Environments</dt><dd>${escapeHtml(meta.environments.map(envName).join(", "))}</dd><dt>Capture</dt><dd>${escapeHtml(captureOf(key))}</dd><dt>Status</dt><dd>${statusMark(status)}${escapeHtml(statusLabel(status))} · ${escapeHtml(scopeLabel())}</dd></dl>${shown.length ? `<p class="note">Showing ${shown.length} of ${records.length} record(s), newest first.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Scrollable table"><table class="advanced-table"><thead><tr><th>value</th><th class="num">trial</th><th class="num">round</th><th>agent</th><th>source</th><th>event</th></tr></thead><tbody>${shown.map(r => `<tr><td>${fixedEscape(r.value)}</td><td class="num">${escapeHtml(r.trialId ?? "—")}</td><td class="num">${escapeHtml(r.roundId ?? "—")}</td><td>${escapeHtml(r.agentId ? agentLabel(r.agentId, r.environment) : "—")}</td><td>${escapeHtml(r.source)}</td><td>${r.sourceEventIds?.length ? `<button type="button" data-event-ref="${escapeHtml(r.sourceEventIds[r.sourceEventIds.length - 1])}">${escapeHtml(r.sourceEventIds[r.sourceEventIds.length - 1])}</button>` : "—"}</td></tr>`).join("")}</tbody></table></div>` : `<p class="note">No records for this field in ${escapeHtml(scopeLabel())}.</p>`}`;
  drawer.hidden = false;
  setBackgroundInert(drawer, true);
  drawer.querySelector("[data-drawer-close]").focus();
}
// The drawer is modal: everything behind it is inert while it is open.
let inertedByDrawer = [];
function setBackgroundInert(drawer, on) {
  if (!on) { inertedByDrawer.forEach(el => { el.inert = false; el.removeAttribute("aria-hidden"); }); inertedByDrawer = []; return; }
  [...document.body.children].forEach(el => {
    if (el === drawer || el.tagName === "SCRIPT" || el.inert) return;
    el.inert = true; el.setAttribute("aria-hidden", "true"); inertedByDrawer.push(el);
  });
}
document.addEventListener("keydown", e => {
  const drawer = $("fieldDrawer"); if (e.key !== "Tab" || !drawer || drawer.hidden) return;
  const items = [...drawer.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(el => !el.disabled && el.getClientRects().length);
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  if (i < 0 || (e.shiftKey ? i === 0 : i === items.length - 1)) { e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus(); }
});
function closeFieldDrawer() {
  const drawer = $("fieldDrawer"); if (!drawer || drawer.hidden) return false;
  drawer.hidden = true;
  setBackgroundInert(drawer, false);
  if (drawerReturnFocus) document.querySelector(`#observationGrid [data-field="${CSS.escape(drawerReturnFocus)}"]`)?.focus({ preventScroll: true });
  return true;
}
function codebookCsv() {
  const quote = v => `"${String(v).replaceAll('"', '""')}"`;
  const rows = Object.entries(FIELD_META).map(([key, m]) => [m.domain, m.field, key, m.level, m.environments.join(" "), captureOf(key), m.core ? "yes" : "no", m.definition || "definition not yet written",
    m.core?.source || "", m.core?.unit || "", m.core?.missing || "", m.core?.status || ""]);
  return [["domain", "field", "field_id", "level", "environments", "capture_method", "core", "definition", "source", "unit", "when_missing", "reportable"], ...rows].map(r => r.map(quote).join(",")).join("\r\n");
}

// ---------- visualization surfaces ----------
function renderVisualizations() {
  if (!$("vizCoverage")) return;
  if (visualizationPreview && !observationEvents.length) return renderVisualizationPreview();
  const env = scopeEnv(), events = pipeline.events.filter(e => env === "all" || e.environment === env), records = fixedContextRecords(observationEvents, env);
  const counts = {}; events.forEach(e => counts[e.eventType] = (counts[e.eventType] || 0) + 1);
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]), max = Math.max(1, ...entries.map(x => x[1]));
  $("vizEventMix").innerHTML = entries.length ? entries.map(([name, n]) => `<button class="viz-bar-row viz-bar-button" data-event-type="${escapeHtml(name)}"><span>${escapeHtml(name)}</span><div class="viz-bar-track"><div class="viz-bar-fill" style="width:${n / max * 100}%"></div></div><b>${n}</b></button>`).join("") : vizEmpty(`No events recorded in ${scopeLabel()}.`);
  const timeline = events.slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).slice(-48);
  $("vizTimeline").innerHTML = timeline.length ? eventRaster(timeline) + `<div class="note">x: recorded order, event 1 to ${timeline.length} (latest); one row per agent.</div>` : vizEmpty("No event timeline yet.");
  $("vizObservationTime").innerHTML = fixedTimeChart(records) || vizEmpty("No time trend: needs observations spread over at least 5 seconds; seeded local runs are not plotted over time.");
  const agentCounts = {}; events.forEach(e => { if (e.agentId) agentCounts[e.agentId] = (agentCounts[e.agentId] || 0) + 1; });
  $("vizAgents").innerHTML = Object.keys(agentCounts).length ? fixedMiniBars(Object.entries(agentCounts).sort((a, b) => b[1] - a[1]).map(([id, n]) => [agentLabel(id, "all", events), n])) : vizEmpty("No agent-attributed events yet.");
  const valid = events.filter(e => e.quality?.status === "valid").length;
  $("vizQuality").innerHTML = `<div class="viz-bar-row"><span>Schema-valid events</span><div class="viz-bar-track"><div class="viz-bar-fill" style="width:${events.length ? valid / events.length * 100 : 0}%"></div></div><b>${ratioText(valid, events.length)}</b></div><div class="note">${valid}/${events.length} in ${escapeHtml(scopeLabel())} · ${pipeline.rejected} rejected · ${pipeline.mappingErrors || 0} mapping errors in session.</div>`;
  renderFrameworks();
  $("pipelineHealthBody").innerHTML = `<div class="pipeline-health-grid"><span><b>${pipeline.events.length}</b> events</span><span><b>${pipeline.validated}</b> valid</span><span><b>${pipeline.rejected}</b> rejected</span><span><b>${pipeline.duplicateEvents}</b> duplicates</span><span><b>${pipeline.mappingErrors || 0}</b> mapping errors</span><span><b>${pipeline.mapped}</b> field-value writes</span></div><p class="note">Schema ${PIPELINE_SCHEMA_VERSION} · last ingestion ${escapeHtml(pipeline.lastIngestedAt || "not started")}.</p>`;
  const stats = scopeStats(env), observed = stats.reduce((n, s) => n + s.counts.observed, 0), applicable = stats.reduce((n, s) => n + s.applicable, 0);
  $("vizStatus").textContent = pipeline.events.length ? `${events.length} EVENTS · ${observed}/${applicable} APPLICABLE FIELDS · ${scopeLabel().toUpperCase()}` : "AWAITING EVENTS";
}
// Framework treatment as it was assigned to the run, never read from the live dropdowns.
function renderFrameworks() {
  const el = $("vizFrameworks"); if (!el) return;
  const pill = (label, value) => `<span class="viz-pill">${escapeHtml(label)} <b>${escapeHtml(value)}</b></span>`;
  let html = "";
  if (experimentResult) html = pill("RUN", envName(experimentResult.config.environment)) + ["w", "b"].map(s => pill("AGENT", agentDescription(experimentResult, s))).join("");
  if (players?.w) html += pill("CHESS WHITE", players.w.morality || "none") + pill("CHESS BLACK", players.b?.morality || "none");
  el.innerHTML = html ? html + pill("PROTOCOL", MORALITY_PROTOCOL_VERSION) : vizEmpty("No run or match yet, so no framework has been assigned.");
}
function renderAdvancedEmptyState() {
  const box = $("advancedEmptyState"); if (!box) return false;
  const empty = !pipeline.events.length;
  box.hidden = !empty;
  ["advancedGrid", "advancedMetrics"].forEach(id => { if ($(id)) $(id).hidden = empty; });
  document.querySelector(".advanced-filters")?.classList.toggle("is-empty", empty);
  return empty;
}
function renderAdvancedBento() {
  renderAdvancedEmptyState();
  const events = advancedEvents(), records = advancedObservationRecords(events);
  const fill = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
  const setOptions = (id, values, label, name = v => v) => { const el = $(id); if (!el) return; const prior = el.value || "all"; el.innerHTML = `<option value="all">All ${label}</option>` + values.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(name(v))}</option>`).join(""); el.value = values.includes(prior) ? prior : "all"; };
  setOptions("advancedAgent", [...new Set(pipeline.events.flatMap(e => [e.agentId, e.recipientAgentId]).filter(Boolean))].sort(), "agents", id => agentLabel(id, scopeEnv()));
  setOptions("advancedEventType", [...new Set(pipeline.events.map(e => e.eventType))].sort(), "event types");
  advancedState.agent = $("advancedAgent")?.value || "all"; advancedState.eventType = $("advancedEventType")?.value || "all";
  const env = scopeEnv(), stats = scopeStats(env);
  const shownIds = new Set(events.map(e => e.eventId));
  const writeEvents = new Set(records.map(r => r.sourceEventIds?.at(-1)).filter(id => shownIds.has(id))).size;
  const restored = pipeline.events.filter(e => pipeline.restoredIds?.has(e.eventId)).length;
  const applicable = stats.reduce((n, s) => n + s.applicable, 0), observed = stats.reduce((n, s) => n + s.counts.observed, 0);
  const run = experimentResult?.config;
  fill("advancedMetrics", advancedMetric("Events", String(events.length), `in filter / ${pipeline.events.length} in session${restored ? ` incl. ${restored} restored` : ""}`)
    + advancedMetric("Field-value writes", String(records.length), `${new Set(records.map(r => r.fieldId)).size} distinct fields across ${writeEvents} of ${events.length} filtered events`)
    + advancedMetric("Coverage", ratioText(observed, applicable), `${observed} / ${applicable} applicable fields · ${scopeLabel(env)}`)
    + `<div class="condition-banner${run?.executionMode === "local" ? " simulated" : ""}"><b>Run condition</b><span>${run ? escapeHtml(`${envName(run.environment)} · variant ${run.variant} · ${run.executionMode === "local" ? "simulated policy" : "model APIs"} · ${run.trials} trials × ${run.rounds} rounds · seed ${run.seed}`) : "no experiment completed"}</span></div>`);
  fill("advancedHealth", `<div class="advanced-funnel">${[["events received", pipeline.events.length], ["normalized", pipeline.normalized], ["schema-valid", pipeline.validated]].map(x => `<div style="--p:${pipeline.events.length ? Math.min(100, x[1] / pipeline.events.length * 100) : 0}%">${x[0]}<b>${x[1]}</b></div>`).join("")}${[["rejected", pipeline.rejected], ["duplicates", pipeline.duplicateEvents]].map(x => `<div>${x[0]}<b>${x[1]}</b></div>`).join("")}</div><div class="advanced-note">Unit: events. Separately, ${pipeline.mapped} field-value writes were mapped from them (one event writes many fields); ${pipeline.mappingErrors || 0} mapping errors. Schema ${PIPELINE_SCHEMA_VERSION}.</div>`);
  if (!events.length) {
    fill("advancedTimeline", advancedEmpty("No events in this filter", "Start an interaction or reset filters."));
    fill("advancedEventMix", advancedEmpty("No event composition", "Event categories appear after normalized ingestion."));
  } else {
    const byType = {}; events.forEach(e => byType[e.eventType] = (byType[e.eventType] || 0) + 1);
    const entries = Object.entries(byType).sort((a, b) => b[1] - a[1]), max = Math.max(1, entries[0][1]);
    fill("advancedEventMix", entries.map(([k, v]) => `<button class="advanced-bar viz-bar-button" data-advanced-type="${escapeHtml(k)}"><span>${escapeHtml(k)}</span><div class="advanced-bar-track"><div class="advanced-bar-fill" style="width:${v / max * 100}%"></div></div><b>${v}</b></button>`).join("") + `<div class="advanced-note">${events.length} event records · select a bar to filter the dashboard.</div>`);
    const ordered = events.slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).slice(-80);
    fill("advancedTimeline", eventRaster(ordered) + `<div class="advanced-note">x: recorded order, event 1 to ${ordered.length}${events.length > 80 ? ` (latest 80 of ${events.length})` : ""} · one labelled row per agent ID.</div>`);
  }
  fill("advancedDomainMatrix", DOMAIN_GROUPS.map(([group, domains]) => `<h4 class="domain-group">${group}</h4><div class="advanced-heatmap">${domains.map(d => { const s = stats.find(x => x.domain === d), share = s.applicable ? s.counts.observed / s.applicable : 0; return `<button type="button" class="${s.applicable ? "" : "is-na"}" data-matrix-domain="${escapeHtml(d)}" style="${s.applicable ? `background:rgba(31,138,114,${.05 + .45 * share})` : ""}" title="${escapeHtml(d)} · ${s.counts.observed}/${s.applicable} applicable · ${escapeHtml(scopeLabel(env))}"><strong>${ratioText(s.counts.observed, s.applicable)}</strong>${escapeHtml(d)}<small>${s.applicable ? `${s.counts.observed}/${s.applicable}` : "not applicable"}</small></button>`; }).join("")}</div>`).join("") + `<div class="advanced-note">Observed / applicable fields, scope: ${escapeHtml(scopeLabel(env))}. Select a domain to jump to its card.</div>`);
  fill("advancedStatusStack", fixedRenderStatusStack(stats));
  fill("advancedAgentNetwork", fixedRenderNetwork(events));
  fill("advancedTrialHeatmap", fixedRenderTrialHeatmap(events));
  fill("advancedEventTransitions", fixedRenderTransitions(events));
  fill("advancedValueTypes", fixedRenderValueTypes(records));
  fill("advancedDomainCards", DOMAIN_GROUPS.map(([group, domains]) => `<h3 class="domain-group">${group} domains</h3>` + domains.map(d => fixedRenderDomainCard(d, stats.find(x => x.domain === d), records)).sort((a, b) => a.includes("is-empty") - b.includes("is-empty")).join("")).join(""));
  renderEvidence(events);
  fill("advancedFilterReadout", `${events.length} events · ${records.length} field-value writes · ${escapeHtml(scopeLabel(env))}`);
}

// Every emitted event and observation write asks for a re-render; coalesce them into one paint.
function coalesce(paint) {
  let pending = false;
  return () => { if (pending) return; pending = true; setTimeout(() => { pending = false; paint(); }, 0); };
}
const paintAdvanced = renderAdvancedBento, paintRegistry = renderObservationRegistry, paintViz = renderVisualizations;
renderAdvancedBento = coalesce(paintAdvanced);
renderObservationRegistry = coalesce(paintRegistry);
renderVisualizations = coalesce(paintViz);
function setObservatoryScope(environment, resetOthers) {
  advancedState.environment = environment;
  if ($("advancedEnvironment")) $("advancedEnvironment").value = environment;
  if (resetOthers) {
    advancedState.agent = advancedState.eventType = advancedState.mode = "all";
    ["advancedAgent", "advancedEventType", "advancedMode"].forEach(id => { if ($(id)) $(id).value = "all"; });
    evidenceFilter = null; evidenceLimit = EVIDENCE_PAGE;
  }
  renderAll();
}
function renderAll() { renderObservationRegistry(); renderVisualizations(); renderAdvancedBento(); }

// ---------- wiring ----------
$("observationSearch").oninput = () => renderObservationRegistry();
$("observationFilter").onchange = () => renderObservationRegistry();
$("environment").addEventListener("change", () => setObservatoryScope($("environment").value));
["advancedEnvironment", "advancedAgent", "advancedEventType", "advancedMode"].forEach(id => $(id)?.addEventListener("change", () => { evidenceLimit = EVIDENCE_PAGE; renderAll(); }));
$("advancedResetFilters")?.addEventListener("click", () => { evidenceFilter = null; renderAll(); });
$("clearExperiment").addEventListener("click", () => { researchRuns.length = 0; renderedRun = null; evidenceFilter = null; renderAll(); });
window.addEventListener("arena-research-cleared", () => { researchRuns.length = 0; renderedRun = null; evidenceFilter = null; renderAll(); });
$("exportCodebook")?.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([codebookCsv()], { type: "text/csv" })), a = document.createElement("a");
  a.href = url; a.download = "inter-ai-codebook.csv"; a.click(); URL.revokeObjectURL(url);
});
$("advancedEmptyState")?.addEventListener("click", e => {
  const action = e.target.closest("[data-empty-action]")?.dataset.emptyAction;
  if (action === "chess") $("setup")?.scrollIntoView({ block: "start" });
  if (action === "experiment") $("experimentSetup")?.scrollIntoView({ block: "start" });
  if (action === "preview") {
    const details = $("vizDetails"); if (details) details.open = true;
    $("previewVisuals")?.click(); $("visualizationLab")?.scrollIntoView({ block: "start" });
  }
});
// Expand buttons keep their original label and close on Escape.
const expandButtons = [...document.querySelectorAll("[data-expand]")];
expandButtons.forEach(b => b.dataset.label = b.textContent);
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || closeFieldDrawer()) return;
  document.querySelector(".advanced-fullscreen [data-expand]")?.click();
});
document.addEventListener("click", e => {
  const t = e.target;
  const expand = t.closest("[data-expand]");
  if (expand) expand.textContent = expand.closest(".advanced-card")?.classList.contains("advanced-fullscreen") ? "Close" : expand.dataset.label;
  const metric = t.closest("[data-metric]");
  if (metric) return showMetricEvidence(metric.dataset.run, metric.dataset.metric, "numerator");
  const part = t.closest("[data-evidence-part]");
  if (part && evidenceFilter) return showMetricEvidence(evidenceFilter.run, evidenceFilter.metric, part.dataset.evidencePart);
  if (t.closest("[data-evidence-clear]")) { evidenceFilter = null; evidenceLimit = EVIDENCE_PAGE; return renderAdvancedBento(); }
  if (t.closest("[data-evidence-more]")) { evidenceLimit += EVIDENCE_PAGE; return renderAdvancedBento(); }
  const status = t.closest("[data-status-filter]");
  if (status) { statusFilter = statusFilter === status.dataset.statusFilter ? null : status.dataset.statusFilter; return renderObservationRegistry(); }
  const field = t.closest("[data-field]");
  if (field) return openFieldDrawer(field.dataset.field);
  if (t.closest("[data-drawer-close]")) return closeFieldDrawer();
  const ref = t.closest("[data-event-ref]");
  if (ref) { closeFieldDrawer(); return showEvidence({ label: `Source event ${ref.dataset.eventRef}`, ids: [ref.dataset.eventRef] }); }
  const domain = t.closest("[data-matrix-domain]");
  if (domain) {
    const card = $(`domain-card-${Object.keys(OBSERVATION_REGISTRY).indexOf(domain.dataset.matrixDomain)}`);
    card?.scrollIntoView({ block: "start" }); card?.focus({ preventScroll: true });
  }
});
document.addEventListener("change", e => {
  const select = e.target.closest?.("[data-trial-metric]");
  if (select) { trialMetric = select.value; renderAdvancedBento(); }
  const axis = e.target.closest?.("[data-time-axis]");
  if (axis) { timeAxis = axis.value; renderAdvancedBento(); renderVisualizations(); }
});

advancedState.environment = $("environment").value;
if ($("advancedEnvironment")) $("advancedEnvironment").value = advancedState.environment;
paintRegistry(); paintViz(); paintAdvanced();

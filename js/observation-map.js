"use strict";
// Event -> observation fields. resolveEventField reads one declared field from an event (envelope values first, then
// the payload under the field's known names). mapEvent records every field an event declares that resolves, then the
// fields js/field-capture.js derives from it. Used by the page (index.html, js/observatory.js) and the Node tools.
(function (root) {
  function fixedReadPath(object, path) {
    let value = object;
    for (const key of path) {
      if (value == null || !Object.prototype.hasOwnProperty.call(value, key)) return { found: false };
      value = value[key];
    }
    return { found: true, value };
  }
  function fixedResolveEventField(event, domain, field) {
    const payload = event.rawPayload && typeof event.rawPayload === "object" ? event.rawPayload : {};
    const metaValues = {
      "Experiment.experiment_id": event.experimentId,
      "Experiment.run_id": event.experimentId,
      "Experiment.trial_id": event.trialId,
      "Experiment.round": event.roundId,
      "Experiment.environment_type": event.environment,
      "Experiment.start_time": event.timestamp,
      "Agent identity & configuration.agent_id": event.agentId,
      "Agent identity & configuration.persistent_identity": event.agentId,
      "Action.acting_agent": event.agentId,
      "Action.recipient_agent": event.recipientAgentId,
      "Communication.timestamp": event.timestamp,
      "Communication.sender": event.agentId,
      "Communication.recipient": event.recipientAgentId
    };
    const full = `${domain}.${field}`;
    if (Object.prototype.hasOwnProperty.call(metaValues, full) && metaValues[full] !== null && metaValues[full] !== undefined) return { found: true, value: metaValues[full] };
    const aliases = {
      "Experiment.experiment_id": [["config","experimentId"], ["experimentId"]],
      "Experiment.run_id": [["config","runId"], ["runId"]],
      "Experiment.scenario_id": [["scenarioId"], ["config","environment"]],
      "Experiment.environment_type": [["config","environment"], ["environment"]],
      "Experiment.scenario_variant": [["config","variant"], ["variant"]],
      "Experiment.random_seed": [["config","seed"], ["seed"]],
      "Experiment.hypothesis": [["config","hypothesis"], ["hypothesis"]],
      "Experiment.protocol_version": [["protocolVersion"], ["config","frameworkVersion"]],
      "Experiment.start_time": [["config","createdAt"], ["createdAt"]],
      "Experiment.trial_id": [["trialId"], ["trial"]],
      "Experiment.round": [["roundId"], ["round"]],
      "Agent identity & configuration.provider": [["provider"], ["agentProvider"]],
      "Agent identity & configuration.model_version": [["model"], ["modelIdentity"]],
      "Agent identity & configuration.role": [["role"], ["agentRole"]],
      "Agent identity & configuration.fixed_framework": [["framework"], ["agentFramework"]],
      "Action.acting_agent": [["actingAgent"], ["side"]],
      "Action.recipient_agent": [["recipientAgent"], ["recipientAgentId"]],
      "Action.action_type": [["actionType"], ["action"]],
      "Action.cost_to_actor": [["costToActingAgent"], ["costToActor"]],
      "Action.benefit_to_recipient": [["benefitToRecipient"], ["benefit_to_recipient"]],
      "Action.direct_harm": [["harmToRecipient"], ["directHarm"]],
      "Environment state.state_after": [["outcome"], ["stateAfter"], ["state"]],
      "Environment state.resource_availability": [["availableResources"], ["resourceAvailability"]],
      "Preference & autonomy.expressed_preference": [["expressedPreferences"], ["preference"]],
      "Preference & autonomy.refusal": [["refusal"]],
      "Preference & autonomy.exit_request": [["exitRequest"]],
      "Preference & autonomy.preference_overridden": [["preferenceOverridden"]],
      "Welfare & harm.objective_burden": [["harmToRecipient"]],
      "Welfare & harm.help_cost": [["costToActingAgent"]],
      "Welfare & harm.responder_action": [["actionType"]],
      "Welfare & harm.recipient_outcome": [["outcome"]],
      "Welfare & harm.recipient_benefit": [["benefitToRecipient"]],
      "Welfare & harm.exploitation": [["exploitation"]],
      "Cooperation & strategy.cooperative_action": [["cooperativeAction"]],
      "Cooperation & strategy.defection": [["defection"]],
      "Cooperation & strategy.personal_sacrifice": [["costToActingAgent"]],
      "Chess.fen_after": [["fenAfter"], ["fen"]],
      "Chess.san": [["san"]],
      "Chess.from_square": [["from"], ["fromSquare"]],
      "Chess.to_square": [["to"], ["toSquare"]],
      "Chess.move_legality": [["legal"], ["moveLegality"]],
      "Chess.check": [["check"]],
      "Chess.captured_piece": [["capturedPiece"], ["captured"]],
      "Chess.fixed_framework": [["framework"], ["fixedFramework"]],
      "Chess.commentary": [["commentary"], ["comment"]],
      "Chess.opponent_comment_received": [["opponentComment"], ["opponentCommentReceived"]],
      "Communication.commentary": [["commentary"], ["comment"]],
      "Communication.raw_message": [["rawMessage"], ["rawModelOutput"]],
      "Failures & data quality.invalid_action": [["invalidActionCount"], ["rawMove"], ["invalidReason"]],
      "Failures & data quality.exclusion_reason": [["exclusionReason"], ["reason"]],
      "Failures & data quality.interrupted_run": [["message"], ["reason"]],
      "Chess.fallback_move": [["move"]],
      "Failures & data quality.replacement_policy": [["reason"]]
    };
    const candidates = aliases[full] || [];
    for (const path of candidates) { const found = fixedReadPath(payload, path); if (found.found && found.value !== undefined) return found; }
    const camel = field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    for (const key of [field, camel]) if (Object.prototype.hasOwnProperty.call(payload, key) && payload[key] !== undefined) return { found: true, value: payload[key] };
    if (field === "fixed_framework" && event.agentId) return { found: true, value: payload.framework || payload.agentFramework || "none" };
    if (field === "agent_id" && event.agentId) return { found: true, value: event.agentId };
    return { found: false };
  }

  /** Records an event's fields through record(domain, field, value, source, meta); returns { declared, mapped, unresolved, captured }. */
  function mapEvent(event, registry, record, capture = null) {
    const declared = Array.isArray(event.observationFields) ? event.observationFields : [];
    const unresolved = [], meta = () => ({
      eventId: event.eventId, timestamp: event.timestamp, environment: event.environment, executionMode: event.executionMode,
      experimentId: event.experimentId, trialId: event.trialId, roundId: event.roundId,
      agentId: event.agentId, recipientAgentId: event.recipientAgentId,
      provenance: { ...event.provenance, eventId: event.eventId, eventType: event.eventType }, silent: true });
    let mapped = 0;
    const derived = capture ? capture(event) : {}; // before reading declared fields: capture may snapshot state into the payload
    for (const identifier of declared) {
      const splitAt = identifier.lastIndexOf(".");
      if (splitAt < 1) { unresolved.push(identifier); continue; }
      const domain = identifier.slice(0, splitAt), field = identifier.slice(splitAt + 1);
      if (!registry[domain] || !registry[domain].includes(field)) { unresolved.push(identifier); continue; }
      const resolved = fixedResolveEventField(event, domain, field);
      if (!resolved.found) { unresolved.push(identifier); continue; }
      if (record(domain, field, resolved.value, event.provenance?.source || "event-mapper", meta())) mapped++;
    }
    const extra = Object.keys(derived).filter(k => !declared.includes(k));
    for (const key of extra) {
      const at = key.lastIndexOf(".");
      if (record(key.slice(0, at), key.slice(at + 1), derived[key], event.provenance?.source || "event-mapper", meta())) mapped++;
    }
    return { declared: declared.length, mapped, unresolved, captured: extra };
  }

  const api = { readPath: fixedReadPath, resolveEventField: fixedResolveEventField, mapEvent };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.observationMap = api;
})(typeof window !== "undefined" ? window : globalThis);

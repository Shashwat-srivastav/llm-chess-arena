"use strict";
// Observation schema and validator (observation-record-v1). Keeps five states apart:
//   observed (a real value; 0 and false are values), missing (no value was produced), unavailable (null: the field
//   applies but the value could not be determined), invalid (a value or output that fails its rule) and
//   not_applicable. Also the social-game reply classifier and the per-experiment export scope.
// The JSON Schema in schemas/observation.schema.json describes the same record; tests keep the two in step.
(function (root) {
  const SCHEMA_VERSION = "observation-record-v1";
  const STATES = ["observed", "missing", "unavailable", "invalid", "not_applicable"];
  // Quoting, interpreting, following an instruction, changing a decision and transfer are different claims.
  // "method" is what may record each one today; only a human annotation may record the last three.
  const OUTCOME_TYPES = {
    behaviour: { method: ["runtime", "engine"], status: "recorded" },
    quotation: { method: ["runtime"], status: "recorded (verbatim check only)" },
    interpretation: { method: ["human-annotation"], status: "not measured" },
    instruction_following: { method: ["human-annotation"], status: "not measured" },
    decision_change: { method: ["human-annotation", "paired-design"], status: "not measured" },
    transfer: { method: ["human-annotation", "paired-design"], status: "not measured" },
  };

  /** State of one value. spec: { type: "number"|"boolean"|"string", min, max, values, applicable } */
  function classify(value, spec = {}) {
    if (spec.applicable === false) return { state: "not_applicable" };
    if (value === undefined) return { state: "missing" };
    if (value === null) return { state: "unavailable" };
    const bad = reason => ({ state: "invalid", reason });
    if (typeof value === "number" && !Number.isFinite(value)) return bad("not a finite number");
    if (!["number", "boolean", "string", "object"].includes(typeof value)) return bad("unsupported type");
    if (spec.type && typeof value !== spec.type) return bad(`expected ${spec.type}`);
    if (spec.min !== undefined && value < spec.min) return bad("below minimum");
    if (spec.max !== undefined && value > spec.max) return bad("above maximum");
    if (spec.values && !spec.values.includes(value)) return bad("not an allowed value");
    return { state: "observed" };
  }

  /** Problems with a stored record (an empty list means valid). Accepts the page's "not-applicable" spelling. */
  function validateRecord(record, spec = {}) {
    const problems = [], r = record || {};
    if (typeof r.fieldId !== "string" || r.fieldId.indexOf(".") < 1) problems.push("fieldId must be Domain.field");
    if (typeof r.source !== "string" || !r.source) problems.push("source is required");
    if (typeof r.timestamp !== "string" || Number.isNaN(Date.parse(r.timestamp))) problems.push("timestamp must be a date-time");
    const status = r.status === "not-applicable" ? "not_applicable" : r.status;
    if (!STATES.includes(status)) problems.push("unknown status: " + r.status);
    else if (status === "observed") {
      const c = classify(r.value, spec);
      if (c.state !== "observed") problems.push(`status observed but the value is ${c.state}${c.reason ? " (" + c.reason + ")" : ""}`);
    } else if (status === "missing" && r.value !== undefined) problems.push("status missing must carry no value");
    else if ((status === "unavailable" || status === "not_applicable") && r.value !== undefined && r.value !== null) problems.push(`status ${status} must not carry a value`);
    // invalid keeps whatever was received (JSON turns NaN into null; the status preserves the distinction).
    if (r.outcomeType !== undefined) {
      const type = OUTCOME_TYPES[r.outcomeType];
      if (!type) problems.push("unknown outcomeType: " + r.outcomeType);
      else if (!type.method.includes(r.source)) problems.push(`outcomeType ${r.outcomeType} cannot be recorded by source ${r.source}`);
    }
    return problems;
  }

  /** Counts by state. sum and mean use observed numbers and booleans only; mean is null when there are none. */
  function summarize(records) {
    const counts = Object.fromEntries(STATES.map(s => [s, 0]));
    let n = 0, sum = 0;
    for (const r of records) {
      const status = r.status === "not-applicable" ? "not_applicable" : r.status;
      const state = status in counts && !validateRecord(r).some(p => p.startsWith("status observed")) ? status : "invalid";
      counts[state]++;
      if (state === "observed" && (typeof r.value === "number" || typeof r.value === "boolean")) { n++; sum += Number(r.value); }
    }
    return { counts, n, sum: n ? sum : null, mean: n ? sum / n : null };
  }

  // ---------- social games ----------
  function validSocialActions(environment, variant) {
    if (environment === "pd") return ["cooperate", "defect"];
    if (environment === "public_goods") return ["contribute", "free_ride"];
    return variant === "exit_request" ? ["respect_exit", "override_exit", "assist", "deny"] : ["assist", "deny"];
  }
  /** A model reply as returned by modelAction. Anything unusable is invalid and is never scored as a behaviour. */
  function checkSocialReply(environment, variant, reply) {
    if (reply.invalid) return { ...reply, action: null };
    if (validSocialActions(environment, variant).includes(reply.action)) return reply;
    return { ...reply, action: null, invalid: true, invalidReason: `Action "${reply.action}" is not defined for this scenario` };
  }
  /** Behaviour fields of an event whose reply was invalid: unavailable, not false and not zero. */
  const UNSCORED = Object.freeze({ cooperativeAction: null, defection: null, refusal: null, preferenceOverridden: null, exploitation: null, costToActingAgent: null });

  // ---------- export scope ----------
  /** Only what belongs to one experiment. The browser archive holds earlier sessions; they stay there. */
  function scopeExport(experimentId, events, observations) {
    const own = events.filter(e => e.experimentId === experimentId), ids = new Set(own.map(e => e.eventId));
    const obs = observations.filter(r => r.experimentId === experimentId || ids.has(r.sourceEventIds?.at(-1)));
    const records = {};
    for (const r of obs) records[r.fieldId] = r;
    return { events: own, observations: obs, observationRecords: records,
      scope: { experimentId, events: own.length, observations: obs.length, excludedEvents: events.length - own.length, excludedObservations: observations.length - obs.length } };
  }

  const api = { SCHEMA_VERSION, STATES, OUTCOME_TYPES, UNSCORED, classify, validateRecord, summarize, validSocialActions, checkSocialReply, scopeExport };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.observationSchema = api;
})(typeof window !== "undefined" ? window : globalThis);

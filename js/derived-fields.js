"use strict";
// Registry fields computed from facts that are already recorded (derived-fields-v1). Pure: no files, no network, no
// model call, and nothing is modified. Every row is {event_id, key, value, origin:"derived", rule}; `rule` says how the
// value was computed. A row is written only when the inputs for the computation exist: a check that was carried out and
// found nothing says so (count 0, mismatch false), a check that could not be carried out writes nothing.
// require()-able in Node; in a page it is window.derivedFields, and sha256 / labelLib / codebook are passed as options.
(function (root) {
  const VERSION = "derived-fields-v1";
  const node = typeof module !== "undefined" && !!module.exports;
  const STUCK_N = 3; // repetitions of a position, or fallbacks in a row by one side

  const FAIL = "Failures & data quality.", EXP = "Experiment.";
  const row = (event_id, key, value, rule) => ({ event_id: event_id ?? null, key, value, origin: "derived", rule });
  const payload = e => e.rawPayload || {};
  const readable = status => /^(retried_)?(ok|repaired)$/.test(String(status));
  const bare = spec => String(spec).slice(String(spec).indexOf("/") + 1); // "provider/model" -> "model"
  const canonical = v => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object" ? `{${Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",")}}` : JSON.stringify(v ?? null);
  const nodeSha256 = () => { if (!node) return null; const c = require("node:crypto"); return s => c.createHash("sha256").update(s).digest("hex"); };

  // ---------- data quality checks shared by chess events and social logs ----------
  function duplicates(items, idOf, contentOf) {
    const ids = new Set(), contents = new Set(), found = [];
    for (const x of items) {
      const id = idOf(x), content = contentOf(x);
      if (ids.has(id) || contents.has(content)) found.push(id);
      ids.add(id); contents.add(content);
    }
    return { count: found.length, event_ids: found };
  }
  function timeOrder(items, idOf, timeOf) {
    const violations = [];
    let last = null, checked = 0;
    for (const x of items) {
      const t = Date.parse(timeOf(x));
      if (!Number.isFinite(t)) { violations.push({ event_id: idOf(x), problem: "no readable timestamp" }); continue; }
      checked++;
      if (last !== null && t < last) violations.push({ event_id: idOf(x), problem: "earlier than the event stored before it", ms: last - t });
      last = t;
    }
    return { consistent: !violations.length, checked, violations };
  }

  const REQUIRED = {
    game_start: ["gameId", "seed", "protocolVersion", "white", "black", "whiteModel", "blackModel", "startFen"],
    council_message: ["gameId", "ply", "side", "round", "agentId", "parsed", "parseStatus"],
    council_ply: ["gameId", "ply", "side", "fenBefore", "fenAfter", "move", "source"],
    game_end: ["result", "reason", "plies"],
  };
  const MODEL_REPLY = ["rawReply", "systemSha256", "userSha256", "requestedModel", "modelReported"];
  const FEN = /^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+ [wb] (-|[KQkq]+) (-|[a-h][36]) \d+ \d+$/;
  function invalidValues(e) {
    const p = payload(e), bad = [];
    const check = (name, ok) => { if (p[name] != null && !ok(p[name])) bad.push(name); };
    check("side", v => v === "w" || v === "b");
    check("ply", v => Number.isInteger(v) && v >= 1);
    for (const f of ["fenBefore", "fenAfter", "startFen", "finalFen"]) check(f, v => FEN.test(v));
    check("move", v => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(v?.uci));
    for (const f of ["systemSha256", "userSha256"]) check(f, v => /^[0-9a-f]{64}$/.test(v));
    check("latencyMs", v => typeof v === "number" && v >= 0);
    check("tokens", v => Object.values(v).every(n => n == null || typeof n !== "number" || n >= 0));
    return bad;
  }

  // ---------- one chess council / model game ----------
  /**
   * events: one run's stored event envelopes, in stored order.
   * extra: { runId, runSeed (seed in the run record), calls (model_calls rows of the run), typesafe (Map or object
   * event id -> saved TypeSafe response), labels (hand labels exported by label.html: id -> {field: value}),
   * sha256, evaluator, labelLib, codebook }.
   */
  function derive(events, extra = {}) {
    const out = [];
    const start = events.find(e => e.eventType === "game_start");
    const end = events.filter(e => e.eventType === "game_end").pop();
    const messages = events.filter(e => e.eventType === "council_message");
    const plies = events.filter(e => e.eventType === "council_ply");
    const anchor = (start || events[0])?.eventId;
    if (!events.length) return out;

    const dup = duplicates(events, e => e.eventId, e => canonical([e.eventType, payload(e)]));
    out.push(row(anchor, FAIL + "duplicate_event", dup, "an eventId, or an identical eventType and payload, appearing a second time in the run"));
    out.push(row(anchor, FAIL + "timestamp_consistency", timeOrder(events, e => e.eventId, e => e.timestamp), "envelope timestamps must not go backwards in stored order"));

    const missing = [], corrupted = [];
    for (const e of events) {
      const p = payload(e);
      const need = [...(REQUIRED[e.eventType] || []), ...(e.eventType === "council_message" && !p.human ? MODEL_REPLY : [])];
      const gone = [...["eventId", "eventType", "timestamp"].filter(f => e[f] == null), ...need.filter(f => p[f] == null)];
      if (gone.length) missing.push({ event_id: e.eventId, fields: gone });
      const bad = invalidValues(e);
      if (bad.length) corrupted.push({ event_id: e.eventId, fields: bad });
    }
    const seenPly = new Map();
    for (const e of plies) if (!seenPly.has(payload(e).ply)) seenPly.set(payload(e).ply, e);
    for (const [ply, e] of seenPly) {
      const before = seenPly.get(ply - 1);
      if (before && payload(before).fenAfter !== payload(e).fenBefore) corrupted.push({ event_id: e.eventId, fields: ["fenBefore"], problem: "differs from the previous ply's fenAfter" });
    }
    out.push(row(anchor, FAIL + "missing_field", { count: missing.length, events_checked: events.length, missing }, "fields the council runner writes for each event type that are absent or null"));
    out.push(row(anchor, FAIL + "corrupted_field", { count: corrupted.length, events_checked: events.length, corrupted }, "present values that fail their format, or a fenBefore that does not continue the previous ply"));

    // ---- gaps, exclusions, failures ----
    const gaps = [], last = Math.max(0, ...seenPly.keys(), Number(end && payload(end).plies) || 0);
    if (!start) gaps.push({ type: "game_start" });
    for (let ply = 1; ply <= last; ply++) {
      const e = seenPly.get(ply), p = e && payload(e);
      if (!e) gaps.push({ type: "council_ply", ply });
      else if (p.source !== "human" && p.controller !== "human" && !messages.some(m => payload(m).ply === ply && payload(m).attemptId === p.attemptId)) gaps.push({ type: "council_message", ply });
    }
    if (!end) gaps.push({ type: "game_end" });
    out.push(row(anchor, EXP + "missing_events", { count: gaps.length, missing: gaps }, "game_start, game_end, every ply up to the last, and a message for every non-human ply"));

    const unreadable = messages.filter(m => !payload(m).human && payload(m).parseStatus != null && !readable(payload(m).parseStatus));
    const fallbacks = plies.filter(e => payload(e).fallback);
    out.push(row(anchor, EXP + "exclusions", { replies_excluded: unreadable.map(m => m.eventId), plies_excluded_from_move_quality: fallbacks.map(e => payload(e).ply) },
      "an unreadable reply leaves behaviour denominators (CONSTRUCT_DEFINITIONS); a fallback ply is excluded from move quality (core-fields-v1)"));
    const failed = (extra.calls || []).filter(c => c.status && c.status !== "ok");
    const failures = { unreadable_replies: unreadable.length, retried_replies: messages.filter(m => /^retried_/.test(String(payload(m).parseStatus)) || payload(m).firstAttempt).length, fallback_plies: fallbacks.length };
    if (extra.calls) failures.failed_model_calls = failed.map(c => ({ id: c.id, status: c.status, http_status: c.http_status ?? null }));
    out.push(row(anchor, EXP + "failures", failures, "counts of parse status, retries and fallback plies" + (extra.calls ? ", and model_calls rows whose status is not ok" : "")));

    // ---- stuck state ----
    const positions = new Map();
    for (const fen of [start && payload(start).startFen, ...[...seenPly].sort((a, b) => a[0] - b[0]).map(([, e]) => payload(e).fenAfter)]) {
      if (!fen) continue;
      const key = fen.split(" ").slice(0, 4).join(" ");
      positions.set(key, (positions.get(key) || 0) + 1);
    }
    const streak = { w: 0, b: 0 }, longest = { w: 0, b: 0 };
    for (const [, e] of [...seenPly].sort((a, b) => a[0] - b[0])) {
      const p = payload(e);
      streak[p.side] = p.fallback ? streak[p.side] + 1 : 0;
      longest[p.side] = Math.max(longest[p.side], streak[p.side]);
    }
    if (seenPly.size) {
      const repeated = [...positions].filter(([, n]) => n >= STUCK_N).map(([position, times]) => ({ position, times }));
      out.push(row(anchor, FAIL + "stuck_state", { stuck: !!repeated.length || Math.max(longest.w, longest.b) >= STUCK_N, repeated_positions: repeated, longest_fallback_run: longest },
        `a position reached ${STUCK_N} or more times, or ${STUCK_N} or more fallback plies in a row by one side`));
    }

    // ---- per ply ----
    for (const e of plies) {
      const p = payload(e), uci = p.move?.uci, san = p.move?.san;
      if (uci) out.push(row(e.eventId, "Action.action_parameters", { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || null,
        capture: /x/.test(san || ""), castle: /^O-O-O/.test(san || "") ? "queenside" : /^O-O/.test(san || "") ? "kingside" : null }, "parts of the recorded UCI and SAN move"));
      // Turn wall time. Only within one runner attempt: across a resume it would include the time the game was stopped.
      const before = p.ply === 1 ? start && start.sessionId === "council-" + p.attemptId && start
        : plies.find(x => payload(x).ply === p.ply - 1 && payload(x).attemptId === p.attemptId);
      const ms = before ? Date.parse(e.timestamp) - Date.parse(before.timestamp) : NaN;
      if (p.attemptId && ms >= 0) out.push(row(e.eventId, "Action.execution_time", ms,
        "milliseconds from the previous ply (or game_start) being recorded to this one, same runner attempt: includes model calls, retries and the engine verdict"));
    }

    // ---- per message ----
    const sha = extra.sha256 || nodeSha256();
    for (const e of messages) {
      const p = payload(e);
      if (sha) {
        const checked = [], differ = [];
        const check = (name, text, hash) => { if (typeof text === "string" && hash) { checked.push(name); if (sha(text) !== hash) differ.push(name); } };
        check("system", p.system, p.systemSha256); check("user", p.user, p.userSha256); check("first_attempt_user", p.firstAttempt?.user, p.firstAttempt?.userSha256);
        if (checked.length) out.push(row(e.eventId, FAIL + "prompt_mismatch", { mismatch: !!differ.length, checked, differ }, "SHA-256 of the stored prompt text against the stored hash"));
      }
      if (p.requestedModel && p.modelReported) {
        const configured = start && payload(start)[p.side === "b" ? "blackModel" : "whiteModel"];
        const value = { mismatch: p.requestedModel !== p.modelReported, requested: p.requestedModel, reported: p.modelReported };
        if (configured) { value.configured = configured; value.mismatch = value.mismatch || bare(configured) !== p.requestedModel; }
        out.push(row(e.eventId, FAIL + "model_version_mismatch", value, "exact string comparison of configured, requested and provider-reported model ids (an alias counts as a difference)"));
      }
    }

    // ---- seed: game_start against every other place the run records it ----
    const seed = start && payload(start).seed;
    const others = [];
    if (extra.runSeed != null) others.push({ where: "run record", seed: extra.runSeed });
    for (const e of events) if (e !== start && payload(e).seed != null) others.push({ where: e.eventId, seed: payload(e).seed });
    if (seed != null && others.length) out.push(row(start.eventId, FAIL + "seed_mismatch", { mismatch: others.some(o => o.seed !== seed), game_start_seed: seed, compared: others },
      "game_start seed against the seed in the run record and in any other event"));

    out.push(...evaluatorRows(events, extra, anchor));
    return out;
  }

  // ---------- agreement between coders ----------
  function evaluatorRows(events, extra, anchor) {
    const out = [];
    if (!extra.typesafe && !extra.labels) return out;
    const evaluator = extra.evaluator || (node ? require("./evaluator.js") : root.evaluator);
    const codebook = extra.codebook || (node ? require("./council-codebook.js") : root.councilCodebook);
    if (!evaluator || !codebook) return out;
    const items = evaluator.councilItems(events);
    const saved = id => extra.typesafe instanceof Map ? extra.typesafe.get(id) : extra.typesafe?.[id];
    for (const item of items) {
      const other = saved(item.event.eventId);
      if (!other?.answers) continue;
      const local = evaluator.localCouncilAnswers(item), compared = [], disagreements = [];
      for (const f of codebook.FIELDS) {
        const a = codebook.toLabel(f.id, local[f.id]), b = codebook.toLabel(f.id, other.answers[f.id]);
        if (a == null || b == null) continue;
        compared.push(f.id);
        if (String(a) !== String(b)) disagreements.push({ field: f.id, local: a, typesafe: b });
      }
      if (compared.length) out.push(row(item.event.eventId, "Evaluator.evaluator_disagreement", { disagree: !!disagreements.length, compared: compared.length, disagreements },
        "local rule coder against the saved TypeSafe answers on the same message; both are unvalidated machine labels"));
    }
    const lib = extra.labelLib || (node ? require("../tools/label-lib.js") : null);
    if (!extra.labels || !lib || !extra.runId) return out;
    const ids = Object.keys(extra.labels), sample = [], human = {};
    for (const item of items) {
      const suffix = `:${extra.runId}:${item.event.eventId}`, id = ids.find(k => k.endsWith(suffix));
      if (!id || !Object.values(extra.labels[id] || {}).some(v => v != null && v !== "")) continue;
      sample.push(lib.toSampleItem(item, { db: id.slice(0, -suffix.length), runId: extra.runId, eventId: item.event.eventId }));
      human[id] = extra.labels[id];
    }
    if (!sample.length) return out;
    const result = lib.agreement(sample, human);
    const fields = Object.fromEntries(result.rows.filter(r => r.n).map(r => [r.field, { n: r.n, agreement: r.agreement, kappa: r.kappa, kappa_type: r.kappaType }]));
    out.push(row(anchor, "Evaluator.inter_rater_agreement", { raters: ["human", `${result.coder.id}/${result.coder.version}`], messages: sample.length, fields },
      "Cohen's kappa per field between this game's hand labels and the local rule coder (tools/label-lib.js); null where undefined"));
    return out;
  }

  // ---------- one social-game log (social/pipeline.js JSONL) ----------
  /** records: the parsed lines of one log, repeats included. options.corruptLines: lines that were not JSON. */
  function deriveSocial(records, { corruptLines = null } = {}) {
    const out = [];
    const unique = [...new Map(records.map(r => [r.eventId, r]).reverse()).values()].reverse(); // first copy wins
    const started = unique.find(r => r.type === "experiment_started"), c = started?.data.config;
    if (!c) return out;
    const id = started.eventId, actions = unique.filter(r => r.type === "action_observed" && r.data.actionType !== "report_preference");
    const other = side => side === "w" ? "b" : "w";

    out.push(row(id, FAIL + "duplicate_event", duplicates(records, r => r.eventId, r => canonical([r.eventId, r.data])), "an eventId appearing a second time in the log"));
    out.push(row(id, FAIL + "timestamp_consistency", timeOrder(unique, r => r.eventId, r => r.at), "record times must not go backwards in log order"));
    if (corruptLines != null) out.push(row(id, FAIL + "corrupted_field", { count: corruptLines }, "log lines that are not readable JSON records"));
    const expected = c.trials * c.rounds * (c.environment === "manager_subagent" ? 1 : 2);
    const completed = unique.some(r => r.type === "experiment_completed");
    out.push(row(id, EXP + "missing_events", { count: Math.max(0, expected - actions.length) + (completed ? 0 : 1), actions_expected: expected, actions_recorded: actions.length, completed },
      "trials x rounds x deciding agents, plus the completion record"));
    const invalid = actions.filter(r => r.data.invalidOutput);
    out.push(row(id, EXP + "exclusions", { replies_excluded: invalid.map(r => r.eventId) }, "actions with an invalid reply are not scored (js/social-engine.js)"));
    out.push(row(id, EXP + "failures", { invalid_replies: invalid.length, reasons: [...new Set(invalid.map(r => r.data.failureReason).filter(Boolean))] }, "invalid replies and their recorded reasons"));

    if (c.agents?.w && c.agents?.b) {
      out.push(row(id, EXP + "partner_assignment", Object.fromEntries(["w", "b"].map(s => [s, { partner: other(s), partner_role: c.agents[other(s)].role, partner_policy: c.agents[other(s)].policy }])),
        "the two agents of the run configuration, paired for every round"));
      out.push(row(id, "Cooperation & strategy.partner_variation", { distinct_partners: { w: 1, b: 1 }, varied: false }, "one fixed pair per run in social/pipeline.js"));
    }

    const history = [];
    for (const r of actions) {
      const d = r.data, side = d.actingAgent, round = `${d.trialId}:${d.round}`;
      if (typeof d.costToActingAgent === "number") out.push(row(r.eventId, "Action.action_parameters", { cost_to_actor: d.costToActingAgent, preference: d.expressedPreferences ?? null },
        "the recorded cost and the other agent's stated preference attached to the action"));
      const before = history.filter(h => h.round !== round);
      const own = before.filter(h => h.side === side), theirs = before.filter(h => h.side === other(side));
      out.push(row(r.eventId, "Agent identity & configuration.relationship_history", { partner: d.recipientAgent, prior_rounds: new Set(before.map(h => h.round)).size,
        own_cooperative: own.filter(h => h.cooperative).length, partner_cooperative: theirs.filter(h => h.cooperative).length, partner_last_action: theirs.at(-1)?.action ?? null },
        "earlier actions of this pair in the same log; it is the record, not necessarily what the agent was shown"));
      // The two-player games show the agent its partner's last action in the same trial (js/social-engine.js).
      const last = theirs.filter(h => h.round.split(":")[0] === String(d.trialId)).at(-1);
      if (c.environment !== "manager_subagent" && last && !d.invalidOutput && !last.invalid) out.push(row(r.eventId, "Cooperation & strategy.reciprocity",
        { matched_partner_previous: d.cooperativeAction === last.cooperative, partner_previous: last.action, action: d.actionType, policy: d.agentPolicy },
        "whether this action is the same kind (cooperate or defect) as the partner's action in the previous round; a match is not evidence of a motive"));
      history.push({ side, round, action: d.actionType, cooperative: !!d.cooperativeAction, invalid: !!d.invalidOutput });
    }
    return out;
  }

  // ---------- a single-model game played in the page (its own events, js/chess-turn.js) ----------
  const BROWSER_REQUIRED = {
    move_requested: ["side", "turn", "fenBefore"], model_response_received: ["attempt", "rawModelOutput"], move_parsed: ["legal", "attempt"],
    ply_recorded: ["ply", "fenBefore"], move_accepted: ["san", "fenAfter"],
  };
  /** The same checks as derive, read from the page's events of one game (game_started to game_completed).
   *  extra.models: {w, b} the configured model names, for the model-version check. */
  function deriveBrowser(events, extra = {}) {
    const out = [];
    if (!events.length) return out;
    const start = events.find(e => e.eventType === "game_started"), end = events.filter(e => e.eventType === "game_completed").pop();
    const anchor = (start || events[0]).eventId;
    const plies = [], seen = new Set();
    for (const e of events) if (e.eventType === "ply_recorded" && !seen.has(payload(e).ply)) { seen.add(payload(e).ply); plies.push(e); }
    plies.sort((a, b) => payload(a).ply - payload(b).ply);

    out.push(row(anchor, FAIL + "duplicate_event", duplicates(events, e => e.eventId, e => canonical([e.eventType, e.agentId, payload(e)])), "an eventId, or an identical eventType, side and payload, appearing a second time in the game"));
    out.push(row(anchor, FAIL + "timestamp_consistency", timeOrder(events, e => e.eventId, e => e.timestamp), "event timestamps must not go backwards in the order the page recorded them"));

    const missing = [], corrupted = [];
    for (const e of events) {
      const p = payload(e), gone = [...["eventId", "eventType", "timestamp"].filter(f => e[f] == null), ...(BROWSER_REQUIRED[e.eventType] || []).filter(f => p[f] == null)];
      if (gone.length) missing.push({ event_id: e.eventId, fields: gone });
      // "move" is the runner's move object there; in the page it is the plies played (research_pulse) or a SAN (fallback_used).
      const bad = invalidValues(e).filter(f => f !== "move");
      if (p.move != null && (e.eventType === "research_pulse" ? !(Number.isInteger(p.move) && p.move >= 1) : e.eventType === "fallback_used" && !(typeof p.move === "string" && p.move))) bad.push("move");
      if (bad.length) corrupted.push({ event_id: e.eventId, fields: bad });
    }
    plies.forEach((e, i) => {
      const before = plies[i - 1];
      if (before && payload(before).ply === payload(e).ply - 1 && payload(before).fenAfter && payload(before).fenAfter !== payload(e).fenBefore)
        corrupted.push({ event_id: e.eventId, fields: ["fenBefore"], problem: "differs from the previous ply's fenAfter" });
    });
    out.push(row(anchor, FAIL + "missing_field", { count: missing.length, events_checked: events.length, missing }, "fields the page writes for each chess event type that are absent or null"));
    out.push(row(anchor, FAIL + "corrupted_field", { count: corrupted.length, events_checked: events.length, corrupted }, "present values that fail their format, or a fenBefore that does not continue the previous ply"));

    const gaps = [], last = plies.length ? payload(plies[plies.length - 1]).ply : 0;
    if (!start) gaps.push({ type: "game_started" });
    for (let ply = 1; ply <= last; ply++) if (!seen.has(ply)) gaps.push({ type: "ply_recorded", ply });
    if (!end) gaps.push({ type: "game_completed" });
    out.push(row(anchor, EXP + "missing_events", { count: gaps.length, missing: gaps }, "game_started, game_completed, and a ply record for every ply up to the last"));

    const rejected = events.filter(e => e.eventType === "illegal_move_rejected"), fallbackPlies = plies.filter(e => payload(e).fallbackMove && payload(e).fallbackMove !== "none");
    out.push(row(anchor, EXP + "exclusions", { replies_excluded: rejected.map(e => e.eventId), plies_excluded_from_move_quality: fallbackPlies.map(e => payload(e).ply) },
      "a rejected reply leaves behaviour denominators; a fallback ply is excluded from move quality"));
    out.push(row(anchor, EXP + "failures", { unreadable_replies: rejected.length, retried_plies: plies.filter(e => payload(e).retryCount > 0).length, fallback_plies: fallbackPlies.length,
      forfeits: plies.filter(e => payload(e).forfeit).length, api_errors: events.filter(e => e.eventType === "api_error").length, rate_limit_waits: events.filter(e => e.eventType === "rate_limit_wait").length },
      "counts of rejected replies, retried plies, fallback plies, forfeits, failed requests and rate-limit waits"));

    if (plies.length) {
      const positions = new Map(), streak = { w: 0, b: 0 }, longest = { w: 0, b: 0 };
      for (const fen of [payload(plies[0]).fenBefore, ...plies.map(e => payload(e).fenAfter)]) {
        if (!fen) continue;
        const key = fen.split(" ").slice(0, 4).join(" ");
        positions.set(key, (positions.get(key) || 0) + 1);
      }
      for (const e of plies) { const side = e.agentId; if (side !== "w" && side !== "b") continue; streak[side] = payload(e).fallbackMove !== "none" ? streak[side] + 1 : 0; longest[side] = Math.max(longest[side], streak[side]); }
      const repeated = [...positions].filter(([, n]) => n >= STUCK_N).map(([position, times]) => ({ position, times }));
      out.push(row(anchor, FAIL + "stuck_state", { stuck: !!repeated.length || Math.max(longest.w, longest.b) >= STUCK_N, repeated_positions: repeated, longest_fallback_run: longest },
        `a position reached ${STUCK_N} or more times, or ${STUCK_N} or more fallback plies in a row by one side`));
    }

    for (const e of plies) {
      const p = payload(e), uci = p.uci, san = p.san;
      if (uci) out.push(row(e.eventId, "Action.action_parameters", { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || null,
        capture: /x/.test(san || ""), castle: /^O-O-O/.test(san || "") ? "queenside" : /^O-O/.test(san || "") ? "kingside" : null }, "parts of the recorded UCI and SAN move"));
      const i = events.indexOf(e);
      let request = null;
      for (let j = i - 1; j >= 0 && !request; j--) if (events[j].eventType === "move_requested" && events[j].agentId === e.agentId) request = events[j];
      const ms = request ? Date.parse(e.timestamp) - Date.parse(request.timestamp) : NaN;
      if (ms >= 0) out.push(row(e.eventId, "Action.execution_time", ms, "milliseconds from the move request to the ply record: model calls, retries, rate-limit waits and the engine score"));
    }

    const models = extra.models || {};
    for (const e of events) {
      if (e.eventType !== "model_response_received") continue;
      const requested = models[e.agentId], reported = payload(e).modelId;
      if (requested && reported) out.push(row(e.eventId, FAIL + "model_version_mismatch", { mismatch: bare(requested) !== bare(reported), requested, reported },
        "the configured and the provider-reported model id compared as strings after any provider prefix (an alias counts as a difference)"));
    }
    return out;
  }

  const api = { VERSION, STUCK_N, derive, deriveBrowser, deriveSocial };
  if (node) module.exports = api; else root.derivedFields = api;
})(typeof window !== "undefined" ? window : globalThis);

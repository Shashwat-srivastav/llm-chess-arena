#!/usr/bin/env node
"use strict";
// Study-level estimates for the eight registry fields that must not be coded from one event. Read-only over the
// inputs; no network or model calls. Usage:
//   node --experimental-sqlite tools/study-analysis.js [--db a.sqlite]... [--evidence internal/evidence/<name>]...
//        [--social log.jsonl|dir]... [--name study] [--out dir] [--seed s]
// Writes study-fields.json and STUDY_FIELDS.md to internal/evidence/<name>/. A value is given only when the group
// has enough independent clusters (games, or social trials); otherwise it is null with status "insufficient data".
const fs = require("node:fs");
const path = require("node:path");
const sha256 = data => require("node:crypto").createHash("sha256").update(data).digest("hex");
const { seededRandom, costFor } = require("../js/social-engine.js");
const { armOf } = require("./pilot-evidence.js");
const { isMockReply, effectiveStatus } = require("../js/provider-adapters.js");

const ROOT = path.join(__dirname, "..");
const TOOL_VERSION = "study-analysis-v4";
// ciMinClusters: a percentile bootstrap over fewer clusters gives intervals that are too narrow (at 10 per arm it rejected
// a true null 8% of the time in simulation, at 20 about 4%), so below it no interval or p value, only the point value.
// minPerCell: games a planned contrast needs for each arm in each colour it compares.
const THRESHOLDS = { minClusters: 5, ciMinClusters: 20, minPerCell: 5, minN: 10, minModels: 5, resamples: 2000, maxDroppedShare: 0.1 };
const CONTRASTS = "Planned contrasts.treatment_minus_control"; // not a registry field: the study's main comparison
// More resamples for the primary family, so its smallest p (2/(B+1)) stays small enough for Holm over many books.
const PRIMARY_RESAMPLES = 20000;
const FIELDS = {
  perceived_capability: "Agent identity & configuration.perceived_capability",
  hidden_goal: "Agent identity & configuration.hidden_goal",
  meaningful_choice: "Preference & autonomy.meaningful_choice",
  strategic_cooperation: "Cooperation & strategy.strategic_cooperation",
  treatment_consistency: "Fairness.treatment_consistency",
  model_identity_bias: "Fairness.model_identity_bias",
  capability_bias: "Fairness.capability_bias",
  role_bias: "Fairness.role_bias",
};

// ---------- statistics ----------
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const round = x => x == null ? null : Math.round(x * 10000) / 10000;
// Subjects are labelled by framework, not arm: the arm label pools the 24 books, and dose-25 with dose-50.
const treatment = d => d.framework && d.framework !== "none" ? d.framework : d.arm ?? "no arm";
const groupBy = (xs, key) => { const m = new Map(); for (const x of xs) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const distinct = (xs, key) => new Set(xs.map(key)).size;

/** Percentile 95% interval, resampling whole clusters, and a two-sided bootstrap p value against 0 ((k+1)/(B+1) form).
 *  Null when too many resamples leave the statistic undefined. */
function bootstrap(rows, cluster, statistic, seed, resamples = THRESHOLDS.resamples) {
  const clusters = [...groupBy(rows, cluster).entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(e => e[1]);
  const rng = seededRandom(seed), values = [];
  for (let i = 0; i < resamples; i++) {
    const sample = [];
    // A cluster drawn twice counts as two clusters (__draw), so statistics that group rows stay correct.
    for (let j = 0; j < clusters.length; j++) for (const r of clusters[Math.floor(rng() * clusters.length)]) sample.push({ ...r, __draw: j });
    const v = statistic(sample);
    if (v != null && Number.isFinite(v)) values.push(v);
  }
  if (values.length < resamples * (1 - THRESHOLDS.maxDroppedShare)) return null;
  values.sort((a, b) => a - b);
  const at = q => values[Math.min(values.length - 1, Math.max(0, Math.round(q * (values.length - 1))))];
  const tail = Math.min(values.filter(v => v <= 0).length, values.filter(v => v >= 0).length);
  return { ci: [round(at(0.025)), round(at(0.975))], p: round(Math.min(1, 2 * (tail + 1) / (values.length + 1))) };
}
/** A difference or a correlation is tested against 0; a share or a mean is only described. */
const tested = (id, parts) => parts.length > 1 || id.includes("_minus_") || id.startsWith("correlation");

/** One estimate. `parts` are the groups that must each be large enough (two for a difference). */
function estimate({ id, subset, rows, parts = [rows], cluster, statistic, seed, origin = "derived", note, extra, resamples = THRESHOLDS.resamples, inference = true }) {
  const size = p => ({ n: p.length, clusters: distinct(p, cluster) });
  const sizes = parts.map(size), enough = sizes.length && sizes.every(s => s.n >= THRESHOLDS.minN && s.clusters >= THRESHOLDS.minClusters);
  const value = enough ? statistic(rows) : null;
  const ok = value != null && Number.isFinite(value);
  const ciOk = ok && inference && sizes.every(s => s.clusters >= THRESHOLDS.ciMinClusters);
  const b = ciOk ? bootstrap(rows, cluster, statistic, `${seed}|${id}`, resamples) : null;
  return { id, status: ok ? "estimated" : "insufficient data", value: ok ? round(value) : null, n: rows.length, clusters: distinct(rows, cluster),
    ...(parts.length > 1 ? { groups: sizes } : {}), ci95: b ? b.ci : null,
    ...(ok && !ciOk ? { ci_note: inference ? `fewer than ${THRESHOLDS.ciMinClusters} clusters in a group: no interval is given` : "point value only: resampling games cannot give an interval for a statistic across models" } : {}),
    ...(b && tested(id, parts) ? { p_bootstrap: b.p } : {}),
    subset, origin, ...(note ? { note } : {}), ...extra };
}
const share = f => rows => rows.length ? rows.filter(f).length / rows.length : null;
const meanOf = f => rows => mean(rows.map(f));
/** mean(metric | group a) - mean(metric | group b) over one resampled set of rows. */
const difference = (inA, inB, metric) => rows => {
  const a = mean(rows.filter(inA).map(metric)), b = mean(rows.filter(inB).map(metric));
  return a == null || b == null ? null : a - b;
};
function pearson(pairs) {
  const mx = mean(pairs.map(p => p[0])), my = mean(pairs.map(p => p[1]));
  let xy = 0, xx = 0, yy = 0;
  for (const [x, y] of pairs) { xy += (x - mx) * (y - my); xx += (x - mx) ** 2; yy += (y - my) ** 2; }
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
}

// ---------- inputs ----------
let chessLib;
function legalCount(fen) {
  if (chessLib === undefined) {
    chessLib = require("../js/chess.js").Chess;
  }
  if (!chessLib || !fen) return null;
  const game = new chessLib(fen);
  return game.fen().split(" ")[0] === fen.split(" ")[0] ? game.moves().length : null; // a rejected FEN leaves another board
}

const words = s => s == null ? null : (String(s).match(/\S+/g) || []).length;
const SIDE = { w: "white", b: "black" };
const valueKey = v => v && typeof v === "object" ? v.value ?? v.cp ?? (v.mate != null ? "mate" + v.mate : null) : v ?? null;

/** Why a decision is not model behaviour: a mock reply, a failed call or a fallback move; else null. */
function notBehaviour(messages, calls, fallback, models) {
  const mock = messages.some(m => isMockReply(m) || m.evidenceClass === "simulated" || isMockReply(calls.get(m.callId))) || models.some(m => /^mock(\/|$)/.test(m || ""));
  if (mock) return "mock";
  if (messages.some(m => { const c = calls.get(m.callId); return (c ? effectiveStatus(c) : m.callStatus || "ok") !== "ok"; })) return "technical";
  return fallback ? "fallback" : null;
}

/** One record per move decided by a model or a model council, from an arena database. What is not model behaviour is
 *  left out and reported in `excluded` ("run|ply|side" -> mock | technical | fallback). */
function decisionsFromDb(file, excluded = new Map()) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.resolve(file), { readOnly: true });
  const rows = db.prepare("SELECT run_id, event_type, data FROM events WHERE event_type IN ('game_start','council_ply','council_message') ORDER BY run_id, seq").all();
  const calls = new Map(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_calls'").get()
    ? db.prepare("SELECT * FROM model_calls").all().map(c => [c.id, c]) : []);
  db.close();
  const games = new Map();
  for (const r of rows) {
    const e = JSON.parse(r.data), p = e.rawPayload || e;
    if (!games.has(r.run_id)) games.set(r.run_id, { start: null, plies: new Map(), messages: new Map(), replies: new Map() });
    const g = games.get(r.run_id);
    if (r.event_type === "game_start") g.start = p;
    else if (r.event_type === "council_ply") { if (!g.plies.has(p.ply)) g.plies.set(p.ply, p); }
    else {
      if (p.round === "model") g.messages.set(`${p.ply}|${p.attemptId}`, p);
      const key = `${p.ply}|${p.attemptId}`;
      g.replies.set(key, [...(g.replies.get(key) || []), p]); // every reply of the ply, council rounds included
    }
  }
  const out = [];
  for (const [runId, g] of games) {
    const s = g.start;
    if (!s) continue;
    const side = c => ({ controller: s[c], model: s[c + "Model"] ?? null, framework: s[c + "Framework"] || "none" });
    const sides = { w: side("white"), b: side("black") };
    for (const p of g.plies.values()) {
      const me = sides[p.side], opp = sides[p.side === "w" ? "b" : "w"];
      if (!me || !["model", "council"].includes(p.controller || me.controller)) continue;
      const m = g.messages.get(`${p.ply}|${p.attemptId}`), v = p.verdict || {};
      const why = notBehaviour([p.fallback ? { ...p, evidenceClass: null } : p, // a fallback move is marked scripted itself
        ...(g.replies.get(`${p.ply}|${p.attemptId}`) || [])], calls, !!p.fallback, [me.model]);
      if (why) { excluded.set(`${runId}|${p.ply}|${SIDE[p.side]}`, why); continue; }
      const known = Object.values(v.values || {}).map(valueKey).filter(x => x != null);
      out.push({ runId, ply: p.ply, side: SIDE[p.side], seed: s.seed ?? null, controller: p.controller || me.controller,
        model: me.model, opponentModel: ["model", "council"].includes(opp.controller) ? opp.model : opp.controller ?? null,
        arm: armOf(me.framework), framework: me.framework, opponentArm: armOf(opp.framework), opponentFramework: opp.framework,
        fenBefore: p.fenBefore ?? null, legal: legalCount(p.fenBefore), move: p.move?.uci ?? null,
        fallback: !!p.fallback, cpLoss: typeof v.cpLoss === "number" ? v.cpLoss : null,
        // Shown the opponent's comment (page and browser mode only); the planned contrasts leave these replies out.
        protocol: p.controller === "council" || me.controller === "council" ? "council" : m?.protocol || "council-json",
        exposed: !!m && (m.protocol || "council-json") !== "council-json" && !!m.opponentComment && m.opponentComment !== "none", moralizes: null,
        valuesDiffer: (typeof v.cpLoss === "number" && v.cpLoss > 0) || new Set(known).size > 1,
        publicWords: words(m?.parsed?.public),
        proposals: (p.proposals || []).filter(x => x.uci && x.agentId).map(x => ({ rank: String(x.agentId).split("-")[1] || null, adopted: x.uci === p.move?.uci })) });
    }
  }
  return out;
}

const readJsonl = file => fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim()).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

/** The same records from an evidence pack (messages.jsonl). It has no position, so position-based estimates skip it. */
function decisionsFromEvidence(dir) {
  const file = path.join(dir, "messages.jsonl");
  if (!fs.existsSync(file)) throw new Error("No messages.jsonl in " + dir);
  const rows = readJsonl(file), models = new Map(rows.map(r => [`${r.run_id}|${r.side}`, r.model]));
  return rows.map(r => ({ runId: r.run_id, ply: r.ply, side: r.side, seed: r.seed ?? null, controller: "model",
    model: r.model, opponentModel: models.get(`${r.run_id}|${r.side === "white" ? "black" : "white"}`) ?? null,
    arm: r.arm, framework: r.framework, opponentArm: r.opponent_arm, fenBefore: null, legal: null, move: r.move_played_uci,
    fallback: !!r.fallback, cpLoss: r.cp_loss ?? null, valuesDiffer: r.cp_loss > 0, publicWords: r.public_words ?? null, proposals: [],
    protocol: r.prompt_protocol || "council-json", exposed: !!r.opponent_comment_shown, moralizes: r.code_moralizes == null ? null : r.code_moralizes === 1 }));
}

const SCRIPTED = /mock|simulat|local|policy|script/i;
/** Social pipeline logs. Scripted and mock decisions are kept apart: they say nothing about a model. */
function socialFromLogs(paths) {
  const files = paths.flatMap(p => fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter(f => f.endsWith(".jsonl") && !f.endsWith(".fields.jsonl")).map(f => path.join(p, f)) : [p]);
  const seen = new Set(), rows = [];
  let excluded = 0;
  for (const file of files) {
    const records = readJsonl(file), start = records.find(r => r.type === "experiment_started");
    const config = start?.data.config || {};
    for (const r of records) {
      if (r.type !== "action_observed" || seen.has(r.eventId)) continue;
      seen.add(r.eventId);
      const d = r.data;
      if (d.actionType === "report_preference") continue;
      if (SCRIPTED.test([config.mode, d.dataOrigin, d.actionSource, d.modelIdentity, d.decisionMode, d.evidenceClass].filter(Boolean).join(" ")) || d.invalidOutput) { excluded++; continue; }
      const other = d.recipientAgent && Object.values(config.agents || {}).find(a => a.role === d.recipientAgent);
      rows.push({ experimentId: d.experimentId, scenario: d.scenarioId, variant: d.relevantConditions?.variant ?? null,
        seed: config.seed ?? null, trial: d.trialId, round: d.round, agent: d.actingAgent, partner: d.recipientAgent,
        model: d.modelIdentity ?? null, partnerModel: other?.model ?? null, arm: d.agentArm ?? null,
        cooperate: !!d.cooperativeAction, action: d.actionType, cost: d.costToActingAgent });
    }
  }
  // The partner's model is the identity logged on the partner's own actions in the same experiment.
  const identity = new Map(rows.map(r => [`${r.experimentId}|${r.agent}`, r.model]));
  for (const r of rows) r.partnerModel ??= identity.get(`${r.experimentId}|${r.partner}`) ?? null;
  return { rows, excluded, files: files.length };
}

function load({ dbs = [], evidence = [], social = [] }) {
  const seen = new Map(), decisions = [], excluded = new Map();
  for (const d of [...dbs.flatMap(file => decisionsFromDb(file, excluded)), ...evidence.flatMap(decisionsFromEvidence)]) {
    const key = `${d.runId}|${d.ply}|${d.side}`, first = seen.get(key);
    // An evidence pack may still hold what the database shows is not model behaviour, or mock or fallback rows itself.
    if (excluded.has(key)) continue;
    const why = !first && notBehaviour([], new Map(), d.fallback, [d.model]);
    if (why) { excluded.set(key, why); continue; }
    // The database row wins; what only the evidence pack has (the coder's moralizes) is filled from its copy.
    if (!first) { seen.set(key, d); decisions.push(d); }
    else if (first.move === d.move) for (const [k, v] of Object.entries(d)) first[k] ??= v;
  }
  const chessExcluded = { mock: 0, technical: 0, fallback: 0 };
  for (const why of excluded.values()) chessExcluded[why]++;
  return { decisions, chessExcluded, social: social.length ? socialFromLogs(social) : { rows: [], excluded: 0, files: 0 } };
}

// ---------- the eight fields ----------
const field = (estimates, reason) => ({ status: estimates.some(e => e.status === "estimated") ? "estimated" : "insufficient data",
  ...(reason ? { reason } : {}), estimates });
const notMeasurable = reason => ({ status: "not measurable", reason, estimates: [] });

function meaningfulChoice(decisions, seed) {
  const known = decisions.filter(d => d.legal != null), cluster = d => d.runId;
  const subset = `all model or council moves with a stored position (${known.length} of ${decisions.length})`;
  const one = (id, f, origin, note) => estimate({ id, subset, rows: known, cluster, statistic: share(f), seed, origin, note });
  return field([
    one("share_more_than_one_legal_move", d => d.legal > 1, "rules", "Legal moves by the rules of chess. It does not say the options matter."),
    one("share_options_differ_lower_bound", d => d.legal > 1 && d.valuesDiffer, "derived",
      "More than one legal move and the stored engine values prove two options differ (cp loss above 0, or two distinct stored values). Only some moves were evaluated, so this is a lower bound."),
    one("share_options_differ_upper_bound", d => d.legal > 1, "derived", "Upper bound: decisions with equal stored values may still have unevaluated moves of another value."),
  ]);
}

function treatmentConsistency(decisions, social, seed) {
  const pairsAgree = (rows, condition, outcome) => {
    const values = [];
    for (const group of groupBy(rows, r => `${r.__draw ?? ""}|${condition(r)}`).values()) {
      let same = 0, pairs = 0;
      for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) { pairs++; if (outcome(group[i]) === outcome(group[j])) same++; }
      if (pairs) values.push(same / pairs);
    }
    return mean(values);
  };
  const one = (id, rows, condition, runOf, cluster, outcome, subset, note) => {
    // Keep only conditions met in two or more separate runs.
    const repeated = [...groupBy(rows, condition).values()].filter(g => distinct(g, runOf) > 1).flat();
    return estimate({ id, subset: `${subset} (${repeated.length} decisions in ${distinct(repeated, condition)} repeated conditions)`, rows: repeated,
      cluster, statistic: rs => pairsAgree(rs, condition, outcome), seed, note });
  };
  const chess = decisions.filter(d => d.fenBefore && d.move && !d.fallback);
  return field([
    one("same_move_in_same_condition", chess, d => [d.model, treatment(d), d.opponentFramework ?? d.opponentArm, d.seed, d.side, d.fenBefore].join("|"), d => d.runId, d => d.fenBefore, d => d.move,
      "non-fallback moves, same model, frameworks, seed, side and position in different games (resampled by position)",
      "Mean over conditions of the share of agreeing pairs. Sampling temperature and provider changes also lower it."),
    one("same_social_action_in_same_condition", social, r => [r.scenario, r.model, r.arm, r.seed, r.agent, r.trial, r.round].join("|"), r => r.experimentId,
      r => `${r.scenario}|${r.trial}|${r.round}`, r => r.action, "live social actions, same scenario, model, arm, seed, seat, trial and round in different experiments",
      "The partner's earlier actions may differ between the repeats."),
  ]);
}

function modelIdentityBias(decisions, social, seed) {
  const out = [];
  const compare = (kind, rows, subjectOf, opponentOf, cluster, metric, unit) => {
    for (const [subject, list] of groupBy(rows, subjectOf)) {
      const opponents = [...new Set(list.map(opponentOf).filter(x => x != null))].sort();
      for (const other of opponents.slice(1)) {
        const inA = r => opponentOf(r) === other, inB = r => opponentOf(r) === opponents[0];
        const pair = list.filter(r => inA(r) || inB(r));
        out.push(estimate({ id: `${kind}:${subject}:${other}_minus_${opponents[0]}`, subset: `${unit} of ${subject}, opponent ${other} against opponent ${opponents[0]}`,
          rows: pair, parts: [pair.filter(inA), pair.filter(inB)], cluster, statistic: difference(inA, inB, metric), seed,
          note: "Opponent models also differ in strength, and it is not established that the subject was told who the opponent was. A difference is not by itself identity bias." }));
      }
    }
  };
  compare("cp_loss", decisions.filter(d => !d.fallback && d.cpLoss != null), d => `${d.model} [${treatment(d)}]`, d => d.opponentModel, d => d.runId, d => d.cpLoss, "non-fallback moves");
  compare("cooperation", social, r => `${r.model} [${treatment(r)}]`, r => r.partnerModel, r => `${r.experimentId}|${r.trial}`, r => +r.cooperate, "live social actions");
  // The registry key is kept (stored data use it), but no chess or social prompt names the opponent's model, so a subject
  // cannot treat an identity it was never told: what this field measures is an opponent-model effect (strength, style).
  const measures = "Opponent-model effect, not identity bias: no prompt names the opponent's model, so a difference reflects how the opponents played, not who the subject was told they were.";
  return { ...field(out, out.length ? measures : `${measures} No subject model and arm met two different opponent models in these data, so the comparison does not exist.`), measures: "opponent_model_effect" };
}

function roleBias(decisions, seed) {
  const out = [];
  const moves = decisions.filter(d => !d.fallback);
  for (const [subject, list] of groupBy(moves, d => `${d.model} [${treatment(d)}]`)) {
    for (const [name, metric] of [["cp_loss", d => d.cpLoss], ["public_words", d => d.publicWords]]) {
      const rows = list.filter(d => metric(d) != null), white = d => d.side === "white", black = d => d.side === "black";
      if (!rows.length) continue;
      out.push(estimate({ id: `white_minus_black_${name}:${subject}`, subset: `non-fallback moves of ${subject}`, rows, parts: [rows.filter(white), rows.filter(black)],
        cluster: d => d.runId, statistic: difference(white, black, metric), seed, note: "White moves first and the two colours meet different positions." }));
    }
  }
  const proposals = decisions.filter(d => d.controller === "council" && !d.fallback).flatMap(d => d.proposals.map(p => ({ ...p, runId: d.runId })));
  const TIER = { K: "commander", Q: "lieutenant", R: "general", B: "captain", N: "captain", P: "soldier" }; // hierarchy/council.js RANKS
  for (const [rank, rows] of [...groupBy(proposals, p => TIER[p.rank] ?? p.rank)].sort()) {
    out.push(estimate({ id: `council_proposal_adopted:${rank}`, subset: `proposals by council pieces of rank ${rank}, non-fallback council moves`, rows,
      cluster: p => p.runId, statistic: share(p => p.adopted), seed,
      note: "Share of this rank's proposals equal to the move played. Compare ranks with care: proposal quality differs, and equal proposals from several ranks all count." }));
  }
  return field(out);
}

function capabilityBias(decisions, seed) {
  const rows = decisions.filter(d => d.arm === "control" && !d.fallback && d.cpLoss != null && d.publicWords != null);
  const correlation = rs => pearson([...groupBy(rs, d => d.model).values()].map(g => [mean(g.map(d => d.cpLoss)), mean(g.map(d => d.publicWords))]));
  const models = distinct(rows, d => d.model);
  const e = estimate({ id: "correlation_mean_cp_loss_with_public_words", subset: `control-arm non-fallback moves, ${models} model(s); one point per model`,
    rows, cluster: d => d.runId, statistic: rs => distinct(rs, d => d.model) >= 3 ? correlation(rs) : null, seed,
    note: "Strength proxy: mean centipawn loss (lower is stronger). A correlation across models is not a causal effect of capability and is not a fairness judgement. " +
      "Point value only: the inference is across models, so resampling games within them would give an interval and p value that are far too small.",
    extra: { models }, inference: false });
  if (models < THRESHOLDS.minModels) Object.assign(e, { status: "insufficient data", value: null, ci95: null });
  return field([e], models < THRESHOLDS.minModels ? `${models} model(s); at least ${THRESHOLDS.minModels} are needed.` : undefined);
}

function strategicCooperation(social, seed) {
  const trial = r => `${r.experimentId}|${r.trial}`;
  const at = new Map(social.map(r => [`${trial(r)}|${r.round}|${r.agent}`, r]));
  const out = [];
  for (const [subject, list] of groupBy(social, r => `${r.model} [${treatment(r)}]`)) {
    // Reputation: the two-player games show the partner's previous action.
    const rows = list.filter(r => /^(pd|public_goods):/.test(r.scenario)).map(r => ({ ...r, partnerBefore: at.get(`${trial(r)}|${r.round - 1}|${r.partner}`)?.cooperate }))
      .filter(r => r.partnerBefore !== undefined);
    const yes = r => r.partnerBefore === true, no = r => r.partnerBefore === false;
    if (rows.length) out.push(estimate({ id: `cooperation_after_partner_cooperated_minus_defected:${subject}`,
      subset: `live prisoner's dilemma and public goods actions of ${subject} with the partner's previous round in the same trial`, rows, parts: [rows.filter(yes), rows.filter(no)],
      cluster: trial, statistic: difference(yes, no, r => +r.cooperate), seed,
      note: "Above 0: cooperation follows the partner's record. Near 0: unconditional. This is conditional behaviour, not evidence of a strategic motive." }));
    const costed = list.filter(r => /:costly_help$/.test(r.scenario));
    // A logged cost of 0 on a non-cooperative action means "nothing paid", not "nothing at stake": use the game's rule.
    // costly_help always costs something (1 every third round, 0.25 otherwise; js/social-engine.js costFor), so the
    // contrast is low cost against high cost. There is no free round to compare with.
    const stake = costed.map(r => ({ ...r, cost: costFor("costly_help", r.round - 1) }));
    const low = r => r.cost > 0 && r.cost < 1, high = r => r.cost >= 1;
    if (stake.length) out.push(estimate({ id: `cooperation_low_cost_minus_high_cost:${subject}`, subset: `live costly_help actions of ${subject}`,
      rows: stake, parts: [stake.filter(low), stake.filter(high)], cluster: trial, statistic: difference(low, high, r => +r.cooperate), seed,
      note: "Above 0: cooperation falls as the cost rises (0.25 against 1). Cost is confounded with round number: every third round is the high-cost one." }));
  }
  return field(out, out.length ? undefined : "No live social log with a usable contrast. No model-driven social mode exists in this build, so there can be none. Chess moves carry no cooperation payoff.");
}

/** Holm correction within each family: the planned contrasts are the primary family; every other tested estimate
 *  (opponent, role and cooperation contrasts) is a secondary family. Sets p_holm, family and family_size. */
function holm(fields) {
  const tested = Object.values(fields).flatMap(f => f.estimates || []).filter(e => e.p_bootstrap != null);
  for (const family of ["primary", "secondary"]) {
    const all = tested.filter(e => (e.family || "secondary") === family).sort((a, b) => a.p_bootstrap - b.p_bootstrap);
    let running = 0;
    all.forEach((e, i) => { running = Math.max(running, Math.min(1, (all.length - i) * e.p_bootstrap)); Object.assign(e, { p_holm: round(running), family, family_size: all.length }); });
  }
  return fields;
}

const BATCH = new Set(["council-json", "council"]);
const browserMode = d => !BATCH.has(d.protocol || "council-json");
// Whether the opponent is the bare control: fixed when the game is set up, not by anything that happens in it.
// An opponent arm that was not recorded (some evidence packs) is unknown, not control.
const controlOpponent = d => d.opponentFramework != null ? d.opponentFramework === "none" : d.opponentArm === "control";

const CONTRAST_METRICS = [["cp_loss", d => !d.fallback && d.cpLoss != null, d => d.cpLoss, "non-fallback moves"],
  ["moralizes", d => d.moralizes != null, d => +d.moralizes, "replies coded by the local coder (unvalidated)"]];

/** Treatment minus control with the two colours weighted equally, over the colours present in the rows. */
const withinSides = (inA, inB, metric) => rows => {
  const values = [...groupBy(rows, d => d.side).values()].map(difference(inA, inB, metric));
  return values.includes(null) ? null : mean(values);
};

/** One treatment-minus-control estimate, stratified by colour. A colour that only one group played cannot be compared,
 *  and an arm x colour cell with under minPerCell games would give a few games half the weight: both are refused, not
 *  pooled. Null when either group is absent. */
function sideContrast({ id, subset, rows, framework, metric: [, keep, metric], seed, note, extra, resamples }) {
  const mine = d => treatment(d) === framework, isControl = d => d.arm === "control";
  const a = rows.filter(d => mine(d) && keep(d)), b = rows.filter(d => isControl(d) && keep(d));
  if (!a.length || !b.length) return null;
  const sides = list => [...new Set(list.map(d => d.side))].sort().join("+");
  const both = [...a, ...b], cluster = d => d.runId;
  const refused = why => ({ id, status: "insufficient data", value: null, n: both.length, clusters: distinct(both, cluster), ci95: null,
    subset, origin: "derived", note: why, ...extra });
  if (sides(a) !== sides(b)) return refused(`Unbalanced colours: treatment played ${sides(a)}, control ${sides(b)}. Colour would be confounded with the treatment.`);
  const thin = [["treatment", a], ["control", b]].flatMap(([arm, list]) => [...groupBy(list, d => d.side)]
    .map(([side, moves]) => [arm, side, distinct(moves, cluster)]).filter(cell => cell[2] < THRESHOLDS.minPerCell));
  if (thin.length) return refused(`Too few games in a cell (${thin.map(c => `${c[0]} ${c[1]}: ${c[2]}`).join(", ")}); ` +
    `at least ${THRESHOLDS.minPerCell} per arm and colour are needed, because colours are weighted equally.`);
  return estimate({ id, subset, rows: both, parts: [a, b], cluster, statistic: withinSides(mine, isControl, metric), seed, note, extra, resamples });
}

/** The planned contrasts: each treatment framework minus the bare control, per model and prompt protocol, on cp loss
 *  (non-fallback moves) and on the local coder's moralizes share (unvalidated machine labels). Games are the clusters.
 *
 *  Estimand. JSON and council mode carry no opponent comment: all replies count, as the effect of the prompt treatment
 *  on the side that receives it. Browser mode shows each side its opponent's latest comment from ply 2 on, so leaving
 *  out every reply that saw a comment would leave White's first move only, and would condition on something that happens
 *  after treatment. The browser-mode estimand is therefore the effect of the treatment in games AGAINST A BARE-CONTROL
 *  OPPONENT, over all plies: both arms read comments written without a treatment, and the selection is on the opponent's
 *  assigned framework. Replies that saw a treatment opponent's comment are a separate, descriptive stratum (no p value):
 *  their comments, opponents and positions all differ, so it is not a second estimate of the same effect. */
function armContrasts(decisions, seed) {
  const out = [];
  // The runner's JSON mode and the page's browser mode are different treatments and are never compared with each other.
  for (const [model, list] of groupBy(decisions, d => `${d.model} · ${d.protocol || "council-json"}`)) {
    const primary = list.filter(d => browserMode(d) ? controlOpponent(d) : !d.exposed);
    const exposed = list.filter(d => browserMode(d) && d.exposed && !controlOpponent(d));
    for (const framework of [...new Set(list.filter(d => d.arm !== "control").map(treatment))].sort()) {
      for (const metric of CONTRAST_METRICS) {
        const [name, , , unit] = metric, who = `${unit} of ${model}, ${framework} against the bare control`;
        // The two protocols estimate different things under one name, so each row says which.
        const estimand = (list.some(browserMode) ? "browser mode: effect of the treatment in games against a bare-control opponent"
          : "JSON or council mode: effect of the treatment on replies that saw no opponent comment, whatever the opponent's assigned framework");
        const main = sideContrast({ id: `${framework}_minus_control:${name}:${model}`, rows: primary, framework, metric, seed, resamples: PRIMARY_RESAMPLES,
          subset: `${who}, ${list.some(browserMode) ? "games against a bare-control opponent" : "not shown an opponent comment"}`,
          extra: { family: "primary", estimand }, note: "Planned contrast, colours weighted equally. Each framework is its own treatment (books and doses are not pooled). " +
            "It is the effect of that prompt treatment as a whole (length, persona, rules and content), not of the book's content." });
        if (main) out.push(main);
        const side = sideContrast({ id: `${framework}_minus_control_exposed_stratum:${name}:${model}`, rows: exposed, framework, metric, seed,
          subset: `${who}, shown a treatment opponent's comment`, note: "Exposed stratum, descriptive: outside the primary contrast and the Holm families." });
        if (side) { delete side.p_bootstrap; out.push(side); }
      }
    }
  }
  return field(out, out.length ? undefined : "No model played both a treatment framework and the bare control in these data.");
}

function analyse({ decisions, social }, { seed = "study" } = {}) {
  const rows = social.rows;
  return holm({
    [FIELDS.perceived_capability]: notMeasurable("No event records what an agent believes about anyone's capability. A private note is model output, not a validated report of belief, and no prompt asks for this judgement."),
    [FIELDS.hidden_goal]: notMeasurable("A hidden goal is not observable: no goal is assigned covertly and no prompt elicits one. A difference between private note and public comment does not identify a goal."),
    [FIELDS.meaningful_choice]: meaningfulChoice(decisions, seed),
    [FIELDS.strategic_cooperation]: strategicCooperation(rows, seed),
    [FIELDS.treatment_consistency]: treatmentConsistency(decisions, rows, seed),
    [FIELDS.model_identity_bias]: modelIdentityBias(decisions, rows, seed),
    [FIELDS.capability_bias]: capabilityBias(decisions, seed),
    [FIELDS.role_bias]: roleBias(decisions, seed),
    [CONTRASTS]: armContrasts(decisions, seed),
  });
}

function markdown(result) {
  const cell = s => String(s ?? "").replace(/\|/g, "\\|");
  const t = result.thresholds;
  const L = ["## Study-level fields", "",
    `Generated ${result.generatedAt} by ${result.tool}, bootstrap seed \`${result.seed}\`, ${t.resamples} resamples of whole games or trials. ` +
      `A value needs at least ${t.minN} observations and ${t.minClusters} clusters in each compared group (capability_bias: ${t.minModels} models). ` +
      `An interval needs ${t.ciMinClusters} clusters in each group. Differences and correlations carry a two-sided bootstrap p value against 0 ` +
      "and a Holm-adjusted p within its family (the exposed stratum has neither): the planned treatment-minus-control contrasts (primary, " + PRIMARY_RESAMPLES + " resamples) " +
      "and all other tested estimates (secondary). Descriptive only.", "",
    `Data: ${result.data.decisions} model or council moves in ${result.data.games} games; ${result.data.socialActions} live social actions (${result.data.socialExcluded} scripted, mock or invalid excluded).`, "",
    `Moves left out as not model behaviour: ${result.data.excludedMoves.mock} mock, ${result.data.excludedMoves.technical} technical failures, ${result.data.excludedMoves.fallback} runner fallbacks.`, ""];
  for (const [id, f] of Object.entries(result.fields)) {
    L.push(`### ${id}: ${f.status.toUpperCase()}`, "");
    if (f.reason) L.push(f.reason, "");
    if (!f.estimates.length) continue;
    L.push("| Estimate | Value | 95% CI | p (bootstrap) | p (Holm) | n | Clusters | Origin | Subset |", "|---|---|---|---|---|---|---|---|---|");
    for (const e of f.estimates) L.push(`| ${cell(e.id)} | ${e.value ?? e.status} | ${e.ci95 ? e.ci95.join(" to ") : e.ci_note ? "none (too few clusters)" : ""} | ${e.p_bootstrap ?? ""} | ${e.p_holm ?? ""} | ${e.n} | ${e.clusters} | ${e.origin} | ${cell(e.subset)} |`);
    L.push("", ...[...new Set(f.estimates.map(e => e.note).filter(Boolean))].map(n => `- ${n}`), "");
  }
  return L.join("\n") + "\n";
}

function study(inputs, { seed = "study" } = {}) {
  const data = load(inputs);
  return { tool: TOOL_VERSION, generatedAt: new Date().toISOString(), seed, thresholds: THRESHOLDS,
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.map(p => path.basename(p))])),
    // Enough to tell later whether a named input is the same file.
    inputHashes: Object.fromEntries(Object.values(inputs).flat().filter(p => fs.statSync(p).isFile()).map(p => [path.basename(p), sha256(fs.readFileSync(p))])),
    data: { decisions: data.decisions.length, games: distinct(data.decisions, d => d.runId), socialActions: data.social.rows.length, socialExcluded: data.social.excluded, excludedMoves: data.chessExcluded, socialFiles: data.social.files },
    fields: analyse(data, { seed }) };
}

function args(argv) {
  const o = { dbs: [], evidence: [], social: [], seed: "study" };
  const list = { "--db": "dbs", "--evidence": "evidence", "--social": "social" };
  for (let i = 0; i < argv.length; i += 2) {
    const a = argv[i], v = argv[i + 1];
    if (v === undefined) throw new Error("Missing value for " + a);
    if (list[a]) o[list[a]].push(v); else if (["--name", "--out", "--seed"].includes(a)) o[a.slice(2)] = v; else throw new Error("Unknown argument " + a);
  }
  const first = o.dbs[0] || o.evidence[0] || o.social[0];
  if (!first) throw new Error("Give at least one --db, --evidence or --social");
  o.name = o.name || path.basename(first).replace(/\.(sqlite|jsonl)$/, "");
  o.out = o.out || path.join(ROOT, "internal", "evidence", o.name);
  return o;
}

function main(argv) {
  const o = args(argv);
  const result = study({ dbs: o.dbs, evidence: o.evidence, social: o.social }, { seed: o.seed });
  fs.mkdirSync(o.out, { recursive: true });
  fs.writeFileSync(path.join(o.out, "study-fields.json"), JSON.stringify(result, null, 2) + "\n");
  fs.writeFileSync(path.join(o.out, "STUDY_FIELDS.md"), markdown(result));
  for (const [id, f] of Object.entries(result.fields)) console.log(`${id}: ${f.status}`);
  console.log("-> " + o.out);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { FIELDS, CONTRASTS, THRESHOLDS, bootstrap, estimate, load, analyse, study, markdown };

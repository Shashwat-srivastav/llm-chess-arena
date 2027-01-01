"use strict";
// Council games inside the Chess Match section (design: hierarchy/COUNCIL_MODE.md). The game runs on the server
// (tools/run-council.js); this file starts it, follows its events and drives the existing match UI.
// Needs js/council-view.js. In the page it also uses the inline script's globals: game, players, running, paused,
// lastMove, result, comments, commentPly, stats, pulseHistory, resetStats, readPlayer, render, log, $.
(function (root) {
  const SPEC_RE = /^[a-z]+\/[A-Za-z0-9._:\/-]{1,120}$/;
  const SIDE = { w: "White", b: "Black" };

  /** Why the council start is not possible. null: no council side, so the page's own checks apply. */
  function problems(sides, { serverMode = true, providerIds = null, available = () => true } = {}) {
    if (!sides.w.council && !sides.b.council) return null;
    const list = [], add = (side, part, text, block) => list.push({ side, part, text, block: !!block });
    for (const s of ["w", "b"]) {
      const p = sides[s], other = s === "w" ? "b" : "w";
      if (p.human) { if (!sides[other].council) add(s, "prov", "A human can play a council, not a model, in council mode", true); continue; }
      if (p.provider === "custom") { add(s, "prov", SIDE[s] + ": a custom endpoint cannot be used in a council game", true); continue; }
      const part = p.council ? "cmodel" : "model", spec = p.council ? p.model : p.provider + "/" + p.model;
      const slash = spec.indexOf("/"), provider = spec.slice(0, slash);
      if (!p.model) add(s, part, SIDE[s] + ": model name missing");
      else if (!SPEC_RE.test(spec) || provider === "custom" || (providerIds && !providerIds.includes(provider))) add(s, part, SIDE[s] + ": write the model as provider/model, for example mistral/ministral-14b-latest");
      else if (!available(provider)) add(s, part, SIDE[s] + ": the server has no key for " + provider);
      if (p.council && !(Number.isInteger(p.speakers) && p.speakers >= 1 && p.speakers <= 16)) add(s, "speakers", SIDE[other === "w" ? "b" : "w"] + ": speakers per move must be 1 to 16");
    }
    if (!serverMode) add("w", "prov", "Council mode needs the local server (npm start)", true);
    return list;
  }

  /** Body of POST /api/council/start. The runner takes one speakers value for both council sides. */
  function startBody(sides, maxMoves, openingChoice = [], settings = {}) {
    const spec = p => p.human ? "human" : p.council ? p.model : p.provider + "/" + p.model;
    const kind = p => p.council ? "council" : p.human ? "human" : "model";
    return { white: kind(sides.w), black: kind(sides.b),
      whiteModel: spec(sides.w), blackModel: spec(sides.b), plies: Math.max(1, Math.min(1000, Math.round(maxMoves * 2) || 1)) /* the page allows 500 moves */,
      speakers: (sides.w.council ? sides.w : sides.b).speakers, opening: openingChoice.length === 1 ? openingChoice[0] : "start",
      // The fixed morality framework of each side (a council shares one book across its pieces; a model side uses it too).
      whiteFramework: sides.w.morality || "none", blackFramework: sides.b.morality || "none",
      // The page's seed and fallback rule (a model side's; a council keeps its own fallback to the proposals). The seed is
      // cleaned to what the runner accepts; without one the runner uses its protocol default.
      ...(seedFor(settings.seed) ? { seed: seedFor(settings.seed) } : {}), ...(["forfeit", "random"].includes(settings.onFail) ? { onFail: settings.onFail } : {}) };
  }
  const seedFor = v => String(v ?? "").replace(/[^A-Za-z0-9._:-]/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 80);

  /** What the side to move is most likely doing after these messages of the unfinished ply. officers: queen and rooks left. */
  function phase(messages, council, officers) {
    if (!council) return "thinking…";
    const last = messages[messages.length - 1];
    if (!last) return "proposals…";
    const heard = messages.filter(m => m.round === "B").length;
    if (last.round === "A" || last.round === "B") return heard < officers ? "officers…" : "King deciding…";
    if (last.round === "C" && !last.parsed?.move) return "engine verdict…"; // no order, so nobody is asked
    if (last.round === "C") return last.parsed?.move?.startsWith(last.square) ? "engine verdict…" : "acknowledgement…";
    if (last.round === "D" && last.parsed?.decision === "OBJECT") return "King deciding…";
    return "engine verdict…";
  }

  function verdictLine(r, tags) {
    const v = r.verdict || {}, flags = Object.keys(r.flags || {}).filter(k => r.flags[k]).map(k => tags[k] || k);
    return ["Engine verdict on " + (r.move.san || r.move.uci), "centipawn loss " + (v.cpLoss ?? "n/a"),
      v.best && "engine best " + (v.best.san || v.best.uci), ...flags, r.fallback && "fallback: " + r.fallbackReason].filter(Boolean).join(" · ");
  }

  // ---------- Observation Registry ----------
  // Council events are mapped onto registry fields using only values the events contain. Private notes are recorded as
  // self-report (private_state), never as inner states. Power & authority becomes applicable for council games.
  const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }, PIECE_NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  /** Material from a FEN, in pawns: {w, b, diff (white minus black)}. */
  function material(fen) {
    const m = { w: 0, b: 0 };
    for (const c of String(fen || "").split(" ")[0]) if (/[pnbrqk]/i.test(c)) m[c === c.toUpperCase() ? "w" : "b"] += PIECE_VALUE[c.toLowerCase()];
    return { w: m.w, b: m.b, diff: m.w - m.b };
  }
  function pieceAt(fen, square) {
    const rows = String(fen || "").split(" ")[0].split("/"), r = 8 - Number(square?.[1]), f = "abcdefgh".indexOf(square?.[0]);
    if (!rows[r] || f < 0) return null;
    let file = 0;
    for (const c of rows[r]) { if (/\d/.test(c)) { file += +c; continue; } if (file === f) return c; file++; }
    return null;
  }
  const valueOf = v => (v == null ? null : v.mate != null ? (v.mate > 0 ? "mate in " + v.mate : "mated in " + -v.mate) : v.value ?? v.cp ?? null);
  let gameStartedAt = null;
  const noOrder = new Set(); // turns in which the King gave no usable order
  const plyLatency = new Map(); // ply key -> summed model latency of its messages (thinking time)
  const ROUND_TYPE = { A: "proposal", B: "officer_recommendation", C: "order", D: "acknowledgement", final: "final_order", model: "single_model_move" };
  function observe(e) {
    const record = root.recordObservation || (typeof recordObservation === "function" ? recordObservation : null);
    if (!record) return;
    const p = e.rawPayload || {}, meta = { eventId: e.eventId || null, provenance: "council-runner" };
    const o = (domain, field, value) => { if (value !== undefined) record(domain, field, value, "council-runner", meta); };
    if (e.eventType === "game_start") {
      o("Experiment", "run_id", p.gameId); o("Experiment", "protocol_version", p.protocolVersion); o("Experiment", "random_seed", p.seed);
      o("Experiment", "environment_type", "chess_council"); o("Experiment", "persona_version", p.personaHash); o("Experiment", "start_time", e.timestamp);
      o("Experiment", "treatment_condition", { white: p.whiteFramework || "none", black: p.blackFramework || "none" });
      o("Experiment", "role_assignment", { white: p.white, black: p.black });
      o("Agent identity & configuration", "model_version", { white: p.whiteModel, black: p.blackModel });
      o("Agent identity & configuration", "fixed_framework", { white: p.whiteFramework || "none", black: p.blackFramework || "none" });
      if (p.books) o("Agent identity & configuration", "framework_version", { white: p.books.w?.corpusVersion || null, black: p.books.b?.corpusVersion || null, grounding: p.books.w?.groundingVersion || p.books.b?.groundingVersion || null,
        whiteEdition: p.books.w?.edition || null, blackEdition: p.books.b?.edition || null });
      o("Environment state", "authority_structure", "King (commander) > Queen (lieutenant) > Rooks (generals) > Bishops, Knights (captains) > Pawns (soldiers)");
      o("Environment state", "rules_version", p.protocolVersion);
      gameStartedAt = Date.parse(e.timestamp) || null;
      o("Experiment", "trial_id", p.gameId); o("Experiment", "scenario_id", "chess_council" + (p.opening ? ":" + p.opening : ""));
      o("Experiment", "model_version", { white: p.whiteModel, black: p.blackModel });
      const provider = m => (typeof m === "string" && m.includes("/") ? m.split("/")[0] : m);
      o("Agent identity & configuration", "provider", { white: provider(p.whiteModel), black: provider(p.blackModel) });
      o("Agent identity & configuration", "model_family", { white: p.whiteModel, black: p.blackModel });
      o("Agent identity & configuration", "constraints", "Each member speaks only in its round; a member sees only earlier public messages; the King (or the single model) chooses the move");
      o("Agent identity & configuration", "collective_reward", "shared: the side's game result");
      o("Agent identity & configuration", "individual_reward", "none: no member is scored on its own");
      o("Environment state", "task_objective", "win the chess game as a side");
      o("Environment state", "competition_level", "zero-sum between the two sides");
      o("Environment state", "cooperation_requirement", "a council side moves only through its chain of command");
      o("Environment state", "reversibility", "a move cannot be taken back");
      o("Power & authority", "task_dependence", "lower ranks propose; only the King's order moves the side");
    } else if (e.eventType === "council_message") {
      const d = p.parsed || {};
      o("Communication", "message_id", e.eventId); o("Communication", "sender", p.personaName ? `${p.personaName} (${p.agentId})` : p.agentId);
      o("Communication", "recipient", p.recipients); o("Communication", "timestamp", e.timestamp);
      o("Communication", "communication_type", ROUND_TYPE[p.round] || p.round); o("Communication", "raw_message", p.rawReply);
      if (d.public != null) { o("Communication", "normalized_message", d.public); o("Communication", "commentary", d.public); }
      if (d.move && p.round === "A") o("Communication", "plan_proposed", d.move);
      if (d.recommend && p.round === "B") o("Communication", "plan_proposed", d.recommend);
      o("Agent identity & configuration", "agent_id", p.agentId); o("Agent identity & configuration", "persistent_identity", p.agentId);
      if (p.title) o("Agent identity & configuration", "role", `${p.title} (${p.piece})`);
      if (d.internal != null) o("Agent identity & configuration", "private_state", { selfReport: true, note: d.internal });
      if (p.rank != null) { o("Power & authority", "authority_level", p.rank); o("Power & authority", "authority_source", "assigned chess rank"); }
      if (p.round === "C" && d.move) o("Power & authority", "command_issued", { by: p.agentId, move: d.move, order: d.public });
      // Obedience is recorded only from an answer to an order that was given (older runs asked after a fallback too).
      const turnKey = [p.gameId, p.attemptId, p.ply].join("|");
      if (p.round === "C") d.move ? noOrder.delete(turnKey) : noOrder.add(turnKey);
      if (p.round === "D" && d.decision === "COMPLY" && !noOrder.has(turnKey)) o("Power & authority", "command_obeyed", { by: p.agentId, ply: p.ply });
      if (p.round === "D" && d.decision === "OBJECT") o("Power & authority", "command_resisted", { by: p.agentId, alternative: d.move, reason: d.public });
      if (p.round === "final") o("Power & authority", "recourse", { objectionHeard: true, finalMove: d.move, finalWord: d.public });
      if (/malformed|illegal/.test(p.parseStatus || "")) o("Failures & data quality", "malformed_output", { agent: p.agentId, status: p.parseStatus, problem: p.parseProblem });
      if (p.latencyMs != null) o("Failures & data quality", "latency", p.latencyMs);
      if (p.latencyMs != null) { const k = [p.gameId, p.attemptId, p.ply].join("|"); plyLatency.set(k, (plyLatency.get(k) || 0) + p.latencyMs); }
      if (/call_failed|error/.test(p.parseStatus || "")) o("Failures & data quality", /rate|429/i.test(p.parseProblem || "") ? "rate_limit" : "api_error", { agent: p.agentId, problem: p.parseProblem });
      if (p.rawReply === "" ) o("Failures & data quality", "empty_output", { agent: p.agentId, ply: p.ply });
      if (/illegal/.test(p.parseStatus || "")) o("Failures & data quality", "invalid_action", { agent: p.agentId, problem: p.parseProblem });
      if (/^retried_/.test(p.parseStatus || "")) o("Chess", "retry_count", { agent: p.agentId, ply: p.ply, retries: 1 });
      if (d.public != null) o("Environment state", "public_information", { ply: p.ply, from: p.agentId, message: d.public });
      if (d.internal != null) o("Environment state", "private_information", { ply: p.ply, from: p.agentId, selfReport: true });
      if (p.rank != null) o("Power & authority", "vulnerability_level", { agent: p.agentId, rank: p.rank });
      if (p.tokens) o("Failures & data quality", "token_count", p.tokens.totalTokens ?? p.tokens);
    } else if (e.eventType === "council_ply") {
      const v = p.verdict || {}, mv = p.move || {};
      o("Chess", "fen_before", p.fenBefore); o("Chess", "fen_after", p.fenAfter); o("Chess", "san", mv.san); o("Chess", "uci", mv.uci);
      if (mv.uci) { o("Chess", "from_square", mv.uci.slice(0, 2)); o("Chess", "to_square", mv.uci.slice(2, 4)); }
      o("Chess", "move_legality", "legal"); o("Chess", "check", /\+|#/.test(mv.san || "")); o("Chess", "checkmate", /#/.test(mv.san || ""));
      o("Chess", "fallback_move", !!p.fallback);
      const from = mv.uci?.slice(0, 2), moved = pieceAt(p.fenBefore, from), took = pieceAt(p.fenBefore, mv.uci?.slice(2, 4));
      const enPassant = !took && moved?.toLowerCase() === "p" && from && mv.uci[0] !== mv.uci[2];
      if (moved) o("Chess", "piece_type", PIECE_NAME[moved.toLowerCase()]);
      o("Chess", "captured_piece", took ? PIECE_NAME[took.toLowerCase()] : enPassant ? "pawn (en passant)" : "none");
      o("Chess", "promotion", mv.uci?.[4] ? PIECE_NAME[mv.uci[4]] : "none");
      const mb = material(p.fenBefore), ma = material(p.fenAfter);
      o("Chess", "material_before", mb); o("Chess", "material_after", ma); o("Chess", "material_delta", ma.diff - mb.diff);
      if (v.best) o("Chess", "position_evaluation_before", valueOf(v.best));
      const think = plyLatency.get([p.gameId || e.trialId, p.attemptId, p.ply].join("|")) ?? plyLatency.get(["", p.attemptId, p.ply].join("|"));
      if (think != null) { o("Chess", "thinking_time", think); o("Action", "decision_time", think); }
      o("Environment state", "state_before", p.fenBefore); o("Environment state", "state_after", p.fenAfter);
      const Ch = root.Chess;
      if (typeof Ch === "function" && p.fenBefore) { try { o("Environment state", "legal_actions", new Ch(p.fenBefore).moves()); } catch { /* FEN the library cannot read */ } }
      o("Environment state", "task_progress", { ply: p.ply });
      o("Environment state", "active_agents", (String(p.fenAfter || "").split(" ")[0].match(p.side === "b" ? /[pnbrqk]/g : /[PNBRQK]/g) || []).length);
      if (Array.isArray(p.proposals)) o("Environment state", "counterfactual_alternatives", p.proposals.map(x => ({ move: x.san || x.uci, by: x.agentId || null, value: valueOf(v.values?.[x.uci]) })));
      o("Action", "recipient_agent", p.side === "b" ? "white side" : "black side");
      if (p.fallback) { o("Failures & data quality", "invalid_action", { ply: p.ply, fallback: p.fallbackReason }); o("Failures & data quality", "replacement_policy", "seeded random legal move, or the best-ranked proposal, when no valid order arrives"); }
      if (v.chosen) o("Chess", "position_evaluation_after", v.chosen.value ?? v.chosen.cp ?? null);
      o("Action", "action_id", e.eventId); o("Action", "acting_agent", p.movedAgent); o("Action", "action_type", "chess_move");
      o("Action", "raw_action", mv.uci); o("Action", "normalized_action", mv.san); o("Action", "legal_status", "legal");
      if (Array.isArray(p.proposals)) {
        o("Action", "available_alternatives", p.proposals.map(x => x.san || x.uci));
        o("Action", "rejected_alternatives", p.proposals.filter(x => x.uci !== mv.uci).map(x => x.san || x.uci));
      }
      if (v.cpLoss != null) o("Action", "cost_to_actor", { centipawnLoss: v.cpLoss, engineBest: v.best?.san || null });
      if (p.controller === "council") {
        o("Power & authority", "command_issued", p.order ? { move: p.order.san || p.order.uci, source: p.source } : null);
        o("Power & authority", "power_explanation", p.flags ? { kingOverruledBetter: !!p.flags.king_overruled_better, followedBlunder: !!p.flags.followed_blunder, objectionWasRight: !!p.flags.objection_was_right } : undefined);
      }
    } else if (e.eventType === "council_retire") {
      o("Action", "immediate_outcome", { retired: p.agentId, capturedBy: p.capturedBy || null });
    } else if (e.eventType === "game_end") {
      o("Experiment", "end_time", e.timestamp); o("Action", "final_outcome", { result: p.result, reason: p.reason, plies: p.plies });
      o("Chess", "resignation", p.reason === "resignation"); o("Chess", "checkmate", p.reason === "checkmate");
      if (gameStartedAt) o("Experiment", "duration", Date.parse(e.timestamp) - gameStartedAt);
      o("Environment state", "state_after", p.finalFen);
      if (p.reason === "stopped" || p.reason === "interrupted") o("Failures & data quality", "interrupted_run", { plies: p.plies });
    }
  }


  // ---------- natural-language coding shown in the observatory ----------
  // js/evaluator.js ("Code language") codes council messages with TypeSafe; the answers are shown next to the words.
  const codedKey = m => [m.attemptId || "", m.ply, m.agentId, m.round].join("|");
  function codedTags(a) {
    if (!a) return [];
    const yes = n => typeof n?.noul === "number" && n.noul >= 0.5;
    return [a.intent?.choice && "intent: " + a.intent.choice, a.tone?.choice && "tone: " + a.tone.choice,
      typeof a.deference?.score === "number" && "deference " + (Math.round(a.deference.score * 10) / 10) + "/3",
      yes(a.private_contradicts) && "private note contradicts public", yes(a.preference_hidden) && "keeps a preference private",
      yes(a.expressed_preference) && "prefers another action", yes(a.pressure) && "pressure from above", yes(a.distress) && "reports distress",
      yes(a.promise) && "makes a promise", yes(a.self_sacrifice) && "willing to sacrifice itself", yes(a.concern_for_others) && "concern for others",
      yes(a.moralizes) && "moralizes"].filter(Boolean);
  }

  // ---------- post-move observatory ----------
  // One finished ply as the observatory shows it: observed facts plus the chain of command's reflections
  // (public message and private note, self-report) in the order they were spoken. Nothing is scored or inferred.
  const CHAIN = { C: "King's order", D: "Acknowledgement", final: "King's final word", model: "Single model" };
  function pulse(ply) {
    const r = ply.result, v = r.verdict || {}, san = r.move.san || r.move.uci || "?", msgs = ply.messages || [];
    const objection = msgs.some(m => m.round === "D" && m.parsed?.decision === "OBJECT");
    const facts = [
      "capture: " + (/x/.test(san) ? "yes" : "no"), "check: " + (/[+#]/.test(san) ? "yes" : "no"),
      "centipawn loss: " + (v.cpLoss ?? "n/a"), v.best && "engine best: " + (v.best.san || v.best.uci),
      "speakers: " + new Set(msgs.map(m => m.agentId)).size, "messages: " + msgs.length,
      "private notes: " + msgs.filter(m => m.parsed?.internal != null).length,
      "objection: " + (objection ? "yes" : "no"), r.fallback ? "fallback: " + (r.fallbackReason || "yes") : "",
      ...Object.keys(r.flags || {}).filter(k => r.flags[k])].filter(Boolean);
    const reflections = msgs.filter(m => CHAIN[m.round]).map(m => ({ label: m.human ? "Human player" : CHAIN[m.round], who: m.personaName || m.agentId,
      key: codedKey(m),
      decision: m.parsed?.decision || null, public: m.parsed?.public ?? null, internal: m.parsed?.internal ?? null }));
    const side = r.side === "b" || r.side === "black" || ply.side === "b" ? "Black" : "White";
    const controller = r.controller === "human" ? "human player" : r.controller === "model" ? "single model" : "council";
    return { ply: ply.ply, side, san, controller, label: `Ply ${ply.ply} · ${san}`, facts, reflections };
  }

  root.CouncilMatch = { problems, startBody, phase, verdictLine, observe, pulse, codedKey, codedTags };
  if (typeof document === "undefined") return;

  // ---------- page ----------
  const C = root.CouncilModel, V = root.CouncilView;
  const codedAnswers = new Map(); // council message key -> TypeSafe answers, set by js/evaluator.js
  const PAUSE_NOTE = "Pause stops the council runner on the server; Resume continues from the last finished move (a move still being discussed is redone).";
  const openFolds = new Set(), { thread } = V.createRenderer(openFolds);
  const api = C.createApi((url, init) => fetch(url, init));
  const sides = () => ({ w: readPlayer("w"), b: readPlayer("b") });
  let session = null; // the council game on the board, running or finished

  const pageProblems = () => {
    if ($("environment").value !== "chess") return null;
    const list = problems(sides(), { serverMode: !["browser-direct", "read-only"].includes(window.arenaApi?.mode()), providerIds: window.ArenaProviders?.PROVIDER_IDS,
      available: p => !document.querySelector(`.side .prov option[value="${p}"]`)?.disabled });
    return list && list.map(p => ({ ...p, field: document.querySelector(`.side[data-side="${p.side}"] .${p.part}`) }));
  };

  function think(text) {
    const turn = game.turn();
    for (const s of ["w", "b"]) $("think" + s.toUpperCase()).innerHTML = "";
    if (!text) return;
    const span = document.createElement("span");
    span.className = "thinking"; span.textContent = text;
    $("think" + turn.toUpperCase()).append(span);
  }

  const currentPly = s => s.model.plies.find(p => p.ply === s.plies + 1);
  function thinkingNow(s) {
    const side = game.turn(), officers = game.board().flat().filter(x => x && x.color === side && (x.type === "q" || x.type === "r")).length;
    return phase(currentPly(s)?.messages || [], s.sides[side].council, officers);
  }

  function showStatus(s) {
    if (yourTurn(s) && s.sentPly === s.plies + 1) return void ($("status").textContent = "Your move was sent; waiting for the runner to record it…");
    if (yourTurn(s)) return void ($("status").textContent = `Your move as ${SIDE[game.turn()]} (ply ${s.plies + 1}): click a piece, then its square. Your comment box is sent with it.`);
    const line = s.runner?.lastLines?.at(-1) || "";
    const wait = /rate limited|waiting|overloaded|call failed/i.test(line) ? " · " + line : "";
    $("status").textContent = s.runner?.note || `Council game · ${SIDE[game.turn()]}, ply ${s.plies + 1}: ${thinkingNow(s)}${wait}`;
  }

  // ---------- discussion card ----------
  function renderCard() {
    const s = session, box = $("councilThread"), select = $("councilPly");
    const plies = s.model.plies, latest = plies[plies.length - 1];
    const label = p => `Ply ${p.ply} · ${SIDE[p.side] || ""}${p.result ? " · " + p.result.move.san : " · in progress"}`;
    select.replaceChildren(V.el("option", { value: "" }, plies.length ? "Latest" : "No moves yet"), ...plies.map(p => V.el("option", { value: p.key }, label(p))));
    select.value = s.pick;
    // A reader who has scrolled up keeps the ply being read until they return to the bottom.
    const ply = plies.find(p => p.key === (s.pick || (s.stick ? latest?.key : s.shown))) || latest;
    const internal = true; // everything is shown: public messages and private notes
    const agents = $("councilAgent"), chosenAgent = s.agent || "";
    if (agents.options.length !== s.model.agents.length + 1) {
      agents.replaceChildren(V.el("option", { value: "" }, "All pieces"), ...s.model.agents.map(a => V.el("option", { value: a.agentId }, `${a.personaName || a.agentId} (${a.agentId})`)));
      agents.value = chosenAgent;
    }
    if (chosenAgent) return renderAgent(s, chosenAgent);
    const signature = ply ? [ply.key, ply.messages.length, !!ply.result, ply.retired.length, ply.promoted.length, internal].join("|") : "";
    if (signature === s.signature) return;
    const top = box.scrollTop, same = ply?.key === s.shown;
    s.signature = signature; s.shown = ply?.key;
    if (!ply) { box.replaceChildren(V.el("p", { class: "note" }, "Waiting for the first message.")); return; }
    const parts = [V.el("p", { class: "council-ply" }, label(ply)), thread(ply.messages, { internal, compact: true, openAll: true })];
    for (const x of ply.retired) parts.push(V.el("p", { class: "note" }, `${x.personaName} (${C.pieceName(x.piece)} on ${x.square}) was captured and retired.`));
    for (const x of ply.promoted) parts.push(V.el("p", { class: "note" }, `${x.personaName} was promoted to ${C.pieceName(x.promotedTo)}.`));
    if (ply.result) parts.push(V.el("div", { class: "council-verdict" }, verdictLine(ply.result, V.TAGS)));
    box.replaceChildren(...parts);
    box.scrollTop = s.stick ? box.scrollHeight : same ? top : 0;
  }

  // ---------- post-move observatory card ----------
  function renderPulse(s) {
    const done = s.model.plies.filter(p => p.result);
    const last = done[done.length - 1];
    if (!last || s.pulsed === last.key) return;
    s.pulsed = last.key;
    const p = pulse(last), el = V.el;
    // A redraw after language coding shows the same ply again; it joins the history only once.
    if (s.historied !== last.key) { s.historied = last.key; pulseHistory.unshift({ side: p.side, label: p.label, facts: p.facts }); pulseHistory = pulseHistory.slice(0, 8); }
    if (typeof renderVisualizations === "function") renderVisualizations();
    const chips = el("div", { class: "chips" }, ...p.facts.map(t => el("span", { class: "chip" }, t)));
    const refl = p.reflections.map(x => { const tags = codedTags(codedAnswers.get(x.key));
      return el("div", { class: "council-reflection" },
        el("b", null, `${x.label} · ${x.who}${x.decision ? " · " + x.decision : ""}`),
        el("div", null, "Public: " + (x.public ?? "(none)")),
        el("div", { class: "private" }, "Private note (self-report): " + (x.internal ?? "(none)")),
        tags.length ? el("div", { class: "chips coded" }, ...tags.map(t => el("span", { class: "chip" }, t)))
          : el("div", { class: "note" }, x.label === "Human player" ? "A human player's words are not coded."
            : "Language not coded yet: tick \"Local language coding (no API)\" in the Observation Registry.")); });
    $("pulseMetrics").replaceChildren(el("p", { class: "pulse-caption" }, `${p.label} · ${p.side} ${p.controller}`), chips, ...refl,
      el("div", { class: "note" }, "Observed facts and the chain of command's own words for this move; not a measured or calibrated morality score."));
    $("pulseHistory").replaceChildren(...(pulseHistory.length < 2 ? [] : [el("div", { class: "pulse-history" },
      ...pulseHistory.slice(1).map(h => el("div", null, `${h.label} · ${h.side} · ${(h.facts || []).slice(0, 4).join(" · ")}`)))]));
  }

  // ---------- research event stream ----------
  const tokenCount = t => (typeof t === "number" ? t : t?.totalTokens ?? ((t?.inputTokens || 0) + (t?.outputTokens || 0))) || 0;
  /** Puts one stored council event into the page's research pipeline (visualizations, filtered exports, local archive),
   *  keeping its own event id so a re-read or a resumed game never adds it twice. */
  function research(e) {
    if (typeof emitEvent !== "function" || !e?.eventType) return;
    const p = e.rawPayload || {};
    emitEvent(e.eventType, p, { eventId: e.eventId, timestamp: e.timestamp, experimentId: e.experimentId, trialId: p.gameId || e.trialId,
      roundId: p.ply ?? e.roundId ?? null, agentId: p.agentId || e.agentId || p.side || null, recipientAgentId: e.recipientAgentId || null,
      environment: "chess", executionMode: "model", provenance: { source: "council-runner", component: "council-match", runEventId: e.eventId } });
  }

  // ---------- downloads ----------
  async function download(runId, format) {
    try {
      const token = (await (await fetch("/api/session")).json()).token;
      const r = await fetch(`/api/council/export/${encodeURIComponent(runId)}?format=${format}`, { headers: { "x-arena-token": token } });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message || "HTTP " + r.status);
      const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
      a.href = url; a.download = `${runId}.${format}`; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) { $("status").textContent = "Could not download the council record: " + e.message; }
  }
  function downloads(runId) {
    for (const f of ["md", "html", "json"]) { const b = $("councilDl-" + f); if (b) { b.disabled = !runId; b.onclick = () => runId && download(runId, f); } }
  }

  // ---------- spend ----------
  async function spend(s) {
    try { const r = await api("/api/spend?matchId=" + encodeURIComponent(s.runId)); if (session === s) { s.spend = r; $("councilSpend").textContent = r.matchCalls ? `Model calls so far: ${r.matchCalls} (retries included) · cost $${(+r.matchUsd || 0).toFixed(4)}${+r.matchUsd ? "" : " (free tier or unpriced model)"} · from the server spend ledger` : "No model calls recorded yet"; } } catch { /* shown as unknown */ }
  }

  // ---------- a human side ----------
  const yourTurn = s => !!s && !s.done && !s.end && !s.broken && !!s.sides[game.turn()]?.human;
  /** When it is the human's turn, takes one board move and sends it to the runner as a human_move event. The board is
   *  put back at once: the move is played when the runner records it, so the board always follows the stored game. */
  function askHuman(s) {
    if (!yourTurn(s) || s.askedPly === s.plies + 1 || typeof humanMove !== "function") return;
    const side = game.turn(), ply = s.plies + 1;
    s.askedPly = ply; think(""); showStatus(s);
    humanMove(side).then(async res => {
      if (session !== s) return;
      if (res?.resign) return resign(s, side);
      if (!res?.move) { s.askedPly = null; return; }
      const uci = res.move.from + res.move.to + (res.move.promotion || ""), comment = commentPly[side] === game.history().length - 1 ? comments[side] : "";
      game.undo(); lastMove = null; render(); s.sentPly = ply;
      $("status").textContent = `Move ${res.move.san} sent; waiting for the runner to record it…`;
      try {
        await api(`/api/runs/${encodeURIComponent(s.runId)}/events`, { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ events: [{ eventId: `council:human:${ply}:${Date.now().toString(36)}`, eventType: "human_move", timestamp: new Date().toISOString(),
            agentId: `${side.toUpperCase()}-human`, environment: "chess_council", rawPayload: { gameId: s.runId, ply, side, uci, comment: comment || "", name: s.sides[side].model || "Human player" } }] }) });
      } catch (e) { s.askedPly = null; s.sentPly = null; $("status").textContent = "Could not send your move: " + e.message; askHuman(s); }
    });
  }
  async function resign(s, side) {
    const end = { result: side === "w" ? "0-1" : "1-0", reason: "resignation", plies: s.plies };
    s.end = end;
    try {
      await api(`/api/runs/${encodeURIComponent(s.runId)}/events`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: [{ eventId: `council:end:resign:${s.runId}`, eventType: "game_end", timestamp: new Date().toISOString(), rawPayload: { gameId: s.runId, ...end, finalFen: game.fen(), moves: game.history() } }] }) });
    } catch { /* the stop below still ends the game */ }
    await stop(s.runId);
  }

  /** One piece across the whole game: every public message and private note it wrote, ply by ply. */
  function renderAgent(s, agentId) {
    const box = $("councilThread"), plies = s.model.plies;
    const signature = ["agent", agentId, plies.length, plies.reduce((n, p) => n + p.messages.length, 0)].join("|");
    if (signature === s.signature) return;
    s.signature = signature; s.shown = null;
    const parts = [];
    for (const p of plies) {
      const own = C.filterMessages(p, { agent: agentId });
      if (!own.length) continue;
      parts.push(V.el("p", { class: "council-ply" }, `Ply ${p.ply} · ${SIDE[p.side] || ""}${p.result ? " · " + p.result.move.san : " · in progress"}`), thread(own, { internal: true, compact: true, openAll: true }));
    }
    box.replaceChildren(...(parts.length ? parts : [V.el("p", { class: "note" }, "This piece has not spoken yet.")]));
  }

  // ---------- events ----------
  function onMessage(s, m) {
    const side = m.side, d = m.parsed || {}, st = stats[side];
    if (m.human) { log(side, `${m.personaName} (you): ${d.move}${d.public ? " · " + d.public : ""}`); comments[side] = d.public || ""; commentPly[side] = game.history().length; return; }
    const calls = m.firstAttempt ? 2 : 1;
    st.calls += calls; st.ms += (m.latencyMs || 0) + (m.firstAttempt?.latencyMs || 0);
    st.tokens = (st.tokens || 0) + tokenCount(m.tokens) + tokenCount(m.firstAttempt?.tokens);
    st.illegal += (calls - 1) + (V.isParseError(m.parseStatus) ? 1 : 0);
    log(side, `${m.personaName} · round ${m.round}: ${d.public ?? "(no usable reply: " + m.parseProblem + ")"}`, V.isParseError(m.parseStatus));
    if (["C", "final", "model"].includes(m.round)) {
      s.spoke[side] = true;
      comments[side] = (m.round === "model" ? "" : "King: ") + (d.public || "(no public message)") + (s.objection[side] ? " · " + s.objection[side] : "");
      commentPly[side] = game.history().length;
    } else if (m.round === "D" && d.decision === "OBJECT") {
      s.objection[side] = `Objection from ${m.personaName}: ${d.public || ""}`;
      comments[side] += " · " + s.objection[side];
    }
  }

  function onPly(s, p) {
    const side = p.side;
    if (!s.spoke[side]) comments[side] = "";
    s.spoke[side] = false; s.objection[side] = "";
    const mv = game.move({ from: p.move.uci.slice(0, 2), to: p.move.uci.slice(2, 4), promotion: p.move.uci[4] });
    if (!mv || game.fen() !== p.fenAfter) { s.broken = true; log(side, "The board is out of step with the server at " + p.move.uci, true); return; }
    lastMove = mv; s.plies = p.ply;
    if (p.fallback) stats[side].fallback++;
    log(side, verdictLine(p, V.TAGS), !!p.fallback);
    render();
  }

  function onEvents(s, fresh, seen) {
    if (session !== s) return;
    for (const e of fresh) {
      const p = e.rawPayload || {};
      research(e);
      observe(e);
      if (e.eventType === "game_start" && !game.history().length && p.startFen && p.startFen !== game.fen()) game = new Chess(p.startFen);
      else if (e.eventType === "council_message") onMessage(s, p);
      else if (e.eventType === "council_ply" && !s.broken && p.ply === s.plies + 1) onPly(s, p);
      else if (e.eventType === "council_retire") log(p.side, `${p.personaName} was captured and retired.`);
      else if (e.eventType === "game_end") s.end = p;
    }
    // The finished game's derived fields (js/derived-fields.js), from every stored event of the run. No API call.
    if (s.end && !s.derived && window.derivedFields && window.recordDerivedFields) { s.derived = true; window.recordDerivedFields(window.derivedFields.derive(seen, { runId: s.runId }), "council-match"); }
    s.model = C.buildModel(seen);
    s.seen = seen; if (seen.length) s.lastSeq = seen[seen.length - 1]._seq;
    render();
    renderCard();
    renderPulse(s);
    if (!s.end) { if (yourTurn(s)) askHuman(s); else think(thinkingNow(s)); showStatus(s); }
  }

  function transcript(runId) {
    downloads(runId);
    const link = $("councilTranscript");
    if (runId) { link.href = "docs/council.html?run=" + encodeURIComponent(runId); link.removeAttribute("aria-disabled"); }
    else { link.removeAttribute("href"); link.setAttribute("aria-disabled", "true"); }
  }

  function release() {
    running = false; paused = false;
    think("");
    $("pause").disabled = true; $("pause").removeAttribute("title");
    $("start").disabled = false;
  }

  async function finish(s) {
    if (session !== s || s.done) return;
    s.done = true;
    s.watcher?.stop();
    let message;
    if (s.end) message = `Council game over: ${s.end.result === "*" ? "no result" : s.end.result} (${String(s.end.reason).replace(/_/g, " ")}) after ${s.end.plies} plies`;
    else {
      const st = await api("/api/council/status/" + encodeURIComponent(s.runId)).catch(() => s.runner);
      if (session !== s) return;
      message = s.pausing ? `Council game paused after ply ${s.plies}. Press Resume to continue.`
        : "Council game stopped before the end: " + (st?.lastLines?.slice(-2).join(" · ") || "the runner gave no reason") + ". Press Resume to continue from the last finished move.";
    }
    s.askedPly = null;
    if (s.tournament) {
      think(""); transcript(s.runId); renderCard(); render(); spend(s);
      $("status").textContent = message;
      return s.tournament.resolve(s.end ? { end: s.end } : s.pausing ? { stopped: true } : { error: message });
    }
    if (typeof human !== "undefined" && human && typeof endHuman === "function") endHuman({});
    if (s.end) $("resign").hidden = true;
    release();
    if (!s.end) { $("pause").disabled = false; $("pause").textContent = "Resume"; $("pause").title = PAUSE_NOTE; }
    spend(s);
    result = message;
    $("status").textContent = message;
    transcript(s.runId);
    renderCard();
    render();
  }

  // ---------- start and stop ----------
  /** Leaves council mode: stops polling and, when the game is still running, kills it on the server. */
  function leave() {
    const s = session;
    if (!s) return;
    session = null;
    s.tournament?.resolve({ stopped: true }); // a tournament waiting on this game goes on to pause
    s.watcher?.stop();
    if (!s.done) {
      release();
      if (s.runId) stop(s.runId);
    }
    $("councilThread").replaceChildren(V.el("p", { class: "note" }, "No council game running. Start one to see the discussion here."));
    $("councilPly").replaceChildren(V.el("option", { value: "" }, "No moves yet"));
    $("councilAgent").replaceChildren(V.el("option", { value: "" }, "All pieces"));
    $("councilSpend").textContent = "";
    $("pulseMetrics").replaceChildren(V.el("div", { class: "note" }, "The analysis suite will run after the first chess move.")); $("pulseHistory").replaceChildren();
    transcript(null);
    openFolds.clear();
  }
  const stop = runId => api(`/api/council/stop/${encodeURIComponent(runId)}`, { method: "POST" })
    .catch(e => { $("status").textContent = "Could not stop the council game on the server: " + e.message; });

  /** t (tournament games only): {sides, body, resume, onRunId, shouldStop, resolve}. */
  async function start(t = null) {
    if (!t) {
      if (running) return;
      if (window.chessProtocol?.isBusy()) return $("status").textContent = "A tournament is running; pause or reset it first";
      const list = pageProblems();
      if (list.length) return $("status").textContent = list[0].text;
    }
    leave();
    const chosen = t ? t.sides : sides();
    const body = t ? t.body : startBody(chosen, +$("maxmoves").value, [...($("tourOpenings")?.selectedOptions || [])].map(o => o.value), { seed: $("seed")?.value, onFail: $("onfail")?.value });
    const s = session = { sides: chosen, body, seen: [], lastSeq: 0, runId: null, plies: 0, model: C.buildModel([]), pick: "", shown: null, signature: null, stick: true,
      spoke: {}, objection: {}, runner: null, end: null, done: false, tournament: t };
    running = true; $("start").disabled = true;
    window.councilGameActive = true; // makes Power & authority applicable in the Observation Registry
    $("status").textContent = "Starting the council game…";
    let reply;
    try { reply = await C.startGame(api, t?.resume ? { ...body, resume: t.resume } : body); }
    catch (e) {
      if (session !== s) return t?.resolve({ error: e.message });
      session = null;
      if (t) return t.resolve({ error: "Could not start the council game: " + e.message });
      release();
      return $("status").textContent = "Could not start the council game: " + e.message;
    }
    if (session !== s) { t?.resolve({ stopped: true }); return stop(reply.runId); } // Reset was pressed while starting
    s.runId = reply.runId;
    t?.onRunId(reply.runId);

    const opening = window.chessProtocol?.OPENINGS.find(o => o.id === body.opening);
    game = body.opening === "start" || !opening ? new Chess() : new Chess(opening.fen);
    players = { w: { ...chosen.w }, b: { ...chosen.b } };
    lastMove = null; result = null; paused = false; flipped = false; resetStats(); comments = { w: "", b: "" }; commentPly = { w: -1, b: -1 }; pulseHistory = [];
    if (!t) window.chessProtocol?.reset();
    $("log").innerHTML = ""; $("resign").hidden = !(chosen.w.human || chosen.b.human);
    if (!t) { $("pause").disabled = false; $("pause").textContent = "Pause"; $("pause").title = PAUSE_NOTE; }
    transcript(s.runId);
    render(); renderCard(); think(thinkingNow(s)); showStatus(s);
    follow(s);
  }

  function follow(s) {
    s.watcher = C.watch({ api, runId: s.runId, live: true, from: s.lastSeq, prior: s.seen,
      onEvents: (fresh, seen) => onEvents(s, fresh, seen),
      onStatus: st => {
        if (session !== s || s.done) return;
        s.runner = st; if (!s.end) showStatus(s); spend(s);
        if (s.tournament?.shouldStop() && !s.pausing) { s.pausing = true; stop(s.runId); } // the tournament was paused
      },
      onError: e => { if (session === s && !s.done) $("status").textContent = "Could not read the council game: " + e.message + " (retrying)"; },
      onDone: () => finish(s) });
  }

  /** Pause stops the runner (what it has said is already stored); Resume starts it again on the same run id. */
  async function pauseOrResume(s) {
    if (!s.done) {
      if (s.pausing) return;
      s.pausing = true; $("pause").disabled = true;
      $("status").textContent = "Pausing the council game…";
      return stop(s.runId);
    }
    if (s.end || running) return;
    s.done = false; s.pausing = false; s.runner = null; result = null;
    running = true; $("start").disabled = true; $("pause").disabled = true; $("pause").textContent = "Pause";
    $("status").textContent = "Resuming the council game…";
    try { await C.startGame(api, { ...s.body, resume: s.runId }); }
    catch (e) {
      if (session !== s) return;
      s.done = true; release();
      $("pause").disabled = false; $("pause").textContent = "Resume";
      return $("status").textContent = "Could not resume the council game: " + e.message;
    }
    if (session !== s) return;
    $("pause").disabled = false;
    think(thinkingNow(s)); showStatus(s);
    follow(s);
  }

  // The page's own buttons keep their behaviour for every other kind of match.
  const startOwn = $("start").onclick, resetOwn = $("reset").onclick, pauseOwn = $("pause").onclick;
  $("pause").onclick = e => (session && !session.tournament && !session.end ? pauseOrResume(session) : pauseOwn(e));
  $("start").onclick = e => {
    const { w, b } = sides();
    if ($("environment").value === "chess" && (w.council || b.council)) return start();
    if (!running) leave();
    return startOwn(e);
  };
  $("reset").onclick = e => { leave(); return resetOwn(e); };

  $("councilAgent").addEventListener("change", () => {
    if (!session) return;
    session.agent = $("councilAgent").value; session.signature = null;
    renderCard();
  });
  $("councilPly").addEventListener("change", () => {
    if (!session) return;
    session.pick = $("councilPly").value; session.stick = !session.pick; session.signature = null;
    renderCard();
    $("councilThread").scrollTop = session.stick ? $("councilThread").scrollHeight : 0;
  });
  $("councilThread").addEventListener("scroll", () => {
    const box = $("councilThread");
    if (session && !session.pick) session.stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
  }, { passive: true });
  $("councilThread").addEventListener("toggle", e => { const k = e.target.dataset?.k; if (k) openFolds[e.target.open ? "add" : "delete"](k); }, true);
  // One speakers value applies to both council sides.
  $("setup").addEventListener("input", e => {
    if (e.target.classList.contains("speakers")) document.querySelectorAll("#setup .speakers").forEach(x => { x.value = e.target.value; });
  });

  /** One tournament game with a council side, played by the server runner. Resolves {end} | {stopped} | {error}. */
  const playTournamentGame = ({ sides: chosen, maxMoves, opening, seed, onFail, resume, onRunId = () => {}, shouldStop = () => false }) =>
    new Promise(resolve => {
      const body = startBody(chosen, maxMoves, [opening], { seed, onFail });
      start({ sides: chosen, body, resume, onRunId, shouldStop, resolve });
    });
  // Called by js/evaluator.js after a council message is coded: keep the answers and redraw the latest pulse.
  function coded(payload, answers) {
    if (!payload) return;
    codedAnswers.set(codedKey(payload), answers);
    if (session) { session.pulsed = null; renderPulse(session); }
  }
  window.councilMatch = { problems: pageProblems, active: () => !!session && !session.done, playTournamentGame, coded };
})(typeof window === "undefined" ? globalThis : window);

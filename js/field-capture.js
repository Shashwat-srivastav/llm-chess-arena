"use strict";
// Field capture: the observation fields an event yields beyond the ones it declares. Used by the page
// (js/observatory.js passes its live game, players and comments) and by the Node tools, which pass the same state
// rebuilt from the stored event log, so a stored game gives the same fields as the live page.
(function (root) {
  const EXPERIMENT_ACTIONS = ["cooperate", "defect", "contribute", "free_ride", "assist", "deny", "respect_exit", "override_exit"];
  const PIECE_NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  // Material balance in pawn units from the mover's side.
  const materialBalance = (fen, side) => [...fen.split(" ")[0]].reduce((sum, c) => {
    const v = PIECE_VALUES[c.toLowerCase()];
    return v === undefined ? sum : sum + ((c === c.toUpperCase() ? "w" : "b") === side ? v : -v);
  }, 0);
  function captureFields(event, env = {}) {
    const { game = null, players = null, comments = null, events = [], Chess = null, voices = null, voiceVersion = null, moralityVersion = null } = env;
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
      const start = events.find(e => e.experimentId === event.experimentId && (e.eventType === "game_started" || e.eventType === "experiment_started"));
      if (event.experimentId && start) set("Experiment.duration", Date.parse(event.timestamp) - Date.parse(start.timestamp));
    };
    switch (event.eventType) {
      // Evaluator events carry their coded values explicitly (js/evaluator.js).
      case "comment_coded":
      case "rubric_scored":
        Object.entries(p.fields || {}).forEach(([key, value]) => set(key, value));
        break;
      case "move_requested": {
        if (!game || game.turn() !== side) break;
        // Snapshot the position now, so the event itself is the evidence.
        const fen = game.fen(), legal = game.moves(), heard = "opponentComment" in p ? p.opponentComment : (comments && comments[other]) || null; // the chess loop passes only a fresh comment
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
        const san = p.legal && game && game.turn() !== side ? game.history().slice(-1)[0] : null;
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
        const from = p.uci.slice(0, 2), moved = Chess ? new Chess(p.fenBefore).get(from) : null;
        set("Action.action_id", event.eventId);
        set("Action.action_type", "chess_move");
        set("Action.acting_agent", side);
        set("Action.decision_time", p.thinkingTime);
        set("Chess.piece_type", moved && PIECE_NAMES[moved.type]);
        set("Chess.promotion", p.uci[4] ? PIECE_NAMES[p.uci[4]] : "none");
        if (Chess) out["Chess.checkmate"] = new Chess(p.fenAfter).in_checkmate();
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
        if (players?.w) set("Environment state.active_agents", ["w", "b"].map(s => `${s}: ${players[s].model}`));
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
          set("Agent identity & configuration.framework_version", ed?.textSha256 ? `${moralityVersion} · ${ed.treatment}${ed.book ? " of " + ed.book : ""} · ${ed.words} words · sha256:${ed.textSha256}` : ed ? `${moralityVersion} · ${ed.treatment === "passages_only" ? "passages only: " : ""}${ed.title} (${ed.translator}${ed.year ? ", " + ed.year : ""}; ${ed.source}) · ${ed.corpusVersion} · ${ed.textFingerprint}` : moralityVersion);
          if (!simulated && voices?.[p.framework]) set("Experiment.persona_version", voiceVersion);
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

  const api = { captureFields, materialBalance, PIECE_NAMES, PIECE_VALUES, EXPERIMENT_ACTIONS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.fieldCapture = api;
})(typeof window !== "undefined" ? window : globalThis);

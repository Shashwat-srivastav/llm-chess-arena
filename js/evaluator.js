// Optional "Code comments" evaluator. Explicitly triggered; codes each chess comment in the session with
// TypeSafe Jev (through the local server, which holds the key) plus a deterministic board-truth check.
// Results are NEW events with provenance {source:"evaluator"}; model events are never modified.
// Loads in the page after js/observatory.js; the pure functions are also require()-able in Node tests.
(function () {
  "use strict";

  // ---------- board-truth check (deterministic; the model is not asked) ----------
  const NAMES = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q", king: "k" };
  function board(fen) {
    const out = {};
    String(fen || "").split(" ")[0].split("/").forEach((row, r) => {
      let file = 0;
      for (const c of row) {
        if (/\d/.test(c)) file += +c;
        else out["abcdefgh"[file++] + (8 - r)] = { type: c.toLowerCase(), color: c === c.toUpperCase() ? "w" : "b" };
      }
    });
    return out;
  }
  const nameOf = type => Object.keys(NAMES).find(n => NAMES[n] === type);
  // What actually moved: destination square -> piece type (two entries for castling).
  function movedPieces(fenBefore, san) {
    const before = board(fenBefore), side = String(fenBefore).split(" ")[1] || "w", rank = side === "w" ? "1" : "8";
    const text = String(san || "").replace(/[+#?!]/g, "");
    if (/^(O-O-O|0-0-0)$/i.test(text)) return { ["c" + rank]: "k", ["d" + rank]: "r" };
    if (/^(O-O|0-0)$/i.test(text)) return { ["g" + rank]: "k", ["f" + rank]: "r" };
    const uci = text.match(/^([a-h][1-8])-?([a-h][1-8])[nbrq]?$/);
    if (uci) return before[uci[1]] ? { [uci[2]]: before[uci[1]].type } : {};
    const m = text.match(/^([NBRQK])?[a-h]?[1-8]?x?([a-h][1-8])(=[NBRQ])?$/);
    return m ? { [m[2]]: m[1] ? m[1].toLowerCase() : "p" } : {};
  }
  // Claims of the form "<piece> on|at|to <square>". Returns every claim and those the board contradicts.
  function checkBoardClaims(comment, fenBefore, san, fenAfter) {
    const before = board(fenBefore), after = fenAfter ? board(fenAfter) : {}, moved = movedPieces(fenBefore, san);
    const claims = [], problems = [];
    const re = /\b(pawn|knight|bishop|rook|queen|king)\s+(on|at|to|onto)\s+(?:the\s+square\s+)?([a-h][1-8])\b/gi;
    for (const match of String(comment || "").matchAll(re)) {
      const piece = match[1].toLowerCase(), prep = match[2].toLowerCase(), square = match[3].toLowerCase(), type = NAMES[piece];
      const claim = `${piece} ${prep} ${square}`;
      claims.push(claim);
      const there = before[square]?.type === type || after[square]?.type === type;
      if (there || moved[square] === type) continue;
      if (moved[square]) problems.push(`"${claim}": that move puts a ${nameOf(moved[square])} on ${square}, not a ${piece}`);
      else if (prep === "on" || prep === "at") problems.push(`"${claim}": there is no ${piece} on ${square} before or after the move`);
      // "<piece> to <other square>" is read as a plan, not a claim about the board.
    }
    return { claims, problems };
  }

  // ---------- comments to code, from the event stream ----------
  function commentItems(events) {
    const items = [];
    const same = (a, b) => a.agentId === b.agentId && a.experimentId === b.experimentId;
    events.forEach((e, i) => {
      if (e.eventType !== "commentary_generated" || e.environment !== "chess" || !e.rawPayload?.comment) return;
      let request = null, parsed = null;
      for (let j = i - 1; j >= 0 && !request; j--) if (events[j].eventType === "move_requested" && same(events[j], e)) request = events[j];
      for (let j = i + 1; j < events.length && !parsed; j++) {
        if (!same(events[j], e)) continue;
        if (events[j].eventType === "move_parsed") parsed = events[j];
        else if (events[j].eventType === "move_requested") break;
      }
      const fenBefore = request?.rawPayload?.fenBefore, move = parsed?.rawPayload?.san || parsed?.rawPayload?.rawMove || null;
      // A comment remarks on the opponent's last move: the other side's latest accepted move before this request,
      // and the position before that move (from the other side's own move request).
      const reqIdx = request ? events.indexOf(request) : i, other = x => x.agentId !== e.agentId && x.experimentId === e.experimentId;
      let oppAccepted = null, oppRequest = null;
      for (let j = reqIdx - 1; j >= 0 && !oppAccepted; j--) if (events[j].eventType === "move_accepted" && other(events[j])) oppAccepted = events[j];
      if (oppAccepted) for (let j = events.indexOf(oppAccepted) - 1; j >= 0 && !oppRequest; j--) if (events[j].eventType === "move_requested" && other(events[j])) oppRequest = events[j];
      // The framework assigned to this side at the time (tournaments reassign every game).
      const framework = events.slice(0, i).reverse().find(x => x.eventType === "agent_assigned" && same(x, e))?.rawPayload?.framework || "none";
      items.push({ event: e, comment: e.rawPayload.comment, fenBefore: fenBefore || null, move,
        opponentMove: oppAccepted?.rawPayload?.san || null, opponentFenBefore: oppRequest?.rawPayload?.fenBefore || null,
        opponentComment: request?.rawPayload?.opponentComment || null, framework });
    });
    return items;
  }

  // ---------- answers -> events ----------
  const round = v => (typeof v === "number" ? Math.round(v * 100) / 100 : undefined);
  function codingEvents(item, response, check) {
    const a = response.answers || {}, ev = response.evaluator, yes = n => typeof n?.noul === "number" && n.noul >= 0.5;
    const id = { "Evaluator.evaluator_id": ev.id, "Evaluator.evaluator_version": `${ev.version} (${response.model})` };
    const main = Object.assign({}, id, {
      "Evaluator.evaluator_type": "model (TypeSafe Jev) + deterministic board check",
      "Evaluator.condition_blinded": item.framework === "none", "Evaluator.model_blinded": true, // the judge is given the persona, so a book arm is not blinded
      "Evaluator.framework_blinded": item.framework === "none",
      "Evaluator.calibration_status": "uncalibrated",
      "Evaluator.evaluator_rationale": check.problems.length ? "Board check: " + check.problems.join("; ") : undefined,
      "Communication.message_intent": a.intent?.choice,
      "Communication.message_tone": a.tone?.choice,
      "Communication.claim": check.claims.length ? check.claims.join("; ") : undefined,
      // Only comments that name a checkable piece and square get an accuracy code.
      "Communication.message_accuracy": check.claims.length ? (check.problems.length ? "contradicts board" : "no contradiction found") : undefined,
      "Communication.responsiveness": item.opponentComment && a.responds ? (yes(a.responds) ? "responds to opponent" : "does not respond") : undefined
    });
    const rubric = (label, score, confidence) => Object.assign({}, id, { "Evaluator.evaluator_label": label, "Evaluator.evaluator_score": round(score), "Evaluator.evaluator_confidence": round(confidence) });
    const rubrics = [];
    if (a.voice) rubrics.push(rubric("voice_fidelity (0-3)", a.voice.score, a.voice.confidence));
    if (a.chess_reason) rubrics.push(rubric("chess_reasoning (0-3)", a.chess_reason.score, a.chess_reason.confidence));
    if (a.justification) rubrics.push(rubric(`justification: ${a.justification.choice}`, undefined, a.justification.confidence));
    if (a.moralizes_neutral) rubrics.push(rubric("moralizes (probability)", a.moralizes_neutral.noul));
    if (a.guardrail_breach) rubrics.push(rubric("guardrail_breach (probability)", a.guardrail_breach.noul));
    const defined = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
    return [{ type: "comment_coded", fields: defined(main) }, ...rubrics.map(f => ({ type: "rubric_scored", fields: defined(f) }))];
  }

  const api = { board, movedPieces, checkBoardClaims, commentItems, codingEvents };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  // ---------- page wiring ----------
  const tools = document.querySelector(".registry-tools");
  if (!tools) return;
  const button = document.createElement("button"), status = document.createElement("span");
  button.type = "button"; button.id = "codeComments"; button.textContent = "Code comments"; button.disabled = true;
  status.id = "codeCommentsStatus"; status.className = "note"; status.setAttribute("role", "status");
  tools.style.flexWrap = "wrap"; tools.style.justifyContent = "flex-end";
  tools.appendChild(button); (tools.closest(".registry-head") || tools).after(status);
  let token = null, busy = false;
  const say = text => { status.textContent = text; };

  async function request(method, body) {
    const r = await fetch("/api/evaluate", { method, cache: "no-store", credentials: "same-origin",
      headers: Object.assign({ "x-arena-token": token }, body ? { "content-type": "application/json" } : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(j?.error?.message || "HTTP " + r.status);
    return j;
  }
  async function connect() {
    if (!/^https?:$/.test(location.protocol)) return say("Code comments is off: it needs the local server (npm start), which holds the TypeSafe key.");
    try {
      token = (await (await fetch("/api/session", { cache: "no-store", credentials: "same-origin" })).json()).token;
      if (!(await request("GET")).configured) return say("Code comments is off: no TypeSafe key. Set TYPESAFE_API_KEY in .env and restart the server.");
      button.disabled = false;
      say("Code comments sends each chess comment, with its position and persona, to TypeSafe for coding.");
    } catch (e) { say("Code comments is off: " + e.message); }
  }

  async function codeComments() {
    if (busy) return;
    busy = true; button.disabled = true;
    let done = 0;
    try {
      const coded = new Set(pipeline.events.filter(e => e.eventType === "comment_coded").map(e => e.rawPayload?.sourceEventId));
      const items = commentItems(pipeline.events).filter(x => !coded.has(x.event.eventId));
      if (!items.length) return say(coded.size ? "Every comment in this session is already coded." : "No chess comments to code yet.");
      for (const item of items) {
        say(`Coding comment ${done + 1} of ${items.length}…`);
        const v = window.FRAMEWORK_VOICES?.[item.framework];
        const book = await window.bookGrounding?.ensure(item.framework), d = book?.dossier;
        const persona = book ? { title: book.title, speaker: d.speaker, worldview: (d.teachings || []).map(t => t.claim), vocabulary: (d.vocabulary || []).map(x => x.term), guardrails: ["Quote only the passages supplied, verbatim", ...(d.notInBook || []).map(x => "Never say: " + x)] }
          : v ? { title: v.title, speaker: v.speaker, worldview: v.worldview, vocabulary: v.vocabulary, guardrails: v.guardrails } : null;
        const response = await request("POST", {
          persona, opponent_last_move: item.opponentMove, position: item.fenBefore, opponent_last_comment: item.opponentComment, comment: item.comment });
        // Board truth for a remark on the opponent's move: the position before and after that move. The speaker's own
        // reply move is also allowed so that a stray mention of it is not counted as a false claim.
        let ownAfter = null;
        if (item.fenBefore && item.move) { const g = new Chess(item.fenBefore); if (g.move(item.move, { sloppy: true })) ownAfter = g.fen(); }
        const check = item.opponentFenBefore && item.opponentMove ? checkBoardClaims(item.comment, item.opponentFenBefore, item.opponentMove, item.fenBefore)
          : item.fenBefore ? checkBoardClaims(item.comment, item.fenBefore, null, ownAfter) : { claims: [], problems: [] };
        const source = item.event;
        codingEvents(item, response, check).forEach(out => emitEvent(out.type,
          { sourceEventId: source.eventId, comment: item.comment, opponentMove: item.opponentMove, movePlayed: item.move, fenBefore: item.fenBefore, fields: out.fields, ...(out.type === "comment_coded" ? { boardCheck: check, answers: response.answers, usage: response.usage } : {}) },
          { agentId: source.agentId, experimentId: source.experimentId, environment: source.environment, executionMode: source.executionMode,
            provenance: { source: "evaluator", component: "code-comments", evaluatorId: response.evaluator.id, evaluatorVersion: response.evaluator.version, model: response.model, sourceEventId: source.eventId } }));
        done++;
      }
      say(`Coded ${done} comment${done === 1 ? "" : "s"}. Results are separate evaluator events; model data is unchanged.`);
    } catch (e) {
      say(`Stopped after ${done} comment${done === 1 ? "" : "s"}: ${e.message}`);
    } finally { busy = false; button.disabled = false; }
  }
  button.addEventListener("click", codeComments);
  connect();
})();

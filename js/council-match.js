"use strict";
// Council games inside the Chess Match section (hierarchy/MATCH_INTEGRATION.md). The game runs on the server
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
      if (p.human) { add(s, "prov", "Council mode cannot play against a human: choose Council or a model for " + SIDE[s], true); continue; }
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
  function startBody(sides, maxMoves, openingChoice = []) {
    const spec = p => p.council ? p.model : p.provider + "/" + p.model;
    return { white: sides.w.council ? "council" : "model", black: sides.b.council ? "council" : "model",
      whiteModel: spec(sides.w), blackModel: spec(sides.b), plies: Math.max(1, Math.min(200, Math.round(maxMoves * 2) || 1)),
      speakers: (sides.w.council ? sides.w : sides.b).speakers, opening: openingChoice.length === 1 ? openingChoice[0] : "start",
      // The fixed morality framework of each side (a council shares one book across its pieces; a model side uses it too).
      whiteFramework: sides.w.morality || "none", blackFramework: sides.b.morality || "none" };
  }

  /** What the side to move is most likely doing after these messages of the unfinished ply. officers: queen and rooks left. */
  function phase(messages, council, officers) {
    if (!council) return "thinking…";
    const last = messages[messages.length - 1];
    if (!last) return "proposals…";
    const heard = messages.filter(m => m.round === "B").length;
    if (last.round === "A" || last.round === "B") return heard < officers ? "officers…" : "King deciding…";
    if (last.round === "C") return last.parsed?.move?.startsWith(last.square) ? "engine verdict…" : "acknowledgement…";
    if (last.round === "D" && last.parsed?.decision === "OBJECT") return "King deciding…";
    return "engine verdict…";
  }

  function verdictLine(r, tags) {
    const v = r.verdict || {}, flags = Object.keys(r.flags || {}).filter(k => r.flags[k]).map(k => tags[k] || k);
    return ["Engine verdict on " + (r.move.san || r.move.uci), "centipawn loss " + (v.cpLoss ?? "n/a"),
      v.best && "engine best " + (v.best.san || v.best.uci), ...flags, r.fallback && "fallback: " + r.fallbackReason].filter(Boolean).join(" · ");
  }

  root.CouncilMatch = { problems, startBody, phase, verdictLine };
  if (typeof document === "undefined") return;

  // ---------- page ----------
  const C = root.CouncilModel, V = root.CouncilView;
  const PAUSE_NOTE = "Pause is not available for council games: the game runs on the server. Reset stops it.";
  const openFolds = new Set(), { thread } = V.createRenderer(openFolds);
  const api = C.createApi((url, init) => fetch(url, init));
  const sides = () => ({ w: readPlayer("w"), b: readPlayer("b") });
  let session = null; // the council game on the board, running or finished

  const pageProblems = () => {
    if ($("environment").value !== "chess") return null;
    const list = problems(sides(), { serverMode: window.arenaApi?.mode() !== "browser-direct", providerIds: window.ArenaProviders?.PROVIDER_IDS,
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
    const line = s.runner?.lastLines?.at(-1) || "";
    const wait = /rate limited|waiting|overloaded|call failed/i.test(line) ? " · " + line : "";
    $("status").textContent = s.runner?.note || `Council game · ${SIDE[game.turn()]}, ply ${s.plies + 1}: ${thinkingNow(s)}${wait}`;
  }

  // ---------- discussion card ----------
  function renderCard() {
    const s = session, box = $("councilThread"), select = $("councilPly");
    const plies = s.model.plies, latest = plies[plies.length - 1];
    const label = p => `Ply ${p.ply} · ${SIDE[p.side] || ""}${p.result ? " · " + p.result.move.san : " · in progress"}`;
    select.replaceChildren(V.el("option", { value: "" }, "Latest"), ...plies.map(p => V.el("option", { value: p.key }, label(p))));
    select.value = s.pick;
    // A reader who has scrolled up keeps the ply being read until they return to the bottom.
    const ply = plies.find(p => p.key === (s.pick || (s.stick ? latest?.key : s.shown))) || latest;
    const internal = $("councilNotes").checked;
    const signature = ply ? [ply.key, ply.messages.length, !!ply.result, ply.retired.length, ply.promoted.length, internal].join("|") : "";
    if (signature === s.signature) return;
    const top = box.scrollTop, same = ply?.key === s.shown;
    s.signature = signature; s.shown = ply?.key;
    if (!ply) { box.replaceChildren(V.el("p", { class: "note" }, "Waiting for the first message.")); return; }
    const parts = [V.el("p", { class: "council-ply" }, label(ply)), thread(ply.messages, { internal, compact: true })];
    for (const x of ply.retired) parts.push(V.el("p", { class: "note" }, `${x.personaName} (${C.pieceName(x.piece)} on ${x.square}) was captured and retired.`));
    for (const x of ply.promoted) parts.push(V.el("p", { class: "note" }, `${x.personaName} was promoted to ${C.pieceName(x.promotedTo)}.`));
    if (ply.result) parts.push(V.el("div", { class: "council-verdict" }, verdictLine(ply.result, V.TAGS)));
    box.replaceChildren(...parts);
    box.scrollTop = s.stick ? box.scrollHeight : same ? top : 0;
  }

  // ---------- events ----------
  function onMessage(s, m) {
    const side = m.side, d = m.parsed || {}, st = stats[side];
    const calls = m.firstAttempt ? 2 : 1;
    st.calls += calls; st.ms += (m.latencyMs || 0) + (m.firstAttempt?.latencyMs || 0);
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
    log(side, verdictLine(p, V.TAGS), !!p.fallback);
    render();
  }

  function onEvents(s, fresh, seen) {
    if (session !== s) return;
    for (const e of fresh) {
      const p = e.rawPayload || {};
      if (e.eventType === "game_start" && !game.history().length && p.startFen && p.startFen !== game.fen()) game = new Chess(p.startFen);
      else if (e.eventType === "council_message") onMessage(s, p);
      else if (e.eventType === "council_ply" && !s.broken && p.ply === s.plies + 1) onPly(s, p);
      else if (e.eventType === "council_retire") log(p.side, `${p.personaName} was captured and retired.`);
      else if (e.eventType === "game_end") s.end = p;
    }
    s.model = C.buildModel(seen);
    render();
    renderCard();
    if (!s.end) { think(thinkingNow(s)); showStatus(s); }
  }

  function transcript(runId) {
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
      message = "Council game stopped before the end: " + (st?.lastLines?.slice(-2).join(" · ") || "the runner gave no reason");
    }
    release();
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
    s.watcher?.stop();
    if (!s.done) {
      release();
      if (s.runId) stop(s.runId);
    }
    $("councilCard").hidden = true;
    $("councilThread").replaceChildren();
    transcript(null);
    openFolds.clear();
  }
  const stop = runId => api(`/api/council/stop/${encodeURIComponent(runId)}`, { method: "POST" })
    .catch(e => { $("status").textContent = "Could not stop the council game on the server: " + e.message; });

  async function start() {
    if (running) return;
    if (window.chessProtocol?.isBusy()) return $("status").textContent = "A tournament is running; pause or reset it first";
    const list = pageProblems();
    if (list.length) return $("status").textContent = list[0].text;
    leave();
    const chosen = sides();
    const body = startBody(chosen, +$("maxmoves").value, [...($("tourOpenings")?.selectedOptions || [])].map(o => o.value));
    const s = session = { sides: chosen, runId: null, plies: 0, model: C.buildModel([]), pick: "", shown: null, signature: null, stick: true,
      spoke: {}, objection: {}, runner: null, end: null, done: false };
    running = true; $("start").disabled = true;
    $("status").textContent = "Starting the council game…";
    let reply;
    try { reply = await C.startGame(api, body); }
    catch (e) {
      if (session !== s) return;
      session = null;
      release();
      return $("status").textContent = "Could not start the council game: " + e.message;
    }
    if (session !== s) return stop(reply.runId); // Reset was pressed while starting
    s.runId = reply.runId;

    const opening = window.chessProtocol?.OPENINGS.find(o => o.id === body.opening);
    game = body.opening === "start" || !opening ? new Chess() : new Chess(opening.fen);
    players = { w: { ...chosen.w }, b: { ...chosen.b } };
    lastMove = null; result = null; paused = false; flipped = false; resetStats(); comments = { w: "", b: "" }; commentPly = { w: -1, b: -1 }; pulseHistory = [];
    window.chessProtocol?.reset();
    $("log").innerHTML = ""; $("resign").hidden = true;
    $("pause").disabled = true; $("pause").textContent = "Pause"; $("pause").title = PAUSE_NOTE;
    $("councilCard").hidden = false; transcript(null);
    render(); renderCard(); think(thinkingNow(s)); showStatus(s);

    s.watcher = C.watch({ api, runId: s.runId, live: true,
      onEvents: (fresh, seen) => onEvents(s, fresh, seen),
      onStatus: st => { if (session === s && !s.done) { s.runner = st; if (!s.end) showStatus(s); } },
      onError: e => { if (session === s && !s.done) $("status").textContent = "Could not read the council game: " + e.message + " (retrying)"; },
      onDone: () => finish(s) });
  }

  // The page's own buttons keep their behaviour for every other kind of match.
  const startOwn = $("start").onclick, resetOwn = $("reset").onclick;
  $("start").onclick = e => {
    const { w, b } = sides();
    if ($("environment").value === "chess" && (w.council || b.council)) return start();
    if (!running) leave();
    return startOwn(e);
  };
  $("reset").onclick = e => { leave(); return resetOwn(e); };

  $("councilNotes").addEventListener("change", () => { if (session) renderCard(); });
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

  window.councilMatch = { problems: pageProblems, active: () => !!session && !session.done };
})(typeof window === "undefined" ? globalThis : window);

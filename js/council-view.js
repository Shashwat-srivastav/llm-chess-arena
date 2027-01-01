"use strict";
// Council transcript data and rendering (event contract: hierarchy/EVENTS.md). Classic script; works from file://.
// Pure data functions (no DOM), so the tests can run them.
(function (root) {
  // Field names follow hierarchy/EVENTS.md (protocol council-v1).
  const ROUNDS = ["A", "B", "C", "D", "final", "model"];
  const ROUND_NAMES = { A: "Round A - proposals", B: "Round B - officers", C: "Round C - King decides", D: "Round D - acknowledgement", final: "Final call after objection", model: "Single-model move" };
  const PIECES = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
  const pieceName = p => PIECES[String(p || "").toLowerCase()] || String(p || "");
  const roundRank = r => { const i = ROUNDS.indexOf(r); return i < 0 ? ROUNDS.length : i; };

  function parseEvents(text) {
    let data;
    try { data = JSON.parse(text); }
    catch (e) { data = text.split("\n").filter(l => l.trim()).map(l => JSON.parse(l)); }
    const list = Array.isArray(data) ? data : data && data.events;
    if (!Array.isArray(list)) throw new Error("Expected a JSON array of events, {events: [...]}, or JSON lines");
    return list;
  }

  function buildModel(events) {
    const plies = new Map(), agents = new Map(), games = [];
    const plyOf = p => {
      const key = (p.gameId || "") + "#" + p.ply;
      if (!plies.has(key)) plies.set(key, { key, gameId: p.gameId || "", ply: p.ply, side: null, result: null, messages: [], abandoned: [], retired: [], promoted: [] });
      const x = plies.get(key);
      if (p.side && !x.side) x.side = p.side;
      return x;
    };
    for (const e of events) {
      const p = e.rawPayload || {};
      if (e.eventType === "council_message") {
        plyOf(p).messages.push(p);
        if (p.agentId) agents.set(p.agentId, { agentId: p.agentId, personaName: p.personaName || "" });
      } else if (e.eventType === "council_ply") { const x = plyOf(p); x.result = x.result || p; x.side = p.side; } // the runner resumes from the first
      // A retire event's side is the captured agent's, not the mover's.
      else if (e.eventType === "council_retire") plyOf(Object.assign({}, p, { side: null })).retired.push(p);
      else if (e.eventType === "council_promote") plyOf(p).promoted.push(p);
      else if (e.eventType === "game_start" || e.eventType === "game_end") games.push(Object.assign({ type: e.eventType }, p));
    }
    const list = [...plies.values()].sort((a, b) => a.gameId === b.gameId ? a.ply - b.ply : a.gameId < b.gameId ? -1 : 1);
    for (const x of list) {
      // Only the attempt that produced the ply counts; other messages come from an interrupted attempt.
      // A ply still in progress counts its latest attempt.
      if (x.result || x.messages.length) {
        const attempt = x.result ? x.result.attemptId : x.messages[x.messages.length - 1].attemptId;
        const own = m => m.attemptId === attempt;
        x.abandoned = x.messages.filter(m => !own(m));
        x.messages = x.messages.filter(own);
        x.retired = x.retired.filter(own);
        x.promoted = x.promoted.filter(own);
      }
      const order = (a, b) => (a.order ?? 0) - (b.order ?? 0) || roundRank(a.round) - roundRank(b.round);
      x.messages.sort(order);
      x.abandoned.sort((a, b) => String(a.attemptId).localeCompare(String(b.attemptId)) || order(a, b));
    }
    return { plies: list, agents: [...agents.values()].sort((a, b) => a.agentId < b.agentId ? -1 : 1), games };
  }

  function plyTags(ply) {
    const r = ply.result || {}, flags = r.flags || {}, tags = [];
    for (const k of ["king_overruled_better", "followed_blunder", "objection_was_right"]) if (flags[k]) tags.push(k);
    if (r.objection) tags.push("objection");
    if (r.fallback || r.source === "fallback") tags.push("fallback");
    if (ply.retired.length) tags.push("capture");
    if (ply.promoted.length) tags.push("promotion");
    if (ply.abandoned.length) tags.push("abandoned");
    return tags;
  }

  // Rows for the verdict bar. Values are centipawns from the mover's view; mates are large values.
  function verdictRows(r) {
    const v = r.verdict;
    if (!v) return [];
    const at = uci => v.values?.[uci];
    const row = (name, uci, x, chosen) => ({ name: name + " " + uci, cp: x?.value ?? null, mate: x?.mate ?? null, chosen: !!chosen });
    return [v.best && row("Engine best", v.best.uci, v.best), v.chosen && row("Played", v.chosen.uci, v.chosen, true),
      r.order && r.order.uci !== r.move?.uci && row("King's order", r.order.uci, at(r.order.uci)),
      r.objection && row("Objector's alternative", r.objection.alternative, at(r.objection.alternative)),
      ...(r.proposals || []).map(p => row(p.agentId, p.uci, at(p.uci)))].filter(Boolean);
  }

  function searchText(m, withInternal) {
    const d = m.parsed || {};
    return [m.agentId, m.personaName, pieceName(m.piece), m.square, m.title, d.public, d.move, d.recommend, d.decision,
      m.rawReasoning, withInternal ? d.internal : null].filter(v => v != null).map(String).join("\n").toLowerCase();
  }

  function filterMessages(ply, { query = "", agent = "", internal = false, abandoned = false } = {}) {
    const q = query.trim().toLowerCase();
    return (abandoned ? ply.messages.concat(ply.abandoned) : ply.messages).filter(m => (!agent || m.agentId === agent) && (!q || searchText(m, internal).includes(q)));
  }

  function boardFromFen(fen) {
    const rows = String(fen || "").split(" ")[0].split("/");
    if (rows.length !== 8) return null;
    const cells = [];
    for (const row of rows) for (const c of row) {
      if (/[1-8]/.test(c)) for (let i = 0; i < Number(c); i++) cells.push("");
      else cells.push(c);
    }
    return cells.length === 64 ? cells : null;
  }

  // What the runner is most likely doing after these messages of an unfinished ply.
  function nextStep(messages) {
    const last = messages[messages.length - 1];
    if (!last) return "Round A - proposals";
    if (last.round === "A") return "Round A or B - proposals and officers";
    if (last.round === "B") return "Round B or C - officers, then the King";
    if (last.round === "C") return "Round D - acknowledgement, or the engine verdict";
    if (last.round === "D" && last.parsed?.decision === "OBJECT") return ROUND_NAMES.final;
    return "Engine verdict";
  }
  const isOver = events => {
    for (let i = events.length - 1; i >= 0; i--) if (events[i].eventType === "game_end" || events[i].eventType === "game_start") return events[i].eventType === "game_end";
    return false;
  };

  const RESTART = "This server has no council start/status API (404). Restart the server on the latest code, then try again.";
  const LIMIT = 5000, EVENT_MS = 2000, STATUS_MS = 5000;

  // JSON calls with the session token; a restarted server issues a new token, so a 401 is retried once.
  function createApi(fetchFn) {
    let token = null;
    return async function call(url, init = {}, retried) {
      if (!token) {
        const session = await fetchFn("/api/session");
        if (!session.ok) throw new Error("HTTP " + session.status + " for /api/session");
        token = (await session.json()).token;
      }
      const r = await fetchFn(url, Object.assign({}, init, { headers: Object.assign({}, init.headers, { "x-arena-token": token }) }));
      if (r.status === 401 && !retried) { token = null; return call(url, init, true); }
      let body = null;
      try { body = await r.json(); } catch (e) { /* not JSON */ }
      if (!r.ok) throw Object.assign(new Error(body?.error?.message || "HTTP " + r.status), { status: r.status });
      return body;
    };
  }

  async function startGame(api, config) {
    try { return await api("/api/council/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(config) }); }
    catch (e) { throw e.status === 404 ? new Error(RESTART) : e; }
  }

  // Reads a run's events; when live, keeps polling them and the run status until the game or the runner ends.
  // from/prior (optional): continue after an earlier watch of the same run, so resumed games are not replayed.
  function watch({ api, runId, live, onEvents, onStatus, onError, onDone, later = (fn, ms) => setTimeout(fn, ms), from = 0, prior = [] }) {
    let after = from, cancelled = false, stopped = false;
    const seen = [...prior], id = encodeURIComponent(runId);
    async function poll() {
      if (cancelled) return;
      const last = stopped; // the runner had already stopped before this read, so it is the final one
      try {
        const fresh = [];
        for (;;) {
          const page = await api("/api/runs/" + id + "/events?after=" + after + "&limit=" + LIMIT);
          if (cancelled) return;
          for (const e of page) fresh.push(e);
          if (page.length) after = page[page.length - 1]._seq;
          if (page.length < LIMIT) break;
        }
        for (const e of fresh) seen.push(e);
        onEvents(fresh, seen);
        if (!live || last || isOver(seen)) return void onDone?.();
      } catch (e) {
        if (cancelled) return;
        onError(e);
        if (!live) return;
      }
      later(poll, EVENT_MS);
    }
    async function status() {
      if (cancelled) return;
      try {
        const s = await api("/api/council/status/" + id);
        if (cancelled) return;
        onStatus(s);
        if (s.state !== "running") { stopped = true; return; }
      } catch (e) {
        if (cancelled) return;
        // 404 with another message is a run this server did not start.
        if (e.status === 404) return void onStatus({ note: /route|^HTTP 404$/i.test(e.message) ? RESTART : "No run status: " + e.message });
        onStatus({ note: "Run status unavailable: " + e.message });
      }
      later(status, STATUS_MS);
    }
    const first = poll();
    if (live) status();
    return { first, stop() { cancelled = true; } };
  }

  root.CouncilModel = { nextStep, isOver, createApi, startGame, watch, verdictRows, ROUNDS, ROUND_NAMES, pieceName, parseEvents, buildModel, plyTags, searchText, filterMessages, boardFromFen };
})(typeof window === "undefined" ? globalThis : window);

// DOM rendering shared by docs/council.html and the match section of index.html.
// All text goes through createTextNode/textContent; model output is never parsed as HTML.
(function (root) {
  const C = root.CouncilModel;
  const TAGS = { king_overruled_better: "King overruled better", followed_blunder: "Followed blunder", objection_was_right: "Objection was right", objection: "Objection", fallback: "Fallback", capture: "Capture", promotion: "Promotion", abandoned: "Abandoned attempt" };
  const isBlack = side => side === "b" || side === "black";
  const isParseError = status => status === "malformed" || status === "illegal_move";
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) n.setAttribute(k, v === true ? "" : v);
    for (const kid of kids) if (kid != null && kid !== false) n.append(kid);
    return n;
  }
  function marked(text, query) {
    const s = String(text), q = String(query || "").trim().toLowerCase(), f = document.createDocumentFragment();
    const low = s.toLowerCase();
    if (!q || low.length !== s.length) { f.append(s); return f; }
    let from = 0;
    for (let i; (i = low.indexOf(q, from)) >= 0; from = i + q.length) f.append(s.slice(from, i), el("mark", null, s.slice(i, i + q.length)));
    f.append(s.slice(from));
    return f;
  }

  /** openFolds keeps the folds the reader opened, so live redraws do not close them. */
  function createRenderer(openFolds) {
    // "repaired" is a near-JSON reply fixed and accepted (the original stays in rawReply); only these two are errors.
    function parseBadge(status) {
      if (!status || status === "ok") return null;
      if (/repaired/.test(status)) return el("span", { class: "tag repaired", title: "Parse: " + status }, "repaired");
      return el("span", { class: isParseError(status) ? "tag warn" : "tag" }, "Parse: " + status);
    }

    function fold(label, text, open, key) {
      const k = key != null ? key + "|" + label : null;
      return el("details", { open: open || openFolds.has(k), "data-k": k }, el("summary", null, label), el("pre", { tabindex: "0" }, text));
    }

    // s: {query, internal, compact}. compact leaves out call metadata, prompts and raw replies.
    function bubble(m, s) {
      const d = m.parsed || {}, query = String(s.query || "").trim().toLowerCase();
      const key = [m.gameId, m.attemptId, m.ply, m.order, m.agentId].join("/");
      const fold_ = (label, text, open) => fold(label, text, open || !!s.openAll, key);
      const box = el("article", { class: "msg" + (isBlack(m.side) ? " black" : ""), "data-agent": m.agentId });
      box.append(el("div", null, el("span", { class: "who" }, marked(m.personaName || m.agentId, s.query)), " ",
        el("span", { class: "meta" }, [C.pieceName(m.piece), m.square, m.title && m.title + " (rank " + m.rank + ")", !s.compact && m.agentId].filter(Boolean).join(" · "))));
      if (!s.compact) {
        const to = [].concat(m.recipients || []).join(", ");
        box.append(el("div", { class: "meta" }, ["to " + (to || "?"), m.modelReported, m.requestedModel && "requested " + m.requestedModel, m.latencyMs != null ? m.latencyMs + " ms" : null,
          m.tokens && Object.entries(m.tokens).map(([k, v]) => k + " " + v).join(", "), m.finishReason, m.callId && "call " + m.callId].filter(Boolean).join(" · ")));
      }
      if (d.public != null) box.append(el("div", { class: "text" }, marked(d.public, s.query)));
      for (const [k, label] of [["move", "Move"], ["recommend", "Recommends"], ["decision", "Decision"], ["action", "Action"]])
        if (d[k] != null) box.append(el("span", { class: "tag" + (d[k] === "OBJECT" ? " warn" : "") }, label + ": " + d[k]));
      const badge = parseBadge(m.parseStatus);
      if (badge) box.append(badge);
      if (m.parseProblem) box.append(el("div", { class: "meta" }, "Parse problem: " + m.parseProblem));
      const f = m.firstAttempt;
      if (f) box.append(el("div", { class: "meta" }, "First reply rejected (" + f.parseStatus + "): " + f.parseProblem));
      if (f?.rawReasoning) box.append(fold_("Provider reasoning for the rejected reply", f.rawReasoning));
      if (s.internal && d.internal != null) box.append(el("div", { class: "private" }, el("b", null, "private note (self-report)"), marked(d.internal, s.query)));
      if (m.rawReasoning) box.append(fold_("Provider reasoning", m.rawReasoning, !!query && String(m.rawReasoning).toLowerCase().includes(query)));
      else box.append(el("div", { class: "meta" }, m.reasoningReturned ? "Provider reasoning flagged but not logged" : "No provider reasoning returned"));
      // Raw replies and prompts contain private notes, so they follow the same toggle.
      if (s.internal && !s.compact) {
        if (m.firstRawReply) box.append(fold_("Rejected first reply", m.firstRawReply));
        if (m.rawReply != null) box.append(fold_("Raw reply", m.rawReply));
        if (f?.user != null) box.append(fold_("User prompt of the rejected reply", f.user));
        if (m.system != null) box.append(fold_("System prompt as sent", m.system));
        if (m.user != null) box.append(fold_("User prompt as sent", m.user));
      }
      return box;
    }

    // Messages under a heading per round.
    function thread(messages, s) {
      const out = document.createDocumentFragment();
      let round = null;
      for (const m of messages) {
        if (m.round !== round) { round = m.round; out.append(el("h3", null, m.human ? "Human player's move" : (s.roundNames || C.ROUND_NAMES)[round] || "Round " + round)); }
        out.append(bubble(m, s));
      }
      return out;
    }

    return { fold, bubble, thread };
  }

  root.CouncilView = { TAGS, isBlack, isParseError, el, marked, createRenderer };
})(typeof window === "undefined" ? globalThis : window);

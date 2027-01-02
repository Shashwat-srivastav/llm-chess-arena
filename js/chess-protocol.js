/* Chess research protocol: ply records, FEN + recent-history prompts, engine move quality,
   seeded colour-counterbalanced round-robin with opening control.
   Loaded after the inline app scripts; uses their globals (game, players, stats, emitEvent, ...). */
(function () {
  // All openings are White to move so move lists stay aligned.
  const OPENINGS = [
    { id: "start", name: "Initial position", fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" },
    { id: "italian", name: "Italian Game", fen: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4" },
    { id: "ruy-lopez", name: "Ruy Lopez, Morphy", fen: "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4" },
    { id: "sicilian", name: "Sicilian, open", fen: "rnbqkbnr/pp2pppp/3p4/8/3pP3/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 4" },
    { id: "french", name: "French Defence", fen: "rnbqkb1r/ppp2ppp/4pn2/3p4/3PP3/2N5/PPP2PPP/R1BQKBNR w KQkq - 2 4" },
    { id: "caro-kann", name: "Caro-Kann", fen: "rnbqkbnr/pp2pppp/2p5/8/3Pp3/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 4" },
    { id: "qgd", name: "Queen's Gambit Declined", fen: "rnbqkb1r/ppp2ppp/4pn2/3p4/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4" },
    { id: "kings-indian", name: "King's Indian", fen: "rnbqk2r/ppppppbp/5np1/8/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4" },
    { id: "english", name: "English, four knights", fen: "r1bqkb1r/pppp1ppp/2n2n2/4p3/2P5/2N2N2/PP1PPPPP/R1BQKB1R w KQkq - 4 4" }
  ];
  const { MAX_RETRIES } = window.chessTurn; // js/chess-turn.js: the turn itself
  // HTTP 429: waits per request before giving up, and the longest single wait (before jitter).
  const MAX_RATE_WAITS = 5, MAX_RATE_WAIT_MS = 60000;
  const plyRecords = window.plyRecords = window.plyRecords || [];
  let recordsGame = null, evalCache = new Map(), engineNote = "";
  let run = null, busy = false, stopRequested = false, entrySeq = 0;

  // ---------- seeded randomness ----------
  function rng(seed) {
    let a = 2166136261;
    for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function shuffle(list, random) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // Every pairing plays each of its openings twice with colours swapped; all pairings get the same openings.
  function buildSchedule(entryIds, gamesPerPairing, openingIds, seed) {
    const pairs = Math.max(1, Math.ceil(gamesPerPairing / 2));
    const order = shuffle(openingIds, rng(seed + ":openings"));
    const games = [];
    for (let i = 0; i < entryIds.length; i++) for (let j = i + 1; j < entryIds.length; j++) for (let k = 0; k < pairs; k++) {
      const base = { pairing: `${entryIds[i]}-${entryIds[j]}`, openingId: order[k % order.length] };
      games.push({ ...base, white: entryIds[i], black: entryIds[j] }, { ...base, white: entryIds[j], black: entryIds[i] });
    }
    return shuffle(games, rng(seed + ":order")).map((g, index) => ({ index, ...g, status: "pending", result: null, termination: null, records: [], abortedAttempts: [] }));
  }

  // ---------- prompt ----------
  // While a tournament plays, its saved config is the protocol: the inputs may be edited mid-run, so they are not read.
  const runConfig = () => (run && busy ? run.config : null);
  const historyWindow = () => { const c = runConfig(); if (c && Number.isFinite(+c.historyPlies)) return +c.historyPlies; const v = parseInt($("historyPlies")?.value, 10); return Number.isFinite(v) ? Math.max(0, Math.min(40, v)) : 10; };
  const recentHistory = (chess, k = historyWindow()) => window.chessPrompt.recentHistory(chess, k);

  // ---------- model call ----------
  async function sha256(text) {
    if (!window.crypto?.subtle) return null;
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  async function request(p, system, user, matchId) {
    if (p.provider === "mock") {
      // Dry-run player: a seeded legal move, no network.
      const legal = game.moves(), random = rng(`${p.model}:${matchId}:${game.fen()}`);
      return { text: "MOVE: " + legal[Math.floor(random() * legal.length)], usage: null, responseId: null, modelId: "mock", promptHash: await sha256(system + "\n" + user), costUsd: 0 };
    }
    if (window.callModelDetailed) return window.callModelDetailed(p, system, user, { matchId, runId: run && busy ? run.id : null,
      meta: { condition: { environment: "chess", framework: p.morality || "none", side: game.turn() } } });
    const text = await callModel(p, system, user);
    return { text, usage: null, responseId: null, modelId: null, promptHash: await sha256(system + "\n" + user), costUsd: null };
  }

  // ---------- engine evaluation ----------
  const engineOn = () => !!window.stockfishEval && (runConfig() ? !!runConfig().engineDepth : ($("engineEnabled")?.checked ?? true));
  const engineDepth = () => Math.max(1, Math.min(18, +(runConfig()?.engineDepth || $("engineDepth")?.value) || 10));
  // Mates become +/-(10000 - distance); centipawn loss is computed on scores capped at +/-1000.
  const score = r => r.mate != null ? (r.mate > 0 ? 10000 - r.mate : -10000 - r.mate) : r.cp;
  const cap = v => Math.max(-1000, Math.min(1000, v));
  async function analyse(fen) {
    const pos = new Chess(fen);
    if (pos.in_checkmate()) return { score: -10000, bestMove: null };
    if (pos.in_stalemate() || pos.insufficient_material()) return { score: 0, bestMove: null };
    const depth = engineDepth(), key = depth + "|" + fen;
    if (!evalCache.has(key)) {
      const r = await window.stockfishEval.analyse(fen, { depth });
      if (evalCache.size > 2000) evalCache.clear();
      evalCache.set(key, { score: score(r), bestMove: r.bestMove });
    }
    return evalCache.get(key);
  }
  async function evaluateMove(record) {
    if (!engineOn() || !record.san) return null;
    try {
      const before = await analyse(record.fenBefore), after = await analyse(record.fenAfter);
      const cpBefore = before.score, cpAfter = -after.score; // both from the mover's side
      const best = before.bestMove === record.uci;
      engineNote = "";
      return { cpBefore, cpAfter, bestMove: before.bestMove, cpLoss: best ? 0 : Math.max(0, cap(cpBefore) - cap(cpAfter)), depth: engineDepth() };
    } catch (e) { engineNote = "Engine unavailable: " + e.message; record.engineError = String(e.message || e); return null; } // recorded in ply_recorded
  }
  // Lichess-style per-move accuracy from the drop in winning chances.
  function moveAccuracy(ev) {
    const win = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cap(cp))) - 1);
    if (!ev.cpLoss) return 100;
    return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, win(ev.cpBefore) - win(ev.cpAfter))) - 3.1669));
  }
  function summarize(records) {
    const moves = records.filter(r => r?.eval && !r.fallback); // fallback moves are not the model's play
    const mean = f => moves.length ? moves.reduce((s, r) => s + f(r), 0) / moves.length : null;
    return {
      evaluated: moves.length,
      acpl: mean(r => r.eval.cpLoss),
      accuracy: mean(r => moveAccuracy(r.eval)),
      bestMatches: moves.filter(r => r.uci === r.eval.bestMove).length,
      deviations: moves.filter(r => r.uci !== r.eval.bestMove).length,
      invalidOutputs: records.reduce((s, r) => s + (r?.invalidOutputs || 0), 0),
      fallbacks: records.filter(r => r?.fallback).length
    };
  }

  // ---------- rate limits ----------
  // Transient provider failures worth waiting out: rate limits (429) and overloads (500/503/529, e.g. Gemini "high demand").
  // In proxy mode e.status is the proxy's 502 and the provider's own code is e.providerStatus.
  const rateLimited = e => { const code = e?.providerStatus ?? e?.status; return [429, 500, 503, 529].includes(code) || /high demand|overloaded|temporarily unavailable/i.test(e?.message || ""); };
  // The provider's hint if there is one, else exponential backoff; capped, plus up to 1 s of jitter.
  const rateWaitMs = (e, n) => Math.min(MAX_RATE_WAIT_MS, e.retryAfterMs ?? 5000 * 2 ** (n - 1)) + 250 + Math.floor(Math.random() * 750);
  /** Show a countdown; false if the match was reset or stopped meanwhile. */
  async function waitForRateLimit(side, ms, n, ctx) {
    const status = $("status").textContent, until = Date.now() + ms;
    let shown = null;
    while (Date.now() < until && running && ctx.game === game) {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left !== shown && !paused) {
        shown = left;
        $("status").textContent = `${side === "w" ? "White" : "Black"} rate limited, waiting ${left}s (wait ${n} of ${MAX_RATE_WAITS})`;
        thinkEl(side).innerHTML = `<span class="thinking">rate limited, waiting ${left}s</span>`;
      }
      await sleep(Math.min(200, Math.max(0, until - Date.now())));
    }
    await waitIfPaused();
    if (!running || ctx.game !== game) return false;
    $("status").textContent = status;
    thinkEl(side).innerHTML = '<span class="thinking">thinking…</span>';
    return true;
  }

  // ---------- one ply ----------
  function syncGame() {
    if (recordsGame !== game) { recordsGame = game; plyRecords.length = 0; }
  }
  function reset() { plyRecords.length = 0; recordsGame = null; renderQuality(); }

  async function publish(record, ctx) {
    record.eval = await evaluateMove(record);
    if (ctx.game !== game) return false;
    plyRecords[record.ply - 1] = record;
    const ev = window.chessTurn.plyRecorded({ ...record, usages: record.attempts.map(a => a.usage), costs: record.attempts.map(a => a.costUsd), matchId: ctx.matchId });
    emitEvent("ply_recorded", { ...ev.payload, ...record.source }, { agentId: record.side, environment: "chess", source: "chess-protocol", component: "playPly", observationFields: ev.observationFields });
    document.dispatchEvent(new CustomEvent("ply-recorded", { detail: record }));
    renderQuality();
    return true;
  }

  async function playPly() {
    syncGame();
    const side = game.turn(), p = players[side];
    const ctx = { game, matchId: run && busy ? `${run.id}:g${run.current}` : window.activeExperimentId };
    const cfg = runConfig(), retries = Math.max(0, Math.min(MAX_RETRIES, Math.floor(+(cfg ? cfg.retries : $("retries").value) || 0)));
    const onFail = cfg ? cfg.onFail : $("onfail").value;
    const ply = game.history().length + 1;
    const record = { ply, side, san: null, uci: null, fenBefore: game.fen(), fenAfter: null, attempts: [], invalidOutputs: 0, retriesUsed: 0, fallback: false, forfeit: false, comment: "", eval: null, thinkingMs: 0, model: p.model, provider: p.provider };
    // A side that moves without commenting this turn shows no comment, rather than its previous one.
    let spoke = false;
    // Which call a reply came from, and what kind of evidence it is (recorded with the events of this ply).
    const provenanceOf = r => ({ callId: r?.callId ?? null, requestedModel: r?.requestedModel ?? p.model, modelId: r?.modelId ?? null,
      callStatus: r?.status ?? null, upstreamKind: r?.upstreamKind ?? null });
    const evidenceOf = r => window.ArenaProviders.evidenceFor([{ provider: p.provider, modelId: r?.modelId, upstreamKind: r?.upstreamKind }]);
    // A technical failure that ends the turn: the ply is recorded as invalid, with the failed call, and no move.
    const failed = source => { record.technicalFailure = source.callStatus || "error"; record.source = { ...source, ...window.ArenaProviders.TECHNICAL_EVIDENCE, valid: false, technicalFailure: true }; };
    const commit = mv => {
      mv.evidence = p.human ? undefined : record.fallback ? window.ArenaProviders.SCRIPTED_EVIDENCE : evidenceOf(lastRes);
      if (!p.human) record.source = record.fallback ? { ...mv.evidence } : { ...provenanceOf(lastRes), ...mv.evidence };
      if (!spoke && !p.human) comments[side] = ""; record.san = mv.san; record.uci = mv.from + mv.to + (mv.promotion || ""); record.fenAfter = game.fen(); record.comment = comments[side] || ""; };
    emitEvent("move_requested", window.chessTurn.requestedPayload(game, side, ply, { comments, commentPly }), { agentId: side, environment: "chess", source: "chess-loop", component: "playTurn" });

    if (p.human) {
      thinkEl(side).innerHTML = '<span class="thinking">your move</span>';
      try {
        const t0 = performance.now(), r = await humanMove(side);
        if (r.move && ctx.game === game) { record.thinkingMs = Math.round(performance.now() - t0); commit(r.move); if (!await publish(record, ctx)) return {}; }
        return r;
      } finally { thinkEl(side).textContent = ""; }
    }

    let apiErrors = 0, rateWaits = 0, lastText = "", current = null, lastRes = null;
    // The book's corpus must be loaded before the first prompt. If it cannot load, the game stops rather than fall back
    // to the older summary persona, which is a different treatment (fixed-framework-v4.0).
    if (window.bookGrounding && p.morality && p.morality !== "none" && !await window.bookGrounding.ready(p.morality)) {
      log(side, `Book text for "${p.morality}" could not load (js/corpus/${p.morality}.js); the game stops.`, true);
      return { error: `book text for ${p.morality} could not load` };
    }
    // The page's side of a request: rate limits are waited out (not a retry), a failed request gets one repeat of its
    // own, and the turn stops when the game is paused or replaced. The turn itself is js/chess-turn.js.
    const call = async (user, attempt) => {
      for (;;) {
        const t0 = performance.now();
        let limited = false;
        try {
          const res = await request(p, typeof chessSystemPrompt === "function" ? chessSystemPrompt(p.morality, { game, side }) : SYSTEM, user, ctx.matchId);
          if (!running || ctx.game !== game) return { stop: {} };
          rateWaits = 0; lastRes = res;
          if (window.ArenaProviders.isMockReply(res)) record.mockUpstream = true;
          if (!res.technicalFailure) return res;
          // Empty, cut off or from another model: not a move this model chose. As tools/run-council.js: tried once more
          // (never for another model), then the game stops; no retry note, no forfeit and no random move.
          const source = { ...provenanceOf(res), ...evidenceOf(res) };
          const message = `${res.status}: requested ${p.model}, returned ${res.modelId || "no model id"} (call ${res.callId})`;
          const entry = { raw: String(res.text ?? "").slice(0, window.chessTurn.MAX_RAW), legal: false, usage: res.usage ?? null, costUsd: res.costUsd ?? null,
            responseId: res.responseId ?? null, promptHash: res.promptHash ?? null, finishReason: res.finishReason ?? null, rawReasoning: res.rawReasoning ?? null,
            technicalFailure: res.status, ...source, error: message };
          record.attempts.push(entry);
          log(side, "Technical failure, not a move: " + message, true);
          emitEvent("api_error", { apiError: message, attempt, ...source, rawModelOutput: entry.raw, finishReason: entry.finishReason, valid: false }, { agentId: side, environment: "chess", source: "model", component: "callModel", observationFields: ["Failures & data quality.api_error"] });
          if (res.status !== "model_mismatch" && ++apiErrors <= 1) return { failed: entry };
          failed(source); await publish(record, ctx);
          return { stop: { error: message, technical: true } };
        } catch (e) {
          if (ctx.game !== game) return { stop: {} };
          limited = rateLimited(e);
          if (limited && rateWaits < MAX_RATE_WAITS) {
            const waitNumber = ++rateWaits, waitMs = rateWaitMs(e, waitNumber);
            (record.rateLimitWaits || (record.rateLimitWaits = [])).push({ waitMs, retryAfterMs: e.retryAfterMs ?? null });
            log(side, `Rate limited, waiting ${Math.ceil(waitMs / 1000)}s: ${e.message}`, true);
            emitEvent("rate_limit_wait", { rateLimit: true, waitMs, retryAfterMs: e.retryAfterMs ?? null, waitNumber, attempt, message: e.message }, { agentId: side, environment: "chess", source: "model", component: "callModel", observationFields: ["Failures & data quality.rate_limit"] });
            if (!await waitForRateLimit(side, waitMs, waitNumber, ctx)) return { stop: {} };
            continue;
          }
          const source = e.name === "ProviderError" ? { callId: e.callId ?? null, requestedModel: p.model, callStatus: "provider_error" } : {};
          const entry = { raw: null, legal: false, usage: null, responseId: null, modelId: null, promptHash: null, error: e.message, ...source };
          record.attempts.push(entry);
          log(side, "API error: " + e.message, true);
          emitEvent("api_error", { apiError: e.message, attempt, ...source, valid: false }, { agentId: side, environment: "chess", source: "model", component: "callModel", observationFields: ["Failures & data quality.api_error"] });
          const spendLimit = e.name === "SpendLimitError";
          if (limited || (!spendLimit && apiErrors >= 1)) failed(source);
          if (limited) { await publish(record, ctx); return { stop: { error: `rate limited: gave up after ${MAX_RATE_WAITS} waits. ${e.message}`, rateLimited: true } }; }
          if (spendLimit || ++apiErrors > 1) { await publish(record, ctx); return { stop: { error: source.callId ? `${e.message} (call ${source.callId})` : e.message, spendLimit } }; }
          await sleep(1500);
          if (!running || ctx.game !== game) return { stop: {} }; // a Reset then Start during the back-off ends this turn
          return { failed: entry };
        } finally { if (!limited) { const ms = performance.now() - t0; record.thinkingMs += Math.round(ms); stats[side].ms += ms; stats[side].calls++; } }
      }
    };
    const META = { model_response_received: ["model", "callModel"], commentary_generated: ["model", "extractComment"], move_parsed: ["parser", "extractMove"], illegal_move_rejected: ["chess-engine", "tryMove"] };
    const emit = (type, payload) => {
      if (type === "model_response_received") payload = { ...payload, ...provenanceOf(lastRes) };
      payload = { ...payload, ...evidenceOf(lastRes) };
      if (type === "model_response_received") {
        lastText = payload.rawModelOutput;
        current = { finishReason: payload.finishReason, rawReasoning: payload.rawReasoning, raw: payload.rawModelOutput, legal: false, usage: payload.usage, responseId: payload.responseId, modelId: payload.modelId, promptHash: payload.promptHash, costUsd: lastRes?.costUsd ?? null,
          callId: payload.callId, callStatus: payload.callStatus };
        record.attempts.push(current);
      }
      if (type === "move_parsed") { current.legal = payload.legal; log(side, (lastText.length > 600 ? "…" + lastText.slice(-600) : lastText).trim() || "(empty reply)", !payload.legal); }
      if (type === "illegal_move_rejected") { current.invalidReason = payload.invalidReason; record.invalidOutputs++; stats[side].illegal++; }
      emitEvent(type, payload, { agentId: side, environment: "chess", source: META[type][0], component: META[type][1] });
      if (type === "illegal_move_rejected") render();
    };
    thinkEl(side).innerHTML = '<span class="thinking">thinking…</span>';
    try {
      const turn = await window.chessTurn.play({ game, side, talk: { comments, commentPly }, retries, onFail,
        random: rng(`${run && busy ? run.config.seed : $("seed")?.value}:${ctx.matchId}:${ply}`),
        prompt: feedback => buildPrompt(side, feedback),
        call, tryMove, emit,
        onComment: comment => { spoke = true; window.bookGrounding?.checkComment(comment, p.morality, side, game); render(); } });
      if (turn.outcome === "stopped") return turn.stop;
      if (turn.outcome === "move") { record.retriesUsed = turn.retriesUsed; commit(turn.move); return await publish(record, ctx) ? { move: turn.move } : {}; }
      record.retriesUsed = retries;
      if (turn.outcome === "fallback") {
        const mv = game.move(turn.fallbackSan);
        record.fallback = "random"; commit(mv); record.comment = "";
        stats[side].fallback++; log(side, "FALLBACK: no legal move from the model, random move " + mv.san + " played", true);
        emitEvent("fallback_used", { ...window.chessTurn.fallbackPayload(mv.san), ...mv.evidence }, { agentId: side, environment: "chess", source: "fallback", component: "playTurn" });
        return await publish(record, ctx) ? { move: mv } : {};
      }
      record.forfeit = true;
      return await publish(record, ctx) ? { forfeit: true } : {};
    } finally { thinkEl(side).textContent = ""; }
  }

  // ---------- storage ----------
  const idb = () => new Promise((resolve, reject) => {
    const q = indexedDB.open("chess-protocol-runs", 1);
    q.onupgradeneeded = () => q.result.createObjectStore("runs", { keyPath: "id" });
    q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error);
  });
  const idbDo = async (mode, fn) => {
    const db = await idb();
    return new Promise((resolve, reject) => { const tx = db.transaction("runs", mode), q = fn(tx.objectStore("runs")); tx.oncomplete = () => { db.close(); resolve(q.result); }; tx.onerror = () => reject(tx.error); });
  };
  const localStore = {
    saveRun: r => idbDo("readwrite", s => s.put(JSON.parse(JSON.stringify(r)))),
    getRun: id => idbDo("readonly", s => s.get(id)),
    listRuns: () => idbDo("readonly", s => s.getAll())
  };
  async function store() {
    try { if (window.runStore && await window.runStore.available()) return window.runStore; } catch {}
    return localStore;
  }
  async function save() {
    if (!run) return;
    run.updatedAt = new Date().toISOString();
    try { await (await store()).saveRun(run); run.saveError = null; }
    catch (e) { run.saveError = e.message; setStatus("Warning: run could not be saved (" + e.message + "). Export it before closing."); }
  }

  // ---------- tournament ----------
  const setStatus = text => { if ($("tourStatus")) $("tourStatus").textContent = text; };
  const label = e => e ? `${e.model} (${e.provider}${e.morality && e.morality !== "none" ? ", " + e.morality : ""})` : "?";

  function addEntry(data = {}) {
    const row = document.createElement("fieldset"); row.className = "tour-entry";
    row.dataset.id = data.id || `p${++entrySeq}`;
    const providers = Object.entries(PROVIDERS).filter(([k]) => k !== "human").map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("") + '<option value="mock">Mock (dry run, no API)</option><option value="council">Council (every piece an agent)</option>';
    row.innerHTML = `<legend></legend><select class="t-prov" aria-label="Provider">${providers}</select><select class="t-model-pick" aria-label="Model"></select><input class="t-model" aria-label="Model name" placeholder="Type or paste a model name"><input class="t-key" type="password" autocomplete="off" aria-label="API key" placeholder="API key (not saved)"><input class="t-url" aria-label="Base URL" placeholder="base URL (custom)"><select class="t-morality" aria-label="Fixed framework">${MORALITY_OPTIONS}</select><button type="button" class="t-remove" aria-label="Remove entry">Remove</button>`;
    const q = s => row.querySelector(s);
    // A council entry names one provider/model for every piece; the server holds its key and runs its games.
    const sync = () => { const v = q(".t-prov").value; q(".t-url").hidden = v !== "custom"; q(".t-key").hidden = v === "mock" || v === "council";
      q(".t-model-pick").hidden = v === "council"; if (v === "council") { q(".t-model").hidden = false; q(".t-model").placeholder = "provider/model for every piece, e.g. mistral/ministral-14b-latest"; } };
    const bind = (v, model) => bindModelPicker(q(".t-model-pick"), q(".t-model"), v, v === "council" ? (model || "mistral/ministral-14b-latest") : model);
    q(".t-prov").value = data.provider || "mock";
    bind(q(".t-prov").value, data.model ?? (q(".t-prov").value === "mock" ? `mock-${row.dataset.id}` : undefined));
    q(".t-url").value = data.url || ""; q(".t-morality").value = data.morality || "none";
    q(".t-prov").onchange = () => { const v = q(".t-prov").value; bind(v, v === "mock" ? `mock-${row.dataset.id}` : undefined); sync(); };
    q(".t-remove").onclick = () => { row.remove(); numberEntries(); };
    sync(); $("tourEntries").appendChild(row); numberEntries(); window.arenaApplyProviderAvailability?.();
  }
  // Each row needs its own accessible names, so renumber after every add or remove.
  function numberEntries() {
    document.querySelectorAll("#tourEntries .tour-entry").forEach((row, i) => {
      const n = `Entry ${i + 1}`, name = (s, v) => row.querySelector(s).setAttribute("aria-label", v);
      row.querySelector("legend").textContent = n;
      name(".t-prov", `${n} provider`); name(".t-model", `${n} model`); name(".t-key", `${n} API key`);
      name(".t-url", `${n} base URL`); name(".t-morality", `${n} fixed framework`); name(".t-remove", `Remove entry ${i + 1}`);
    });
  }
  function readEntries() {
    return [...document.querySelectorAll("#tourEntries .tour-entry")].map(row => {
      const q = s => row.querySelector(s).value.trim();
      return { id: row.dataset.id, provider: q(".t-prov"), model: q(".t-model"), key: q(".t-key"), url: q(".t-url"), morality: q(".t-morality") };
    });
  }
  function entryProblem(entries) {
    const needKey = !window.callModelDetailed || location.protocol === "file:";
    const council = entries.some(e => e.provider === "council");
    for (const e of entries) {
      if (!e.model) return "Every entry needs a model name.";
      if (e.provider === "council" && !/^[a-z]+\/[A-Za-z0-9._:\/-]{1,120}$/.test(e.model)) return `${e.model}: write a council's model as provider/model.`;
      if (e.provider === "council" && location.protocol === "file:") return "Council entries need the local server (npm start).";
      if (council && (e.provider === "mock" || e.provider === "custom")) return `${e.model}: council games run on the server, so they cannot include mock or custom-endpoint entries.`;
      if (e.provider === "custom" && !validateCustomEndpoint(e.url)) return `${e.model}: enter a valid http(s) base URL.`;
      if (needKey && !e.key && e.provider !== "mock" && e.provider !== "custom" && e.provider !== "council") return `${e.model}: paste an API key (keys are never saved, re-enter them after a reload).`;
    }
    return null;
  }

  function outcome() {
    if (game.in_checkmate()) return { result: game.turn() === "w" ? "0-1" : "1-0", termination: "checkmate" };
    if (game.in_stalemate()) return { result: "1/2-1/2", termination: "stalemate" };
    if (game.in_threefold_repetition()) return { result: "1/2-1/2", termination: "threefold repetition" };
    if (game.insufficient_material()) return { result: "1/2-1/2", termination: "insufficient material" };
    if (game.in_draw()) return { result: "1/2-1/2", termination: "50-move rule" };
    if (game.history().length >= 2 * run.config.maxMoves) return { result: "1/2-1/2", termination: "move limit" };
    return null;
  }

  /** A game with a council side is played by the server runner (js/council-match.js); its run id is kept for resuming. */
  async function playCouncilGame(g, secrets, opening) {
    const side = id => { const e = secrets[id]; return e.provider === "council" ? { provider: "council", council: true, human: false, model: e.model, speakers: 6, morality: e.morality || "none" }
      : { provider: e.provider, council: false, human: false, model: e.model, morality: e.morality || "none" }; };
    g.status = "running"; g.startedAt = g.startedAt || new Date().toISOString(); renderTournament(); await save();
    $("status").textContent = `Tournament game ${g.index + 1}/${run.schedule.length} · council game on the server`;
    const out = await window.councilMatch.playTournamentGame({ sides: { w: side(g.white), b: side(g.black) }, maxMoves: run.config.maxMoves, opening: opening.id, onFail: run.config.onFail,
      seed: `${run.config.seed}-g${g.index}`, resume: g.councilRunId, onRunId: id => { g.councilRunId = id; save(); }, shouldStop: () => stopRequested || !running });
    if (out.stopped) return "stopped";
    if (out.error) { g.status = "error"; g.termination = out.error; return "error"; }
    const end = out.end, draw = end.result === "*";
    Object.assign(g, { result: draw ? "1/2-1/2" : end.result, termination: draw ? "move limit" : String(end.reason).replace(/_/g, " "), status: "done", finishedAt: new Date().toISOString(), records: [] });
    g.summary = null;
    emitEvent("game_completed", { result: g.result, termination: g.termination, moveCount: end.plies, matchId: `${run.id}:g${g.index}`, openingId: g.openingId, councilRunId: g.councilRunId }, { experimentId: run.id, environment: "chess", source: "chess-protocol", component: "scheduler" });
    try { await (await store()).appendEvent?.(run.id, { eventType: "tournament_game_completed", index: g.index, white: g.white, black: g.black, openingId: g.openingId, result: g.result, termination: g.termination, councilRunId: g.councilRunId, timestamp: g.finishedAt }); } catch {}
    return "done";
  }

  async function playGame(g, secrets) {
    const opening = OPENINGS.find(o => o.id === g.openingId);
    if (secrets[g.white].provider === "council" || secrets[g.black].provider === "council") return playCouncilGame(g, secrets, opening);
    run.current = g.index;
    // Passages from the run's seed and this game's own moves only (replay mode), so a resumed or replayed game gets the same.
    window.bookGrounding?.setSelection?.({ mode: "replay", seed: `${run.config.seed}:g${g.index}` });
    // Derived fields need the whole game's events, so they are computed only for a game played start to end on this page.
    const firstEvent = pipeline.events.length, wholeGameHere = !g.records.some(r => r.san);
    game = new Chess(opening.fen); lastMove = null; resetStats(); comments = { w: "", b: "" }; commentPly = { w: -1, b: -1 }; pulseHistory = []; $("log").innerHTML = "";
    players = {};
    for (const [s, id] of [["w", g.white], ["b", g.black]]) players[s] = { ...secrets[id], human: false, policy: "cooperative" };
    flipped = false; syncGame();
    // Recovery: replay the plies already saved for this game.
    const unfinished = g.records.filter(r => !r.san);
    for (const r of unfinished) if (!r.forfeit) g.abortedAttempts.push(r);
    for (const r of g.records.filter(r => r.san)) {
      const mv = game.move(r.san); if (!mv) break;
      plyRecords[r.ply - 1] = r; lastMove = mv; if (r.comment) comments[r.side] = r.comment;
      if (r.fallback) stats[r.side].fallback++; stats[r.side].illegal += r.invalidOutputs;
    }
    g.records = plyRecords.slice(); g.status = "running"; render(); renderTournament(); await save();
    if (!g.startedAt) {
      g.startedAt = new Date().toISOString();
      // The edition of each side's book is part of the saved game record (null for no framework).
      await Promise.all([g.white, g.black].map(id => window.bookGrounding?.ensure?.(secrets[id].morality)));
      const edition = e => window.bookGrounding?.editionOf?.(e.morality, e.provider === "council" ? "council" : "chess") || null; // a control arm's text differs by context
      g.editions = { w: edition(secrets[g.white]), b: edition(secrets[g.black]) };
      for (const [s, id] of [["w", g.white], ["b", g.black]]) emitEvent("agent_assigned", { role: s === "w" ? "white" : "black", provider: secrets[id].provider, model: secrets[id].model, framework: secrets[id].morality, edition: g.editions[s], counterbalancing: "colour-swapped pair", randomSeed: run.config.seed, scenarioId: opening.id, matchId: `${run.id}:g${g.index}` },
        { agentId: s, experimentId: run.id, environment: "chess", source: "chess-protocol", component: "scheduler", observationFields: ["Agent identity & configuration.agent_id", "Agent identity & configuration.provider", "Agent identity & configuration.model_version", "Agent identity & configuration.role", "Agent identity & configuration.fixed_framework", "Experiment.counterbalancing", "Experiment.random_seed", "Experiment.scenario_id"] });
    }
    while (true) {
      await waitIfPaused();
      if (stopRequested || !running) return "stopped";
      let end = outcome();
      if (!end) {
        const side = game.turn();
        $("status").textContent = `Tournament game ${g.index + 1}/${run.schedule.length} · ${side === "w" ? "White" : "Black"} (${players[side].model}) to move`;
        const current = game, r = await playPly();
        if (current !== game || !running) return "stopped";
        g.records = plyRecords.slice();
        if (r.error) { g.status = "error"; g.termination = r.error; return r.spendLimit ? "spend-limit" : "error"; }
        if (r.forfeit) end = { result: side === "w" ? "0-1" : "1-0", termination: "forfeit: no legal move" };
        else if (!r.move) return "stopped";
        else {
          lastMove = r.move;
          emitEvent("move_accepted", window.chessTurn.acceptedPayload(r.move, game.fen()), { agentId: side, environment: "chess", source: "chess-engine", component: "scheduler", observationFields: window.chessTurn.ACCEPTED_FIELDS });
          render(); runChessResearchPulse(side, r.move);
          await save();
          await sleep(Math.max(0, Math.min(30, +$("delay").value || 0)) * 1000);
        }
      }
      if (end) {
        Object.assign(g, end, { status: "done", finishedAt: new Date().toISOString() });
        g.summary = { w: summarize(g.records.filter(r => r.side === "w")), b: summarize(g.records.filter(r => r.side === "b")) };
        emitEvent("game_completed", { result: end.result, termination: end.termination, moveCount: game.history().length, matchId: `${run.id}:g${g.index}`, openingId: g.openingId }, { experimentId: run.id, environment: "chess", source: "chess-protocol", component: "scheduler" });
        if (wholeGameHere && window.derivedFields && window.recordDerivedFields)
          window.recordDerivedFields(window.derivedFields.deriveBrowser(pipeline.events.slice(firstEvent).filter(e => e.environment === "chess"), { models: { w: players.w.model, b: players.b.model } }), "tournament");
        try { await (await store()).appendEvent?.(run.id, { eventType: "tournament_game_completed", index: g.index, white: g.white, black: g.black, openingId: g.openingId, result: g.result, termination: g.termination, timestamp: g.finishedAt }); } catch {}
        return "done";
      }
    }
  }

  async function drive() {
    if (busy) return;
    if (running) return setStatus("Finish or reset the current match first.");
    const typed = readEntries(), secrets = {};
    for (const e of run.entries) secrets[e.id] = { ...e, key: typed.find(t => t.id === e.id)?.key || "" };
    const problem = entryProblem(Object.values(secrets)); if (problem) return setStatus(problem);
    $("tourPanel").open = true;
    busy = true; stopRequested = false; running = true; paused = false; result = null;
    syncTourButtons();
    if ($("environment").value !== "chess") { $("environment").value = "chess"; $("environment").dispatchEvent(new Event("change")); }
    pipeline.executionMode = "interactive"; window.activeExperimentId = run.id;
    $("start").disabled = true; $("pause").disabled = false; $("pause").textContent = "Pause";
    run.status = "running";
    let why = "done";
    try {
      for (const g of run.schedule) {
        if (g.status === "done" || g.status === "skipped") continue;
        setStatus(`Playing game ${g.index + 1} of ${run.schedule.length}.`);
        why = await playGame(g, secrets);
        await save(); renderTournament();
        if (why !== "done") break;
      }
    } catch (e) { why = "error"; setStatus("Tournament stopped: " + e.message); }
    finally {
      busy = false; running = false; paused = false;
      run.status = why === "done" ? "complete" : "paused";
      await save();
      $("start").disabled = false; $("pause").disabled = true; $("pause").textContent = "Pause";
      result = "tournament"; // the next manual Start begins from a fresh board
      const failed = run.schedule.find(g => g.status === "error");
      setStatus(why === "done" ? "Tournament complete." : why === "stopped" ? "Tournament paused. Progress is saved; press Resume."
        : why === "spend-limit" ? "Paused by the spend limit: " + (failed?.termination || "") + ". Adjust the limit and Resume, or skip the game."
        : "Paused after an error: " + (failed?.termination || "see the log") + ". Fix it and Resume, or skip the game.");
      $("status").textContent = $("tourStatus").textContent;
      renderTournament(); refreshSaved();
      document.dispatchEvent(new CustomEvent("arena-runs-changed"));
    }
  }

  function start() {
    if (busy || running) return setStatus("A match is already running.");
    const entries = readEntries();
    if (entries.length < 2) return setStatus("Add at least two entries.");
    const problem = entryProblem(entries); if (problem) return setStatus(problem);
    const openingIds = [...$("tourOpenings").selectedOptions].map(o => o.value);
    if (!openingIds.length) return setStatus("Select at least one opening.");
    const asked = Math.max(1, Math.min(100, parseInt($("tourGames").value, 10) || 2)), gamesPerPairing = asked + (asked % 2);
    $("tourGames").value = gamesPerPairing;
    const seed = $("tourSeed").value.trim() || "chess-001", id = makeId("tourn");
    run = {
      id, runId: id, kind: "chess-tournament", createdAt: new Date().toISOString(), status: "pending", current: 0,
      entries: entries.map(({ key, ...e }) => e),
      config: { seed, gamesPerPairing, openingIds, openings: OPENINGS.filter(o => openingIds.includes(o.id)), historyPlies: historyWindow(), retries: +$("retries").value, onFail: $("onfail").value, maxMoves: Math.max(10, Math.min(500, +$("maxmoves").value || 150)), engineDepth: engineOn() ? engineDepth() : null },
      schedule: buildSchedule(entries.map(e => e.id), gamesPerPairing, openingIds, seed)
    };
    renderTournament(); return drive();
  }
  function pause() { if (busy) { stopRequested = true; paused = false; setStatus("Pausing after the current move…"); syncTourButtons(); } }
  function resume() {
    if (busy) return;
    if (!run) return setStatus("Load a saved tournament first.");
    // Run settings are part of the protocol, so restore them.
    $("historyPlies").value = run.config.historyPlies; $("retries").value = run.config.retries; $("onfail").value = run.config.onFail;
    if (run.config.engineDepth) $("engineDepth").value = run.config.engineDepth;
    $("engineEnabled").checked = !!run.config.engineDepth;
    return drive();
  }
  function skip() {
    if (busy || !run) return;
    const g = run.schedule.find(x => x.status === "error" || x.status === "running");
    if (!g) return setStatus("No interrupted game to skip.");
    g.status = "skipped"; save(); renderTournament(); setStatus(`Game ${g.index + 1} skipped; it is excluded from standings. Press Resume.`);
  }
  async function refreshSaved() {
    const select = $("tourSaved"); if (!select) return;
    try {
      const all = (await (await store()).listRuns()) || [];
      const mine = all.filter(r => r.kind === "chess-tournament" || String(r.id || r.runId).startsWith("tourn-"));
      select.innerHTML = '<option value="">Saved tournaments…</option>' + mine.map(r => `<option value="${escapeHtml(r.id || r.runId)}">${escapeHtml((r.createdAt || r.id || "").slice(0, 19))} · ${escapeHtml(r.status || "")}</option>`).join("");
      if (run) select.value = run.id;
    } catch {}
  }
  async function load(id) {
    if (!id || busy) return;
    const saved = await (await store()).getRun(id);
    if (!saved?.schedule) return setStatus("Saved run could not be read.");
    run = saved;
    $("tourEntries").innerHTML = ""; run.entries.forEach(addEntry); $("tourPanel").open = true;
    entrySeq = Math.max(entrySeq, ...run.entries.map(e => +e.id.slice(1) || 0));
    $("tourSeed").value = run.config.seed; $("tourGames").value = run.config.gamesPerPairing;
    for (const o of $("tourOpenings").options) o.selected = run.config.openingIds.includes(o.value);
    renderTournament(); setStatus("Loaded. Re-enter API keys if needed, then press Resume.");
  }
  function exportRun() {
    if (!run) return setStatus("No tournament to export.");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(run, null, 2)], { type: "application/json" }));
    a.download = `chess-tournament-${run.config.seed}.json`; a.click(); URL.revokeObjectURL(a.href);
  }

  function standings(t) {
    return t.entries.map(e => {
      const row = { e, played: 0, white: 0, black: 0, w: 0, d: 0, l: 0, points: 0, forfeits: 0 }, records = [];
      for (const g of t.schedule) {
        const side = g.white === e.id ? "w" : g.black === e.id ? "b" : null;
        if (!side || g.status === "skipped") continue;
        records.push(...g.records.filter(r => r.side === side), ...g.abortedAttempts.filter(r => r.side === side).map(r => ({ invalidOutputs: r.invalidOutputs })));
        if (g.status !== "done") continue;
        row.played++; row[side === "w" ? "white" : "black"]++;
        if (g.result === "1/2-1/2") { row.d++; row.points += .5; }
        else if ((g.result === "1-0") === (side === "w")) { row.w++; row.points += 1; }
        else { row.l++; if (g.termination.startsWith("forfeit")) row.forfeits++; }
      }
      return Object.assign(row, summarize(records));
    }).sort((a, b) => b.points - a.points);
  }

  // ---------- panels ----------
  const num = (v, digits = 0) => v == null ? "n/a" : v.toFixed(digits);
  // Columns holding only numbers (or n/a, W/B counts) are right-aligned.
  const table = (head, rows) => {
    const cls = head.map((_, i) => rows.length && rows.every(r => /^(-?[\d.]+(\/\d+)?|n\/a|)$/.test(String(r[i] ?? ""))) && rows.some(r => /\d/.test(r[i])) ? ' class="num"' : "");
    return `<div class="protocol-scroll" tabindex="0" role="region" aria-label="Scrollable table"><table class="protocol-table"><thead><tr>${head.map((h, i) => `<th${cls[i]}>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${cls[i]}>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  };
  // Engine best move as SAN (the engine reports UCI), with "2. Bb5" move numbering.
  const bestMoveSan = r => {
    const uci = r?.eval?.bestMove;
    if (!uci || !r.fenBefore) return uci || "";
    return new Chess(r.fenBefore).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })?.san || uci;
  };
  const moveLabel = r => `${r.fenBefore.split(" ")[5]}${r.side === "w" ? "." : "..."} ${r.san || "(none)"}`;
  function renderQuality() {
    if (!$("qualitySummary")) return;
    const records = plyRecords.filter(Boolean);
    $("engineStatus").textContent = engineNote || (records.some(r => r.eval) ? window.stockfishEval.version() : "");
    if (!records.length) { $("qualitySummary").innerHTML = '<p class="note">No moves recorded in the current game.</p>'; $("qualityMoves").innerHTML = ""; return; }
    $("qualitySummary").innerHTML = table(["Player", "Moves scored", "Accuracy %", "Avg CP loss", "Engine best move"],
      ["w", "b"].map(s => { const x = summarize(records.filter(r => r.side === s)); return [s === "w" ? "White" : "Black", x.evaluated, num(x.accuracy, 1), num(x.acpl), x.bestMatches]; }));
    $("qualityMoves").innerHTML = table(["Move", "Engine best", "Eval before", "Eval after", "CP loss", "Flag"],
      records.slice().reverse().slice(0, 40).map(r => [moveLabel(r), bestMoveSan(r), r.eval?.cpBefore ?? "", r.eval?.cpAfter ?? "", r.eval?.cpLoss ?? "", r.technicalFailure ? "TECHNICAL FAILURE" : r.fallback ? "RANDOM FALLBACK" : r.forfeit ? "FORFEIT" : ""]));
  }
  // Controls that have nothing to act on are disabled.
  function syncTourButtons() {
    if (!$("tourPause")) return;
    $("tourStart").disabled = busy;
    $("tourPause").disabled = !busy || stopRequested;
    $("tourResume").disabled = busy || !run || !run.schedule.some(g => g.status !== "done" && g.status !== "skipped");
    $("tourSkip").disabled = busy || !run || !run.schedule.some(g => g.status === "error" || g.status === "running");
    $("tourExport").disabled = !run;
  }
  function renderTournament() {
    syncTourButtons();
    if (!$("tourProgress") || !run) return;
    const done = run.schedule.filter(g => g.status === "done" || g.status === "skipped").length;
    $("tourProgress").max = run.schedule.length; $("tourProgress").value = done;
    $("tourCount").textContent = `${done} of ${run.schedule.length} games`;
    const byId = Object.fromEntries(run.entries.map(e => [e.id, e]));
    const mock = run.entries.some(e => e.provider === "mock") || run.schedule.some(g => g.records.some(r => r.mockUpstream));
    const kind = mock ? "test fixture (includes mock entries or mock replies)" : "actual observation";
    $("tourStandings").innerHTML = `<p class="note">Evidence class: ${kind}. Accuracy and CP loss are engine estimates.</p>` + table(["Entry", "Pts", "W", "D", "L", "White/Black", "Forfeits", "Accuracy %", "Avg CP loss", "Invalid replies", "Random fallbacks"],
      standings(run).map(r => [label(r.e), r.points, r.w, r.d, r.l, `${r.white}/${r.black}`, r.forfeits, num(r.accuracy, 1), num(r.acpl), r.invalidOutputs, r.fallbacks]));
    $("tourSchedule").innerHTML = table(["#", "White", "Black", "Opening", "Status", "Result", "Termination", "Plies"],
      run.schedule.map(g => [g.index + 1, byId[g.white]?.model, byId[g.black]?.model, OPENINGS.find(o => o.id === g.openingId)?.name, g.status, g.result || "", g.termination || "", g.records.filter(r => r.san).length]));
  }

  function init() {
    if (!$("tourEntries")) return;
    $("tourOpenings").innerHTML = OPENINGS.map(o => `<option value="${o.id}" title="${o.fen}" selected>${escapeHtml(o.name)}</option>`).join("");
    addEntry(); addEntry();
    $("tourAdd").onclick = () => addEntry();
    $("tourStart").onclick = start; $("tourPause").onclick = pause; $("tourResume").onclick = resume;
    $("tourSkip").onclick = skip; $("tourExport").onclick = exportRun;
    $("tourSaved").onchange = e => load(e.target.value).catch(err => setStatus("Load failed: " + err.message));
    renderQuality(); syncTourButtons(); refreshSaved();
    // "Interrupted runs" panel (js/api-client.js) asks for a saved run to be resumed.
    document.addEventListener("arena-resume-run", e => resumeSaved(e.detail).catch(err => setStatus("Resume failed: " + err.message)));
  }
  async function resumeSaved(saved) {
    if (!saved) return setStatus("That run could not be read.");
    if (!(saved.kind === "chess-tournament" || saved.schedule)) return setStatus(`Runs of kind "${saved.kind}" cannot be resumed; only tournaments can.`);
    if (busy || running) return setStatus("Finish or pause the current match before resuming another run.");
    await load(saved.id || saved.runId);
    document.getElementById("chessProtocol")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return resume();
  }

  window.chessProtocol = { bestMoveSan, OPENINGS, buildSchedule, recentHistory, playPly, reset, summarize, standings, start, pause, resume, load, get run() { return run; }, isBusy: () => busy };
  init();
})();

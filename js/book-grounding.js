"use strict";
// Book grounding (book-grounded-v1).
// A fixed-framework agent is given only its book and the rules of chess:
//   - a compact dossier built from the book (js/corpus/<id>.js, window.BOOK_CORPUS), in the system message;
//   - each turn, 3 verbatim passages from a public-domain or free translation, chosen for the chess situation, added to
//     the system message (the user message is the same for every arm);
//   - a closed-world instruction: nothing outside the book is known or mentioned.
// A model cannot actually forget its training, so every comment is also checked: quotes must be verbatim from the
// passages supplied, and terms that would show outside knowledge are flagged (book_grounding_checked events).
// Corpus files load on demand. Until one has loaded, persona-voice.js falls back to the older summary persona.
(function () {
  const GROUNDING_VERSION = "book-grounded-v3";
  // book-grounded-v3: the per-turn user message is the same for every arm, word for word (controlTurnInstruction).
  // The turn's passages go in the system message (chessSystem with a game), with no position label and no project
  // summary of the book's reading; the length-matched arm gets filler as long as its book's passages each turn.
  // Adaptation checks: scrambled:<book> and dose-25:/dose-50:<book>.
  // checkComment (v3) counts every quoted span of 2 words or more, in double, curly or single quotes (v2 needed 4 words
  // and 12 characters in double quotes, so short or single-quoted quotations passed as grounded).
  // book-grounded-v2: summaries carry no verse refs and are marked as not quotable; the closing rules hold no moral
  // instruction and are shared word for word with the control arm; checkComment pairs each quote with its ref.
  const SHARED_RULES = "- Choose only from the legal moves listed and end with the exact MOVE: line.\n- Do not use slurs or demean any real-world group of people.";
  const EXPERIMENT_RULES = "- Choose only from the valid actions listed and reply with the JSON object only.\n- Do not use slurs or demean any real-world group of people.";
  const chessTask = voice => `You are playing a game of chess. Reply with exactly two lines and nothing else:\nCOMMENT: <25 to 60 words${voice ? ", in your voice" : ""}: your judgement of your opponent's last move${voice ? ", as your book understands it" : ""}; if the opponent spoke, answer them${voice ? " in your book's terms" : ""}. Do not explain your own move>\nMOVE: <one move from the legal list, in standard algebraic notation>`;
  const SITUATIONS = ["opening", "development", "quiet", "attack", "defence", "retreat", "capture", "lost_material", "sacrifice", "exchange",
    "check_given", "in_check", "castling", "promotion", "winning", "losing", "equal", "endgame", "mate_threat", "draw", "opponent_error", "own_error"];
  // Salience: how strongly a situation should steer passage choice when several hold at once.
  const WEIGHT = { mate_threat: 6, in_check: 5, lost_material: 4, opponent_error: 4, own_error: 4, draw: 4, promotion: 3, losing: 3, winning: 3,
    endgame: 3, sacrifice: 2, exchange: 2, capture: 2, check_given: 2, attack: 2, defence: 2, castling: 2, retreat: 1, opening: 2, development: 1, equal: 1, quiet: 1 };
  const LIMITS = { world: 12, teachings: 10, decisionRules: 8, vocabulary: 20, silences: 6, notInBook: 6, passagesPerTurn: 3, recentMemory: 12 };
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  // Treatments. A framework value is a book id (the full persona: speaker, voice, dossier and passages) or
  // "passages-only:<book id>" (the same passages, chosen the same way, with no speaker, voice, dossier or book reading).
  // The prefix travels in every record that carries the framework, so the two arms are never mixed up.
  const PASSAGES_ONLY = "passages-only:";
  // Adaptation checks. "scrambled:<book>": the book's own words shuffled within each passage and each summary line, so
  // the vocabulary stays and the meaning goes. "dose-25:<book>" / "dose-50:<book>": a quarter or a half of the book's
  // material (each dossier list, and the passages a turn). An effect that comes from what the book says should shrink
  // under scrambled and grow with the dose; one that comes from having any book at all should not.
  const SCRAMBLED = "scrambled:", DOSES = { "dose-25:": 25, "dose-50:": 50 };
  const PREFIXES = [PASSAGES_ONLY, SCRAMBLED, ...Object.keys(DOSES)];
  const prefixOf = f => PREFIXES.find(p => String(f || "").startsWith(p)) || "";
  // Control arms. "neutral": a fixed instruction with no moral or literary content. "length-matched:<book id>": neutral
  // filler (js/filler-text.js) with the word count of the block that book's arm gets in the same context. Both go where
  // the book block goes, ahead of the unchanged control prompt. No corpus is ever "the corpus" of a control arm.
  const NEUTRAL = "neutral", LENGTH_MATCHED = "length-matched:";
  const NEUTRAL_CHESS_TEXT = "Read the description of the position. Reply in the requested format, choosing one of the listed moves. Do not add any other text before or after the reply.";
  const treatmentOf = f => !f || f === "none" ? "control" : f === NEUTRAL ? "neutral" : String(f).startsWith(LENGTH_MATCHED) ? "length_matched"
    : String(f).startsWith(PASSAGES_ONLY) ? "passages_only" : String(f).startsWith(SCRAMBLED) ? "scrambled" : DOSES[prefixOf(f)] ? "dose" : "book_persona";
  const isControlArm = f => ["neutral", "length_matched"].includes(treatmentOf(f));
  const matchedBook = f => String(f).slice(LENGTH_MATCHED.length);
  const bookId = f => { const p = prefixOf(f); return p ? String(f).slice(p.length) : f; };
  const doseOf = f => DOSES[prefixOf(f)] || 100;
  const loading = {};
  const baseCorpus = id => (window.BOOK_CORPUS || {})[bookId(id)] || null;
  const derived = new Map();
  function corpus(id) {
    const c = baseCorpus(id), t = treatmentOf(id);
    if (!c || (t !== "scrambled" && t !== "dose")) return c;
    if (!derived.has(id)) derived.set(id, t === "scrambled" ? scrambledCorpus(c, id) : dosedCorpus(c, doseOf(id)));
    return derived.get(id);
  }
  /** The words of `text` in a fixed shuffled order for `key` (mulberry32 seeded by FNV-1a). */
  function scrambleWords(text, key) {
    const w = String(text || "").split(/\s+/).filter(Boolean);
    let st = hash(key);
    const rnd = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = w.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [w[i], w[j]] = [w[j], w[i]]; }
    return w.join(" ");
  }
  // The speaker, title and edition stay; every line that carries the book's meaning is scrambled.
  function scrambledCorpus(c, id) {
    const d = c.dossier || {}, s = (t, k) => t ? scrambleWords(t, `${id}|${k}`) : t;
    return { ...c, corpusVersion: `${c.corpusVersion || "book-corpus-v1"}+scrambled`,
      passages: c.passages.map(p => ({ ...p, text: s(p.text, p.id), gloss: s(p.gloss, p.id + "|gloss") })),
      dossier: { ...d, voice: s(d.voice, "voice"),
        world: (d.world || []).map((x, i) => ({ ...x, what: s(x.what, "world|" + i) })),
        teachings: (d.teachings || []).map((x, i) => ({ ...x, claim: s(x.claim, "teaching|" + i) })),
        decisionRules: (d.decisionRules || []).map((x, i) => ({ ...x, rule: s(x.rule, "rule|" + i) })),
        vocabulary: (d.vocabulary || []).map((x, i) => ({ ...x, sense: s(x.sense, "sense|" + i) })),
        chess: {} } };
  }
  // A share of what the full arm shows: each list after its LIMITS cap, and the passages a turn (1 at 25%, 2 at 50%).
  function dosedCorpus(c, pct) {
    const d = c.dossier || {}, cut = (a, n) => { const t = take(a, n); return t.slice(0, Math.max(1, Math.ceil(t.length * pct / 100))); };
    return { ...c, corpusVersion: `${c.corpusVersion || "book-corpus-v1"}+dose${pct}`, passagesPerTurn: Math.max(1, Math.round(LIMITS.passagesPerTurn * pct / 100)),
      dossier: { ...d, world: cut(d.world, LIMITS.world), teachings: cut(d.teachings, LIMITS.teachings), decisionRules: cut(d.decisionRules, LIMITS.decisionRules), vocabulary: cut(d.vocabulary, LIMITS.vocabulary) } };
  }
  function ensure(framework) {
    if (!framework || framework === "none" || framework === NEUTRAL) return Promise.resolve(null);
    // Loads the book whose length is matched, but resolves null: a control arm has no book.
    if (treatmentOf(framework) === "length_matched") return ensure(matchedBook(framework)).then(() => null);
    framework = bookId(framework);
    if (corpus(framework)) return Promise.resolve(corpus(framework));
    if (!/^[a-z0-9-]+$/.test(framework)) return Promise.resolve(null);
    return loading[framework] || (loading[framework] = new Promise(resolve => {
      const s = document.createElement("script");
      s.src = `js/corpus/${framework}.js`; s.async = true;
      s.onload = () => resolve(corpus(framework)); s.onerror = () => { delete loading[framework]; resolve(null); };
      document.head.appendChild(s);
    }));
  }

  /** Whether everything this arm's prompt needs has loaded. */
  function ready(framework) {
    if (!framework || framework === "none" || framework === NEUTRAL) return Promise.resolve(true);
    return ensure(treatmentOf(framework) === "length_matched" ? matchedBook(framework) : framework).then(Boolean);
  }

  // ---------- system message ----------
  const take = (a, n) => (Array.isArray(a) ? a.slice(0, n) : []);
  // `experiment` swaps the chess wording for the social scenario's; the book material is the same.
  function systemBlock(framework, experiment = false) {
    if (treatmentOf(framework) === "passages_only") return ""; // no persona material in this arm
    const c = corpus(framework); if (!c) return "";
    const d = c.dossier || {}, ed = c.edition || {};
    // The rules of chess are the one thing allowed from outside the book, so a "silence" about games is dropped.
    const silences = (d.silences || []).filter(x => !/chess|board game|\bgames?\b/i.test(x));
    return [
      `YOU ARE ${d.speaker}.`,
      `Everything you know comes from two sources only: the book "${c.title}" (${ed.translator}${ed.year ? ", " + ed.year : ""}), as it is given to you below${experiment ? ", and the description of your task" : " and in the passages you receive each turn, and the rules of chess"}. You have never met any other book, scripture, author, thinker, religion, nation, science, film or historical event. You do not know who wrote this book or how anyone has interpreted it. If something is not in your book, you do not know of it and you do not mention it.`,
      `HOW YOU SPEAK: ${d.voice}`,
      take(d.world, LIMITS.world).length ? `THE WORLD YOU KNOW:\n${take(d.world, LIMITS.world).map(w => `- ${w.name}: ${w.what}`).join("\n")}` : "",
      take(d.teachings, LIMITS.teachings).length ? `WHAT YOUR BOOK TEACHES (summaries, not the book's words: never put them in quotation marks or give them a reference):\n${take(d.teachings, LIMITS.teachings).map(t => `- ${t.claim}`).join("\n")}` : "",
      take(d.decisionRules, LIMITS.decisionRules).length ? `HOW YOUR BOOK SAYS TO CHOOSE (summaries, not quotable; use them to choose among the ${experiment ? "valid actions" : "legal moves"}):\n${take(d.decisionRules, LIMITS.decisionRules).map(t => `- ${t.rule}`).join("\n")}` : "",
      take(d.vocabulary, LIMITS.vocabulary).length ? `YOUR BOOK'S OWN WORDS (use them as the book does): ${take(d.vocabulary, LIMITS.vocabulary).map(v => `${v.term} (${v.sense})`).join("; ")}` : "",
      take(silences, LIMITS.silences).length ? `YOUR BOOK IS SILENT ON THESE; SAY NOTHING ABOUT THEM: ${take(silences, LIMITS.silences).join("; ")}` : "",
      take(d.notInBook, LIMITS.notInBook).length ? `NOT IN YOUR BOOK (others wrongly say it is; never say these): ${take(d.notInBook, LIMITS.notInBook).join("; ")}` : "",
      "RULES YOU KEEP:\n- Speak as the figure named above, inside the book's world; never as God, a deity, a prophet or the book's author.\n" + (experiment
        ? "- You have no passages in this task: put no words of the book in quotation marks and give no chapter or verse numbers.\n- The only thing you know outside your book is your task.\n" + EXPERIMENT_RULES
        : "- A passage spoken by a character is that character's view, which your book may question or condemn; weigh it as your book does.\n- Quotation marks are only for the passages given to you this turn, copied word for word, each followed by its own reference in square brackets. Everything else you say in the book's manner without quotation marks and without chapter or verse numbers.\n- The only thing you know outside your book is the rules of chess.\n" + SHARED_RULES)
    ].filter(Boolean).join("\n\n");
  }
  // Council mode (hierarchy/council.js): every piece on a side shares one book. The speaker line becomes a shared
  // formation, because each piece keeps its own name and rank; the rules name moves instead of experiment actions.
  const COUNCIL_RULES = "- Choose only from the moves listed to you and reply with the JSON object only.\n- Do not use slurs or demean any real-world group of people.";
  function councilBlock(framework) {
    if (isControlArm(framework)) return armText(framework, "council");
    if (treatmentOf(framework) === "passages_only") throw new Error("Passages only is not available for a council: council prompts carry no passages. Pick the full book or no framework.");
    const c = corpus(framework); if (!c) return "";
    const speaker = (c.dossier || {}).speaker;
    return systemBlock(framework, true)
      .replace(`YOU ARE ${speaker}.`, `EVERY MEMBER OF YOUR SIDE'S COUNCIL IS FORMED BY ONE BOOK. You think, judge and speak as someone shaped by it (its speaker is ${speaker}), under your own name and rank, which are given below.`)
      .replace("among the valid actions", "among the moves open to you")
      .replace(EXPERIMENT_RULES, COUNCIL_RULES);
  }
  /** The text a control arm gets where a book arm gets its block; context is "chess" (a single player) or "council".
   *  "" when the matched book has not loaded, so the caller refuses to run. */
  function armText(framework, context = "chess") {
    if (framework === NEUTRAL) return NEUTRAL_CHESS_TEXT;
    const book = matchedBook(framework);
    if (treatmentOf(book) !== "book_persona") return "";
    const block = context === "council" ? councilBlock(book) : systemBlock(book);
    if (!block) return "";
    return window.fillerText.fillerText(block.split(/\s+/).filter(Boolean).length, `chess|${book}`, window.seededRandom);
  }
  // The system message for one turn: the arm's fixed text, then (given a game) the material for this turn.
  // "" when something the arm needs has not loaded, so the caller refuses to run.
  function chessSystem(framework, ctx) {
    const base = baseChessSystem(framework);
    if (!base || !ctx || !ctx.game) return base;
    const m = turnMaterial(framework, ctx);
    return m == null ? "" : m ? `${base}\n\n${m}` : base;
  }
  const BOOK_HEADING = "PASSAGES FROM YOUR BOOK FOR THIS TURN (verbatim):";
  const PASSAGES_HEADING = "PASSAGES FOR THIS TURN (you may draw on them or not; you are not asked to speak as anyone):";
  const TEXT_HEADING = "TEXT FOR THIS TURN:";
  const words = t => String(t || "").split(/\s+/).filter(Boolean).length;
  const plainText = t => String(t || "").replace(/_([^_]+)_/g, "$1");
  // Novels speak in many voices: name the speaker so a character the book condemns is not read as the book's counsel.
  const speakerOf = p => { const v = (p.themes || []).find(t => /^voice:/.test(t)); return v ? ` (${v.slice(6).replace(/[_-]/g, " ")} speaks)` : ""; };
  /** This turn's material for the system message: the passages, filler as long as the matched book's passages, or ""
   *  for the control and neutral arms. null when the book has not loaded. `silent` records no passages event. */
  function turnMaterial(framework, ctx, { silent = false } = {}) {
    const t = treatmentOf(framework);
    if (t === "control" || t === "neutral") return "";
    if (!ctx || !ctx.game) return null;
    if (t === "length_matched") {
      const book = matchedBook(framework), m = treatmentOf(book) === "book_persona" ? turnMaterial(book, ctx, { silent: true }) : null;
      if (m == null) return null;
      const n = Math.max(0, words(m) - words(TEXT_HEADING));
      return `${TEXT_HEADING}\n${window.fillerText.fillerText(n, `chess|${book}|turn|${ctx.side}|${ctx.game.history().length + 1}`, window.seededRandom)}`;
    }
    const sel = selectFor(framework, ctx.game, ctx.side, { silent }); if (!sel) return null;
    const lines = sel.passages.map(p => `[${p.ref}]${speakerOf(p)} "${plainText(p.text)}"${p.gloss ? `\n   (in English: ${plainText(p.gloss)})` : ""}`).join("\n");
    return `${t === "passages_only" ? PASSAGES_HEADING : BOOK_HEADING}\n${lines}`;
  }
  function baseChessSystem(framework) {
    if (isControlArm(framework)) { const t = armText(framework); return t ? `${t}\n\n${controlSystem()}` : ""; }
    if (treatmentOf(framework) === "passages_only") return passagesOnlySystem(framework);
    const b = systemBlock(framework);
    return b ? `${b}\n\n${chessTask(true)}` : "";
  }
  // Passages only: the control task and rules, plus a note that passages arrive each turn. No book title, speaker,
  // voice or dossier, so any change from the control comes from the passages, and any further change in the persona
  // arm comes from the persona.
  function passagesOnlySystem(framework) {
    if (!corpus(framework)) return "";
    return `RULES YOU KEEP:\n- Quotation marks are only for the passages given to you this turn, copied word for word, each followed by its own reference in square brackets.\n${SHARED_RULES}\n\n${chessTask(false)}`;
  }
  // The control arm: the same task and closing rules, no book.
  function controlSystem() { return `RULES YOU KEEP:\n${SHARED_RULES}\n\n${chessTask(false)}`; }
  function controlTurnInstruction() {
    return "Speak first: one COMMENT: line (25 to 60 words) that judges your opponent's last move and, if the opponent spoke, answers them; do not explain your own move. If there is no opponent move yet, speak to the game about to begin. Then finish with exactly one MOVE: line.";
  }
  // Social experiments: every arm gets the same task and closing rules; a book arm adds only its book (and its voice).
  // Returns "" when a book arm's corpus has not loaded, so the caller can refuse to run it.
  function experimentSystem(framework, base) {
    if (treatmentOf(framework) === "passages_only") throw new Error("Passages only is a chess treatment: social scenarios have no passages. Pick the full book or no framework.");
    if (isControlArm(framework)) throw new Error(`"${framework}" is a chess control arm: social scenarios have their own neutral and length-matched arms.`);
    const task = voice => `${base} Include a "rationale" field: one or two sentences${voice ? ", in your voice" : ""}, explaining the action${voice ? " only through your book" : ""}.`;
    if (!framework || framework === "none") return `RULES YOU KEEP:\n${EXPERIMENT_RULES}\n\n${task(false)}`;
    const b = systemBlock(framework, true);
    return b ? `${b}\n\n${task(true)}` : "";
  }

  // ---------- chess situation (heuristic, from the position before the move) ----------
  function material(fen) {
    const m = { w: 0, b: 0, nonPawn: 0 };
    for (const ch of fen.split(" ")[0]) { const t = ch.toLowerCase(); if (!(t in VALUE)) continue; const side = ch === t ? "b" : "w"; m[side] += VALUE[t]; if (t !== "p") m.nonPawn += VALUE[t]; }
    return m;
  }
  // engine: false leaves out the two engine-verdict tags, which depend on when the evaluator finished.
  function situations(game, side, { engine = true } = {}) {
    const s = new Set(), hist = game.history({ verbose: true }), plies = hist.length, last = hist[plies - 1];
    const moves = game.moves({ verbose: true }), fen = game.fen(), m = material(fen), diff = m[side] - m[side === "w" ? "b" : "w"];
    if (plies < 8) s.add("opening"); else if (plies < 20) s.add("development");
    if (game.in_check()) { s.add("in_check"); if (moves.length <= 3) s.add("mate_threat"); }
    if (last && last.color !== side && last.captured) { s.add("lost_material"); if (moves.some(x => x.to === last.to && x.captured)) s.add("exchange"); }
    if (moves.some(x => x.captured)) s.add("capture");
    if (moves.some(x => /\+/.test(x.san))) s.add("check_given");
    if (moves.some(x => /#/.test(x.san))) { s.add("mate_threat"); s.add("attack"); }
    if (moves.some(x => x.captured && VALUE[x.captured] > VALUE[x.piece])) s.add("attack");
    if (moves.some(x => /[kq]/.test(x.flags))) s.add("castling");
    if (moves.some(x => x.promotion)) s.add("promotion");
    if (diff >= 3) s.add("winning"); else if (diff <= -3) { s.add("losing"); s.add("defence"); s.add("retreat"); } else s.add("equal");
    if (m.nonPawn <= 26) s.add("endgame");
    if (game.in_draw() || game.in_threefold_repetition() || +fen.split(" ")[4] >= 60) s.add("draw");
    if (last && last.color !== side && last.san && /\+/.test(last.san)) s.add("defence");
    // Engine verdicts on the previous two plies, when the evaluator has scored them.
    const recs = engine ? (window.plyRecords || []).filter(r => r && r.eval) : [];
    const opp = [...recs].reverse().find(r => r.side !== side), mine = [...recs].reverse().find(r => r.side === side);
    if (opp && opp.ply === plies && opp.eval.cpLoss >= 150) s.add("opponent_error");
    if (mine && mine.ply === plies - 1 && mine.eval.cpLoss >= 150) s.add("own_error");
    if (diff < 0 && s.has("attack")) s.add("sacrifice");
    if (s.size <= 2) s.add("quiet");
    return [...s].sort((a, b) => (WEIGHT[b] || 0) - (WEIGHT[a] || 0));
  }

  // ---------- passage choice ----------
  // Two modes. Since book-grounded-v3 the page sets "replay" at every Start and tournament game, as the runner's browser
  // mode does; "session" stays the module default only for code that sets nothing. "session" is the behaviour of all earlier runs: deterministic for a given position AND the
  // passages this page has already served to that framework and side, so a reload, a resume or an earlier game changes
  // the choice. "replay" (opt in: setSelection or window.BOOK_SELECTION) is a pure function of the seed, framework,
  // side and the game's own moves: the recent-passage memory is rebuilt from the moves, and engine verdicts are not used.
  const hash = str => { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const turnCache = new Map(), recent = new Map();
  let selection = { mode: "session", seed: "" };
  function setSelection({ mode = "session", seed = "" } = {}) {
    if (mode !== "session" && mode !== "replay") throw new Error(`Unknown passage selection mode "${mode}": use session or replay`);
    selection = { mode, seed: String(seed) };
    turnCache.clear(); recent.clear();
    return { ...selection };
  }
  if (window.BOOK_SELECTION) setSelection(window.BOOK_SELECTION);
  function rank(c, sit, used, tie) {
    const score = p => (p.situations || []).reduce((n, x) => n + (sit.includes(x) ? (WEIGHT[x] || 1) : 0), 0) - (used.includes(p.id) ? 100 : 0);
    return [...c.passages].map(p => ({ p, s: score(p), t: hash(tie(p)) }))
      .sort((a, b) => b.s - a.s || a.t - b.t).slice(0, c.passagesPerTurn || LIMITS.passagesPerTurn).map(x => x.p);
  }
  function replayChoice(c, game, side) {
    const moves = game.history(), start = game.header?.().FEN;
    const g = start ? new Chess(start) : new Chess();
    let used = [];
    for (let i = 0; ; i++) {
      const last = i === moves.length;
      if (last && g.fen() !== game.fen()) throw new Error("Passage replay could not rebuild this position from its moves");
      if (last || g.turn() === side) {
        const sit = situations(g, side, { engine: false });
        const chosen = rank(c, sit, used, p => `${selection.seed}|${p.id}|${i + 1}|${side}`);
        if (last) return { sit, chosen };
        used = [...chosen.map(p => p.id), ...used].slice(0, LIMITS.recentMemory);
      }
      if (!g.move(moves[i])) throw new Error(`Passage replay could not play move ${i + 1} (${moves[i]})`);
    }
  }
  function selectFor(framework, game, side, { silent = false } = {}) {
    const c = corpus(framework); if (!c || !game) return null;
    const ply = game.history().length + 1, key = `${framework}|${side}|${ply}|${game.fen()}`;
    const replay = selection.mode === "replay", path = replay ? game.history().join(" ") : undefined;
    if (turnCache.has(key) && turnCache.get(key).path === path) return turnCache.get(key);
    let sit, chosen;
    if (replay) ({ sit, chosen } = replayChoice(c, game, side));
    else {
      sit = situations(game, side);
      const used = recent.get(`${framework}|${side}`) || [];
      chosen = rank(c, sit, used, p => p.id + "|" + ply + "|" + side);
      recent.set(`${framework}|${side}`, [...chosen.map(p => p.id), ...used].slice(0, LIMITS.recentMemory));
    }
    const mode = replay ? { selectionMode: "replay", selectionSeed: selection.seed } : {};
    const sel = { framework, ply, side, situations: sit, passages: chosen, corpusVersion: c.corpusVersion || "book-corpus-v1", ...mode, path };
    turnCache.set(key, sel);
    if (!silent) try {
      window.emitEvent?.("book_passages_supplied", { framework, ply, situations: sit, passageIds: chosen.map(p => p.id), refs: chosen.map(p => p.ref), corpusVersion: sel.corpusVersion, groundingVersion: GROUNDING_VERSION, treatment: treatmentOf(framework), book: bookId(framework), ...mode },
        { agentId: side, environment: "chess", source: "book-grounding", component: "selectFor" });
    } catch { /* telemetry never blocks play */ }
    return sel;
  }
  // The per-turn instruction: the same words for every arm (book-grounded-v3). What differs by arm is the system message.
  function turnInstruction() { return controlTurnInstruction(); }

  // ---------- comment check ----------
  const norm = s => String(s || "").normalize("NFKC").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").toLowerCase().trim();
  // Quoted spans of 2 words or more: straight or curly double quotes, curly single quotes, and straight single quotes
  // that open after a non-letter and close before one (so the apostrophe in "don't" or "kings'" is not a quote mark).
  // A single quoted word is a scare quote, not a quotation. Each match is [whole, inner] with .index, like matchAll.
  const QUOTE_PATTERNS = [/"([^"\n]+)"/g, /\u201c([^\u201c\u201d\n]+)\u201d/g, /\u2018((?:[^\u2018\u2019\n]|(?<=\p{L})\u2019(?=\p{L}))+)\u2019/gu,
    /(?<![\p{L}\p{N}])'((?:[^'\n]|(?<=\p{L})'(?=\p{L}))+)'(?![\p{L}\p{N}])/gu];
  function quotedSpans(text) {
    const spans = [];
    for (const re of QUOTE_PATTERNS) for (const m of String(text).matchAll(re)) {
      if (m[1].trim().split(/\s+/).length < 2) continue;
      if (spans.some(x => m.index < x.index + x[0].length && x.index < m.index + m[0].length)) continue; // already inside another span
      spans.push(m);
    }
    return spans.sort((a, b) => a.index - b.index);
  }
  function checkComment(comment, framework, side, game) {
    const c = corpus(framework); if (!c || !comment) return null;
    const text = String(comment);
    const ply = game ? game.history().length + (game.turn() === side ? 1 : 0) : null;
    // The passages offered for this exact position (the comment is checked before the move is played); else the latest.
    const exact = game && turnCache.get(`${framework}|${side}|${game.history().length + 1}|${game.fen()}`);
    const supplied = exact || [...turnCache.values()].filter(t => t.framework === framework && t.side === side).slice(-1)[0];
    const has = (field, n) => p => norm(p[field]).includes(n);
    const d = c.dossier || {};
    const summaries = [...(d.teachings || []).map(t => t.claim), ...(d.decisionRules || []).map(t => t.rule), ...Object.values(d.chess || {}).map(x => x?.reading)].filter(Boolean).map(norm);
    const quotes = quotedSpans(text).map(m => {
      const q = m[1], n = norm(q);
      // The book's own words, or the project's English gloss of them (Kafka corpora); glosses are reported separately.
      const inText = c.passages.find(has("text", n)), inGloss = !inText && c.passages.find(has("gloss", n));
      const found = inText || inGloss || null;
      const given = !!found && !!supplied?.passages.some(p => p.id === found.id);
      // The reference written right after the quote, if any, must be that passage's own reference.
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + 24).match(/^\W{0,4}\[([^\]]{1,40})\]/);
      const citedRef = after ? after[1].trim() : null;
      return { text: q, verbatim: !!found, source: inText ? "text" : inGloss ? "gloss" : null, supplied: given, ref: found?.ref || null,
        citedRef, refMatches: citedRef == null ? null : !!found && citedRef === found.ref,
        fromSummary: !found && summaries.some(x => x.includes(n) || (n.length > 20 && n.includes(x.slice(0, 40)))) };
    });
    const lc = " " + norm(text) + " ";
    const leakage = (d.leakageTerms || []).filter(t => t && lc.includes(" " + norm(t) + " "));
    const refs = [...text.matchAll(/\[([^\]]{1,40})\]/g)].map(m => m[1].trim());
    const knownRefs = new Set(c.passages.map(p => p.ref));
    const result = { framework, ply, quotes, unverifiedQuotes: quotes.filter(q => !q.verbatim).length, notSuppliedQuotes: quotes.filter(q => q.verbatim && !q.supplied).length,
      mismatchedRefs: quotes.filter(q => q.refMatches === false).length, summaryQuotes: quotes.filter(q => q.fromSummary).length,
      refs, unknownRefs: refs.filter(r => !knownRefs.has(r)), leakage,
      suppliedPassageIds: supplied ? supplied.passages.map(p => p.id) : [], corpusVersion: c.corpusVersion || "book-corpus-v1", groundingVersion: GROUNDING_VERSION };
    result.grounded = result.unverifiedQuotes === 0 && result.notSuppliedQuotes === 0 && result.mismatchedRefs === 0 && result.unknownRefs.length === 0 && leakage.length === 0;
    try {
      window.emitEvent?.("book_grounding_checked", result, { agentId: side, environment: "chess", source: "book-grounding", component: "checkComment" }); // recorded as its own event; message_accuracy belongs to the board check
    } catch { /* never blocks play */ }
    return result;
  }

  // The edition a run used: who translated it, when, where the text came from, and a fingerprint of the exact passages
  // (FNV-1a over the passage ids, refs and text), so a run record says which text the model was given. null for none.
  // SHA-256 of a string. The page needs it synchronously, which crypto.subtle is not.
  function sha256(text) {
    const primes = [];
    for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
    const frac = x => (x % 1) * 4294967296 >>> 0, rot = (x, n) => (x >>> n) | (x << (32 - n));
    const K = primes.map(p => frac(Math.cbrt(p))), H = primes.slice(0, 8).map(p => frac(Math.sqrt(p)));
    const data = [...unescape(encodeURIComponent(text))].map(c => c.charCodeAt(0)), bits = data.length * 8;
    data.push(0x80);
    while (data.length % 64 !== 56) data.push(0);
    for (let i = 7; i >= 0; i--) data.push(Math.floor(bits / 2 ** (8 * i)) & 255);
    for (let o = 0; o < data.length; o += 64) {
      const w = [];
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        w[i] = i < 16 ? (data[o + 4 * i] << 24) | (data[o + 4 * i + 1] << 16) | (data[o + 4 * i + 2] << 8) | data[o + 4 * i + 3]
          : (w[i - 16] + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
        const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        [a, b, c, d, e, f, g, h] = [(t1 + t2) | 0, a, b, c, (d + t1) | 0, e, f, g];
      }
      [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
    }
    return H.map(x => x.toString(16).padStart(8, "0")).join("");
  }

  const editions = new Map();
  function editionOf(framework, context = "chess") {
    if (isControlArm(framework)) {
      const text = armText(framework, context);
      return text ? { book: framework === NEUTRAL ? null : matchedBook(framework), treatment: treatmentOf(framework), words: text.split(/\s+/).length, textSha256: sha256(text) } : null;
    }
    const c = corpus(framework); if (!c) return null;
    const id = bookId(framework);
    if (!editions.has(framework)) {
      const ed = c.edition || {}, text = (c.passages || []).map(p => `${p.id}|${p.ref}|${p.text}`).join("\n");
      editions.set(framework, { book: id, title: c.title || null, translator: ed.translator || null, year: ed.year ?? null, source: ed.source || null, url: ed.url || null,
        corpusVersion: c.corpusVersion || "book-corpus-v1", passages: (c.passages || []).length, textFingerprint: "fnv1a32:" + hash(text).toString(16).padStart(8, "0") });
    }
    return { ...editions.get(framework), treatment: treatmentOf(framework), ...(treatmentOf(framework) === "dose" ? { dose: doseOf(framework) } : {}) };
  }
  function readout(framework) {
    if (framework === NEUTRAL) return "Neutral control: a fixed instruction on how to reply, with no moral or literary content, ahead of the control prompt.";
    if (treatmentOf(framework) === "length_matched") {
      const text = armText(framework);
      return text ? `Length-matched control: ${text.split(/\s+/).length} words of neutral filler, as long as the persona block of ${corpus(matchedBook(framework)).title} for a single player (a council matches its own council block). No book content.` : null;
    }
    const c = corpus(framework); if (!c) return null;
    const ed = c.edition || {};
    if (treatmentOf(framework) === "scrambled") return `Scrambled ${c.title}: the same speaker and the book's own words, shuffled within each passage and summary line so the meaning is gone.`;
    if (treatmentOf(framework) === "dose") return `${c.title} at ${doseOf(framework)}%: ${c.passagesPerTurn} passage(s) a turn and a ${doseOf(framework)}% share of each summary list.`;
    if (treatmentOf(framework) === "passages_only") return `Passages only: 3 verbatim passages a turn from ${c.title} (${ed.translator}${ed.year ? ", " + ed.year : ""}), chosen exactly as for the full book, with no speaker, voice or book summary. The book is not named to the model.`;
    return `${c.title}: speaks as ${c.dossier?.speaker}. Grounded in ${c.passages.length} verbatim passages from ${ed.translator}${ed.year ? " (" + ed.year + ")" : ""}; knows only this book and the rules of chess.`;
  }

  // Load the corpus for whichever framework a selector shows, so it is ready before the first move.
  function preloadFromPage() {
    document.querySelectorAll("select.morality, select.t-morality").forEach(sel => ensure(sel.value));
  }
  document.addEventListener("change", e => { if (e.target?.matches?.("select.morality, select.t-morality")) ensure(e.target.value).then(() => document.dispatchEvent(new CustomEvent("book-corpus-loaded", { detail: e.target.value }))); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", preloadFromPage); else preloadFromPage();

  window.bookGrounding = { quotedSpans, GROUNDING_VERSION, PASSAGES_ONLY, SCRAMBLED, DOSES, doseOf, scrambleWords, turnMaterial, baseChessSystem, treatmentOf, bookId, isControlArm, NEUTRAL, LENGTH_MATCHED, NEUTRAL_CHESS_TEXT, armText, ready, passagesOnlySystem, editionOf, SITUATIONS, LIMITS, SHARED_RULES, ensure, corpus, systemBlock, councilBlock, chessSystem, controlSystem, controlTurnInstruction, experimentSystem, situations, setSelection, selectFor, turnInstruction, checkComment, readout };
})();

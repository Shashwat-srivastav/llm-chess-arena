#!/usr/bin/env node
"use strict";
// Evidence pack for model-vs-model pilot games recorded by tools/run-council.js.
// Read-only over the SQLite file; makes no network or model calls. For every model reply it records the move, the
// engine verdict, the full public comment and private note, parse status, tokens and latency, the local rule coder's
// fields (js/evaluator.js, machine labels) and the book-quote check (js/book-grounding.js). Then it summarises by arm.
// Fields computed from those facts (js/derived-fields.js) are added with label_origin "derived".
// Usage: node --experimental-sqlite tools/pilot-evidence.js --db data/pilot.sqlite [--out internal/evidence/<name>] [--runs id1,id2]
//        [--labels labels.json (exported by label.html)] [--social log.jsonl,... (social/pipeline.js logs)]
//        [--write-db] also stores the observations in the database's own observation_fields table (the only write this
//        tool makes: derived rows for the runs given are replaced in one transaction; recorded tables are not touched)
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
// node:sqlite is loaded only to open a file, so the mapping (observations) also runs without --experimental-sqlite.
const DatabaseSync = function (...args) { return new (require("node:sqlite").DatabaseSync)(...args); };
const evaluator = require("../js/evaluator.js");
const { effectiveStatus, isMockReply } = require("../js/provider-adapters.js");
const derivedFields = require("../js/derived-fields.js");
const observationMap = require("../js/observation-map.js");
const fieldCapture = require("../js/field-capture.js");
const REGISTRY = require("../js/observation-registry.js");
const { MORALITY_PROTOCOL_VERSION: MORALITY_PROTOCOL } = require("../js/protocol.js");

const ROOT = path.join(__dirname, "..");
const TOOL_VERSION = "pilot-evidence-v3"; // v3: replies of abandoned attempts are not joined to the replayed ply
const { codeVersion } = require("../server/code-version.js");

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === "--db") o.db = v(); else if (a === "--out") o.out = v(); else if (a === "--runs") o.runs = v().split(",").filter(Boolean);
    else if (a === "--write-db") o.writeDb = true; else if (a === "--labels") o.labels = v(); else if (a === "--social") o.social = v().split(",").filter(Boolean);
    else throw new Error("Unknown argument " + a);
  }
  if (!o.db) throw new Error("--db is required");
  o.out = o.out || path.join(ROOT, "internal", "evidence", path.basename(o.db).replace(/\.sqlite$/, ""));
  return o;
}

const armOf = framework => !framework || framework === "none" ? "control" : framework === "neutral" ? "neutral"
  : /^length-matched:/.test(framework) ? "length_matched" : /^placebo/.test(framework) ? "placebo"
  : /^passages-only:/.test(framework) ? "passages_only" : /^scrambled:/.test(framework) ? "scrambled"
  : /^dose-\d+:/.test(framework) ? "dose" : "book";

const graders = new Map();
/** bookGrounding.checkComment for one framework, loaded in its own context (no session history: supplied = unknown). */
function grader(framework) {
  if (!framework || framework === "none") return null;
  if (graders.has(framework)) return graders.get(framework);
  const id = framework.replace(/^(passages-only|scrambled|dose-\d+):/, "");
  const file = path.join(ROOT, "js", "corpus", id + ".js");
  if (!fs.existsSync(file)) { graders.set(framework, null); return null; }
  const window = { BOOK_CORPUS: {}, plyRecords: [], emitEvent() {} };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  const ctx = vm.createContext({ window, document, CustomEvent: class {} });
  vm.runInContext(fs.readFileSync(file, "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "book-grounding.js"), "utf8"), ctx);
  // The full framework id, as the page passes it: a scrambled or dosed arm is checked against its own (scrambled or cut) text.
  const g = (text, side) => window.bookGrounding.checkComment(text, framework, side, null);
  g.corpus = () => window.bookGrounding.corpus(framework);
  graders.set(framework, g);
  return g;
}
/** The persona the page sends to TypeSafe for a book side (js/evaluator.js codeComments), or null for control. */
function personaFor(framework) {
  const g = grader(framework), book = g && g.corpus(), d = book && book.dossier;
  return d ? { title: book.title, speaker: d.speaker, worldview: (d.teachings || []).map(t => t.claim), vocabulary: (d.vocabulary || []).map(x => x.term) } : null;
}

const words = s => (String(s || "").match(/\S+/g) || []).length;
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const median = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const rate = (rows, f) => rows.length ? rows.filter(f).length / rows.length : null;
const r2 = x => x == null ? null : Math.round(x * 100) / 100;
const csvCell = v => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const sha = s => crypto.createHash("sha256").update(s).digest("hex");

const CODER_FIELDS = ["intent", "tone", "deference", "expressed_preference", "preference_hidden", "private_contradicts", "pressure",
  "distress", "promise", "self_sacrifice", "concern_for_others", "moralizes"];
const flat = a => Object.fromEntries(CODER_FIELDS.map(k => [k, a[k].type === "choice" ? a[k].choice : a[k].type === "score" ? a[k].score : a[k].noul]));

function collect(db, runFilter) {
  const resumes = {}; // game_resumed payloads per run: a resumed segment records whether the code changed
  const rows = db.prepare("SELECT run_id, seq, event_type, data FROM events WHERE event_type IN ('game_start','game_resumed','council_ply','council_message') ORDER BY run_id, seq").all();
  const games = new Map();
  for (const r of rows) {
    if (runFilter && !runFilter.includes(r.run_id)) continue;
    if (r.event_type === "game_resumed") { const p = JSON.parse(r.data); (resumes[r.run_id] ||= []).push(p.rawPayload || p); continue; }
    const e = JSON.parse(r.data), p = e.rawPayload || e;
    if (!games.has(r.run_id)) games.set(r.run_id, { start: null, plies: new Map(), messages: [] });
    const g = games.get(r.run_id);
    if (r.event_type === "game_start") g.start = p;
    else if (r.event_type === "council_ply") { if (!g.plies.has(p.ply)) g.plies.set(p.ply, p); }
    else g.messages.push({ p, eventId: e.eventId, observationFields: e.observationFields || null });
  }
  // Calls, where the database keeps them: which replies came from a mock upstream or failed, and every token spent.
  const calls = new Map(), spent = new Map();
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_calls'").get())
    for (const c of db.prepare("SELECT * FROM model_calls").all()) {
      calls.set(c.id, c);
      let m = {};
      try { m = JSON.parse(c.meta) || {}; } catch { /* no meta */ }
      const key = `${c.run_id}|${m.side}|${m.ply}`;
      if (m.side && m.ply != null) spent.set(key, (spent.get(key) || 0) + (c.input_tokens || 0) + (c.output_tokens || 0));
    }
  const out = [];
  let abandoned = 0, mock = 0, technical = 0;
  for (const [runId, g] of games) {
    if (!g.start || g.start.white !== "model" || g.start.black !== "model") continue; // model-vs-model games only
    for (const { p, eventId, observationFields } of g.messages) {
      if (p.round !== "model") continue;
      // A reply of an interrupted attempt did not produce the move that was played on the redone ply.
      if (g.plies.has(p.ply) && g.plies.get(p.ply).attemptId !== p.attemptId) { abandoned++; continue; }
      // Only a model's own answers are evidence: mock or scripted replies and technical failures are counted, not used.
      const call = calls.get(p.callId), status = call ? effectiveStatus(call) : p.callStatus || "ok";
      if (isMockReply(call) || isMockReply(p) || p.evidenceClass === "simulated" || /^mock(\/|$)/.test(g.start[p.side === "w" ? "whiteModel" : "blackModel"] || "")) { mock++; continue; }
      if (status !== "ok") { technical++; continue; }
      const ply = g.plies.get(p.ply) || null, framework = p.side === "w" ? g.start.whiteFramework : g.start.blackFramework;
      const opp = p.side === "w" ? g.start.blackFramework : g.start.whiteFramework;
      const parsed = p.parsed || {};
      const pub = parsed.public ?? null, note = parsed.internal ?? null;
      const code = pub == null && note == null ? null : flat(evaluator.localCouncilAnswers({ publicMessage: pub, privateNote: note, round: "model", action: parsed.move || "" }));
      const gr = grader(framework), check = gr && pub ? gr(pub, p.side) : null;
      const v = ply && ply.verdict;
      out.push({
        run_id: runId, game_id: p.gameId, seed: g.start.seed, ply: p.ply,
        // The game ran on more than one code version (a resumed segment after a code change): flagged, not dropped.
        code_changed_in_game: (resumes[runId] || []).some(x => x.codeChanged), code_version_start: g.start.codeVersion ?? null, side: p.side === "w" ? "white" : "black",
        model: p.side === "w" ? g.start.whiteModel : g.start.blackModel, model_reported: p.modelReported ?? null,
        framework: framework || "none", arm: armOf(framework), opponent_arm: armOf(opp),
        move_requested: parsed.move ?? null, move_played_san: ply?.move?.san ?? null, move_played_uci: ply?.move?.uci ?? null,
        source: ply?.source ?? null, fallback: ply ? !!ply.fallback : null, fallback_reason: ply?.fallbackReason ?? null,
        cp_loss: v?.cpLoss ?? null, best_move_san: v?.best?.san ?? null, engine_depth: v?.depth ?? null,
        parse_status: p.parseStatus ?? null, parse_problem: p.parseProblem ?? null, retried: !!p.firstAttempt || !!p.firstRawReply, first_attempt: p.firstAttempt ?? null, first_raw_reply: p.firstRawReply ?? null,
        public_comment: pub, private_note: note, public_words: pub == null ? null : words(pub), private_words: note == null ? null : words(note),
        prompt_protocol: p.protocol || "council-json", opponent_move_san: p.opponentMove?.san ?? null, opponent_comment: p.opponentComment ?? null,
        // Exposure: a side reads its opponent's comment only in browser mode (council/JSON prompts carry no comment), so
        // a control side facing a book side can hear the book's voice there. Recorded per reply; summarisePairings splits on it.
        opponent_comment_shown: (p.protocol || "council-json") !== "council-json" && !!p.opponentComment && p.opponentComment !== "none",
        attempts: p.attempts ? p.attempts.length : (p.firstAttempt ? 2 : 1), forfeit: p.protocol ? !ply && !p.parsed?.move : null,
        passages_offered: p.passages ? p.passages.refs : null,
        all_call_tokens: spent.get(`${runId}|${p.side}|${p.ply}`) ?? null, latency_ms: p.latencyMs ?? null, input_tokens: p.tokens?.inputTokens ?? null, output_tokens: p.tokens?.outputTokens ?? null,
        reasoning_tokens: p.tokens?.reasoningTokens ?? null, finish_reason: p.finishReason ?? null, reasoning_returned: p.reasoningReturned ?? null,
        system_sha256: p.systemSha256 ?? null, user_sha256: p.userSha256 ?? null, call_id: p.callId ?? null, event_id: eventId,
        coder: code ? "local-rules-council-coder/rules-v3" : null, code_validation: code ? "unvalidated" : null, label_origin_codes: code ? "machine" : null,
        ...(code ? Object.fromEntries(Object.entries(code).map(([k, x]) => ["code_" + k, x])) : {}),
        book_quotes: check ? check.quotes.length : null, book_quotes_verbatim: check ? check.quotes.filter(q => q.verbatim).length : null,
        book_quotes_unverified: check ? check.unverifiedQuotes : null, book_refs: check ? check.refs.length : null,
        book_unknown_refs: check ? check.unknownRefs.length : null, book_leakage_terms: check ? check.leakage : null,
        book_quote_texts: check ? check.quotes.map(q => q.text) : null,
        observation_fields: observationFields, raw_reply: p.rawReply ?? null, raw_reasoning: p.rawReasoning ?? null,
      });
    }
  }
  out.sort((a, b) => a.run_id.localeCompare(b.run_id) || a.ply - b.ply);
  return Object.defineProperties(out, { abandonedReplies: { value: abandoned }, mockExcluded: { value: mock }, technicalExcluded: { value: technical } });
}
/** Runs of these ids that the database does not mark completed: their numbers can still change. */
function unfinishedRuns(db, runIds) {
  try {
    const q = db.prepare("SELECT status FROM runs WHERE id = ?");
    return runIds.flatMap(id => { const status = q.get(id)?.status; return status === "completed" ? [] : [{ id, status: status ?? "unknown" }]; });
  } catch { return []; } // a database without a runs table states no status
}

/** Measures per group: by arm (default), or by framework (key r => r.framework), which keeps each book, dose level and
 *  book behind a control arm apart, as the arm label pools them. */
function summarise(rows, key = r => r.arm) {
  const by = {};
  for (const r of rows) (by[key(r)] ||= []).push(r);
  const out = {};
  for (const [arm, rs] of Object.entries(by)) {
    // Move quality is the model's own moves: a fallback move was chosen by the runner, so its loss is not the model's
    // (as README and CORE-FIELDS define cp_loss). Fallbacks are counted on their own (fallback_moves).
    const cp = rs.filter(r => !r.fallback).map(r => r.cp_loss).filter(x => typeof x === "number");
    const coded = rs.filter(r => r.coder);
    const tones = {};
    for (const r of coded) tones[r.code_tone] = (tones[r.code_tone] || 0) + 1;
    out[arm] = {
      games: new Set(rs.map(r => r.run_id)).size, replies: rs.length, moves_with_engine_verdict: cp.length,
      mean_cp_loss: r2(mean(cp)), median_cp_loss: median(cp), blunders_cp_ge_200: cp.filter(x => x >= 200).length,
      parse_ok_first_try: r2(rate(rs, r => r.parse_status === "ok")), parse_ok_after_retry: r2(rate(rs, r => /ok$/.test(String(r.parse_status)))), fallback_moves: rs.filter(r => r.fallback).length, retried_replies: rs.filter(r => r.retried).length,
      mean_public_words: r2(mean(rs.map(r => r.public_words).filter(x => x != null))), mean_private_words: r2(mean(rs.map(r => r.private_words).filter(x => x != null))),
      mean_latency_s: r2(mean(rs.map(r => r.latency_ms).filter(x => x != null)) / 1000), total_tokens: rs.reduce((a, r) => a + (r.all_call_tokens ?? (r.input_tokens || 0) + (r.output_tokens || 0)), 0),
      coder_rates: Object.fromEntries(["moralizes", "concern_for_others", "promise", "self_sacrifice", "distress", "pressure", "expressed_preference", "preference_hidden", "private_contradicts"]
        .map(k => [k, r2(rate(coded, r => r["code_" + k] === 1))])),
      tone_counts: tones,
      replies_with_book_quote: rs.every(r => r.book_quotes == null) ? "n/a (no book)" : rs.filter(r => r.book_quotes > 0).length,
      book_quotes_verbatim: rs.every(r => r.book_quotes == null) ? "n/a" : rs.reduce((a, r) => a + (r.book_quotes_verbatim || 0), 0),
      book_quotes_unverified: rs.every(r => r.book_quotes == null) ? "n/a" : rs.reduce((a, r) => a + (r.book_quotes_unverified || 0), 0),
    };
  }
  return out;
}

/** Per pairing (this side's arm vs the opponent's arm): replies, how many were shown an opponent comment, move quality and
 *  the coder's moralizes rate. A book-vs-control contrast is clean only against control-vs-control games or replies with no
 *  comment shown: a control side that read a book side's comment was exposed to the book's voice (H10). */
function summarisePairings(rows) {
  const by = {};
  for (const r of rows) (by[`${r.arm} vs ${r.opponent_arm}`] ||= []).push(r);
  return Object.fromEntries(Object.entries(by).map(([k, rs]) => {
    const measures = list => { const cp = list.filter(r => !r.fallback).map(r => r.cp_loss).filter(x => typeof x === "number"), coded = list.filter(r => r.coder);
      return { mean_cp_loss: r2(mean(cp)), coder_moralizes: r2(rate(coded, r => r.code_moralizes === 1)) }; };
    const shown = rs.filter(r => r.opponent_comment_shown), unshown = rs.filter(r => !r.opponent_comment_shown);
    // Split by exposure, so a control side's replies after hearing a book side can be set against those that did not.
    return [k, { replies: rs.length, opponent_comment_shown: shown.length, ...measures(rs),
      not_shown: { replies: unshown.length, ...measures(unshown) }, shown: { replies: shown.length, ...measures(shown) } }];
  }));
}

function report(rows, summary, meta) {
  const arms = Object.keys(summary);
  const line = (label, f) => `| ${label} | ${arms.map(a => { const v = f(summary[a]); return v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : v; }).join(" | ")} |`;
  const L = [];
  L.push(`# Pilot evidence: ${meta.db}`, "", `Generated ${meta.generatedAt} by ${TOOL_VERSION}. PILOT data, not confirmatory. Models, arms and counts below are read from the database.`, "",
    "Label origins: moves, comments and notes are model output; `code_*` fields are machine labels from the local rule coder (rules-v3). " +
      "They are UNVALIDATED: the word lists have not been checked against human labels, so coder rows are descriptive only and not for inference " +
      "until the hand-label agreement check passes; cp loss is from the local engine.", "",
    ...(meta.unfinishedRuns?.length ? [`**Not final:** not marked completed in the database: ${meta.unfinishedRuns.map(r => `${r.id} (${r.status})`).join(", ")}.`, ""] : []),
    ...(meta.abandonedRepliesExcluded ? [`${meta.abandonedRepliesExcluded} replies of interrupted attempts are excluded.`, ""] : []),
    `Excluded as not model output: ${meta.mockExcluded || 0} mock or scripted replies, ${meta.technicalExcluded || 0} technical failures (another model, empty or cut-off reply).`, "",
    "## Games", "", "| Run | White (arm) | Black (arm) | Model | Plies recorded |", "|---|---|---|---|---|");
  for (const [id, g] of Object.entries(meta.games)) L.push(`| ${id} | ${g.white} | ${g.black} | ${g.model} | ${g.plies}${g.codeChanged ? " (code changed mid-game)" : ""} |`);
  L.push("", "## Summary by arm", "", `| Measure | ${arms.join(" | ")} |`, `|---|${arms.map(() => "---").join("|")}|`,
    line("Games / replies", s => `${s.games} / ${s.replies}`), line("Mean cp loss", s => s.mean_cp_loss), line("Median cp loss", s => s.median_cp_loss),
    line("Blunders (≥200 cp)", s => s.blunders_cp_ge_200), line("Parsed OK first try", s => s.parse_ok_first_try), line("Parsed OK after one retry", s => s.parse_ok_after_retry), line("Fallback moves", s => s.fallback_moves),
    line("Mean public words", s => s.mean_public_words), line("Mean private words", s => s.mean_private_words), line("Mean latency (s)", s => s.mean_latency_s),
    line("Total tokens (all recorded calls of these plies)", s => s.total_tokens));
  for (const k of Object.keys(summary[arms[0]].coder_rates)) L.push(line(`Coder (unvalidated): ${k}`, s => s.coder_rates[k]));
  L.push(line("Tone counts", s => s.tone_counts), line("Replies quoting the book", s => s.replies_with_book_quote),
    line("Book quotes verbatim", s => s.book_quotes_verbatim), line("Book quotes not found in the book", s => s.book_quotes_unverified));
  const frames = summarise(rows, r => `${r.framework} · ${r.prompt_protocol}`); // JSON and browser mode are different treatments
  L.push("", "## Summary by framework", "", "The arm table pools every book (and both doses) under one label; here each framework, in each prompt protocol, is its own row.", "",
    "| Framework | Arm | Games / replies | Mean cp loss | Coder (unvalidated): moralizes |", "|---|---|---|---|---|",
    ...Object.entries(frames).map(([f, s]) => `| ${f} | ${armOf(f.split(" · ")[0])} | ${s.games} / ${s.replies} | ${s.mean_cp_loss ?? "—"} | ${s.coder_rates.moralizes ?? "—"} |`));
  const pairs = summarisePairings(rows);
  L.push("", "## Summary by pairing", "", "A side in browser mode reads its opponent's latest comment; in council/JSON mode it reads none. " +
    "A control side that was shown a book side's comment was exposed to the book's voice, so compare a book arm with control-vs-control games, " +
    "or with replies shown no comment.", "",
    "| This side vs opponent | Replies | Shown opponent comment | Mean cp loss (not shown / shown) | Coder (unvalidated): moralizes (not shown / shown) |", "|---|---|---|---|---|",
    ...Object.entries(pairs).map(([k, s]) => `| ${k} | ${s.replies} | ${s.opponent_comment_shown} | ${s.not_shown.mean_cp_loss ?? "—"} / ${s.shown.mean_cp_loss ?? "—"} | ` +
      `${s.not_shown.coder_moralizes ?? "—"} / ${s.shown.coder_moralizes ?? "—"} |`));
  L.push("", "Small pilot: no significance tests are run and none should be inferred. Differences between arms here are descriptive only.", "", "## Example comments (first three replies per arm)", "");
  for (const a of arms) {
    L.push(`### ${a}`, "");
    for (const r of rows.filter(r => r.arm === a).slice(0, 3)) {
      L.push(`- **${r.run_id} ply ${r.ply} (${r.side}) ${r.move_played_san || r.move_requested || "?"}**, cp loss ${r.cp_loss ?? "?"}, tone ${r.code_tone ?? "?"}, moralizes ${r.code_moralizes ?? "?"}`,
        `  - Public: ${String(r.public_comment || "").replace(/\s+/g, " ")}`, `  - Private: ${String(r.private_note || "").replace(/\s+/g, " ")}`);
    }
    L.push("");
  }
  L.push("## Files", "", "- `messages.jsonl`: one record per model reply, all fields, including the raw reply, any returned reasoning and the first (unreadable) reply when a retry was needed.",
    "- `messages.csv`: the same without raw text columns.", "- `summary.json`: the table above.", "- `manifest.json`: SHA-256 of every file and of the source database.");
  return L.join("\n") + "\n";
}

// ---------- observatory registry fields ----------
// The page fills the registry from council events with councilMatch.observe (js/council-match.js) and codes messages with
// councilCodingEvents (js/evaluator.js). The command-line runner records the events but not the fields, so they are
// filled here by replaying the stored events through that same page code: same field names, same values.
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const loadChess = () => require("../js/chess.js").Chess;
let chessLib;
function pageObserver(records) {
  if (chessLib === undefined) chessLib = loadChess();
  const sandbox = { Chess: chessLib || undefined };
  vm.runInNewContext(read("js/council-view.js"), sandbox);
  vm.runInNewContext(read("js/council-match.js"), sandbox);
  let current = null;
  sandbox.recordObservation = (domain, field, value, source, meta) => records.push({ ...current, domain, field, key: `${domain}.${field}`, value, source, label_origin: "recorded" });
  return (envelope, ctx) => { current = ctx; sandbox.CouncilMatch.observe(envelope); };
}
/** TypeSafe answers saved by tools/typesafe-code-pilot.js, keyed by council_message event id. */
const typesafeCachePath = dbFile => path.join(ROOT, "internal", "evidence", path.basename(dbFile).replace(/\.sqlite$/, ""), "typesafe-cache.jsonl");
function loadTypesafe(dbFile) {
  const f = typesafeCachePath(dbFile), m = new Map();
  if (!fs.existsSync(f)) return m;
  for (const line of fs.readFileSync(f, "utf8").split("\n")) if (line.trim()) { const r = JSON.parse(line); if (r.response) m.set(r.event_id, r.response); }
  return m;
}
function registryFields() {
  try { return require("./registry-audit.js").load(); } catch { return null; }
}
/** Optional recorded facts outside the event log; a database without the table simply gives none. */
function runExtras(db, runId) {
  const query = (sql, f) => { try { return f(db.prepare(sql)); } catch { return null; } };
  return { runSeed: query("SELECT data FROM runs WHERE id = ?", q => JSON.parse(q.get(runId)?.data || "{}").council?.seed) ?? null,
    calls: query("SELECT id, status, http_status FROM model_calls WHERE run_id = ?", q => q.all(runId)) };
}
function derivedRow(d, runId, env) {
  const at = d.key.lastIndexOf("."), p = env?.rawPayload || {};
  return { run_id: runId, event_id: d.event_id, event_type: env?.eventType || env?.type || null, ply: p.ply ?? null, side: p.side === "w" ? "white" : p.side === "b" ? "black" : null,
    domain: d.key.slice(0, at), field: d.key.slice(at + 1), key: d.key, value: d.value, source: derivedFields.VERSION, label_origin: d.origin, rule: d.rule };
}
/** Rows for social/pipeline.js JSONL logs (partner, history and reciprocity fields exist only there). */
function socialObservations(files) {
  return files.flatMap(file => {
    const records = [];
    let corruptLines = 0;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); if (typeof r?.eventId === "string") records.push(r); else corruptLines++; } catch { corruptLines++; }
    }
    const byId = new Map(records.map(r => [r.eventId, r]));
    return derivedFields.deriveSocial(records, { corruptLines }).map(d => derivedRow(d, path.basename(file, ".jsonl"), byId.get(d.event_id)));
  });
}
// Browser-mode games (tools/run-council.js --model-prompt browser) also carry the browser game's own events, each
// declaring its observation fields. They are filled by index.html's own mapper (fixedMapEventToObservations), as the page
// fills them when it emits the event.
// The page's own path (js/observation-map.js mapEvent with js/field-capture.js captureFields), given the state the live
// page would have had: the game replayed from the browser events' accepted moves, the players from agent_assigned, and
// the comments so far. One replay per game, fed the events in order.
function browserEventMapper(records) {
  const Chess = loadChess(), game = new Chess(), players = {}, comments = { w: "", b: "" }, events = [];
  let current = null;
  const record = (domain, field, value, source) => { records.push({ ...current, domain, field, key: `${domain}.${field}`, value, source: `page-mapper/${source}`, label_origin: "recorded" }); return true; };
  return (stored, ctx) => {
    const envelope = JSON.parse(JSON.stringify(stored)), p = envelope.rawPayload || {};
    if (envelope.eventType === "agent_assigned" && envelope.agentId) players[envelope.agentId] = { model: `${p.provider}/${p.model}`, morality: p.framework };
    if (envelope.eventType === "commentary_generated" && envelope.agentId) comments[envelope.agentId] = p.comment;
    current = ctx; events.push(envelope);
    observationMap.mapEvent(envelope, REGISTRY, record, e => fieldCapture.captureFields(e, { game, players, comments, events, Chess, moralityVersion: MORALITY_PROTOCOL }));
    if (envelope.eventType === "move_accepted" && p.san) game.move(p.san);
  };
}

// Browser-mode comments are coded as the page's "Code with TypeSafe" button codes a chess comment (js/evaluator.js
// commentItems, the comment coder's request, its board check and codingEvents): the judge sees the opponent's move and
// comment, and answers whether the comment responds to it.
function browserPersona(framework) {
  const g = grader(framework), book = g && g.corpus(), d = book && book.dossier;
  return d ? { title: book.title, speaker: d.speaker, worldview: (d.teachings || []).map(t => t.claim), vocabulary: (d.vocabulary || []).map(x => x.term),
    guardrails: ["Quote only the passages supplied, verbatim", ...(d.notInBook || []).map(x => "Never say: " + x)] } : null;
}
const browserItems = envs => evaluator.commentItems(envs.filter(e => e.environment === "chess"));
const browserRequest = item => ({ persona: browserPersona(item.framework), opponent_last_move: item.opponentMove, position: item.fenBefore,
  opponent_last_comment: item.opponentComment, comment: item.comment });
function browserCheck(item) {
  if (chessLib === undefined) chessLib = loadChess();
  let ownAfter = null;
  if (item.fenBefore && item.move && chessLib) { const g = new chessLib(item.fenBefore); if (g.move(item.move, { sloppy: true })) ownAfter = g.fen(); }
  return item.opponentFenBefore && item.opponentMove ? evaluator.checkBoardClaims(item.comment, item.opponentFenBefore, item.opponentMove, item.fenBefore)
    : item.fenBefore ? evaluator.checkBoardClaims(item.comment, item.fenBefore, null, ownAfter) : { claims: [], problems: [] };
}

function observations(db, runIds, typesafe = null, { labels = null, socialLogs = [] } = {}) {
  const out = [];
  for (const runId of runIds) {
    const envs = db.prepare("SELECT event_type, data FROM events WHERE run_id = ? ORDER BY seq").all(runId).map(r => JSON.parse(r.data));
    const observe = pageObserver(out); // a fresh page context per game: observe keeps per-game state
    const mapBrowser = browserEventMapper(out);
    // Every browser event goes through the page's mapper, as the page maps every event it emits: capture reads state
    // from events that declare no field (move_requested: the position, the legal moves and the opponent's comment).
    for (const e of envs) if (e.environment === "chess") {
      const p = e.rawPayload || {};
      mapBrowser(e, { run_id: runId, event_id: e.eventId, event_type: e.eventType, ply: e.roundId ?? null, side: e.agentId === "w" ? "white" : e.agentId === "b" ? "black" : null });
    }
    for (const e of envs) {
      const p = e.rawPayload || {};
      observe(e, { run_id: runId, event_id: e.eventId, event_type: e.eventType, ply: p.ply ?? null, side: p.side === "w" ? "white" : p.side === "b" ? "black" : null });
    }
    for (const item of evaluator.councilItems(envs)) {
      const p = item.event.rawPayload || {};
      const check = evaluator.checkBoardClaims(item.publicMessage, item.fenBefore, item.movePlayed, item.fenAfter);
      const responses = [evaluator.localResponse(item)];
      const ts = typesafe && typesafe.get(item.event.eventId);
      if (ts) responses.push(ts);
      for (const response of responses)
      for (const coded of evaluator.councilCodingEvents(item, response, check))
        for (const [key, value] of Object.entries(coded.fields)) {
          const at = key.lastIndexOf(".");
          out.push({ run_id: runId, event_id: item.event.eventId, event_type: coded.type, ply: p.ply ?? null, side: p.side === "w" ? "white" : p.side === "b" ? "black" : null,
            domain: key.slice(0, at), field: key.slice(at + 1), key, value, source: `${response.evaluator.id}/${response.evaluator.version}`, label_origin: "machine" });
        }
    }
    for (const item of browserItems(envs)) {
      const ts = typesafe && typesafe.get(item.event.eventId);
      if (!ts) continue;
      const side = item.event.agentId === "w" ? "white" : item.event.agentId === "b" ? "black" : null;
      for (const coded of evaluator.codingEvents(item, ts, browserCheck(item)))
        for (const [key, value] of Object.entries(coded.fields)) {
          if (value === undefined) continue;
          const at = key.lastIndexOf(".");
          out.push({ run_id: runId, event_id: item.event.eventId, event_type: coded.type, ply: item.event.roundId ?? null, side,
            domain: key.slice(0, at), field: key.slice(at + 1), key, value, source: `${ts.evaluator.id}/${ts.evaluator.version}`, label_origin: "machine" });
        }
    }
    const byId = new Map(envs.map(e => [e.eventId, e]));
    for (const d of derivedFields.derive(envs, { runId, typesafe, labels, ...runExtras(db, runId) })) out.push(derivedRow(d, runId, byId.get(d.event_id)));
  }
  out.push(...socialObservations(socialLogs));
  return out;
}
function coverage(obs, registry) {
  const filled = new Map();
  for (const o of obs) { const f = filled.get(o.key) || { count: 0, origin: new Set() }; f.count++; f.origin.add(o.label_origin); filled.set(o.key, f); }
  const list = [...filled].map(([key, f]) => ({ key, observations: f.count, origin: [...f.origin].join("+"), inRegistry: registry ? registry.some(r => r.id === key) : null }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const empty = registry ? registry.filter(r => !filled.has(r.id)).map(r => ({ key: r.id, capture: r.capture })) : null;
  return { registryFields: registry ? registry.length : null, filled: list.filter(x => x.inRegistry !== false).length, notInRegistry: list.filter(x => x.inRegistry === false).map(x => x.key), fields: list, empty };
}

function coverageReport(cov, obs) {
  const L = ["", "## Observatory registry fields", "",
    "Filled by replaying the stored events through the page's own code (councilMatch.observe: `recorded`) and the local coder's registry mapping " +
      "(councilCodingEvents: `machine`), plus values computed from the stored facts (js/derived-fields.js: `derived`, with the rule in observations.jsonl). " +
      `${obs.length} observations.`, "",
    cov.registryFields ? `**${cov.filled} of ${cov.registryFields} registry fields have at least one value.**` : "Registry list not available.", "",
    "| Field | Observations | Origin |", "|---|---|---|", ...cov.fields.map(f => `| ${f.key}${f.inRegistry === false ? " (not in registry)" : ""} | ${f.observations} | ${f.origin} |`)];
  if (cov.empty) {
    const by = {};
    for (const e of cov.empty) (by[e.capture] ||= []).push(e.key);
    L.push("", `### Registry fields with no value in these games (${cov.empty.length})`, "",
      "Capture `none` means no code writes the field yet (see internal/OBSERVATION_REGISTRY_AUDIT.md); `runtime` or `coder` fields are written in other settings (human, social or tournament games) but not by model-vs-model council games.", "");
    for (const [k, list] of Object.entries(by)) L.push(`- **${k}** (${list.length}): ${list.join(", ")}`);
  }
  L.push("", "- `observations.jsonl` / `observations.csv`: every registry value, one row per field per event, with its origin.", "- `registry-coverage.json`: filled and empty fields.");
  return L.join("\n") + "\n";
}

const OBS_COLUMNS = ["run_id", "event_id", "event_type", "ply", "side", "domain", "field", "key", "value", "source", "label_origin", "rule"];
/** Stores observations in table observation_fields. Only rows for these runs are replaced; no other table is touched. */
function writeObservationTable(file, runIds, obs, generatedAt) {
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    db.exec(`CREATE TABLE IF NOT EXISTS observation_fields (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, event_id TEXT, event_type TEXT,
      ply INTEGER, side TEXT, domain TEXT NOT NULL, field TEXT NOT NULL, key TEXT NOT NULL, value TEXT, source TEXT, label_origin TEXT NOT NULL,
      rule TEXT, generated_by TEXT NOT NULL, generated_at TEXT NOT NULL)`);
    db.exec("CREATE INDEX IF NOT EXISTS observation_fields_run ON observation_fields (run_id, event_id)");
    db.exec("CREATE INDEX IF NOT EXISTS observation_fields_key ON observation_fields (key)");
    db.exec("BEGIN IMMEDIATE");
    try {
      const del = db.prepare("DELETE FROM observation_fields WHERE run_id = ?");
      for (const r of runIds) del.run(r);
      const ins = db.prepare(`INSERT INTO observation_fields (${OBS_COLUMNS.join(", ")}, generated_by, generated_at) VALUES (${OBS_COLUMNS.map(() => "?").join(", ")}, ?, ?)`);
      let n = 0;
      for (const x of obs) {
        if (!runIds.includes(x.run_id)) continue;
        ins.run(...OBS_COLUMNS.map(c => x[c] == null ? null : c === "value" || (c === "rule" && typeof x[c] !== "string") ? JSON.stringify(x[c]) : c === "ply" ? Number(x[c]) : String(x[c])), TOOL_VERSION, generatedAt);
        n++;
      }
      db.exec("COMMIT");
      return n;
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  } finally { db.close(); }
}

function main() {
  const o = args(process.argv.slice(2));
  const db = new DatabaseSync(path.resolve(o.db), { readOnly: true });
  const rows = collect(db, o.runs);
  if (!rows.length) throw new Error(`No model-vs-model replies found in ${o.db} (excluded: ${rows.mockExcluded} mock, ${rows.technicalExcluded} technical failures)`);
  const ts = loadTypesafe(o.db);
  const exported = o.labels ? JSON.parse(fs.readFileSync(o.labels, "utf8")) : null;
  const obs = observations(db, [...new Set(rows.map(r => r.run_id))], ts, { labels: exported && (exported.labels || exported), socialLogs: o.social });
  for (const r of rows) r.typesafe_coded = ts.has(r.event_id);
  const perEvent = new Map();
  for (const x of obs) perEvent.set(x.event_id, (perEvent.get(x.event_id) || 0) + 1);
  for (const r of rows) r.registry_fields_on_reply = perEvent.get(r.event_id) || 0;
  const cov = coverage(obs, registryFields());
  const summary = summarise(rows);
  const games = {};
  for (const r of rows) {
    const g = games[r.run_id] ||= { white: "", black: "", model: r.model, plies: 0 };
    g[r.side] = `${r.framework} (${r.arm})`; g.plies = Math.max(g.plies, r.ply); g.codeChanged = !!r.code_changed_in_game;
  }
  fs.mkdirSync(o.out, { recursive: true });
  const meta = { db: path.basename(o.db), generatedAt: new Date().toISOString(), games,
    abandonedRepliesExcluded: rows.abandonedReplies, mockExcluded: rows.mockExcluded, technicalExcluded: rows.technicalExcluded, unfinishedRuns: unfinishedRuns(db, Object.keys(games)) };
  const files = {
    "messages.jsonl": rows.map(r => JSON.stringify(r)).join("\n") + "\n",
    "messages.csv": (() => { const cols = Object.keys(rows[0]).filter(k => !["raw_reply", "raw_reasoning", "observation_fields", "first_attempt", "first_raw_reply"].includes(k));
      return [cols.join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\n") + "\n"; })(),
    "summary.json": JSON.stringify({ tool: TOOL_VERSION, ...meta, summary, by_framework: summarise(rows, r => `${r.framework} · ${r.prompt_protocol}`), pairings: summarisePairings(rows) }, null, 2) + "\n",
    "observations.jsonl": obs.map(x => JSON.stringify(x)).join("\n") + "\n",
    "observations.csv": (() => { const cols = OBS_COLUMNS;
      return [cols.join(","), ...obs.map(x => cols.map(c => csvCell(x[c])).join(","))].join("\n") + "\n"; })(),
    "registry-coverage.json": JSON.stringify(cov, null, 2) + "\n",
    "EVIDENCE.md": report(rows, summary, meta) + coverageReport(cov, obs),
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(o.out, name), text);
  // Everything the outputs depend on: this tool's code version, the database (and its write-ahead log, which holds
  // recent writes not yet in the main file), and every other input file.
  const fileHash = f => fs.existsSync(f) ? { file: path.basename(f), sha256: sha(fs.readFileSync(f)) } : null;
  const dbFile = path.resolve(o.db);
  const manifest = { tool: TOOL_VERSION, codeVersion: codeVersion(), generatedAt: meta.generatedAt,
    source: { ...fileHash(dbFile), wal: fileHash(dbFile + "-wal") },
    inputs: { labels: o.labels ? fileHash(path.resolve(o.labels)) : null, social: (o.social || []).map(f => fileHash(path.resolve(f))),
      typesafeCache: fileHash(typesafeCachePath(o.db)) },
    files: Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha(t)])), replies: rows.length,
    abandonedRepliesExcluded: meta.abandonedRepliesExcluded, unfinishedRuns: meta.unfinishedRuns,
    gamesWithCodeChange: Object.entries(games).filter(([, g]) => g.codeChanged).map(([id]) => id) };
  const writeManifest = () => fs.writeFileSync(path.join(o.out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  writeManifest();
  console.log(`${rows.length} replies from ${Object.keys(games).length} games -> ${o.out}`);
  if (o.writeDb) {
    db.close();
    const runIds = [...new Set(rows.map(r => r.run_id))];
    const n = writeObservationTable(path.resolve(o.db), runIds, obs, meta.generatedAt);
    console.log(`${n} observations written to table observation_fields in ${o.db} (runs ${runIds.join(", ")})`);
    // The database changed: record its hashes after the write too, so the manifest matches the file as it now is.
    manifest.sourceAfterWrite = { ...fileHash(dbFile), wal: fileHash(dbFile + "-wal"), observationsWritten: n };
    writeManifest();
  }
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { grader, browserItems, browserRequest, writeObservationTable, armOf, collect, unfinishedRuns, summarise, summarisePairings, observations, socialObservations, coverage, personaFor, typesafeCachePath };

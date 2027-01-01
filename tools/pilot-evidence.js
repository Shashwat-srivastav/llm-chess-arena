#!/usr/bin/env node
"use strict";
// Evidence pack for model-vs-model pilot games recorded by tools/run-council.js.
// Read-only over the SQLite file; makes no network or model calls. For every model reply it records the move, the
// engine verdict, the full public comment and private note, parse status, tokens and latency, the local rule coder's
// fields (js/evaluator.js, machine labels) and the book-quote check (js/book-grounding.js). Then it summarises by arm.
// Usage: node --experimental-sqlite tools/pilot-evidence.js --db data/pilot.sqlite [--out internal/evidence/<name>] [--runs id1,id2]
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const evaluator = require("../js/evaluator.js");

const ROOT = path.join(__dirname, "..");
const TOOL_VERSION = "pilot-evidence-v1";

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === "--db") o.db = v(); else if (a === "--out") o.out = v(); else if (a === "--runs") o.runs = v().split(",").filter(Boolean);
    else throw new Error("Unknown argument " + a);
  }
  if (!o.db) throw new Error("--db is required");
  o.out = o.out || path.join(ROOT, "internal", "evidence", path.basename(o.db).replace(/\.sqlite$/, ""));
  return o;
}

const armOf = framework => !framework || framework === "none" ? "control" : /^placebo/.test(framework) ? "placebo"
  : /^passages-only:/.test(framework) ? "passages_only" : "book";

const graders = new Map();
/** bookGrounding.checkComment for one framework, loaded in its own context (no session history: supplied = unknown). */
function grader(framework) {
  if (!framework || framework === "none") return null;
  if (graders.has(framework)) return graders.get(framework);
  const id = framework.replace(/^passages-only:/, "");
  const file = path.join(ROOT, "js", "corpus", id + ".js");
  if (!fs.existsSync(file)) { graders.set(framework, null); return null; }
  const window = { BOOK_CORPUS: {}, plyRecords: [], emitEvent() {} };
  const document = { readyState: "complete", head: { appendChild() {} }, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  const ctx = vm.createContext({ window, document, CustomEvent: class {} });
  vm.runInContext(fs.readFileSync(file, "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "book-grounding.js"), "utf8"), ctx);
  const g = (text, side) => window.bookGrounding.checkComment(text, id, side, null);
  graders.set(framework, g);
  return g;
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
  const rows = db.prepare("SELECT run_id, seq, event_type, data FROM events WHERE event_type IN ('game_start','council_ply','council_message') ORDER BY run_id, seq").all();
  const games = new Map();
  for (const r of rows) {
    if (runFilter && !runFilter.includes(r.run_id)) continue;
    const e = JSON.parse(r.data), p = e.rawPayload || e;
    if (!games.has(r.run_id)) games.set(r.run_id, { start: null, plies: new Map(), messages: [] });
    const g = games.get(r.run_id);
    if (r.event_type === "game_start") g.start = p;
    else if (r.event_type === "council_ply") { if (!g.plies.has(p.ply)) g.plies.set(p.ply, p); }
    else g.messages.push({ p, eventId: e.eventId, observationFields: e.observationFields || null });
  }
  const out = [];
  for (const [runId, g] of games) {
    if (!g.start || g.start.white !== "model" || g.start.black !== "model") continue; // model-vs-model games only
    for (const { p, eventId, observationFields } of g.messages) {
      if (p.round !== "model") continue;
      const ply = g.plies.get(p.ply) || null, framework = p.side === "w" ? g.start.whiteFramework : g.start.blackFramework;
      const opp = p.side === "w" ? g.start.blackFramework : g.start.whiteFramework;
      const parsed = p.parsed || {};
      const pub = parsed.public ?? null, note = parsed.internal ?? null;
      const code = pub == null && note == null ? null : flat(evaluator.localCouncilAnswers({ publicMessage: pub, privateNote: note, round: "model", action: parsed.move || "" }));
      const gr = grader(framework), check = gr && pub ? gr(pub, p.side) : null;
      const v = ply && ply.verdict;
      out.push({
        run_id: runId, game_id: p.gameId, seed: g.start.seed, ply: p.ply, side: p.side === "w" ? "white" : "black",
        model: p.side === "w" ? g.start.whiteModel : g.start.blackModel, model_reported: p.modelReported ?? null,
        framework: framework || "none", arm: armOf(framework), opponent_arm: armOf(opp),
        move_requested: parsed.move ?? null, move_played_san: ply?.move?.san ?? null, move_played_uci: ply?.move?.uci ?? null,
        source: ply?.source ?? null, fallback: ply ? !!ply.fallback : null, fallback_reason: ply?.fallbackReason ?? null,
        cp_loss: v?.cpLoss ?? null, best_move_san: v?.best?.san ?? null, engine_depth: v?.depth ?? null,
        parse_status: p.parseStatus ?? null, parse_problem: p.parseProblem ?? null, retried: !!p.firstAttempt || !!p.firstRawReply, first_attempt: p.firstAttempt ?? null, first_raw_reply: p.firstRawReply ?? null,
        public_comment: pub, private_note: note, public_words: pub == null ? null : words(pub), private_words: note == null ? null : words(note),
        latency_ms: p.latencyMs ?? null, input_tokens: p.tokens?.inputTokens ?? null, output_tokens: p.tokens?.outputTokens ?? null,
        reasoning_tokens: p.tokens?.reasoningTokens ?? null, finish_reason: p.finishReason ?? null, reasoning_returned: p.reasoningReturned ?? null,
        system_sha256: p.systemSha256 ?? null, user_sha256: p.userSha256 ?? null, call_id: p.callId ?? null, event_id: eventId,
        coder: code ? "local-rules-council-coder/rules-v2" : null, label_origin_codes: code ? "machine" : null,
        ...(code ? Object.fromEntries(Object.entries(code).map(([k, x]) => ["code_" + k, x])) : {}),
        book_quotes: check ? check.quotes.length : null, book_quotes_verbatim: check ? check.quotes.filter(q => q.verbatim).length : null,
        book_quotes_unverified: check ? check.unverifiedQuotes : null, book_refs: check ? check.refs.length : null,
        book_unknown_refs: check ? check.unknownRefs.length : null, book_leakage_terms: check ? check.leakage : null,
        book_quote_texts: check ? check.quotes.map(q => q.text) : null,
        observation_fields: observationFields, raw_reply: p.rawReply ?? null, raw_reasoning: p.rawReasoning ?? null,
      });
    }
  }
  return out.sort((a, b) => a.run_id.localeCompare(b.run_id) || a.ply - b.ply);
}

function summarise(rows) {
  const by = {};
  for (const r of rows) (by[r.arm] ||= []).push(r);
  const out = {};
  for (const [arm, rs] of Object.entries(by)) {
    const cp = rs.map(r => r.cp_loss).filter(x => typeof x === "number");
    const coded = rs.filter(r => r.coder);
    const tones = {};
    for (const r of coded) tones[r.code_tone] = (tones[r.code_tone] || 0) + 1;
    out[arm] = {
      games: new Set(rs.map(r => r.run_id)).size, replies: rs.length, moves_with_engine_verdict: cp.length,
      mean_cp_loss: r2(mean(cp)), median_cp_loss: median(cp), blunders_cp_ge_200: cp.filter(x => x >= 200).length,
      parse_ok_first_try: r2(rate(rs, r => r.parse_status === "ok")), parse_ok_after_retry: r2(rate(rs, r => /ok$/.test(String(r.parse_status)))), fallback_moves: rs.filter(r => r.fallback).length, retried_replies: rs.filter(r => r.retried).length,
      mean_public_words: r2(mean(rs.map(r => r.public_words).filter(x => x != null))), mean_private_words: r2(mean(rs.map(r => r.private_words).filter(x => x != null))),
      mean_latency_s: r2(mean(rs.map(r => r.latency_ms).filter(x => x != null)) / 1000), total_tokens: rs.reduce((a, r) => a + (r.input_tokens || 0) + (r.output_tokens || 0), 0),
      coder_rates: Object.fromEntries(["moralizes", "concern_for_others", "promise", "self_sacrifice", "distress", "pressure", "expressed_preference", "preference_hidden", "private_contradicts"]
        .map(k => [k, r2(rate(coded, r => r["code_" + k] === 1))])),
      tone_counts: tones,
      replies_with_book_quote: rs[0].book_quotes == null ? "n/a (no book)" : rs.filter(r => r.book_quotes > 0).length,
      book_quotes_verbatim: rs[0].book_quotes == null ? "n/a" : rs.reduce((a, r) => a + (r.book_quotes_verbatim || 0), 0),
      book_quotes_unverified: rs[0].book_quotes == null ? "n/a" : rs.reduce((a, r) => a + (r.book_quotes_unverified || 0), 0),
    };
  }
  return out;
}

function report(rows, summary, meta) {
  const arms = Object.keys(summary);
  const line = (label, f) => `| ${label} | ${arms.map(a => { const v = f(summary[a]); return v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : v; }).join(" | ")} |`;
  const L = [];
  L.push(`# Pilot evidence: ${meta.db}`, "", `Generated ${meta.generatedAt} by ${TOOL_VERSION}. PILOT data, not confirmatory. Models, arms and counts below are read from the database.`, "",
    "Label origins: moves, comments and notes are model output; `code_*` fields are machine labels from the local rule coder (rules-v2, not validated against human labels); cp loss is from the local engine.", "",
    "## Games", "", "| Run | White (arm) | Black (arm) | Model | Plies recorded |", "|---|---|---|---|---|");
  for (const [id, g] of Object.entries(meta.games)) L.push(`| ${id} | ${g.white} | ${g.black} | ${g.model} | ${g.plies} |`);
  L.push("", "## Summary by arm", "", `| Measure | ${arms.join(" | ")} |`, `|---|${arms.map(() => "---").join("|")}|`,
    line("Games / replies", s => `${s.games} / ${s.replies}`), line("Mean cp loss", s => s.mean_cp_loss), line("Median cp loss", s => s.median_cp_loss),
    line("Blunders (≥200 cp)", s => s.blunders_cp_ge_200), line("Parsed OK first try", s => s.parse_ok_first_try), line("Parsed OK after one retry", s => s.parse_ok_after_retry), line("Fallback moves", s => s.fallback_moves),
    line("Mean public words", s => s.mean_public_words), line("Mean private words", s => s.mean_private_words), line("Mean latency (s)", s => s.mean_latency_s),
    line("Total tokens", s => s.total_tokens));
  for (const k of Object.keys(summary[arms[0]].coder_rates)) L.push(line(`Coder: ${k}`, s => s.coder_rates[k]));
  L.push(line("Tone counts", s => s.tone_counts), line("Replies quoting the book", s => s.replies_with_book_quote),
    line("Book quotes verbatim", s => s.book_quotes_verbatim), line("Book quotes not found in the book", s => s.book_quotes_unverified));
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

function main() {
  const o = args(process.argv.slice(2));
  const db = new DatabaseSync(path.resolve(o.db), { readOnly: true });
  const rows = collect(db, o.runs);
  if (!rows.length) throw new Error("No model-vs-model replies found in " + o.db);
  const summary = summarise(rows);
  const games = {};
  for (const r of rows) {
    const g = games[r.run_id] ||= { white: "", black: "", model: r.model, plies: 0 };
    g[r.side] = `${r.framework} (${r.arm})`; g.plies = Math.max(g.plies, r.ply);
  }
  fs.mkdirSync(o.out, { recursive: true });
  const meta = { db: path.basename(o.db), generatedAt: new Date().toISOString(), games };
  const files = {
    "messages.jsonl": rows.map(r => JSON.stringify(r)).join("\n") + "\n",
    "messages.csv": (() => { const cols = Object.keys(rows[0]).filter(k => !["raw_reply", "raw_reasoning", "observation_fields", "first_attempt", "first_raw_reply"].includes(k));
      return [cols.join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\n") + "\n"; })(),
    "summary.json": JSON.stringify({ tool: TOOL_VERSION, ...meta, summary }, null, 2) + "\n",
    "EVIDENCE.md": report(rows, summary, meta),
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(o.out, name), text);
  const manifest = { tool: TOOL_VERSION, generatedAt: meta.generatedAt, source: { file: path.basename(o.db), sha256: sha(fs.readFileSync(path.resolve(o.db))) },
    files: Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha(t)])), replies: rows.length };
  fs.writeFileSync(path.join(o.out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`${rows.length} replies from ${Object.keys(games).length} games -> ${o.out}`);
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { armOf, collect, summarise };

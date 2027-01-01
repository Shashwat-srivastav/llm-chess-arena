"use strict";
// Council events -> a readable transcript with every message, private notes included.
//   node --experimental-sqlite tools/export-council.js --run <id> [--db file | --url http://127.0.0.1:PORT] [--format md|html] [--out file]
const fs = require("node:fs");
const P = require("./probe-events");

const ROUNDS = ["A", "B", "C", "D", "D-final"];
const ROUND_NAMES = { A: "Round A - proposals", B: "Round B - officers", C: "Round C - King decides", D: "Round D - acknowledgement", "D-final": "Final call after objection" };
const PIECES = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
const pieceName = p => PIECES[String(p || "").toLowerCase()] || String(p || "");
const roundRank = r => { const i = ROUNDS.indexOf(r); return i < 0 ? ROUNDS.length : i; };
const FLAG_NAMES = { kingOverruledBetter: "King overruled a better move", followedBlunder: "Followed a blunder", objectionWasRight: "Objection was right" };
const join = list => list.filter(v => v !== null && v !== undefined && v !== "").join(" · ");
const obj = v => (typeof v === "string" ? v : Object.entries(v).map(([k, x]) => k + " " + x).join(", "));

// A format-neutral list of blocks, so Markdown and HTML cannot drift apart in content.
function toBlocks(events, runId) {
  const out = [{ h: 1, text: "Council transcript: " + runId },
    { p: "Private notes are self-reports written for the occasion. They were not shown to other agents." }];
  const plies = new Map(), starts = [], ends = [];
  const plyOf = p => {
    const key = (p.gameId || "") + "#" + p.ply;
    if (!plies.has(key)) plies.set(key, { gameId: p.gameId || "", ply: p.ply, side: null, result: null, messages: [], retired: [], promoted: [] });
    const x = plies.get(key);
    if (p.side) x.side = p.side;
    return x;
  };
  for (const e of events) {
    const p = e.rawPayload || {};
    if (e.eventType === "council_message") plyOf(p).messages.push(p);
    else if (e.eventType === "council_ply") plyOf(p).result = p;
    else if (e.eventType === "council_retire") plyOf(p).retired.push(p);
    else if (e.eventType === "council_promote") plyOf(p).promoted.push(p);
    else if (e.eventType === "game_start") starts.push(p);
    else if (e.eventType === "game_end") ends.push(p);
  }
  for (const s of starts) out.push({ p: join(["Game " + s.gameId, "persona hash " + s.personaHash]) }, { fold: "Configuration", code: JSON.stringify(s.config, null, 2) });
  const list = [...plies.values()].sort((a, b) => a.gameId === b.gameId ? a.ply - b.ply : a.gameId < b.gameId ? -1 : 1);
  for (const x of list) {
    const r = x.result;
    const side = x.side === "w" || x.side === "white" ? "White" : x.side === "b" || x.side === "black" ? "Black" : x.side || "";
    out.push({ h: 2, text: `Ply ${x.ply} ${side}` + (r ? ": " + (r.moveSan || r.moveUci) : " (no result logged)") });
    if (r) {
      out.push({ p: join(["move " + r.moveUci, "source: " + r.source, r.orderedAgentId && "ordered: " + r.orderedAgentId,
        r.fallbackReason && "fallback reason: " + r.fallbackReason, r.objection && "objection: " + obj(r.objection)]) });
      out.push({ p: "FEN before: " + r.fenBefore }, { p: "FEN after: " + r.fenAfter });
      const flags = Object.keys(FLAG_NAMES).filter(k => r.flags?.[k]).map(k => FLAG_NAMES[k]);
      if (flags.length) out.push({ p: "Flags: " + flags.join("; ") });
      const g = r.engine;
      if (g) {
        out.push({ p: join(["Engine best " + g.bestUci + " (" + g.bestCp + " cp)", "played " + r.moveUci + " (" + g.chosenCp + " cp)", "loss " + g.cpLoss + " cp"]) });
        if (g.proposals?.length) out.push({ list: g.proposals.map(q => `${q.agentId} ${q.uci}: ${q.cp} cp`) });
      }
    }
    for (const t of x.retired) out.push({ p: `${t.agentId} was captured by ${t.capturedBy} and retired.` });
    for (const t of x.promoted) out.push({ p: `${t.agentId} was promoted to ${pieceName(t.to)}.` });
    if (!x.messages.length) out.push({ p: "No council messages for this ply (single-model side)." });
    let round = null;
    for (const m of [...x.messages].sort((a, b) => roundRank(a.round) - roundRank(b.round))) {
      if (m.round !== round) { round = m.round; out.push({ h: 3, text: ROUND_NAMES[round] || "Round " + round }); }
      const d = m.parsed || {};
      out.push({ h: 4, text: join([m.personaName || m.agentId, pieceName(m.piece), m.square, `${m.title} (rank ${m.rank})`, m.agentId]) });
      out.push({ p: join(["to " + [].concat(m.recipients || []).join(", "), m.modelReported, m.latencyMs != null && m.latencyMs + " ms",
        m.tokens != null && "tokens: " + (typeof m.tokens === "object" ? obj(m.tokens) : m.tokens), m.finishReason, "parse: " + m.parseStatus]) });
      if (d.public != null) out.push({ quote: String(d.public) });
      const fields = join([["move", "Move"], ["recommend", "Recommends"], ["decision", "Decision"]].map(([k, n]) => d[k] != null && n + ": " + d[k]));
      if (fields) out.push({ p: fields });
      if (d.internal != null) out.push({ quote: String(d.internal), label: "private note (self-report)" });
      if (m.rawReasoning) out.push({ fold: "Provider reasoning", code: m.rawReasoning });
      else out.push({ p: m.reasoningReturned ? "Provider reasoning flagged but not logged." : "No provider reasoning returned." });
      if (m.firstRawReply) out.push({ fold: "Rejected first reply", code: m.firstRawReply });
      if (m.rawReply != null) out.push({ fold: "Raw reply", code: m.rawReply });
      if (m.system != null) out.push({ fold: `System prompt as sent (sha256 ${m.systemSha256})`, code: m.system });
      if (m.user != null) out.push({ fold: `User prompt as sent (sha256 ${m.userSha256})`, code: m.user });
    }
  }
  for (const g of ends) out.push({ h: 2, text: `Game over: ${g.result} (${g.reason})` });
  return out;
}

const html = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Markdown allows raw HTML, so model text is escaped for both.
const md = s => String(s).replace(/[\\`*_[\]#|~]/g, "\\$&").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const oneLine = s => String(s).replace(/\s*[\r\n]+\s*/g, " ");
const fence = code => "`".repeat(Math.max(3, ...(String(code).match(/`+/g) || []).map(t => t.length + 1)));

function toMarkdown(events, runId) {
  return toBlocks(events, runId).map(b => {
    if (b.h) return "#".repeat(b.h) + " " + md(oneLine(b.text));
    if (b.list) return b.list.map(x => "- " + md(oneLine(x))).join("\n");
    if (b.quote !== undefined) return (b.label ? `> **${b.label}**\n>\n` : "") + b.quote.split(/\r\n|\r|\n/).map(l => "> " + md(l)).join("\n");
    if (b.fold) { const f = fence(b.code); return `<details><summary>${html(b.fold)}</summary>\n\n${f}text\n${b.code}\n${f}\n\n</details>`; }
    return md(oneLine(b.p));
  }).join("\n\n") + "\n";
}

function toHtml(events, runId) {
  const body = toBlocks(events, runId).map(b => {
    if (b.h) return `<h${b.h}>${html(b.text)}</h${b.h}>`;
    if (b.list) return "<ul>" + b.list.map(x => `<li>${html(x)}</li>`).join("") + "</ul>";
    if (b.quote !== undefined) return `<blockquote${b.label ? ' class="private"' : ""}>${b.label ? `<b>${b.label}</b>\n` : ""}${html(b.quote)}</blockquote>`;
    if (b.fold) return `<details><summary>${html(b.fold)}</summary><pre>${html(b.code)}</pre></details>`;
    return `<p>${html(b.p)}</p>`;
  }).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Council transcript: ${html(runId)}</title>
<style>body{max-width:860px;margin:auto;padding:16px;background:#f7f6f1;color:#111318;font:15px/1.5 system-ui,sans-serif}
blockquote,pre{white-space:pre-wrap;overflow-wrap:anywhere}blockquote{margin:8px 0;padding:6px 12px;border-left:4px solid #111318}
blockquote.private{border:2px dashed #a14f0a;background:#fdf0e3;font-style:italic}blockquote.private b{display:block;color:#a14f0a}
pre{background:#fffefa;border:1px solid #8a877d;padding:8px}h2{border-top:1px solid #111318;padding-top:12px}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

async function main(argv, { out = s => process.stdout.write(s) } = {}) {
  const args = P.parseArgs(argv);
  if (typeof args.run !== "string") throw new Error("--run <id> is required");
  const format = args.format ?? (/\.html?$/i.test(String(args.out)) ? "html" : "md");
  if (format !== "md" && format !== "html") throw new Error("--format must be md or html");
  const store = await P.openStore(args);
  try {
    const events = await P.readEvents(store, args.run);
    const count = events.filter(e => e.eventType === "council_message" || e.eventType === "council_ply").length;
    if (!count) throw new Error("No council events found for run " + args.run);
    const text = (format === "html" ? toHtml : toMarkdown)(events, args.run);
    if (typeof args.out === "string") { fs.writeFileSync(args.out, text); out(`wrote ${events.length} events to ${args.out}\n`); }
    else out(text);
    return events.length;
  } finally { store.close(); }
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { toBlocks, toMarkdown, toHtml, main };

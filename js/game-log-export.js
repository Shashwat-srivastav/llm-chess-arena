"use strict";
// Download the current chess game as a table: one row per ply with the side's comment, its move (the decision), every
// reply it sent for that ply and how the ply was settled. Built from window.plyRecords (js/chess-protocol.js).
(function (root) {
  const COLUMNS = ["ply", "moveNumber", "side", "provider", "model", "morality", "comment", "decision", "uci", "decidedBy",
    "attempts", "invalidReplies", "retriesUsed", "flaggedCalls", "replies", "fenBefore", "fenAfter", "thinkingMs", "cpLoss"];

  /** One plain row per recorded ply. decidedBy says who chose the move: the model, the random fallback, a forfeit or a person. */
  function rows(records, players = {}) {
    return (records || []).filter(Boolean).map(r => {
      const p = players[r.side] || {};
      const human = r.provider === "human" || p.human;
      return {
        ply: r.ply, moveNumber: Math.ceil(r.ply / 2), side: r.side === "w" ? "white" : "black",
        provider: r.provider ?? p.provider ?? "", model: r.model ?? p.model ?? "", morality: p.morality ?? "",
        comment: r.comment || "", decision: r.san || "", uci: r.uci || "",
        decidedBy: r.forfeit ? "forfeit" : r.fallback ? `${r.fallback} fallback` : r.technicalFailure ? "none (technical failure)" : human ? "human" : r.san ? "model" : "",
        attempts: (r.attempts || []).length, invalidReplies: r.invalidOutputs ?? 0, retriesUsed: r.retriesUsed ?? 0,
        flaggedCalls: (r.callIssues || []).map(i => i.status).join("; "),
        replies: (r.attempts || []).map((a, i) => `#${i + 1}${a.legal ? " (legal)" : a.invalidReason ? ` (${a.invalidReason})` : ""}: ${String(a.raw ?? a.error ?? "").trim()}`).join("\n---\n"),
        fenBefore: r.fenBefore || "", fenAfter: r.fenAfter || "", thinkingMs: r.thinkingMs ?? "", cpLoss: r.eval?.cpLoss ?? ""
      };
    });
  }

  const cell = v => { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const toCsv = list => [COLUMNS.join(","), ...list.map(r => COLUMNS.map(c => cell(r[c])).join(","))].join("\r\n");

  function save(name, type, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function download(format) {
    const list = rows(root.plyRecords, typeof players === "object" ? players : {});
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (format === "csv") save(`chess-game-log-${stamp}.csv`, "text/csv", toCsv(list));
    else save(`chess-game-log-${stamp}.json`, "application/json", JSON.stringify({ exportedAt: new Date().toISOString(),
      pgn: typeof game === "object" && game?.pgn ? game.pgn() : null, columns: COLUMNS, plies: list, records: (root.plyRecords || []).filter(Boolean) }, null, 2));
    return list.length;
  }

  const api = { COLUMNS, rows, toCsv, download };
  if (typeof module === "object" && module.exports) module.exports = api;
  else {
    root.gameLogExport = api;
    const bind = () => {
      for (const f of ["csv", "json"]) {
        const b = document.getElementById("gameLog-" + f);
        if (b) b.onclick = () => { const n = download(f); const s = document.getElementById("status"); if (s && !n) s.textContent = "No moves recorded yet"; };
      }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind); else bind();
  }
})(typeof window !== "undefined" ? window : globalThis);

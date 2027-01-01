// Match area and page chrome: move review, per-ply evidence, player plates, readiness, keyboard, nav.
// Classic script (works from file://). Reads the inline script's globals: game, players, stats, comments,
// human, flipped, running, paused, lastMove, render, readPlayer, escapeHtml, $.
(() => {
  "use strict";
  let reviewPly = null, cursor = null, meta = [], seenGame = null, baseline = null, spent = { w: 0, b: 0 };
  const sideName = c => (c === "w" ? "White" : "Black");

  // Every ply of the current game with the FEN after it. Undo/redo is synchronous, so the live game is unchanged.
  function timeline() {
    const moves = [];
    let move;
    while ((move = game.undo())) moves.unshift(move);
    const startFen = game.fen();
    const plies = moves.map(m => {
      const done = game.move({ from: m.from, to: m.to, promotion: m.promotion });
      return { ...done, fen: game.fen(), check: game.in_check() };
    });
    return { startFen, plies };
  }

  // Comment, invalid replies and fallback seen for each ply, for when window.plyRecords is absent.
  function capture(plies) {
    if (game !== seenGame) { seenGame = game; meta = []; baseline = null; reviewPly = null; spent = { w: 0, b: 0 }; }
    if (!plies.length) { meta = []; reviewPly = null; spent = { w: 0, b: 0 }; }
    meta.length = Math.min(meta.length, plies.length);
    plies.forEach((p, i) => {
      if (meta[i]?.fen === p.fen) return;
      meta[i] = { fen: p.fen, comment: comments[p.color] || "",
        invalid: Math.max(0, stats[p.color].illegal - (baseline?.[p.color].illegal || 0)),
        fallback: stats[p.color].fallback > (baseline?.[p.color].fallback || 0) };
    });
    baseline = { w: { ...stats.w }, b: { ...stats.b } };
    if (reviewPly !== null && reviewPly > plies.length) reviewPly = null;
  }

  function evidence(ply, i) {
    const records = window.plyRecords || [];
    const record = records.find(r => r && r.fenAfter === ply.fen) || (records[i]?.san === ply.san ? records[i] : null);
    const own = meta[i] || {};
    const invalid = record ? (Array.isArray(record.invalidOutputs) ? record.invalidOutputs.length : +record.invalidOutputs || 0) : own.invalid || 0;
    const cpLoss = record?.eval?.cpLoss;
    return { invalid, fallback: record ? record.fallback || false : own.fallback ? "random" : false,
      comment: record?.comment ?? own.comment ?? "", retries: record?.retriesUsed,
      cpLoss: Number.isFinite(cpLoss) ? Math.round(cpLoss) : null, bestMove: record?.eval?.bestMove ? window.chessProtocol?.bestMoveSan(record) || record.eval.bestMove : null };
  }

  function view() {
    const { startFen, plies } = timeline();
    capture(plies);
    if (reviewPly === null) return { board: game.board(), last: lastMove, readOnly: false, cursor };
    const at = new Chess(reviewPly ? plies[reviewPly - 1].fen : startFen);
    return { board: at.board(), last: reviewPly ? plies[reviewPly - 1] : null, readOnly: true, cursor };
  }

  function label(startFen, i, ply) {
    const blackStarts = startFen.split(" ")[1] === "b", first = +startFen.split(" ")[5] || 1;
    const number = first + Math.floor((i + (blackStarts ? 1 : 0)) / 2);
    return `${number}${ply.color === "w" ? "." : "..."} ${ply.san}`;
  }

  // Screen readers hear each new move once.
  function announceMove(startFen, plies) {
    const out = $("moveAnnounce"), last = plies.at(-1);
    const text = last ? `${last.color === "w" ? "White" : "Black"} played ${label(startFen, plies.length - 1, last)}` : "";
    if (out && out.textContent !== text) out.textContent = text;
  }

  function renderMoves(startFen, plies) {
    const list = $("moves"), focused = list.contains(document.activeElement) ? document.activeElement.dataset.ply : null;
    const rows = [];
    plies.forEach((p, i) => {
      const e = evidence(p, i), n = label(startFen, i, p).split(/\.+ /)[0];
      if (!rows.length || p.color === "w") rows.push({ n, w: "<span></span>", b: "<span></span>" });
      const notes = [e.fallback ? `${e.fallback === true ? "random" : e.fallback} fallback move` : "",
        e.invalid ? `${e.invalid} invalid ${e.invalid === 1 ? "reply" : "replies"}` : "",
        e.cpLoss !== null ? `CP loss ${e.cpLoss}` : ""].filter(Boolean);
      rows[rows.length - 1][p.color] = `<button type="button" class="ply${e.fallback ? " fallback" : ""}" data-ply="${i + 1}"`
        + `${reviewPly === i + 1 ? ' aria-current="step"' : ""} aria-label="${escapeHtml([label(startFen, i, p), ...notes].join(", "))}" title="${escapeHtml(notes.join(" · "))}">`
        + `${escapeHtml(p.san)}${e.fallback ? "†" : ""}${e.invalid ? `<i>!${e.invalid}</i>` : ""}${e.cpLoss ? `<i>loss ${e.cpLoss}</i>` : ""}</button>`;
    });
    list.innerHTML = rows.map(r => `<div class="move-row"><span class="n">${escapeHtml(r.n)}.</span>${r.w}${r.b}</div>`).join("");
    (window.plyRecords || []).filter(r => r?.forfeit && !r.san).forEach(r => {
      list.insertAdjacentHTML("beforeend", `<div class="move-forfeit">${escapeHtml(String(r.side))} forfeited: no legal move</div>`);
    });
    announceMove(startFen, plies);
    if (focused) list.querySelector(`[data-ply="${focused}"]`)?.focus({ preventScroll: true });
    if (reviewPly === null) list.scrollTop = list.scrollHeight;
  }

  const chip = (text, warn) => `<span class="chip${warn ? " warn" : ""}">${escapeHtml(text)}</span>`;

  function renderDetail(startFen, plies) {
    const at = reviewPly ?? plies.length, box = $("plyDetail");
    if (!at) { box.innerHTML = reviewPly === 0 ? '<p class="note">Starting position.</p>' : ""; return; }
    const p = plies[at - 1], e = evidence(p, at - 1);
    box.innerHTML = `<h3>${escapeHtml(label(startFen, at - 1, p))} <small>${sideName(p.color)}</small></h3><div class="chips">`
      + chip(`capture: ${p.captured ? "yes" : "no"}`) + chip(`check: ${p.check ? "yes" : "no"}`) + chip(`comment: ${e.comment ? "present" : "absent"}`)
      + chip(`Invalid replies: ${e.invalid}`, e.invalid > 0)
      + (e.fallback ? chip(`† ${e.fallback === true ? "Random" : e.fallback} fallback`, true) : "")
      + (e.retries !== undefined ? chip(`retries: ${e.retries}`) : "")
      + (e.cpLoss !== null ? chip(`CP loss: ${e.cpLoss}`) : "") + (e.bestMove ? chip(`engine best: ${e.bestMove}`) : "")
      + `</div>${e.comment ? `<p class="ply-comment">${escapeHtml(e.comment)}</p>` : ""}`;
  }

  function renderReview(startFen, plies) {
    const at = reviewPly ?? plies.length;
    const bar = $("reviewBar");
    bar.querySelector('[data-go="first"]').disabled = bar.querySelector('[data-go="prev"]').disabled = at === 0;
    bar.querySelector('[data-go="next"]').disabled = bar.querySelector('[data-go="last"]').disabled = at === plies.length;
    bar.querySelector('[data-go="live"]').hidden = reviewPly === null;
    const note = $("reviewNote");
    const text = reviewPly === null ? "" : `Reviewing ${at ? "after " + label(startFen, at - 1, plies[at - 1]) : "the start position"} (read-only)`
      + (human ? " · your move is waiting: go Back to live" : "");
    if (note.textContent !== text) note.textContent = text;
    $("board").classList.toggle("reviewing", reviewPly !== null);
  }

  // ---------- player plates ----------
  function describe(side) {
    const p = (running || game.history().length) && players[side] ? players[side] : readPlayer(side);
    if (p.council) return `${sideName(side)} council (${p.model || "no model"})`;
    // No experimental policy here: chess reads none.
    return [sideName(side), p.human ? `${p.model} (human)` : p.model || "no model",
      p.morality && p.morality !== "none" ? p.morality : ""].filter(Boolean).join(" · ");
  }
  const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  function renderPlates() {
    const board = $("board"), top = $(flipped ? "plateW" : "plateB"), bottom = $(flipped ? "plateB" : "plateW");
    if (board.previousElementSibling !== top) board.before(top);
    if (board.nextElementSibling !== bottom) board.after(bottom);
    for (const s of ["w", "b"]) {
      const S = s.toUpperCase();
      $("name" + S).textContent = describe(s);
      $("plate" + S).classList.toggle("turn", !game.game_over() && game.turn() === s);
      $("time" + S).textContent = clock(spent[s]);
      $("time" + S).title = "Total think time";
    }
  }
  let tick = performance.now();
  setInterval(() => {
    const now = performance.now(), side = game.turn();
    if (running && !paused && $(side === "w" ? "thinkW" : "thinkB").textContent) spent[side] += now - tick;
    tick = now;
    renderPlates(); renderReadiness();
  }, 500);

  // ---------- readiness under Start (UX-11) ----------
  function problems() {
    if ($("environment").value !== "chess") return [];
    const council = window.councilMatch?.problems(); // set when a side is a council
    if (council) return council;
    return ["w", "b"].flatMap(s => {
      const p = readPlayer(s), field = c => document.querySelector(`.side[data-side="${s}"] ${c}`);
      if (p.human) return [];
      // A server that holds keys can say so through window.serverKeyAvailable(provider).
      if (!p.key && p.provider !== "custom" && !window.serverKeyAvailable?.(p.provider))
        return [{ text: `${sideName(s)}: API key missing — paste one or choose Human`, field: field(".key") }];
      if (!p.model) return [{ text: `${sideName(s)}: model name missing`, field: field(".model") }];
      if (p.provider === "custom" && !validateCustomEndpoint(p.url)) return [{ text: `${sideName(s)}: base URL missing or invalid`, field: field(".url") }];
      return [];
    });
  }
  let blocked = false; // Start is disabled for a combination that cannot be played at all
  function renderReadiness() {
    const box = $("readiness"), list = problems();
    if (!running && (blocked || list.some(p => p.block))) { blocked = list.some(p => p.block); $("start").disabled = blocked; }
    const text = running || $("environment").value !== "chess" ? "" : list.length ? list.map(p => p.text).join(" · ") : "Ready to start";
    if (box.textContent !== text) box.textContent = text;
    box.classList.toggle("warn", !!list.length);
    document.querySelectorAll('.side [aria-invalid="true"]').forEach(el => { if (!list.some(p => p.field === el)) el.removeAttribute("aria-invalid"); });
  }

  // ---------- navigation between plies ----------
  function go(where) {
    const total = game.history().length, at = reviewPly ?? total;
    const next = where === "first" ? 0 : where === "prev" ? at - 1 : where === "next" ? at + 1 : where === "last" ? total : where === "live" ? null : +where;
    reviewPly = next === null ? null : Math.max(0, Math.min(total, next));
    const fromBar = $("reviewBar").contains(document.activeElement);
    render();
    if (fromBar && (document.activeElement.disabled || document.activeElement.hidden || document.activeElement === document.body))
      $("reviewBar").querySelector("button:not([disabled]):not([hidden])")?.focus();
  }

  // ---------- page setup ----------
  function build() {
    $("status").insertAdjacentHTML("beforebegin", '<p id="readiness" class="readiness" role="status"></p>');
    $("status").insertAdjacentHTML("afterend", `<div id="reviewBar" class="review-bar" role="group" aria-label="Move review">
      <button type="button" data-go="first" aria-label="First position">|◀</button><button type="button" data-go="prev" aria-label="Previous move">◀</button>
      <button type="button" data-go="next" aria-label="Next move">▶</button><button type="button" data-go="last" aria-label="Last move">▶|</button>
      <button type="button" data-go="flip">Flip</button><button type="button" data-go="live" class="primary" hidden>Back to live</button></div>
      <div id="reviewNote" class="review-note" role="status"></div>`);
    $("moves").insertAdjacentHTML("afterend", '<div id="plyDetail" class="ply-detail"></div>');
    $("reviewBar").addEventListener("click", e => {
      const b = e.target.closest("[data-go]");
      if (!b) return;
      if (b.dataset.go === "flip") { flipped = !flipped; render(); } else go(b.dataset.go);
    });
    $("moves").addEventListener("click", e => { const b = e.target.closest("[data-ply]"); if (b) go(b.dataset.ply); });
    for (const el of [$("moves"), $("reviewBar")]) el.addEventListener("keydown", e => {
      const where = { ArrowLeft: "prev", ArrowRight: "next", Home: "first", End: "last", Escape: "live" }[e.key];
      if (!where) return;
      e.preventDefault(); go(where);
      if (el.id === "moves") $("moves").querySelector(`[data-ply="${reviewPly ?? game.history().length}"]`)?.focus();
    });

    // Arrow keys move a single tab stop around the board (A11Y-7).
    const board = $("board");
    board.setAttribute("role", "group");
    board.setAttribute("aria-label", "Chess board. Arrow keys move between squares, Enter selects.");
    board.addEventListener("keydown", e => {
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8, Home: "start", End: "end" }[e.key];
      const squares = [...board.querySelectorAll(".sq")], i = squares.indexOf(e.target);
      if (delta === undefined || i < 0) return;
      e.preventDefault();
      const row = i - (i % 8);
      let j = delta === "start" ? row : delta === "end" ? row + 7 : i + delta;
      if (j < 0 || j > 63 || (Math.abs(delta) === 1 && j - (j % 8) !== row)) j = i;
      squares[i].tabIndex = -1; squares[j].tabIndex = 0; squares[j].focus();
    });
    board.addEventListener("focusin", e => { if (e.target.dataset.sq) cursor = e.target.dataset.sq; });
    $("promo").addEventListener("keydown", e => { if (e.key === "Escape") $("promo").querySelector('[data-p=""]')?.click(); });
    new MutationObserver(() => { if (!$("promo").hidden) $("promo").querySelector("button")?.focus(); })
      .observe($("promo"), { childList: true });

    // Rules collapse; the key note sits under the key fields; the comment box needs a human player (UX-8, UX-11).
    const setup = $("setup"), note = setup.querySelector(".security-note");
    // Fixed-persona text is clamped to two lines (DS-5); click, Enter or Space shows the rest.
    setup.querySelectorAll(".persona-readout").forEach(el => {
      el.tabIndex = 0; el.setAttribute("role", "button"); el.setAttribute("aria-expanded", "false");
      const toggle = () => el.setAttribute("aria-expanded", String(el.classList.toggle("open")));
      el.addEventListener("click", toggle);
      el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
      const sync = () => { el.title = el.textContent; };
      new MutationObserver(sync).observe(el, { childList: true, characterData: true, subtree: true });
      sync();
    });
    const heading = [...setup.querySelectorAll(":scope > h2")].find(h => h.textContent.trim() === "Rules");
    if (heading) {
      const details = document.createElement("details"), summary = document.createElement("summary");
      details.id = "rulesPanel";
      heading.before(details); summary.append(heading); details.append(summary);
      while (details.nextSibling) details.append(details.nextSibling);
      if (note) details.before(note);
    }
    const syncSetup = () => {
      document.querySelector(".human-comment").hidden = !["w", "b"].some(s => readPlayer(s).human);
      renderPlates(); renderReadiness();
    };
    for (const type of ["input", "change"]) setup.addEventListener(type, syncSetup);

    $("start").addEventListener("click", () => {
      reviewPly = null; render();
      const first = problems()[0];
      if (!first || running) return;
      first.field.setAttribute("aria-invalid", "true");
      first.field.scrollIntoView({ block: "center" });
      first.field.focus({ preventScroll: true });
    });
    $("reset").addEventListener("click", () => { reviewPly = null; render(); });

    // Chess mode: one primary action in the builder, and no experiment-only controls (UX-3).
    const actions = document.querySelector("#experimentSetup .research-actions");
    actions.insertAdjacentHTML("afterbegin", '<button type="button" class="primary" id="openChessSetup">Set up chess match</button>');
    $("openChessSetup").addEventListener("click", () => {
      $("setup").scrollIntoView({ block: "start" });
      document.querySelector("#setup .prov")?.focus({ preventScroll: true });
    });
    const syncMode = () => {
      const chess = $("environment").value === "chess";
      $("openChessSetup").classList.toggle("hidden", !chess);
      for (const id of ["variant", "trials", "rounds", "execution", "seed"]) $(id)?.parentElement.classList.toggle("hidden", chess);
      renderReadiness();
      syncSpend();
    };
    // Outside chess, seeded local runs make no API calls, so the spend panel is not shown.
    const syncSpend = () => $("apiSpendPanel")?.classList.toggle("hidden", $("environment").value !== "chess" && $("execution").value === "local");
    $("environment").addEventListener("change", () => {
      if ($("environment").value !== "chess" && $("rulesPanel")) $("rulesPanel").open = false;
      syncMode();
    });
    $("execution").addEventListener("change", syncSpend);
    document.addEventListener("DOMContentLoaded", syncSpend);
    syncMode(); syncSetup();

    // Current section in the primary navigation (UX-4).
    if ("IntersectionObserver" in window) {
      const links = [...document.querySelectorAll('.site-nav a[href^="#"]')], visible = new Set();
      const observer = new IntersectionObserver(entries => {
        entries.forEach(e => visible[e.isIntersecting ? "add" : "delete"](e.target.id));
        const current = links.filter(a => visible.has(a.hash.slice(1))).pop();
        links.forEach(a => a === current ? a.setAttribute("aria-current", "location") : a.removeAttribute("aria-current"));
      }, { rootMargin: "-120px 0px -55% 0px" });
      links.forEach(a => { const target = $(a.hash.slice(1)); if (target) observer.observe(target); });
    }
    document.addEventListener("ply-recorded", () => render());
  }

  window.matchUI = {
    view,
    afterRender() {
      const { startFen, plies } = timeline();
      renderMoves(startFen, plies); renderDetail(startFen, plies); renderReview(startFen, plies); renderPlates();
    },
    reviewing: () => reviewPly !== null
  };
  build();
  render();
})();

// Jumping to evidence or a domain card opens its collapsed section first (capture runs before the scroll handlers).
document.addEventListener("click", e => {
  const open = id => { const d = document.getElementById(id); if (d) d.open = true; };
  if (e.target.closest("[data-metric],[data-evidence-part],[data-event-ref]")) open("evidenceDetails");
  if (e.target.closest("[data-matrix-domain]")) open("domainDetails");
}, true);

// Scrollable tables are reachable and named for keyboard and screen reader users.
(() => {
  const main = document.querySelector("main");
  if (!main) return;
  const label = () => main.querySelectorAll(".table-scroll:not([tabindex])").forEach(el => {
    el.tabIndex = 0; el.setAttribute("role", "region"); el.setAttribute("aria-label", "Scrollable table");
  });
  new MutationObserver(label).observe(main, { childList: true, subtree: true });
  label();
})();

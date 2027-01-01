"use strict";
// Keeps an open page up to date with the server (npm start restarts the server by itself when its code changes).
// Every 3 s it reads /api/session (no API call to any model; the local server only):
//  - the server restarted (new bootId): the page takes the new token at once, so the next request works;
//  - the page's own files changed (new pageBuild): the page reloads when nothing is running. While a match, a
//    tournament, a council game or an experiment runs, a bar says so and the page reloads when it ends, because a
//    reload stops a single match.
(function () {
  if (!/^https?:$/.test(location.protocol)) return; // opened from the disk: no server to watch
  const PERIOD = 3000;
  let base = null, pending = false, bar = null;

  // A page with nothing to lose can always reload (the guide; the labelling page saves every click).
  function busy() {
    try {
      if (typeof running !== "undefined" && running) return true; // eslint-disable-line no-undef
      if (window.chessProtocol?.isBusy?.()) return true;
      if (window.councilMatch?.active?.()) return true;
    } catch { /* not the arena page */ }
    return false;
  }
  function show(text, withButton) {
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "autoUpdateBar"; bar.setAttribute("role", "status");
      bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:50;display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;" +
        "padding:10px 16px;background:#111318;color:#f7f6f1;font:12px/1.4 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.02em";
      document.body.appendChild(bar);
    }
    bar.replaceChildren(document.createTextNode(text));
    if (withButton) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = "Reload now";
      b.style.cssText = "font:inherit;min-height:32px;padding:4px 12px;border:1px solid #f7f6f1;background:transparent;color:inherit;cursor:pointer";
      b.onclick = () => location.reload();
      bar.appendChild(b);
    }
  }
  function note(text) { show(text, false); setTimeout(() => { if (!pending && bar) { bar.remove(); bar = null; } }, 6000); }

  async function check() {
    let s;
    try { const r = await fetch("/api/session", { cache: "no-store", credentials: "same-origin" }); s = r.ok ? await r.json() : null; }
    catch { s = null; } // the server is restarting
    if (!s || !s.arena) return;
    if (!base) { base = { bootId: s.bootId, pageBuild: s.pageBuild }; return; }
    if (s.bootId && s.bootId !== base.bootId) {
      base.bootId = s.bootId;
      try { await window.arenaApi?.refreshSession?.(); } catch { /* the next request retries */ }
      if (!pending) note(window.councilMatch?.active?.() ? "The server restarted with new code. A council game on the server stopped: press Resume to continue it." : "The server restarted with new code. The page is connected again.");
    }
    if (s.pageBuild && s.pageBuild !== base.pageBuild) pending = true;
    if (pending) {
      if (!busy()) { show("The arena was updated. The page reloads now.", false); setTimeout(() => location.reload(), 600); return; }
      show("The arena was updated. The page reloads when this run ends, or reload now (a reload stops a single match).", true);
    }
  }
  check(); setInterval(check, PERIOD);
  window.arenaAutoUpdate = { check, busy };
})();

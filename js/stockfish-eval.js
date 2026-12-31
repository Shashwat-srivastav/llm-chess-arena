/* Stockfish in a Web Worker. window.stockfishEval.analyse(fen, {depth}) -> Promise<{cp, mate, bestMove, depth}>.
   cp and mate are from the side to move (UCI convention); cp is null when the score is a mate. */
(function () {
  const BUNDLE = "vendor/stockfish/stockfish-bundle.js";
  let worker = null, ready = null, listener = null, queue = Promise.resolve();

  function loadBundle() {
    if (window.STOCKFISH_BUNDLE) return Promise.resolve(window.STOCKFISH_BUNDLE);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = BUNDLE;
      s.onload = () => window.STOCKFISH_BUNDLE ? resolve(window.STOCKFISH_BUNDLE) : reject(new Error("Stockfish bundle is empty"));
      s.onerror = () => { s.remove(); reject(new Error("Could not load " + BUNDLE)); };
      document.head.appendChild(s);
    });
  }
  function dispose() { worker?.terminate(); worker = null; ready = null; listener = null; }
  // Send commands and collect output lines until done(line) is true.
  function exchange(commands, done, timeoutMs) {
    return new Promise((resolve, reject) => {
      const lines = [];
      const timer = setTimeout(() => { dispose(); reject(new Error("Stockfish timed out")); }, timeoutMs);
      listener = {
        line(l) { lines.push(l); if (done(l)) { clearTimeout(timer); listener = null; resolve(lines); } },
        fail(e) { clearTimeout(timer); dispose(); reject(e); }
      };
      commands.forEach(c => worker.postMessage(c));
    });
  }
  function start() {
    if (!ready) ready = loadBundle().then(async bundle => {
      // The loader fetches "stockfish.wasm"; hand it the embedded bytes instead.
      const prelude = `var __b=atob("${bundle.wasm}"),__u=new Uint8Array(__b.length);for(var i=0;i<__b.length;i++)__u[i]=__b.charCodeAt(i);`
        + `self.fetch=function(){return Promise.resolve({ok:true,arrayBuffer:function(){return Promise.resolve(__u.buffer)}})};WebAssembly.instantiateStreaming=undefined;\n`;
      const url = URL.createObjectURL(new Blob([prelude, bundle.loader], { type: "text/javascript" }));
      worker = new Worker(url);
      worker.onmessage = e => listener?.line(String(e.data));
      worker.onerror = e => listener?.fail(new Error("Stockfish worker error: " + e.message));
      await exchange(["uci"], l => l === "uciok", 30000);
      await exchange(["isready"], l => l === "readyok", 30000);
      URL.revokeObjectURL(url);
    }).catch(e => { dispose(); throw e; });
    return ready;
  }
  async function search(fen, depth) {
    await start();
    // Cleared hash + fixed depth keeps the result independent of what was analysed before.
    const lines = await exchange(["ucinewgame", "setoption name Clear Hash", "position fen " + fen, "go depth " + depth], l => l.startsWith("bestmove"), 60000);
    const out = { cp: null, mate: null, bestMove: null, depth: 0 };
    for (const l of lines) {
      const m = l.match(/^info .*\bdepth (\d+)\b.*\bscore (cp|mate) (-?\d+)/);
      if (!m || /\b(lowerbound|upperbound)\b/.test(l)) continue;
      out.depth = +m[1]; out.cp = m[2] === "cp" ? +m[3] : null; out.mate = m[2] === "mate" ? +m[3] : null;
    }
    const best = lines[lines.length - 1].split(/\s+/)[1];
    out.bestMove = best && best !== "(none)" ? best : null;
    return out;
  }
  window.stockfishEval = {
    analyse(fen, { depth = 10 } = {}) {
      const job = queue.then(() => search(String(fen), Math.max(1, Math.min(20, Math.round(+depth) || 10))));
      queue = job.catch(() => {});
      return job;
    },
    version: () => window.STOCKFISH_BUNDLE?.version || "Stockfish (not loaded yet)",
    dispose
  };
})();

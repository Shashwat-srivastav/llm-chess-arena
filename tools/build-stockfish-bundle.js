// Regenerates vendor/stockfish/stockfish-bundle.js (maintenance only, not a build step).
// Usage: npm pack stockfish.js@10.0.2 && tar xzf stockfish.js-10.0.2.tgz && node tools/build-stockfish-bundle.js package
// The engine is embedded in a plain script because file:// pages can neither fetch a .wasm nor start a Worker from a path.
const fs = require("fs"), path = require("path");
const src = process.argv[2], out = path.join(__dirname, "..", "vendor", "stockfish", "stockfish-bundle.js");
const loader = fs.readFileSync(path.join(src, "stockfish.wasm.js"), "utf8");
const wasm = fs.readFileSync(path.join(src, "stockfish.wasm")).toString("base64");
fs.writeFileSync(out, "/* Stockfish 10 (npm stockfish.js@10.0.2, unmodified), GPL-3.0: see Copying.txt. Source: https://github.com/niklasf/stockfish.js */\n"
  + "window.STOCKFISH_BUNDLE = { version: \"Stockfish 10 (stockfish.js 10.0.2 wasm)\", loader: " + JSON.stringify(loader) + ", wasm: \"" + wasm + "\" };\n");
console.log(out, fs.statSync(out).size);

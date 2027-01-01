"use strict";
// User guide: docs/GUIDE.md is the one source of the README section and of guide.html; both stay in sync, every
// image the guide shows exists, and every page links to the guide from the top bar.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { page, readmeWith } = require("../tools/build-guide.js");

const ROOT = path.join(__dirname, ".."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const md = read("docs/GUIDE.md");

test("README guide section and guide.html are built from docs/GUIDE.md and up to date", () => {
  assert.equal(read("README.md"), readmeWith(md), "run node tools/build-guide.js");
  assert.equal(read("guide.html"), page(md), "run node tools/build-guide.js");
});

test("every image in the guide exists, and the page shows the diagrams", () => {
  const srcs = [...md.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map(m => m[1]);
  assert.ok(srcs.length >= 15, "the guide is illustrated");
  for (const s of srcs) assert.ok(fs.existsSync(path.join(ROOT, s)), s);
  const diagrams = (md.match(/```mermaid/g) || []).length, html = read("guide.html");
  for (let k = 1; k <= diagrams; k++) assert.ok(html.includes(`docs/guide/diagram-${k}.svg`) && fs.existsSync(path.join(ROOT, `docs/guide/diagram-${k}.svg`)), "diagram " + k);
  assert.deepEqual([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]), ["js/auto-update.js"], "the guide page runs only the update watcher");
  assert.equal((html.match(/<script/g) || []).length, 1);
});

test("the arena's top bar links to the guide, and the guide page has the same bar", () => {
  assert.match(read("index.html"), /<nav class="site-nav"[^]*?<a href="guide.html"><i>05<\/i> GUIDE<\/a><\/nav>/);
  const html = read("guide.html");
  for (const a of ["01</i> BUILDER", "02</i> CHESS MATCH", "03</i> REGISTRY", "04</i> OBSERVATORY", "05</i> GUIDE"]) assert.ok(html.includes(a), a);
  assert.match(read("server/server.js"), /rel === "\/guide.html"/, "the server serves the page");
});

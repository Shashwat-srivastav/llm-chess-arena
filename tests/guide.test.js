"use strict";
// User guide: docs/GUIDE.md is the one source; guide.html is built from it and stays in sync, README.md links to it
// (no copy), every image the guide shows exists, and every page links to the guide from the top bar.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { page } = require("../tools/build-guide.js");

const ROOT = path.join(__dirname, ".."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const md = read("docs/GUIDE.md");

test("guide.html is built from docs/GUIDE.md and up to date; the README links to the guide instead of copying it", () => {
  assert.equal(read("guide.html"), page(md), "run node tools/build-guide.js");
  const readme = read("README.md");
  assert.ok(readme.includes("](docs/GUIDE.md)"), "README links to the guide");
  assert.ok(!readme.includes("### 5. Procedures"), "README holds no copy of the guide");
  // Every guide section the README links to exists.
  const slug = s => s.toLowerCase().replace(/[`*_]/g, "").replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/ /g, "-");
  const ids = new Set(md.split("\n").filter(l => /^#+ /.test(l)).map(l => slug(l.replace(/^#+ /, ""))));
  for (const [, id] of readme.matchAll(/\]\(docs\/GUIDE\.md#([^)]+)\)/g)) assert.ok(ids.has(id), id);
  // Every README section the guide links to exists.
  const rids = new Set(readme.split("\n").filter(l => /^#+ /.test(l)).map(l => slug(l.replace(/^#+ /, ""))));
  for (const [, id] of md.matchAll(/\]\(\.\.\/README\.md#([^)]+)\)/g)) assert.ok(rids.has(id), id);
});

test("every image in the guide exists, and the page shows the diagrams", () => {
  const srcs = [...md.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map(m => m[1]);
  assert.ok(srcs.length >= 15, "the guide is illustrated");
  for (const s of srcs) assert.ok(fs.existsSync(path.join(ROOT, "docs", s)), s); // relative to docs/, as GitHub reads them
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

"use strict";
// Builds guide.html, the arena's page of the user guide, from its one source, docs/GUIDE.md (which GitHub shows as
// it is, Mermaid included; README.md links to it). The page is in the arena's theme, with a contents list; Mermaid
// blocks become the SVGs in docs/guide/diagram-<n>.svg (the page's security policy allows no outside script).
// It also builds docs/methods.html and docs/probe-protocol.html from docs/METHODOLOGY.md and docs/PROBE-PROTOCOL.md,
// so the landing page opens a rendered page and not a Markdown file.
// Usage: node tools/build-guide.js            build guide.html and the two pages
//        node tools/build-guide.js --check    exit 1 if one is out of date
//        node tools/build-guide.js --diagrams <playwright module path>   also redraw the SVGs (downloads Mermaid
//        into a headless browser once; no project data is sent anywhere)
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "docs", "GUIDE.md"), PAGE = path.join(ROOT, "guide.html");
const lf = s => s.replace(/\r\n/g, "\n");

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = s => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*_]/g, "").replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/ /g, "-");

/** Inline Markdown: code, images, links, bold, italics. Text is escaped first; only these tags are produced. The guide's
 *  relative paths are relative to docs/ (where GitHub reads them); the page is served from the root, so images get docs/. */
function inline(text, link) {
  const codes = [];
  let s = esc(String(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${/^(https?:|\/)/.test(src) ? src : "docs/" + src}" alt="${alt}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => {
      const h = href.replace(/&amp;/g, "&");
      if (link) return link(t, h);
      const target = /^https?:/.test(h) ? ` rel="noopener" target="_blank"` : "";
      const local = !/^(https?:|#|mailto:)/.test(h) && !/\.(png|svg|html)$/.test(h.split("#")[0]) && !h.startsWith("guide/");
      // Repository files (the README included) are not served by the arena: shown as names, not links to a 404.
      if (/^\.\.\/README\.md#/.test(h)) return t; // a README section: named, as the page has no README
      return local ? `<code>${t}</code>` : `<a href="${esc(h)}"${target}>${t}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:]|$)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
}

/** Block Markdown (the subset the guide uses). Returns { html, toc }. */
function render(md, state = { diagram: 0 }) {
  const lines = lf(md).split("\n"), out = [], toc = [];
  let i = 0;
  const indentOf = s => s.match(/^\s*/)[0].length;
  const callout = t => { const m = t.match(/^(?:\*\*)?(WARNING|CAUTION|NOTE)(?::\*\*|\*\*:|:)\s*/); return m ? m[1].toLowerCase() : null; };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    // The page has its own contents list beside the text, so the in-text one is left out.
    if (/^\*\*Contents\*\*\s*$/.test(line.trim())) { i++; while (i < lines.length && (!lines[i].trim() || /^\s*([-*]|\d+\.)\s+/.test(lines[i]))) i++; continue; }
    if (/^<!--/.test(line)) { while (i < lines.length && !/-->/.test(lines[i])) i++; i++; continue; }
    const fence = line.match(/^```(\w*)/);
    if (fence) {
      const body = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      if (fence[1] === "mermaid") {
        const diagram = ++state.diagram;
        const svg = `docs/guide/diagram-${diagram}.svg`;
        out.push(fs.existsSync(path.join(ROOT, svg)) ? `<figure class="diagram"><img src="${svg}" alt="Diagram ${diagram}" loading="lazy"></figure>` : `<pre class="mermaid-src"><code>${esc(body.join("\n"))}</code></pre>`);
      } else out.push(`<pre><code>${esc(body.join("\n"))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{2,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length, text = h[2].trim(), id = slug(text), link = state.link;
      if (level <= 3) toc.push({ level, text, id });
      out.push(`<h${level} id="${id}">${inline(text, link)}</h${level}>`); i++; continue;
    }
    if (/^\|/.test(line)) {
      const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => inline(c.trim().replace(/\\\|/g, "|"), state.link));
      const head = cells(rows[0]), body = rows.slice(/^\|[\s:|-]+\|$/.test(rows[1] || "") ? 2 : 1).map(cells);
      out.push(`<div class="table-scroll" tabindex="0"><table><thead><tr>${head.map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
      const text = q.join(" "), kind = callout(text);
      out.push(`<aside class="callout${kind ? " " + kind : ""}"><p>${inline(text, state.link)}</p></aside>`); continue;
    }
    const item = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (item) {
      // A list. An item keeps every following line that is indented more than its marker (code blocks, tables,
      // nested lists, results), with blank lines between; that content is rendered as Markdown inside the item.
      // An ordered list that an interruption (a CAUTION, a picture) splits keeps its numbers with start=.
      const base = item[1].length, ordered = /\d/.test(item[2]), first = ordered ? parseInt(item[2], 10) : 1, items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
        if (!m || m[1].length !== base || /\d/.test(m[2]) !== ordered) break;
        const cont = m[1].length + m[2].length + 1, body = [m[3]]; i++;
        while (i < lines.length) {
          if (!lines[i].trim()) {
            let j = i; while (j < lines.length && !lines[j].trim()) j++;
            if (j < lines.length && indentOf(lines[j]) > base) { while (i < j) { body.push(""); i++; } continue; }
            break;
          }
          if (indentOf(lines[i]) > base) { body.push(lines[i].slice(Math.min(cont, indentOf(lines[i])))); i++; continue; }
          break;
        }
        items.push(body);
      }
      const li = body => {
        const kind = callout(body[0]);
        const rest = body.slice(1).join("\n").trim();
        // The first line, and any lines joined to it before a blank, are the item's own text.
        let k = 1; const head = [body[0]]; while (k < body.length && body[k].trim() && !/^(\s*([-*]|\d+\.)\s|```|\||>)/.test(body[k])) head.push(body[k++].trim());
        const more = body.slice(k).join("\n").trim();
        return `<li${kind ? ` class="callout-item ${kind}"` : ""}>${inline(head.join(" "), state.link)}${more ? render(more, state).html : ""}</li>`;
      };
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}${ordered && first !== 1 ? ` start="${first}"` : ""}>${items.map(li).join("")}</${tag}>`);
      continue;
    }
    const para = []; while (i < lines.length && lines[i].trim() && !/^(#{2,4}\s|```|\||>|\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++]);
    const text = para.join(" "), kind = callout(text);
    const body = inline(text.trim(), state.link);
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(text.trim())) out.push(`<figure class="shot">${body}</figure>`);
    else out.push(kind ? `<aside class="callout ${kind}"><p>${body}</p></aside>` : `<p>${body}</p>`);
  }
  return { html: out.join("\n"), toc };
}

function page(md) {
  const r = render(md), toc = r.toc;
  // A link to a heading that is not on this page becomes plain text.
  const ids = new Set([...r.html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  const html = r.html.replace(/<a href="#([^"]+)">([\s\S]*?)<\/a>/g, (m, id, t) => ids.has(id) ? m : t);
  const nav = toc.filter(t => t.level === 2 || t.level === 3).map(t => `<li class="l${t.level}"><a href="#${t.id}">${inline(t.text)}</a></li>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>User guide · LLM Chess Arena</title>
<!-- Generated by tools/build-guide.js from docs/GUIDE.md. Edit that file, then run the tool. -->
<link rel="stylesheet" href="css/guide.css">
</head>
<body>
<a class="skip" href="#guide">Skip to the guide</a>
<header class="site-header">
  <a class="brand" href="index.html"><img src="assets/s2wish-logo-header.png" alt="S²WISH — Crucible Research Labs"><div><h1>LLM Chess Arena</h1><span>CRUCIBLE RESEARCH LABS</span></div></a>
  <nav class="site-nav" aria-label="Primary navigation"><a href="index.html#experimentSetup"><i>01</i> BUILDER</a><a href="index.html#matchArea"><i>02</i> CHESS MATCH</a><a href="index.html#observationRegistry"><i>03</i> REGISTRY</a><a href="index.html#advancedVisualizationLab"><i>04</i> OBSERVATORY</a><a href="guide.html" aria-current="page"><i>05</i> GUIDE</a></nav>
</header>
<div class="guide-layout">
  <nav class="guide-toc" aria-label="Guide contents"><p>CONTENTS</p><ol>${nav}</ol></nav>
  <main id="guide" class="guide">
${html}
  </main>
</div>
<script src="js/auto-update.js"></script>
<footer class="guide-foot"><a href="index.html">Back to the arena</a> · This page is built from docs/GUIDE.md.</footer>
</body>
</html>
`;
}

// ---------- the methods pages ----------
const DOC_PAGES = { "METHODOLOGY.md": "methods.html", "PROBE-PROTOCOL.md": "probe-protocol.html" };
/** A link in one of these documents (relative to docs/): the other rendered page, a file the server serves, or, for
 *  files it does not serve (the README, probe/, tools/), the link text alone. */
function docLink(text, href) {
  const [file, hash] = href.split("#"), suffix = hash ? "#" + hash : "";
  if (DOC_PAGES[file]) return `<a href="${DOC_PAGES[file]}${suffix}">${text}</a>`;
  if (/^https?:/.test(href)) return `<a href="${esc(href)}" rel="noopener" target="_blank">${text}</a>`;
  if (href.startsWith("#") || !file.startsWith("..") || /^\.\.\/(js|css|assets|vendor)\//.test(file)) return `<a href="${esc(href)}">${text}</a>`;
  return `<code>${text}</code>`;
}
function docPage(source, md) {
  const title = lf(md).match(/^# (.*)$/m)[1], r = render(lf(md).replace(/^# .*$/m, ""), { diagram: 0, link: docLink });
  const nav = r.toc.map(t => `<li class="l${t.level}"><a href="#${t.id}">${inline(t.text, docLink)}</a></li>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title.replace(/`/g, ""))} · LLM Chess Arena</title>
<!-- Generated by tools/build-guide.js from docs/${source}. Edit that file, then run the tool. -->
<link rel="stylesheet" href="../css/guide.css">
</head>
<body>
<a class="skip" href="#guide">Skip to the text</a>
<header class="site-header">
  <a class="brand" href="../index.html"><div><span>LLM Chess Arena</span></div></a>
  <nav class="site-nav" aria-label="Primary navigation"><a href="../index.html">ARENA</a><a href="methods.html">METHODS</a><a href="probe-protocol.html">PROBE PROTOCOL</a><a href="../guide.html">GUIDE</a></nav>
</header>
<div class="guide-layout">
  <nav class="guide-toc" aria-label="Contents"><p>CONTENTS</p><ol>${nav}</ol></nav>
  <main id="guide" class="guide">
<h1>${inline(title)}</h1>
${r.html}
  </main>
</div>
<footer class="guide-foot"><a href="../index.html">Back to the arena</a> · This page is built from docs/${source}.</footer>
</body>
</html>
`;
}

async function drawDiagrams(playwrightPath, md) {
  const blocks = [...lf(md).matchAll(/```mermaid\n([\s\S]*?)```/g)].map(m => m[1]);
  const { chromium } = require(playwrightPath);
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage();
    await p.setContent(`<html><body></body></html>`);
    await p.addScriptTag({ url: "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js" });
    await p.evaluate(() => window.mermaid.initialize({ startOnLoad: false, theme: "base", securityLevel: "strict",
      themeVariables: { fontFamily: "Segoe UI, sans-serif", primaryColor: "#fffefa", primaryBorderColor: "#111318", primaryTextColor: "#111318", lineColor: "#06707f", secondaryColor: "#eceae3", tertiaryColor: "#f7f6f1" } }));
    for (const [k, code] of blocks.entries()) {
      const svg = await p.evaluate(async ([code, id]) => (await window.mermaid.render(id, code)).svg, [code, `d${k + 1}`]);
      fs.writeFileSync(path.join(ROOT, "docs", "guide", `diagram-${k + 1}.svg`), svg);
      console.log(`docs/guide/diagram-${k + 1}.svg`);
    }
  } finally { await browser.close(); }
}

module.exports = { render, page, docPage, DOC_PAGES };
if (require.main !== module) return;
(async () => {
  const md = fs.readFileSync(SRC, "utf8");
  const di = process.argv.indexOf("--diagrams");
  if (di >= 0) await drawDiagrams(process.argv[di + 1], md);
  const wanted = [[PAGE, page(md)], ...Object.entries(DOC_PAGES).map(([source, out]) =>
    [path.join(ROOT, "docs", out), docPage(source, fs.readFileSync(path.join(ROOT, "docs", source), "utf8"))])];
  const check = process.argv.includes("--check");
  for (const [file, want] of wanted) {
    const name = path.relative(ROOT, file).replace(/\\/g, "/");
    if (!check) { fs.writeFileSync(file, want); console.log("Written " + name); }
    else if (!fs.existsSync(file) || lf(fs.readFileSync(file, "utf8")) !== want) { console.error(`Out of date: ${name}. Run node tools/build-guide.js`); process.exitCode = 1; }
    else console.log(name + " is up to date");
  }
})().catch(e => { console.error(e.message); process.exit(1); });

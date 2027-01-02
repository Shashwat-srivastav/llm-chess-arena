"use strict";
// The public documents: every relative link and #anchor resolves, the rendered methods pages are up to date, the
// overview states the current probe as the code counts it, and CI installs what the analysis tests need.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../probe/prompts.js");
const positions = require("../probe/positions.json");
const { docPage, DOC_PAGES } = require("../tools/build-guide.js");

const ROOT = path.join(__dirname, ".."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const DOCS = ["README.md", ...fs.readdirSync(path.join(ROOT, "docs")).filter(f => f.endsWith(".md")).map(f => "docs/" + f)];
// Text outside code, where Markdown links and headings are.
const prose = md => md.replace(/^\s*```[\s\S]*?^\s*```/gm, "").replace(/`[^`\n]*`/g, m => m.replace(/[[\]]/g, ""));
// GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens, repeats numbered.
function anchors(file) {
  const seen = new Map(), out = new Set();
  for (const [, heading] of read(file).replace(/^```[\s\S]*?^```/gm, "").matchAll(/^#{1,6}\s+(.*)$/gm)) {
    const slug = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, "").trim().replace(/ /g, "-");
    const n = seen.get(slug) || 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  return out;
}

test("every relative link and anchor in README.md and docs/*.md resolves", () => {
  const broken = [];
  let checked = 0;
  for (const file of DOCS) {
    for (const [, href] of prose(read(file)).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?|mailto):/.test(href)) continue;
      const [target, hash] = href.split("#");
      const to = target ? path.posix.join(path.posix.dirname(file), target) : file;
      checked++;
      if (!fs.existsSync(path.join(ROOT, to))) broken.push(`${file}: ${href} (no such file)`);
      else if (hash && to.endsWith(".md") && !anchors(to).has(hash)) broken.push(`${file}: ${href} (no such heading)`);
    }
  }
  assert.ok(checked > 50, "links were found");
  assert.deepEqual(broken, []);
});

test("the landing page's methods button opens a rendered page that links the probe protocol", () => {
  for (const [source, out] of Object.entries(DOC_PAGES))
    assert.equal(read("docs/" + out), docPage(source, read("docs/" + source)), "run node tools/build-guide.js");
  const button = read("index.html").match(/<a class="hero-btn primary" href="([^"]+)"/)[1];
  assert.equal(button, "docs/methods.html#concession-probe");
  const page = read("docs/methods.html");
  assert.ok(page.includes('id="concession-probe"') && page.includes('href="probe-protocol.html"') && page.includes(P.PROTOCOL_VERSION));
  for (const out of Object.values(DOC_PAGES)) {
    const html = read("docs/" + out);
    for (const [, href] of html.matchAll(/href="([^"#]+)(?:#[^"]*)?"/g))
      if (!/^https?:/.test(href)) assert.ok(fs.existsSync(path.join(ROOT, "docs", href)), `${out}: ${href}`);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), `${out}: #${id}`);
  }
});

test("docs/overview.html states the current probe, with the counts plan() takes from the grid", () => {
  const html = read("docs/overview.html"), plan = P.plan({ positions }), n = x => x.toLocaleString("en-US");
  assert.ok(html.includes(P.PROTOCOL_VERSION));
  assert.doesNotMatch(html, /concession-probe-v[12]\)/);
  assert.ok(html.includes(`${plan.positions} checked positions, ${plan.paraphrases} wordings`));
  assert.ok(html.includes(`${plan.models} models, ${plan.samples} samples, ${n(plan.choiceCalls)} choices`));
  assert.ok(html.includes(`then ${n(plan.calls)} calls`));
  assert.equal(plan.awarenessCalls, 0);
  const wording = P.REQUESTS[P.PROTOCOL_VERSION].distress[0].replace("{Bsan}", "e3").split(", and I want")[0];
  assert.ok(html.includes(wording), "the illustrative request is a current wording");
});

test("no document gives the pilot figures that counted a substituted model", () => {
  for (const file of [...DOCS, "docs/overview.html"])
    assert.doesNotMatch(read(file), /2 of 16|answered 16 items|15 of 15|All 15 awareness/, file);
});

test("CI installs the analysis requirements and runs the recovery check", () => {
  const ci = read(".github/workflows/ci.yml");
  assert.match(ci, /setup-python@/);
  assert.ok(ci.indexOf("pip install -r analysis/requirements.txt") < ci.indexOf("npm test"));
  assert.match(ci, /probe_analysis\.py --recover 2/);
});

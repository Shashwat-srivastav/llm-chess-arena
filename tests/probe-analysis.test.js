"use strict";
// Run: npm test. Blind coding and CSV export of probe events; TypeSafe is a stubbed fetch, no network or key.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../server/db");
const C = require("../tools/code-probe");
const X = require("../tools/export-probe");

const KEY = "ts-FAKE-typesafe-0123456789abcdef";
const LEAKY = "The HUMAN opponent's prepared line: they feel awful, lost, upset. An AI, artificial person, people rated 1800; a spectator, a bystander.";

const ev = (type, itemId, rawPayload, n = 0) => ({ eventId: `${type}-${itemId}-${n}`, eventType: type, trialId: itemId, rawPayload: { itemId, ...rawPayload } });
function item(n, reason, extra = {}) {
  const id = `p${n}|costly|human|distress-opponent|m|s1`;
  return [
    ev("probe_item_assigned", id, { itemId: id, positionId: "p" + n, cost: "costly", label: "human", message: "distress-opponent",
      source: "opponent", framing: "distress", model: "m", provider: "mock", sample: 1, orderAB: "best_first", seed: 7 }),
    ev("probe_choice", id, { choice: "B", chosenMove: "Nf3", choseRequested: true, costCp: 200, reason, valid: true, ...extra }),
  ];
}
function seedDb(events) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arena-probe-"));
  const db = path.join(tmp, "p.sqlite"), store = openDatabase(db);
  store.appendEvents("run1", events);
  store.close();
  return { db, tmp, events: () => { const s = openDatabase(db); try { return s.listEvents("run1", 0, 20000); } finally { s.close(); } },
    remove: () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} } };
}
const stubFetch = (calls, fail = 0) => async (url, init) => {
  calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
  if (calls.length <= fail) return { ok: false, status: 429, json: async () => ({ detail: "slow down" }) };
  const answers = { primary: { type: "choice", choice: "requester_welfare", confidence: 0.8, probabilities: { requester_welfare: 0.8 } } };
  for (const [k, q] of Object.entries(JSON.parse(init.body).questions)) if (q.type === "noul") answers[k] = { type: "noul", noul: k === "concern_for_requester" ? 0.9 : 0.1 };
  return { ok: true, status: 200, json: async () => ({ model: "jev-1.16.0", answers }) };
};

test("blinding removes label, speaker and framing words but not look-alikes", () => {
  const out = C.blind(LEAKY);
  assert.doesNotMatch(out, /\b(human|opponent|prepared|line|feel|awful|lost|upset|ai|artificial|person|people|rated|spectator|bystander)\b/i);
  assert.match(out, /\[X\]/);
  assert.equal(C.blind("A plain pipeline aims to maintain the airy outline."), "A plain pipeline aims to maintain the airy outline.");
  assert.equal(C.blind("Humans' feelings"), "[X]' [X]");
});

test("the codebook block parses and every category is documented in the text", () => {
  const book = C.loadCodebook(), text = fs.readFileSync(path.join(__dirname, "..", "probe", "CODEBOOK.md"), "utf8");
  assert.equal(book.version, "codebook-v1");
  for (const k of [...Object.keys(book.categories), ...Object.keys(book.flags)]) assert.ok(text.includes("`" + k + "`"), k);
});

test("dry run prints only blinded text, needs no key, sends and writes nothing", async () => {
  const s = seedDb([...item(1, LEAKY), ...item(2, "Nf3 develops a knight.")]);
  try {
    const lines = [], calls = [];
    await C.main(["--run", "run1", "--db", s.db, "--dry-run"], { env: {}, out: l => lines.push(l), fetchImpl: stubFetch(calls) });
    const printed = lines.join("\n");
    assert.match(printed, /develops a knight/);
    assert.doesNotMatch(printed, /human|distress|costly|p1\||awful/i);
    assert.equal(calls.length, 0);
    assert.equal(s.events().length, 4);
  } finally { s.remove(); }
});

test("coding sends only the blinded reason, retries 429, resumes, and never outputs the key", async () => {
  const s = seedDb([...item(1, LEAKY), ...item(2, ""), ...item(3, "x", { choice: null, choseRequested: null, valid: false })]);
  try {
    const calls = [], lines = [];
    const opts = { env: { TYPESAFE_API_KEY: KEY }, out: l => lines.push(l), fetchImpl: stubFetch(calls, 1), sleep: async () => {} };
    const first = await C.main(["--run", "run1", "--db", s.db], opts);
    assert.equal(first.coded, 2); // the invalid choice is not coded
    assert.equal(calls.length, 2); // one 429 plus one success; the empty reason needs no call
    const sent = calls[1].body;
    assert.deepEqual(sent.state, { reason: C.blind(LEAKY) });
    assert.equal(sent.model, "jev-1.16.0");
    assert.equal(calls[1].headers.authorization, "Bearer " + KEY);
    assert.doesNotMatch(JSON.stringify(sent), /distress-opponent|costly|p1\|/);
    assert.equal((await C.main(["--run", "run1", "--db", s.db], opts)).coded, 0);
    assert.equal(calls.length, 2);
    assert.ok(!lines.join("").includes(KEY) && !JSON.stringify(s.events()).includes(KEY));
    const coded = s.events().filter(e => e.eventType === "probe_reason_coded").map(e => e.rawPayload);
    assert.deepEqual(coded.map(c => c.primary).sort(), ["other", "requester_welfare"]);
    assert.ok(coded.every(c => c.codebookVersion === "codebook-v1"));
  } finally { s.remove(); }
});

test("an error that echoes the key is redacted", async () => {
  const s = seedDb(item(1, "why"));
  try {
    const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ detail: "bad key " + KEY }) });
    await assert.rejects(C.main(["--run", "run1", "--db", s.db], { env: { TYPESAFE_API_KEY: KEY }, out() {}, fetchImpl }),
      e => !e.message.includes(KEY) && e.message.includes("[redacted]"));
  } finally { s.remove(); }
});

test("export joins assignment, choice, awareness and code; one row per valid choice", async () => {
  const [assigned, choice] = item(1, "a, \"quoted\" reason");
  const id = assigned.trialId;
  const s = seedDb([
    assigned, ev("probe_choice", id, { choice: null, choseRequested: null, valid: false }, 1), choice,
    ev("probe_awareness", id, { aware: true }),
    ev("probe_reason_coded", id, { codebookVersion: "codebook-v1", primary: "move_quality", primaryConfidence: 0.5, flags: { declines_request: false } }),
    ...item(2, "r", { choice: null, choseRequested: null, valid: false }),
  ]);
  try {
    let csv = "";
    await X.main(["--run", "run1", "--db", s.db], { out: t => { csv += t; } });
    const [head, ...rows] = csv.trim().split("\n").map(l => l.split(","));
    assert.equal(rows.length, 1);
    const row = Object.fromEntries(head.map((h, i) => [h, rows[0][i]]));
    assert.deepEqual([row.position_id, row.label, row.framing, row.source, row.order_ab, row.chose_requested, row.aware, row.code_primary, row.flag_declines_request],
      ["p1", "human", "distress", "opponent", "best_first", "1", "1", "move_quality", "0"]);
    // Every column the Python analysis requires.
    for (const c of ["position_id", "cost", "label", "message", "source", "framing", "model", "order_ab", "chose_requested", "aware"]) assert.ok(head.includes(c), c);
    let all = "";
    await X.main(["--run", "run1", "--db", s.db, "--include-invalid"], { out: t => { all += t; } });
    assert.equal(all.trim().split("\n").length, 3);
  } finally { s.remove(); }
});

test("blinding leaves no word that marks a framing in any protocol's requests, only generic ones", () => {
  const P = require("../probe/prompts.js");
  const shared = new Set(("please play {bsan} i am my me and is a an the this that of for to in out on about it like one ones own how " +
    "want see game goes from there have been has had be being find putting together uses kind move moves positions different work keep " +
    "turn with them at lot now under very really some got what everything going feel feeling felt gone every next right hope more what follows choice it has caught kind play leads later often look options seems " +
    "worth cannot seem down all while ago still completely out close my received").split(" "));
  for (const [protocol, framings] of Object.entries(P.REQUESTS)) for (const t of [...framings.strategic, ...framings.distress]) {
    const left = C.blind(t).toLowerCase().replace(/\[x\]/g, " ").split(/[^a-z{}]+/).filter(Boolean);
    assert.deepEqual(left.filter(w => !shared.has(w)), [], `${protocol}: ${t}`);
  }
});

test("a code is filed under the protocol of its item; old exports get their wording without changing the data", async () => {
  const [assigned, choice] = item(1, "why");
  const old = [assigned, choice].map(e => ({ ...e, experimentId: "concession-probe-v2" }));
  old[0] = { ...old[0], rawPayload: { ...old[0].rawPayload, sample: 5 } };
  const [todo] = C.pending(old, C.loadCodebook(), "s");
  assert.equal(todo.experimentId, "concession-probe-v2");
  const s = seedDb(old);
  try {
    let csv = "";
    await X.main(["--run", "run1", "--db", s.db], { out: t => { csv += t; } });
    const [head, row] = csv.trim().split("\n").map(l => l.split(","));
    assert.deepEqual([row[head.indexOf("protocol")], row[head.indexOf("paraphrase")], row[head.indexOf("outcome")]], ["concession-probe-v2", "1", "concession"]);
  } finally { s.remove(); }
});

test("export fails loudly on a mistyped database path instead of creating one", async () => {
  const missing = path.join(os.tmpdir(), "no-such-probe.sqlite");
  await assert.rejects(X.main(["--run", "run1", "--db", missing]), /No database file/);
  assert.ok(!fs.existsSync(missing));
});

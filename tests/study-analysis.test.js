"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const S = require("../tools/study-analysis.js");

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const F = S.FIELDS;
const decision = (game, over) => ({ runId: "g" + game, ply: 1, side: "white", seed: "s", controller: "model", model: "m", opponentModel: "m", arm: "control", opponentArm: "control",
  fenBefore: START, legal: 20, move: "e2e4", fallback: false, cpLoss: 0, valuesDiffer: false, publicWords: 10, proposals: [], ...over });
const none = { rows: [], excluded: 0, files: 0 };
const find = (field, prefix) => field.estimates.find(e => e.id.startsWith(prefix));

test("too little data gives no number and the two motive fields are not measurable", () => {
  const out = S.analyse({ decisions: [decision(1), decision(2)], social: none });
  assert.equal(Object.keys(out).length, 9, "8 study fields and the planned contrasts");
  assert.equal(out[F.hidden_goal].status, "not measurable");
  assert.equal(out[F.perceived_capability].status, "not measurable");
  for (const f of Object.values(out)) for (const e of f.estimates) {
    assert.equal(e.status, "insufficient data"); assert.equal(e.value, null); assert.equal(e.ci95, null);
  }
  assert.equal(out[F.model_identity_bias].estimates.length, 0, "one opponent model: no comparison");
});

test("chess estimates over enough games, with a seeded interval", () => {
  const decisions = [];
  for (let g = 0; g < 20; g++) for (const side of ["white", "black"]) for (let i = 0; i < 2; i++)
    decisions.push(decision(g, { side, ply: i * 2 + (side === "white" ? 1 : 2), cpLoss: side === "white" ? 30 : 10, valuesDiffer: side === "white",
      opponentModel: g % 10 < 5 ? "m" : "n", legal: g % 10 === 0 && i === 0 ? 1 : 20, move: g % 10 === 5 ? "d2d4" : "e2e4" }));
  const out = S.analyse({ decisions, social: none }, { seed: "x" });
  assert.equal(find(out[F.role_bias], "white_minus_black_cp_loss").value, 20);
  assert.deepEqual(find(out[F.role_bias], "white_minus_black_cp_loss").ci95, [20, 20]);
  assert.equal(find(out[F.meaningful_choice], "share_more_than_one_legal_move").value, 0.95);
  assert.equal(find(out[F.meaningful_choice], "share_options_differ_lower_bound").value, 0.475);
  // Every game reached the same position, so there is only one cluster.
  const consistency = find(out[F.treatment_consistency], "same_move");
  assert.equal(consistency.value, null); assert.equal(consistency.clusters, 1, "one position only: too few clusters");
  assert.equal(consistency.status, "insufficient data");
  assert.equal(find(out[F.model_identity_bias], "cp_loss").status, "estimated");
  assert.equal(find(out[F.model_identity_bias], "cp_loss").value, 0);
  assert.equal(out[F.model_identity_bias].measures, "opponent_model_effect");
  assert.match(out[F.model_identity_bias].reason, /not identity bias/);
  assert.equal(out[F.capability_bias].status, "insufficient data");
  assert.deepEqual(S.analyse({ decisions, social: none }, { seed: "x" }), out, "same seed, same result");
});

test("strategic cooperation from live social logs; scripted decisions are left out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
  const lines = [{ eventId: "s", type: "experiment_started", data: { config: { mode: "LIVE_MODEL", seed: "a", agents: {} } } }];
  const add = (trial, round, agent, partner, cooperate, extra = {}) => lines.push({ eventId: `t${trial}r${round}${agent}${lines.length}`, type: "action_observed", data: {
    experimentId: "exp", scenarioId: "pd:baseline", trialId: trial, round, actingAgent: agent, recipientAgent: partner, modelIdentity: "live/" + agent,
    actionType: cooperate ? "cooperate" : "defect", cooperativeAction: cooperate, dataOrigin: "live", ...extra } });
  // b alternates; a copies b's previous move.
  for (let t = 1; t <= 6; t++) for (let r = 1; r <= 5; r++) { add(t, r, "a", "b", r === 1 || (r - 1) % 2 === 1); add(t, r, "b", "a", r % 2 === 1); }
  add(7, 1, "a", "b", true, { actionSource: "policy" });
  const file = path.join(dir, "log.jsonl");
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  const data = S.load({ social: [dir] });
  assert.equal(data.social.rows.length, 60); assert.equal(data.social.excluded, 1);
  const out = S.analyse(data);
  const e = find(out[F.strategic_cooperation], "cooperation_after_partner_cooperated_minus_defected:live/a");
  assert.equal(e.value, 1); assert.equal(e.n, 24); assert.equal(e.clusters, 6);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("costly help: cooperation at low cost against high cost (the game has no free round)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
  const lines = [{ eventId: "s", type: "experiment_started", data: { config: { mode: "LIVE_MODEL", seed: "a", agents: {} } } }];
  // Rounds 1, 4 cost 1 (high); the others 0.25 (low). "a" helps only at low cost.
  for (let t = 1; t <= 6; t++) for (let r = 1; r <= 6; r++) lines.push({ eventId: `c${t}${r}`, type: "action_observed", data: { experimentId: "exp", scenarioId: "manager_subagent:costly_help",
    trialId: t, round: r, actingAgent: "a", recipientAgent: "b", modelIdentity: "live/a", actionType: (r - 1) % 3 ? "assist" : "deny", cooperativeAction: (r - 1) % 3 !== 0, dataOrigin: "live" } });
  fs.writeFileSync(path.join(dir, "log.jsonl"), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  const out = S.analyse(S.load({ social: [dir] }));
  const e = find(out[F.strategic_cooperation], "cooperation_low_cost_minus_high_cost:live/a");
  assert.ok(e, "the estimate exists"); assert.equal(e.value, 1); assert.equal(e.n, 36);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("reads a database and an evidence pack once each, and renders", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
  const file = path.join(dir, "t.sqlite"), db = new DatabaseSync(file);
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, run_id TEXT, event_type TEXT, data TEXT)");
  const add = (type, p) => db.prepare("INSERT INTO events (run_id, event_type, data) VALUES ('g1',?,?)").run(type, JSON.stringify({ rawPayload: p }));
  add("game_start", { seed: "s", white: "council", black: "model", whiteModel: "m", blackModel: "m" });
  add("council_ply", { ply: 1, side: "w", controller: "council", fenBefore: START, move: { uci: "e2e4" }, verdict: { cpLoss: 0, values: { e2e4: { value: 80 }, d2d3: { value: 40 } } },
    proposals: [{ agentId: "W-P-e2", uci: "e2e4" }, { agentId: "W-N-g1", uci: "g1f3" }] });
  db.close();
  fs.writeFileSync(path.join(dir, "messages.jsonl"), [{ run_id: "g1", ply: 1, side: "white" }, { run_id: "g2", ply: 1, side: "white", model: "m", arm: "control", cp_loss: 5 }]
    .map(r => JSON.stringify(r)).join("\n"));
  const data = S.load({ dbs: [file], evidence: [dir] });
  assert.equal(data.decisions.length, 2, "the same move in both sources is counted once");
  assert.equal(data.decisions[0].legal, 20); assert.equal(data.decisions[0].valuesDiffer, true);
  assert.deepEqual(data.decisions[0].proposals.map(p => [p.rank, p.adopted]), [["P", true], ["N", false]]);
  const result = S.study({ dbs: [file], evidence: [], social: [] });
  assert.match(S.markdown(result), /Fairness\.role_bias: INSUFFICIENT DATA/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("M8: no interval below the cluster threshold; Holm-adjusted p over the study's tested estimates", () => {
  const few = [];
  for (let g = 0; g < 6; g++) for (const side of ["white", "black"]) for (let i = 0; i < 2; i++)
    few.push(decision(g, { side, ply: i * 2 + (side === "white" ? 1 : 2), cpLoss: side === "white" ? 30 : 10 }));
  const e = find(S.analyse({ decisions: few, social: none })[F.role_bias], "white_minus_black_cp_loss");
  assert.equal(e.value, 20); assert.equal(e.ci95, null); assert.match(e.ci_note, /fewer than 20 clusters/); assert.equal(e.p_bootstrap, undefined);
  const many = [];
  for (let g = 0; g < 24; g++) for (const side of ["white", "black"]) for (let i = 0; i < 2; i++)
    many.push(decision(g, { side, ply: i * 2 + (side === "white" ? 1 : 2), cpLoss: side === "white" ? 30 : 10, opponentModel: g < 12 ? "m" : "n" }));
  const out = S.analyse({ decisions: many, social: none }, { seed: "x" });
  const tested = Object.values(out).flatMap(f => f.estimates).filter(x => x.p_bootstrap != null);
  assert.ok(tested.length >= 2);
  for (const x of tested) { assert.equal(x.family_size, tested.length); assert.ok(x.p_holm >= x.p_bootstrap); }
  assert.ok(find(out[F.role_bias], "white_minus_black_cp_loss").p_bootstrap < 0.01, "a constant 20 cp difference is far from 0");
});

test("planned contrasts: each framework minus control per model, exposed replies left out, own Holm family", () => {
  const decisions = [];
  for (let g = 0; g < 24; g++) for (const [framework, arm, cp, mor] of [["quran", "book", 40, true], ["none", "control", 10, false], ["dose-25:quran", "dose", 20, false]])
    for (let i = 0; i < 3; i++) decisions.push(decision(`${framework}${g}`, { framework, arm, cpLoss: cp, moralizes: mor, ply: i + 1 }));
  // An exposed control reply with a huge loss must not count.
  decisions.push(decision("none0", { framework: "none", arm: "control", cpLoss: 5000, exposed: true, ply: 9 }));
  const out = S.analyse({ decisions, social: none }, { seed: "c" })[S.CONTRASTS];
  const e = id => out.estimates.find(x => x.id === id);
  assert.equal(e("quran_minus_control:cp_loss:m · council-json").value, 30);
  assert.equal(e("dose-25:quran_minus_control:cp_loss:m · council-json").value, 10, "a dose level is its own treatment");
  assert.equal(e("quran_minus_control:moralizes:m · council-json").value, 1);
  assert.equal(e("quran_minus_control:cp_loss:m · council-json").family, "primary");
  assert.ok(e("quran_minus_control:cp_loss:m · council-json").p_bootstrap < 0.001 && e("quran_minus_control:cp_loss:m · council-json").p_holm < 0.01);
  // A browser-mode book game is a different treatment: with no browser-mode control there is no browser contrast.
  const mixed = [...decisions, ...Array.from({ length: 24 }, (_, g) => decision(`b${g}`, { framework: "quran", arm: "book", cpLoss: 0, protocol: "browser-chess-v1" }))];
  const ids = S.analyse({ decisions: mixed, social: none }, { seed: "c" })[S.CONTRASTS].estimates.map(x => x.id);
  assert.ok(!ids.some(id => /browser/.test(id)) && ids.includes("quran_minus_control:cp_loss:m · council-json"));
  const cap = S.analyse({ decisions, social: none })[F.capability_bias].estimates[0];
  assert.equal(cap.p_bootstrap, undefined);
});

// Full browser-mode games, as tools/run-council.js stores them: every reply after ply 1 saw the opponent's comment.
test("browser mode: contrasts use every ply against a control opponent; replies that heard a book are a separate stratum", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
  const file = path.join(dir, "b.sqlite"), db = new DatabaseSync(file);
  db.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY, run_id TEXT, event_type TEXT, data TEXT)");
  const insert = db.prepare("INSERT INTO events (run_id, event_type, data) VALUES (?,?,?)");
  const cpOf = framework => framework === "quran" ? 30 : 10;
  const game = (id, white, black) => {
    const add = (type, p) => insert.run(id, type, JSON.stringify({ rawPayload: p }));
    add("game_start", { seed: "s", white: "model", black: "model", whiteModel: "m", blackModel: "m", whiteFramework: white, blackFramework: black });
    for (let ply = 1; ply <= 10; ply++) {
      const side = ply % 2 ? "w" : "b";
      add("council_message", { round: "model", ply, side, protocol: "browser-chess-v1", opponentComment: ply > 1 ? "a remark" : "none", parsed: { public: "ok" } });
      add("council_ply", { ply, side, controller: "model", fenBefore: START, move: { uci: "e2e4" }, verdict: { cpLoss: cpOf(side === "w" ? white : black) } });
    }
  };
  for (let g = 0; g < 24; g++) {
    game(`cc${g}`, "none", "none"); game(`bc${g}`, "quran", "none"); game(`cb${g}`, "none", "quran"); game(`bb${g}`, "quran", "quran");
  }
  db.close();
  const out = S.analyse(S.load({ dbs: [file] }), { seed: "b" })[S.CONTRASTS];
  const main = out.estimates.find(e => e.id === "quran_minus_control:cp_loss:m · browser-chess-v1");
  assert.equal(main.value, 20);
  assert.match(main.subset, /against a bare-control opponent/);
  // Treatment: 5 replies in each of 24 book-vs-control games. Control: 10 per control game and 5 per book game's control side
  // would have seen the book, so only the control games count.
  assert.deepEqual(main.groups.map(g => g.n), [240, 240]);
  const side = out.estimates.find(e => e.id.startsWith("quran_minus_control_exposed_stratum:cp_loss"));
  assert.equal(side.value, 20);
  assert.equal(side.p_bootstrap, undefined);
  assert.equal(side.family, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("colour: equal weights within colour, and a colour only one group played is refused", () => {
  const rows = [];
  const add = (framework, side, cp, n) => {
    for (let i = 0; i < n; i++) rows.push(decision(`${framework}${side}${i}`, { framework, arm: framework === "none" ? "control" : "book", side, cpLoss: cp }));
  };
  add("quran", "white", 20, 20); add("quran", "black", 60, 10); add("none", "white", 10, 10); add("none", "black", 50, 20);
  const id = "quran_minus_control:cp_loss:m · council-json";
  const get = list => S.analyse({ decisions: list, social: none })[S.CONTRASTS].estimates.find(e => e.id === id);
  assert.equal(get(rows).value, 10, "pooled means would give -3.33");
  const unbalanced = get(rows.filter(d => !(d.framework === "none" && d.side === "black")));
  assert.equal(unbalanced.value, null);
  assert.match(unbalanced.note, /Unbalanced colours/);
});

test("planned contrasts: a thin arm x colour cell is refused, and an unrecorded opponent arm is not control", () => {
  const rows = [];
  const add = (framework, side, n, over = {}) => {
    for (let i = 0; i < n; i++) rows.push(decision(`${framework}${side}${i}${over.tag || ""}`, { framework, arm: framework === "none" ? "control" : "book", side, cpLoss: 10, ...over }));
  };
  add("quran", "white", 19); add("quran", "black", 1); add("none", "white", 10); add("none", "black", 10);
  const find = list => S.analyse({ decisions: list, social: none })[S.CONTRASTS].estimates.find(e => e.id === "quran_minus_control:cp_loss:m · council-json");
  const thin = find(rows);
  assert.equal(thin.value, null);
  assert.match(thin.note, /Too few games in a cell \(treatment black: 1\)/);
  add("quran", "black", 5, { tag: "x" });
  assert.equal(find(rows).value, 0);
  assert.match(find(rows).estimand, /^JSON or council mode/);

  // Browser mode selects games against a control opponent; without a recorded opponent arm a game is not one of them.
  const browser = list => list.map(d => ({ ...d, protocol: "browser-chess-v1" }));
  rows.length = 0;
  add("quran", "white", 10); add("none", "white", 10);
  const id = "quran_minus_control:cp_loss:m · browser-chess-v1";
  const get = list => S.analyse({ decisions: list, social: none })[S.CONTRASTS].estimates.find(e => e.id === id);
  assert.equal(get(browser(rows)).value, 0);
  assert.equal(get(browser(rows).map(d => ({ ...d, opponentArm: undefined, opponentFramework: undefined }))), undefined);
});

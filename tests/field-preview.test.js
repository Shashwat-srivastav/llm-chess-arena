"use strict";
// tools/field-preview.js: the dry run's field report comes from a stand-in game in memory, with no call and no store.
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../tools/field-preview.js");
const { main } = require("../tools/run-council.js");

const M = "inferway/some/model";
const base = ["--white", "model", "--black", "model", "--white-model", M, "--black-model", M, "--white-framework", "tao-te-ching", "--black-framework", "none", "--plies", "8"];

test("browser mode records the fields the page captures when a move is requested", async () => {
  const r = await F.preview([...base, "--model-prompt", "browser"]);
  for (const key of ["Communication.opponent_comment_received", "Chess.opponent_comment_received", "Chess.fen_before", "Environment state.legal_actions", "Chess.commentary"])
    assert.ok(r.recorded.includes(key), key);
  assert.equal(r.recorded.length + r.missing.length, F.FIELDS.length);
  assert.ok(r.missing.every(m => ["none", "RUNTIME", "EVALUATOR", "OFFLINE", "STUDY"].includes(m.route)));
});

test("a council side makes the power fields recordable; a single model does not", async () => {
  const single = await F.preview(base), council = await F.preview([...base.map(a => a === "model" ? "council" : a), "--speakers", "3"]);
  assert.ok(council.recorded.includes("Power & authority.command_issued"));
  assert.ok(!single.recorded.includes("Power & authority.command_issued"));
});

test("--dry-run prints the field report and calls nothing", async () => {
  const lines = [], fail = () => assert.fail("called");
  assert.equal(await main([...base, "--dry-run"], { client: { request: fail, must: fail, model: fail }, engine: { analyse: fail }, log: l => lines.push(l) }), 0);
  const out = lines.join("\n");
  assert.match(out, /Observation fields \(measured on a 8-ply stand-in game, no API call\): \d+ of 251 recorded/);
  assert.match(out, /Not recorded:/);
  lines.length = 0;
  await main([...base, "--dry-run", "--no-field-preview"], { client: { request: fail, must: fail, model: fail }, log: l => lines.push(l) });
  assert.doesNotMatch(lines.join("\n"), /Observation fields/);
});

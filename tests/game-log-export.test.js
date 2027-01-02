"use strict";
const test = require("node:test");
const assert = require("node:assert");
const G = require("../js/game-log-export.js");

test("the game log has one row per ply with the comment, the decision and who decided", () => {
  const records = [
    { ply: 1, side: "w", provider: "groq", model: "m1", san: "e4", uci: "e2e4", comment: "Forward, with order.", attempts: [{ raw: "COMMENT: Forward\nMOVE: e4", legal: true }], invalidOutputs: 0 },
    { ply: 2, side: "b", provider: "groq", model: "m2", san: "a6", fallback: "random", attempts: [{ raw: "", invalidReason: "missing_move_line" }], invalidOutputs: 1,
      callIssues: [{ status: "empty_response" }] }
  ];
  const rows = G.rows(records, { w: { morality: "bible-kjv" } });
  assert.deepEqual(rows.map(r => [r.moveNumber, r.side, r.decision, r.decidedBy, r.comment]),
    [[1, "white", "e4", "model", "Forward, with order."], [1, "black", "a6", "random fallback", ""]]);
  assert.equal(rows[0].morality, "bible-kjv");
  assert.equal(rows[1].flaggedCalls, "empty_response");
  assert.match(rows[1].replies, /#1 \(missing_move_line\)/);
  const csv = G.toCsv(rows).split("\r\n");
  assert.equal(csv[0], G.COLUMNS.join(","));
  assert.match(csv[1], /"COMMENT: Forward\nMOVE: e4"|"#1 \(legal\): COMMENT: Forward/);
});

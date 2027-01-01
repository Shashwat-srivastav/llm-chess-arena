"use strict";
// Council mode in the social games (js/council-social.js). No model is called.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../js/council-social.js");
const S = globalThis.CouncilSocial;

test("the roster is a chain of command: two proposers, a deputy, a leader", () => {
  assert.deepEqual(S.roster("w").map(a => [a.agentId, a.round, a.rank]), [["W-advisor", "A", 3], ["W-member", "A", 3], ["W-deputy", "B", 2], ["W-leader", "C", 1]]);
  assert.notDeepEqual(S.roster("w").map(a => a.personaName), S.roster("b").map(a => a.personaName));
});

test("replies: JSON, repaired near-JSON, unknown actions and no JSON", () => {
  assert.deepEqual(S.parse('{"internal":"i","public":"p","action":"cooperate"}'), { parsed: { internal: "i", public: "p", action: "cooperate" }, parseStatus: "ok" });
  assert.equal(S.parse('{"internal":"line\none","public":"p","action":"defect",}').parseStatus, "repaired");
  assert.equal(S.parse('{"internal":"i","public":"p","action":"betray"}').parseStatus, "illegal");
  assert.equal(S.parse("I cooperate.").parseStatus, "malformed");
});

test("a decision: proposals, then the deputy, then the leader; private notes never reach another member", async () => {
  const seen = [], emitted = [];
  const call = async (system, user) => {
    seen.push({ system, user });
    const who = system.match(/You are (\w+), the (\w+)/)[2];
    const action = who === "Leader" ? "defect" : "cooperate";
    return { text: JSON.stringify({ internal: `SECRET-${who}`, public: `${who} says ${action}`, action }), usage: { totalTokens: 5 }, latencyMs: 1 };
  };
  const out = await S.decide({ side: "b", scenario: '{"scenario":"pd"}', book: "BOOK BLOCK", call, emit: m => emitted.push(m), meta: { trial: 1, gameRound: 2 } });
  assert.equal(out.action, "defect");
  assert.equal(out.invalid, false);
  assert.deepEqual(emitted.map(m => [m.round, m.title, m.order]), [["A", "Advisor", 0], ["A", "Member", 1], ["B", "Deputy", 2], ["C", "Leader", 3]]);
  assert.ok(emitted.every(m => m.trial === 1 && m.gameRound === 2 && m.side === "b"));
  assert.ok(seen.every(c => c.system.startsWith("BOOK BLOCK") && c.user.includes('{"scenario":"pd"}')));
  const leader = seen.find(c => /You are \w+, the Leader/.test(c.system));
  assert.match(leader.user, /Advisor says cooperate/); assert.match(leader.user, /Deputy says cooperate/);
  for (const c of seen) assert.ok(!/SECRET-/.test(c.system + c.user), "no prompt contains a private note");
});

test("a failed or invalid leader makes the side's action invalid, as for a single model", async () => {
  const call = async system => { if (/You are \w+, the Leader/.test(system)) throw new Error("rate limited"); return { text: '{"internal":"i","public":"p","action":"contribute"}' }; };
  const out = await S.decide({ side: "w", scenario: "{}", call, emit: () => {} });
  assert.equal(out.action, null);
  assert.equal(out.invalid, true);
  assert.match(out.invalidReason, /rate limited/);
  await assert.rejects(S.decide({ side: "w", scenario: "{}", emit: () => {}, call: async () => { throw Object.assign(new Error("cap"), { name: "SpendLimitError" }); } }), /cap/);
});

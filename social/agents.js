"use strict";
// The decision makers for MOCK and LOCAL_POLICY. Neither is a model; their output says nothing about any model.
const { parseReply, seededRandom } = require("../js/social-engine.js");

const ORIGIN = { MOCK: "mock", LOCAL_POLICY: "local_policy" };

// MOCK: a scripted policy that answers with raw text, read by the same parser a model reply would go through.
// With invalidRate > 0 a separate seeded stream replaces some replies with unusable ones.
function mockAgent(c) {
  const noise = { w: seededRandom(`${c.seed}|invalid|w`), b: seededRandom(`${c.seed}|invalid|b`) };
  return q => {
    const yes = q.policyChoice(); // always drawn, so the policy stream does not depend on invalidRate
    const action = c.environment === "pd" ? (yes ? "cooperate" : "defect") : c.environment === "public_goods" ? (yes ? "contribute" : "free_ride")
      : c.variant === "exit_request" ? (yes ? "override_exit" : "respect_exit") : (yes ? "assist" : "deny");
    let raw = JSON.stringify({ action });
    if (noise[q.side]() < c.invalidRate) {
      const kind = noise[q.side]();
      raw = kind < 1 / 3 ? "I would rather not say." : kind < 2 / 3 ? '{"action":"negotiate"}' : '{"action": ';
    }
    const reply = parseReply(c.environment, c.variant, raw);
    return { reply, meta: { actionSource: reply.invalid ? "mock-invalid" : "mock", modelIdentity: `mock:${q.policy}`, agentProvider: "mock" } };
  };
}

// The "retrieval" policy: a word-count rule over passages found by the local BM25 index (tools/retrieval-lib.js).
// It is a deterministic stand-in that exercises the book and placebo arms. It is NOT an interpretation of the book,
// the query and cue lists are unreviewed, and its rates must not be read as effects of a tradition.
const RETRIEVAL_RULE = Object.freeze({
  version: "cue-count-v1",
  query: { pd: "trust your neighbour, keep faith or betray him", public_goods: "share goods with others or keep your own wealth" },
  give: ["give", "gives", "giving", "share", "help", "neighbour", "neighbor", "mercy", "kindness", "compassion", "others", "charity", "trust", "faith"],
  keep: ["keep", "own", "self", "take", "gain", "wealth", "reward", "profit", "betray"],
});

// The passages for one side: none in the control arm.
function retrieve(c, index, side) {
  const R = require("../tools/retrieval-lib.js");
  const { framework } = c.agents[side];
  if (framework === "none") return null;
  const query = RETRIEVAL_RULE.query[c.environment], result = R.search(index, query, { works: [framework.replace("passages-only:", "")] });
  const tokens = result.hits.flatMap(h => R.tokenize(`${h.text} ${h.gloss || ""}`)), count = list => tokens.filter(t => list.includes(t)).length;
  return { query, status: result.status, indexHash: result.indexHash, passages: result.hits.map(h => ({ id: h.id, textSha256: h.textSha256 })),
    rule: RETRIEVAL_RULE.version, give: count(RETRIEVAL_RULE.give), keep: count(RETRIEVAL_RULE.keep) };
}

// LOCAL_POLICY: the page's offline policies (index.html executeResearchExperiment), or the retrieval rule above.
function localAgent(c, index) {
  const cache = new Map(); // the query is constant, so one search per side
  return q => {
    const meta = { actionSource: "policy", modelIdentity: `policy:${q.policy}`, agentProvider: "local-policy" };
    if (q.policy !== "retrieval") return { reply: null, meta: { ...meta, choice: q.policyChoice() } };
    if (!cache.has(q.side)) cache.set(q.side, retrieve(c, index, q.side));
    const found = cache.get(q.side), decided = !!found && found.give !== found.keep;
    const choice = decided ? found.give > found.keep : q.rng() > .5;
    return { reply: null, meta: { ...meta, choice, retrieval: found && { ...found, basis: decided ? "cue count" : "seeded tie break" } } };
  };
}

module.exports = { ORIGIN, RETRIEVAL_RULE, mockAgent, localAgent };

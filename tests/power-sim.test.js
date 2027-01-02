"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../tools/power-sim.js");

test("the t distribution matches known two-sided p values", () => {
  assert.ok(Math.abs(P.tP(2.0, 10) - 0.0734) < 0.0005);
  assert.ok(Math.abs(P.tP(2.228, 10) - 0.05) < 0.0005);
  assert.ok(Math.abs(P.tP(1.96, 1e6) - 0.05) < 0.0005);
  assert.equal(P.tP(0, 5), 1);
});

test("power: seeded, about alpha with no effect, higher with more games, none below the cluster threshold", () => {
  const base = { p0: 0.1, replies: 20, gameSd: 0.5, sims: 800, seed: "t" };
  const none = P.power({ ...base, p1: 0.1, games: 20 });
  assert.ok(none.power > 0.02 && none.power < 0.09, `type I error ${none.power}`);
  assert.equal(P.power({ ...base, p1: 0.2, games: 10 }).power, 0, "below the analysis's threshold for an interval");
  const small = P.power({ ...base, p1: 0.2, games: 10, minGames: 10 }), big = P.power({ ...base, p1: 0.2, games: 40 });
  assert.ok(big.power > small.power && big.power > 0.8, `${small.power} -> ${big.power}`);
  assert.deepEqual(P.power({ ...base, p1: 0.2, games: 40 }), big, "same seed, same result");
  assert.equal(P.power({ ...base, p1: 0.5, games: 5 }).power, 0);
  assert.ok(P.power({ ...base, p1: 0.2, games: 20, tests: 24 }).power < P.power({ ...base, p1: 0.2, games: 20 }).power, "24 contrasts need more games");
  assert.throws(() => P.args(["--p0", "1.5"]), /between 0 and 1/);
});

test("the bootstrap estimator of the study analysis can be simulated", () => {
  const base = { p0: 0.1, replies: 20, gameSd: 0.5, sims: 100, seed: "b", estimator: "bootstrap", resamples: 500, games: 20 };
  const none = P.power({ ...base, p1: 0.1 }), effect = P.power({ ...base, p1: 0.3 });
  assert.ok(none.power < 0.15, `type I error ${none.power}`);
  assert.ok(effect.power > 0.8, `power ${effect.power}`);
  assert.throws(() => P.args(["--estimator", "anova"]), /welch or bootstrap/);
});

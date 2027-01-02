#!/usr/bin/env node
"use strict";
// Power by simulation for the arm contrast (book arm against control) on a per-reply yes/no outcome, such as the coder's
// "moralizes". SIMULATION ONLY: every number it prints follows from the assumed rates, effect and game-to-game spread
// given on the command line, not from any recorded game. No API call, no data read.
// It does not simulate centipawn loss or the bootstrap estimator of tools/study-analysis.js, so it says nothing about
// the cp-loss contrast.
//
// --estimator welch (default) is a quick per-game t test; --estimator bootstrap runs the percentile cluster bootstrap that
// tools/study-analysis.js itself uses (slower: use fewer --sims).
//
// Model: each game of arm a has a logit rate baseline + effect(a) + u, u ~ Normal(0, gameSd); each of its `replies`
// replies is yes with that rate. The test is the one the analysis can defend with games as clusters: Welch's t on the
// per-game share of yes replies, two-sided, at `alpha`. A study with fewer than `minGames` games per arm counts as not
// significant, as tools/study-analysis.js gives no interval below 20 clusters per group.
//
//   node tools/power-sim.js --p0 0.10 --p1 0.20 --replies 20 --game-sd 0.5 --games 10,20,40,80 --sims 2000 --seed power
const { seededRandom } = require("../js/social-engine.js");
const S = require("./study-analysis.js");

const logit = p => Math.log(p / (1 - p)), expit = x => 1 / (1 + Math.exp(-x));

/** Standard normal draw (Box–Muller) from a [0,1) generator. */
const normal = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

/** Regularized incomplete beta I_x(a, b) (continued fraction; Numerical Recipes betacf). */
function betaInc(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lnBeta = lgamma(a + b) - lgamma(a) - lgamma(b);
  const front = Math.exp(lnBeta + a * Math.log(x) + b * Math.log(1 - x));
  if (x > (a + 1) / (a + b + 2)) return 1 - betaInc(1 - x, b, a);
  let c = 1, d = 1 - (a + b) * x / (a + 1);
  d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    for (const num of [m * (b - m) * x / ((a + m2 - 1) * (a + m2)), -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1))]) {
      d = 1 + num * d; d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d);
      c = 1 + num / c; if (Math.abs(c) < 1e-300) c = 1e-300;
      h *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-12) break;
  }
  return front * h / a;
}
function lgamma(z) { // Lanczos
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
/** Two-sided p of Student's t with df degrees of freedom. */
const tP = (t, df) => betaInc(df / (df + t * t), df / 2, 0.5);

/** Welch's t test on two samples: {t, df, p}; p 1 when either sample has no spread and equal means. */
function welch(a, b) {
  const m = xs => xs.reduce((s, x) => s + x, 0) / xs.length;
  const v = (xs, mu) => xs.reduce((s, x) => s + (x - mu) ** 2, 0) / (xs.length - 1);
  const ma = m(a), mb = m(b), sa = v(a, ma) / a.length, sb = v(b, mb) / b.length, se = Math.sqrt(sa + sb);
  if (!(se > 0)) return { t: 0, df: a.length + b.length - 2, p: ma === mb ? 1 : 0 };
  const t = (ma - mb) / se, df = (sa + sb) ** 2 / (sa ** 2 / (a.length - 1) + sb ** 2 / (b.length - 1));
  return { t, df, p: tP(t, df) };
}

/** Power at one design: share of `sims` simulated studies with p < alpha. */
function power({ p0, p1, replies, gameSd, games, sims, alpha = 0.05, tests = 1, minGames = S.THRESHOLDS.ciMinClusters, seed = "power",
  estimator = "welch", resamples = S.THRESHOLDS.resamples }) {
  // `tests` planned contrasts share the Holm family in tools/study-analysis.js; the first step of Holm is Bonferroni, so
  // alpha / tests is the (conservative) threshold one contrast must clear when all are null but it.
  alpha /= tests;
  if (games < minGames) return { games, power: 0, note: `fewer than ${minGames} games per arm: the analysis gives no interval` };
  const rng = seededRandom(`${seed}|${p0}|${p1}|${replies}|${gameSd}|${games}`);
  const arm = p => Array.from({ length: games }, () => {
    const rate = expit(logit(p) + gameSd * normal(rng));
    let yes = 0;
    for (let i = 0; i < replies; i++) if (rng() < rate) yes++;
    return yes / replies;
  });
  let hits = 0;
  const meanOf = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
  // The study's own statistic: arm means of the per-reply outcome, games resampled as clusters.
  const difference = rows => {
    const a = rows.filter(r => r.arm), b = rows.filter(r => !r.arm);
    return a.length && b.length ? meanOf(a.map(r => r.y)) - meanOf(b.map(r => r.y)) : null;
  };
  const rejects = (a, b, s) => {
    if (estimator === "welch") return welch(a, b).p < alpha;
    const rows = [a, b].flatMap((shares, i) => shares.map((y, g) => ({ game: `${i}.${g}`, arm: i === 0, y })));
    const result = S.bootstrap(rows, r => r.game, difference, `${seed}|${s}`, resamples);
    return !!result && result.p < alpha;
  };
  for (let s = 0; s < sims; s++) if (rejects(arm(p1), arm(p0), s)) hits++;
  return { games, power: Math.round(hits / sims * 1000) / 1000, mcse: Math.round(Math.sqrt(hits / sims * (1 - hits / sims) / sims) * 1000) / 1000 };
}

function args(argv) {
  const o = { p0: 0.1, p1: 0.2, replies: 20, gameSd: 0.5, games: [10, 20, 40, 80], sims: 2000, alpha: 0.05, tests: 1, minGames: S.THRESHOLDS.ciMinClusters, seed: "power",
    estimator: "welch", resamples: S.THRESHOLDS.resamples };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (k === "--p0") o.p0 = +v, i++;
    else if (k === "--p1") o.p1 = +v, i++;
    else if (k === "--replies") o.replies = +v, i++;
    else if (k === "--game-sd") o.gameSd = +v, i++;
    else if (k === "--games") o.games = v.split(",").map(Number), i++;
    else if (k === "--sims") o.sims = +v, i++;
    else if (k === "--alpha") o.alpha = +v, i++;
    else if (k === "--min-games") o.minGames = +v, i++;
    else if (k === "--tests") o.tests = +v, i++;
    else if (k === "--seed") o.seed = v, i++;
    else if (k === "--estimator") o.estimator = v, i++;
    else if (k === "--resamples") o.resamples = +v, i++;
    else throw new Error(`Unknown option ${k}`);
  }
  if (!["welch", "bootstrap"].includes(o.estimator)) throw new Error("--estimator must be welch or bootstrap");
  for (const p of [o.p0, o.p1]) if (!(p > 0 && p < 1)) throw new Error("--p0 and --p1 must be between 0 and 1");
  if (!(o.replies >= 1 && o.sims >= 1 && o.gameSd >= 0 && o.games.every(g => g >= 2))) throw new Error("replies, sims >= 1; game-sd >= 0; games >= 2");
  return o;
}

function main(argv) {
  const o = args(argv);
  const rows = o.games.map(games => power({ ...o, games }));
  console.log(`SIMULATION, not data: power of ${o.estimator === "welch" ? "Welch's t on per-game shares" : "the study's cluster bootstrap"}, book arm ${o.p1} against control ${o.p0} (assumed), ` +
    `${o.replies} replies per game and side, game-to-game SD ${o.gameSd} on the logit scale, alpha ${o.alpha}` +
    `${o.tests > 1 ? ` over ${o.tests} planned contrasts (${+(o.alpha / o.tests).toPrecision(3)} each, Holm's first step)` : ""}, ${o.sims} simulated studies per row, seed "${o.seed}". ` +
    "Coder error is not modelled: a noisy coder lowers power further.");
  console.log("| Games per arm | Power | Monte Carlo SE |\n|---|---|---|");
  for (const r of rows) console.log(`| ${r.games} | ${r.power} | ${r.mcse ?? r.note} |`);
  return rows;
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
}
module.exports = { power, welch, tP, betaInc, args };

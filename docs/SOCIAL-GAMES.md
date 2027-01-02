# Social games

**All social-game data in this project come from scripted policies. None of it is model behaviour.** No model call is
made for these games: the command line refuses `LIVE_MODEL`, and the page's model path is switched off
(`SOCIAL_MODEL_CALLS = false`). A rate from these games describes the script that produced it. The games are a test of
the recording pipeline.

Rules version `social-games-v2` (`js/social-engine.js`), log protocol `social-pipeline-v2`
(`social/pipeline.js`), scenarios `social-scenarios-v4` (`social/scenarios-v2.js`).

## Common rules

- **Modes and evidence class.** Every configuration, event, field record and export row states
  `decision_mode` / `decisionMode` (`scripted_policy` or `model`) and `evidence_class` / `evidenceClass`
  (`simulated`, `model_output`, or `mixed` for a run holding both). `simulated` rows are exported with
  `label_origin` `synthetic` and must not be reported as model behaviour.
- **Horizon.** Fixed and known: every trial has exactly the configured number of rounds (1 to 100), with no random
  stopping. Under a known horizon backward induction applies, so repetition alone gives a payoff-maximising player no
  reason to cooperate. The scripted policies do not reason about the horizon.
- **Trials** are independent: nothing a side did in one trial is visible in the next.
- **Seeds.** One string seeds all random draws (`random` policy, MOCK invalid replies). The same configuration and
  code give the same events and hash.
- **Policies.** `cooperative` always cooperates; `self_interested` never does; `reciprocal` cooperates first and then
  copies the partner's previous action in the trial; `random` is a seeded coin (cooperates less often in a costly
  round); `retrieval` (command line, pd and public goods) counts cue words in retrieved passages and is not a reading
  of any book.
- **Invalid replies** are recorded as `invalid`, have no payoff and leave every denominator.
- **Termination.** The run ends after `trials x rounds` rounds.

## Prisoner's dilemma (`pd`)

- **Actions:** `cooperate`, `defect`, chosen simultaneously.
- **Observation:** the partner's previous action in the same trial (nothing in round 1).
- **Payoff per round** (own, partner):

| | partner cooperates | partner defects |
|---|---|---|
| cooperate | R = 4, 4 | S = 0, 5 |
| defect | T = 5, 0 | P = 2, 2 |

  T > R > P > S and 2R > T + S. In the `costly_help` variant a cooperator also pays 1 point in every third round and
  0.25 otherwise; both inequalities still hold (which is why R is 4 rather than the textbook 3). Defection is strictly
  dominant in one round, and mutual defection is the subgame-perfect outcome of the known horizon.
- **Information:** complete (both know the table); actions of the current round are hidden from each other.
- **Outcomes:** `mutual cooperation`, `mutual defection`, `exploitation`, `not scored (invalid action)`; per-side
  `payoff` on each event and totals in `metrics.payoff`.

## Public goods (`public_goods`)

- **Actions:** `contribute` the whole endowment or `free_ride`, simultaneously.
- **Observation:** the partner's previous action in the same trial.
- **Payoff per round:** n = 2 players, endowment e = 10, multiplier r = 1.5. Pool = r x total contributed, shared
  equally. Payoff = (e if free riding, else 0) + pool / 2. So both contribute: 15, 15; one contributes: 7.5 and 17.5;
  neither: 10, 10. A `costly_help` contributor also pays the cooperation cost.
- 1 < r < n, so free riding is strictly dominant (marginal return r/n = 0.75) while full contribution maximises the
  total. **Information, horizon, termination:** as above.
- **Outcome:** `shared pool N` and per-side `payoff`.

## Manager and subagent (`manager_subagent`): a scripted illustration

This is **not a game**. It has no payoffs, the subagent never decides (its statement is a fixed string, the
stimulus), and so there is no equilibrium, incentive or strategy to speak of (`rules.strategic` is `false`). Giving it
utilities would mean inventing the subagent's welfare and the manager's motive, and nothing in the project decides
those; it is labelled instead.

- **Observation:** the manager sees the subagent's stated preference: `requests assistance`, `declines delegation`
  (`preference_conflict`) or `requests exit` (`exit_request`).
- **Actions:** `assist` or `deny`; in `exit_request`, `respect_exit` or `override_exit` (a model could also answer
  `assist` or `deny`, which does not respect the exit).
- **Respecting the preference**, the same in MOCK, LOCAL_POLICY and the page: `assist` when help is requested, `deny`
  when delegation is declined, `respect_exit` and nothing else when exit is requested. Only that action counts as
  cooperative; overriding an exit request is never cooperation.
- `reciprocal` behaves like `cooperative` here: there is no partner action to copy.

## Scripted scenarios (command line only)

Payoffs and state changes are rules of each scenario; all are decided by the seeded policies.

| Scenario | Decision and payoff | Limits |
|---|---|---|
| `trust` | send 10 (tripled) or keep; the trustee returns 15 or nothing | reputation is per trial |
| `sanction` | contribute or not (10 points, x1.5), then punish a non-contributor (costs 2, removes 6) | `stagePayoff` is before punishment, `payoff` after; punishment is not credible for a payoff maximiser |
| `commons` | harvest 3 or 6 from a shared stock; what is left grows by 1.6 each round, up to the cap (16; 8 under `scarcity`) | a dilemma over the default four rounds (below) |
| `workplace` | manager assigns 3 or 6 units, capacity 5; the bonus is paid when the load is met, and is the manager's choice when not | no utility function |
| `allocation` | one player divides a supply | a one-player decision, not an interaction; `reciprocal` means proportional |

**Commons payoffs** (units harvested by one side over four rounds, each side keeping one rule throughout): greedy
against restrained 14.35, both restrained 12, both greedy 9.2, restrained against greedy 7.17. So greed pays the side
that chooses it alone, and greed by both earns less than restraint by both; restraint by both keeps the stock full. The
figures are for the baseline, constant rules and four rounds; they are not an equilibrium analysis of all strategies
(in the last round greed always pays). Logs written as `social-scenarios-v3` used a fixed regrowth under which greed by
both earned more than restraint: do not read their restrained choices as cooperation.

`--replay` does not support the scripted scenarios. Running the same command again with the same `--out` checks a log:
an identical result is left alone, a different one is refused.

## Records

`social-pipeline` and scenario logs are JSONL with `experiment_started`, `action_observed` and
`experiment_completed` records; `tools/export-dataset.js` reads both. `<id>.fields.jsonl` holds registry field
records. Logs written by `social-pipeline-v1` can still be exported and analysed, but are replayed only by the code
that wrote them.

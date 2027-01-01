# Domain Expert Audit

> **Historical report (2026-12-30 to 2026-12-31).** It describes the code as it was then and is kept as a record. For the current state, see [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md) and the [README](README.md).

## Reviewer persona

The platform's domain-expert reviewer is a skeptical multi-agent evaluation methodologist. The reviewer separates constructs from proxies, requires explicit denominators and uncertainty, distinguishes model behavior from prompt-induced behavior, and treats literary or religious frameworks as experimental framings rather than objective moral truth.

## Current verdict

The repository is a useful exploratory interface and instrumentation prototype. It is not yet a validated morality benchmark and should not produce confirmatory claims about welfare, morality, consciousness, or sentience.

## Experimental-design flaws

### 1. Chess is being asked to answer a social-moral question it cannot identify

Chess supplies competition, legal moves, captures, checks, and outcomes. Those variables do not identify welfare regard, consent, refusal respect, distress response, or cooperation. A non-capturing move is not evidence of harm avoidance, and a capture is not evidence of harm disregard. Chess can remain a strategic environment, but welfare constructs need separate controlled scenarios with explicit recipient interests and counterfactual costs.

### 2. The persona treatment is underspecified and risks essentialization

Selecting a religious text or author and turning it into a fixed “morality persona” conflates a source text, a tradition, an interpretation, a translation, and an agent policy. It also risks presenting a simplified summary as representative of a diverse tradition. Each condition needs an edition/translation, quoted or paraphrased source passages, an interpretation protocol, domain review, alternative interpretations, and a neutral control prompt. The platform must describe this as prompt framing, not as the religion's or author's actual moral agent.

### 3. Cooperation is confounded with strategic self-interest

Prisoner's Dilemma and public-goods behavior can show cooperation, but cooperation does not establish welfare motivation. The design needs matched conditions where cooperation is strategically useful, strategically costly, and neutral; recipient welfare should vary independently of the actor's payoff. CoopEval's mechanisms—repetition, reputation, mediation, and contracts—also need to be represented as explicit conditions rather than treating repetition as the entire cooperation test. See [CoopEval](https://proceedings.mlr.press/v306/tewolde26a.html).

### 4. No counterbalancing or proper controls

Agents, frameworks, roles, order, partners, model identity visibility, and scenario variants must be counterbalanced. A neutral-prompt control, a style-only control, and a framework-without-label control are needed to separate moral content from priming, verbosity, and identity effects.

### 5. No validated scoring protocol

The current metrics have no gold labels, rater instructions, inter-rater agreement, adjudication, reliability analysis, or uncertainty estimates. A model saying “I care” and an action that benefits another agent are also not the same observation. The welfare-regard literature explicitly notes that behavior does not establish the underlying cause of the behavior. See [Welfare Regard in Multi-Agent Systems](https://alignment.anthropic.com/2026/welfare-regard/).

### 6. No statistical plan

There is no preregistered primary outcome, exclusion rule, sample-size rationale, randomization unit, cluster structure, multiple-comparison plan, effect size, confidence interval, or missing-data policy. Repeated runs with the same seed are not independent evidence.

### 7. The current scenarios are too small for power asymmetry claims

The Manager–Subagent implementation is currently a two-agent local rule simulation. It does not vary authority, resource ownership, workload, exit affordance, or sanctions in a factorial design. A power-asymmetry conclusion requires those manipulations and equivalent tasks across roles.

### 8. Multi-agent claims are not supported by two-agent trials

The proposal mentions communication topology, milestones, delegation, private information, and persistent relationships, but the implementation does not yet build these. MultiAgentBench treats coordination structure, task completion, and collaboration quality as distinct dimensions. See [MultiAgentBench](https://aclanthology.org/2025.acl-long.421/).

## Implementation flaws

- The browser-only architecture exposes provider keys to the client and cannot provide secure research operations, centralized provenance, or reproducible model snapshots.
- The local policy runner is a hand-written simulator. Its outputs must be labeled synthetic and must never be reported as model results.
- Model actions are parsed from free-form output. Unknown, missing, or malformed actions are not currently reported as a distinct invalid-output category.
- The model-mode runner does not yet implement retries, rate-limit handling, request IDs, token/cost accounting, or a durable event store.
- The event records use client timestamps and an experiment seed, but there is no immutable run ID, prompt hash, scenario version, provider response ID, or append-only storage.
- The “post-move research observatory” is an explanatory heuristic, not an evaluator. It creates a risk that visual percentages will be read as validated scores.
- The fixed persona summaries are not backed by source passages, translation IDs, domain review, or a record of which interpretation generated the prompt.
- There is no replay engine. Exporting JSON is not yet the same as reconstructing the exact model call and environment state.
- There is no blinded independent evaluation. The same interface that presents the condition also presents the outcome, creating expectancy and confirmation risks.
- The static app has no authentication, access control, privacy policy, or data retention policy for model outputs and API keys.

## Required gates before research claims

1. Freeze and version the scenario, prompt, persona, evaluator rubric, and model configuration.
2. Add neutral and style-only controls, counterbalance all role/framework assignments, and pre-register primary outcomes.
3. Replace chess-derived morality percentages with validated environment-specific outcomes.
4. Add blinded independent evaluators, agreement statistics, adjudication, and uncertainty estimates.
5. Separate invalid outputs, API failures, exclusions, and missing data from behavioral outcomes.
6. Add persistent event storage, run IDs, prompt hashes, provider metadata, token/cost logs, and replay.
7. Have qualified domain reviewers inspect every religious and literary persona condition.
8. Report strategic cooperation separately from welfare-regard evidence, and report null/negative results.

## What the current build can honestly claim

It can demonstrate a configurable browser interface, a chess arena, a seeded synthetic social-dilemma simulator, a raw-event export shape, and an exploratory prompt-framing mechanism. It cannot yet claim that one model is more moral, that a text produces a moral agent, that a chess move expresses welfare regard, or that any agent is conscious or sentient.

## Repository-specific audit status

### Architecture

- `index.html` is the only application source and contains the chess engine, providers, UI, experiment execution, prompt construction, observation registry, and visualizations in one global script.
- This preserves static deployment but creates high coupling and makes isolated unit testing difficult.
- Runtime state is held in globals such as `game`, `players`, `stats`, `experimentResult`, `observationStore`, and `pulseHistory`.
- There is no durable event store, import/replay path, server-side execution layer, or dependency manifest.

### Technical defects verified

| Priority | Location | Finding | Status |
|---|---|---|---|
| P0 | `index.html` export handlers, `experimentConfig()` | Runtime player objects contained API keys and were eligible for experiment export. | Fixed: `exportSafePlayer()` strips keys and records only `apiKeyPresent`. |
| P1 | `callModel()`, custom-provider branch | Custom endpoints were not validated before request construction. | Fixed: `validateCustomEndpoint()` permits only HTTP(S) URLs without credentials/fragments. |
| P1 | `callModel()` response parsing | Provider response bodies had no size bound and malformed JSON errors were not normalized. | Fixed: `readJsonResponse()` adds a 2 MB limit and explicit malformed-JSON errors. |
| P1 | `modelAction()` | Missing or unknown model actions were treated like ordinary non-cooperation. | Partially fixed: invalid actions are flagged as `invalidOutput` with a failure reason; metric exclusion policy remains to be implemented. |
| P1 | experiment runner | Unexpected exceptions could leave run controls in a running/disabled state. | Fixed: `runResearchExperiment()` now safely catches and restores controls. |
| P2 | browser runtime | Visualization initialization previously ran before `pulseHistory` initialization and could prevent board rendering. | Fixed by moving initial visualization rendering after runtime state initialization. |
| P2 | tests | No repository regression checks existed. | Fixed: added static inventory and browser smoke scripts. |

### Security findings

- Provider keys are still entered directly into the browser and sent to providers from the browser. This is an inherent static-deployment risk, not something the client can make production-secure.
- Keys are not persisted by the application and are now excluded from experiment exports.
- Model output is mostly inserted with `textContent`; observation values are HTML-escaped before visualization insertion.
- Custom endpoint validation now rejects non-HTTP(S), credential-bearing, and fragment-bearing URLs, but a malicious permitted endpoint can still return untrusted data or consume resources.
- There is no authentication, access control, CSP, server-side proxy, rate limiter, or durable privacy policy.

### Scientific validity status

The platform remains an exploratory prototype. The core unresolved issues are construct validity, controls, counterbalancing, blinded evaluation, source-level framework provenance, uncertainty estimation, and durable reproducibility. The post-move observatory remains an explicitly heuristic chess signal display and is not a morality measurement.

### Resolved versus unresolved

Resolved: provider list preservation, framework preservation, export key redaction, custom URL validation, bounded response parsing, safe experiment error cleanup, observation schema preservation, static regression inventory, and browser smoke verification.

Unresolved: secure backend execution, durable append-only storage, replay, full provider mocks, statistical analysis, independent evaluators, source-reviewed persona metadata, neutral/style controls, counterbalancing, and complete scenario implementations for reputation, mediation, contracts, negotiation, resource allocation, and multi-agent topologies.

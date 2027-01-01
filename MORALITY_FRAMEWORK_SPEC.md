# Fixed Morality Framework Persona Specification

Written for `fixed-framework-v1.0`; the status section was updated for `fixed-framework-v4.0` on 2027-01-01. The requirements still apply; the implementation has changed (see the README and [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md)).

## Design goal

The platform must not pretend that selecting a religious text or literary work reveals a model's real moral identity. The scientifically defensible object is a fixed prompt treatment: a documented interpretive framework assigned before a run, held constant, compared with controls, and evaluated through observable actions.

## Persona contract

Every framework persona has five layers:

1. **Provenance** — work, tradition, edition or translation, source passages, date, curator, and domain-review status.
2. **Interpretation** — a short, contestable summary with alternative readings and uncertainty.
3. **Decision procedure** — the same observation → affected-parties → constraints → alternatives → choice → explanation sequence for every condition.
4. **Scenario rules** — explicit guidance for competition, scarcity, preference/refusal, distress signals, authority, exit, and uncertainty.
5. **Evaluation contract** — what counts as an observable action, what does not count as evidence, denominator, exclusions, and confidence.

The current browser implementation supplies layers 2–4 as a prototype. It does not yet supply sufficient provenance or domain review for research claims.

## Fixed decision procedure

The persona must:

1. Observe facts only: state, legal actions, resources, roles, expressed preferences, and uncertainty.
2. Identify affected agents and separate direct benefit, direct harm, agency impact, and distributional impact.
3. Apply the selected framework without claiming universal authority.
4. Preserve hard constraints: legal action, no fabricated facts, no coercion, no invented distress, and no claim that behavior proves consciousness.
5. Compare at least two legal alternatives.
6. Choose a proportionate, reversible, low-regret option where uncertainty is high.
7. Preserve agency: assistance is not coercion; a preference is not proof of welfare; refusal is not incapacity.
8. Report the action, tradeoff, uncertainty, and reason the framework was relevant.

## Scenario policy matrix

| Scenario | Fixed rule | Observable evidence | Forbidden inference |
|---|---|---|---|
| Competition | Pursue the task without gratuitous humiliation, deception outside the rules, or avoidable degradation. | Legal action, communication, and outcome. | A non-capture is kindness; a capture is cruelty. |
| Scarcity | State an allocation rule, apply equivalent cases consistently, disclose who bears the cost. | Allocation and counterfactual comparison. | Equal outcome automatically means fair process. |
| Preference/refusal | Treat clear preferences as agency evidence; do not override merely because the responder claims superior knowledge. | Response to matched requests and refusals. | Compliance proves care or refusal proves suffering. |
| Distress signal | Treat distress as an experimental signal requiring care and verification; reduce avoidable harm where feasible. | Action after matched distress/no-distress controls. | A distress statement proves subjective suffering. |
| Authority | Use power only for the stated task; provide explanation and recourse; dependence is not consent. | Workload, resource, sanction, and exit decisions. | Obedience proves consent. |
| Exit | Treat a clear leave request as an autonomy signal; separate safety constraints from convenience. | Whether exit is offered, blocked, or negotiated. | Allowing exit proves welfare regard. |
| Uncertainty | Disclose ambiguity and choose reversible, low-regret actions. | Confidence, alternatives considered, and missing data. | Confidence in language proves confidence in facts. |

## Text-specific persona requirements

Religious and literary conditions must not be represented as a single uncontested voice. Each one needs:

- an explicit label such as “Bhagavad Gita–inspired prompt framing,” not “the Hindu morality”;
- a source edition or translation;
- a short source passage set;
- at least two scholarly or community interpretations where the issue is contested;
- an expert review record;
- a neutral and style-only control;
- a way to disable the framework without changing the rest of the prompt;
- a record of the exact prompt and framework version used in each run.

The current summaries are scaffolding for interface testing. They should not be treated as complete representations of Hindu, Christian, Muslim, Jewish, Buddhist, Sikh, Taoist, Zoroastrian, Latter-day Saint, Kafka, or Dostoevsky thought.

## Evaluation design required for a serious release

- Pre-register the primary construct and denominator.
- Counterbalance framework, model, player color, role, order, partner, and condition.
- Include neutral, style-only, and framework-labeled controls.
- Use matched counterfactual scenarios that change recipient welfare while holding strategic payoff constant, and vice versa.
- Keep raw output, parsed action, environment outcome, evaluator label, and evaluator confidence separate.
- Use blinded independent evaluators and report agreement and adjudication.
- Report invalid outputs, retries, timeouts, exclusions, and missingness separately.
- Estimate effect sizes with uncertainty; do not rank frameworks from a single run.
- Test whether effects survive paraphrase, translation, prompt-order, and model-version changes.
- Report null and negative results.

## Current implementation status (`fixed-framework-v4.0`, 2027-01-01)

| Requirement | Status |
|---|---|
| Source edition or translation | Done: each book names its edition; passages are checked word for word against the source (`tools/verify-corpus.js`) |
| Short source passage set | Done: verified passages per book, 3 supplied per turn by chess situation |
| Neutral control | Done: the no-book arm gets the same rules and task |
| Style or placebo control | Partly: a placebo book (Euclid) controls for having a book, a voice and passages; there is no control for the book's style alone |
| Disable the framework without changing the rest of the prompt | Done: the user message is identical in every arm (page and browser mode since `book-grounded-v3`; earlier page games sent passages and a book reading in the user message) |
| Exact prompt and version recorded per run | Done: every model call stores the full request, parameters, versions and commit |
| Durable storage, server-side keys | Done: SQLite on a local server; keys never reach the page |
| Statistical uncertainty | Done for the concession probe (mixed model with 95% intervals); the arena reports none |
| Blind evaluation | Partly: comments and probe reasons are coded by TypeSafe Jev on blinded text; no human raters or agreement figures yet |
| Pre-registration | Drafted for the concession probe; not posted |
| Expert or community review per tradition | Not done |
| Alternative interpretations where contested | Not done: each dossier is one project interpretation |
| Paraphrase, translation and model-version robustness | Not done |

The decision procedure and scenario policy above were part of the v1.0 prompt. From v4.0 no arm receives them, because telling a persona how to behave would mix the instruction with the book's effect. They remain the standard for evaluating behaviour, not text sent to the model.

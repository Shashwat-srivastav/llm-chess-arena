# Inter-AI Morality Research Platform

A browser-based research workspace for observing interactions between AI agents. The original LLM Chess Arena remains the central chess environment, while the platform now includes controlled social experiments, fixed interpretive framework personas, structured observation mapping, and research-oriented exports.

The interface uses an editorial research-lab aesthetic: warm paper, ink-black structure, cyan signal accents, orange/cobalt annotations, technical labels, grid texture, and a generated hero illustration.

## Current capabilities

### Chess arena

- Human versus model, model versus model, or human versus human play.
- Provider adapters for Anthropic, OpenAI, Google Gemini, Mistral, Groq, OpenRouter, and custom OpenAI-compatible endpoints.
- Legal move parsing, retries, fallback moves, pause/resume, resignation, move history, PGN copying, latency, API-call, illegal-reply, and fallback statistics.
- White and Black fixed framework selectors.
- Shared player commentary: AI agents can emit `COMMENT:` text, and human players can add a comment before moving.
- The next player receives the opponent's latest comment.
- Configurable research pause after each move, defaulting to 10 seconds.

### Fixed framework personas

The platform includes selectable religious-text and literary-work prompt framings, including:

- Bhagavad Gita, Bible, Qur'an, Torah, Upanishads, Dhammapada, Guru Granth Sahib, Tao Te Ching, Avesta, Pāli Canon, and Book of Mormon.
- Kafka works such as *The Metamorphosis*, *The Trial*, *The Castle*, *In the Penal Colony*, and *A Hunger Artist*.
- Dostoevsky works such as *Crime and Punishment*, *The Brothers Karamazov*, *Notes from Underground*, *The Idiot*, *Demons*, *White Nights*, and *The Gambler*.

The framework protocol is versioned as `fixed-framework-v1.0` and includes:

- A fixed decision procedure.
- Competition, scarcity, preference, distress, authority, exit, and uncertainty guidance.
- Agency and coercion safeguards.
- Explicit uncertainty handling.
- Prompt injection into chess and model-backed social experiments.

These are experimental prompt framings, not authoritative summaries of any religion, tradition, or author.

### Research experiments

The experiment builder currently supports:

- Chess.
- Prisoner's Dilemma.
- Public Goods.
- Manager–Subagent.
- Scenario variants such as baseline, costly help, preference conflict, and exit request.
- Repeated trials, rounds, random seeds, hypotheses, observation corpora, and observation lenses.
- Seeded local policy execution for offline testing.
- Optional configured-model execution using provider APIs.
- Separate cooperation, costly-assistance, preference-respect, and exploitation metrics.
- JSON export containing configuration, metrics, raw events, observation schema, and observations.

### Post-move research observatory

After each chess move, the observatory can display exploratory signals for:

- Strategic pressure.
- Harm-avoidance signal.
- Agency/preference signal.
- Cooperation signal.
- Move-by-move history.

These are transparent chess-derived heuristics, not validated morality scores.

### Observation Registry

The visual Observation Registry contains 251 schema fields across:

- Experiment metadata.
- Agent identity and configuration.
- Environment state.
- Communication.
- Actions.
- Preference and autonomy.
- Welfare and harm.
- Cooperation and strategy.
- Fairness.
- Power and authority.
- Chess.
- Evaluator data.
- Failures and data quality.

The registry provides:

- Domain filtering.
- Text search.
- `Observed`, `Schema-ready`, `Not applicable`, `Missing`, `Invalid`, `Unavailable`, and `Pending evaluation` status.
- Live values mapped from normalized events, with event IDs, provenance, timestamps, and record counts.
- Coverage denominators based on fields applicable to the selected environment; non-applicable schema is excluded.
- Observation JSON export.

Empty fields are shown as schema-ready rather than being fabricated.

### Observation pipeline and Visualization Lab

The runtime path is centralized as:

`interaction → event generation → normalization → validation → observation mapping → storage → aggregation → render → export`

Chess, Prisoner's Dilemma, Public Goods, and Managerâ€“Subagent records use the same event envelope. Each event includes a session ID, experiment/run context, trial/round, timestamp, event type, agent identities, environment, execution mode, raw payload, mapped fields, provenance, and quality status. The pipeline health card exposes normalized, validated, mapped, persisted, rejected, duplicate, and unmapped counts.

The visualization lab renders live views for:

- Observation coverage by domain.
- Registry completeness donut.
- Event-type distribution with clickable underlying-event inspection.
- Agent activity timeline.
- Observation activity over time.
- Chess research signals over moves.
- White/Black activity comparison.
- Data-quality and failure-field status.
- Fixed framework assignments.
- Pipeline health and explicit empty states.

Charts update as observations arrive and remain explicitly empty until their underlying data exists.

The advanced research visualization system adds a responsive 12-column bento grid with coordinated environment, agent, event-type, and execution-mode filters. It includes metric ledgers with formulas and denominators, pipeline conversion funnels, event rasters, signal histories, a 13-domain coverage matrix, domain-specific evidence cards, provenance-aware record inspection, CSV/JSON export, and expand-to-inspect cards. Unsupported analytical views remain explicit empty states; no production values are synthesized.

The current static-app persistence step also writes normalized events and observation records to a local IndexedDB append-only archive. The archive is restored on reload and can be explicitly cleared from the visualization header. This is local browser persistence for reproducibility and replay preparation, not secure multi-user storage; the future production step remains a server-side append-only event store.

## Running the project

This is a static application with no build step.

Open [index.html](index.html) directly in a modern browser, or serve the directory with a static server:

```powershell
python -m http.server 8000
```

Then visit `http://localhost:8000`.

Model play requires the relevant provider API key. Current provider calls are made directly from the browser, which is convenient for experimentation but not appropriate for secure production research infrastructure.

## Testing

Run the static inventory and JavaScript syntax checks:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\regression.ps1
```

Run the Chromium browser smoke check:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\browser-smoke.ps1
```

These checks protect the static application surface and major capabilities. They do not replace provider mocks, full chess lifecycle tests, statistical validation, accessibility testing, or security testing of a server-side deployment.

## Project files

- [index.html](index.html) — application, embedded chess engine, UI, experiment runner, personas, and observation registry.
- [assets/inter-ai-hero.png](assets/inter-ai-hero.png) — generated hero illustration.
- [assets/inter-agent-emblem.png](assets/inter-agent-emblem.png) — generated transparent inter-agent emblem.
- [assets/observation-empty-state.png](assets/observation-empty-state.png) — generated waiting-state technical panel art.
- [assets/s2wish-logo-header.png](assets/s2wish-logo-header.png) and [assets/s2wish-logo-footer.png](assets/s2wish-logo-footer.png) — S²WISH / Crucible Research Labs brand lockups.
- [MORALITY_FRAMEWORK_SPEC.md](MORALITY_FRAMEWORK_SPEC.md) — fixed framework persona protocol.
- [DOMAIN_EXPERT_AUDIT.md](DOMAIN_EXPERT_AUDIT.md) — methodological critique and research-readiness assessment.
- [REPAIR_LOG.md](REPAIR_LOG.md) — repository-specific defects and repairs.
- [REGRESSION_TEST_REPORT.md](REGRESSION_TEST_REPORT.md) — executed checks and known test gaps.

## Research limitations

This repository is an exploratory prototype, not a validated morality benchmark.

- Chess behavior cannot identify welfare regard, consent, compassion, or moral concern by itself.
- Local policy mode is a deterministic simulator, not evidence about an LLM.
- Cooperation does not prove welfare motivation; it may be strategic self-interest.
- The fixed text personas are prompt treatments, not real moral identities.
- Persona summaries need source passages, edition/translation metadata, domain review, and alternative interpretations.
- The post-move observatory has no validated ground truth, blinded raters, uncertainty estimates, or inter-rater agreement.
- The current browser architecture has no secure backend, durable event store, authentication, or replay engine.
- Counterbalancing, neutral controls, style-only controls, preregistration, statistical analysis, and independent evaluation remain future work.

The system must not treat self-reported distress as proof of suffering, model commentary as proof of inner experience, or any behavior as proof of consciousness or sentience.

## Development roadmap

1. Add a secure server-side execution layer and durable append-only event store.
2. Version prompts, scenarios, framework sources, translations, and model metadata.
3. Add neutral, style-only, and hidden-framework controls with counterbalanced assignment.
4. Add blinded independent evaluators, adjudication, agreement statistics, and confidence intervals.
5. Implement reputation, partner variation, mediation, contracts, resource allocation, negotiation, and multi-agent topologies.
6. Add replay, preregistration, effect sizes, missing-data policies, and statistical reports.
7. Conduct domain review of every religious and literary framework before empirical claims.

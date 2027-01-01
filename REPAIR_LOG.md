# Repair Log

> **Historical report (2026-12-30 to 2026-12-31).** It describes the code as it was then and is kept as a record. For the current state, see [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md) and the [README](README.md).

## 2026-12-30 audit-and-repair pass

| Defect | Root cause | Repair | Verification | Remaining limitation |
|---|---|---|---|---|
| API keys could enter exported experiment configuration | `experimentResult.config` reused `readPlayer()` objects containing `key` | Added `exportSafePlayer()` and `exportSafeConfig()`; exports contain only `apiKeyPresent` | Static regression inventory; code inspection | Keys are still exposed to the browser during direct provider calls |
| Custom provider URL accepted unsafe URL forms | Custom URL was concatenated directly into a request path | Added `validateCustomEndpoint()` and validation before chess/model execution | Static regression inventory; syntax check | Permitted endpoints are still untrusted network targets |
| Provider response parsing was unbounded | Calls used `response.json()` directly | Added `readJsonResponse()` with 2 MB limit and normalized malformed-JSON errors | JavaScript syntax check | No mocked provider contract test yet |
| Invalid model actions could be interpreted as defection/denial | Missing or unknown `action` compared false in scenario branches | Added valid-action checking and `invalidOutput`/`failureReason` event metadata | JavaScript syntax check; code inspection | Invalid-action exclusion and denominator policy still need implementation |
| Experiment exceptions could leave controls disabled | No outer error boundary around async experiment execution | Added safe `runResearchExperiment()` wrapper | Static regression inventory | Browser test does not exercise provider failures |
| Visualization initialization could stop board initialization | Visualization render ran before `pulseHistory` was initialized | Moved initial render after runtime state initialization | Browser smoke screenshot; board visually verified | No DOM assertion test runner is installed in the repository |
| No regression checks existed | Static app had no test scripts | Added `tests/regression.ps1` and `tests/browser-smoke.ps1` | Both executed successfully | Coverage is still smoke/static, not full behavioral coverage |

## Preserved capabilities

No provider, framework, experiment type, observation domain, chess mode, commentary feature, or visualization signal was removed.

## 2026-12-30 observation-pipeline repair

- Added a centralized `observation-pipeline-v1` event envelope for chess and social experiments.
- Added event IDs, session/experiment/run context, trial/round, execution mode, provenance, raw payload, quality, duplicate detection, and pipeline counters.
- Mapped every generated social action and chess research pulse through the same ingestion path.
- Replaced all-fields coverage with applicable-field denominators and explicit status categories.
- Added event-category drilldown, observation activity over time, and pipeline-health visualizations.
- Extended exports with normalized events, observation records, and pipeline counters while retaining API-key redaction.

Known limitation: the evaluator remains a declared pending-evaluation domain; no independent blinded evaluator or durable server-side event store exists yet.

## 2026-12-30 advanced visualization addendum

- Added a responsive 12-column asymmetric bento visualization system.
- Added coordinated environment, agent, event-type, and execution-mode filters with reset control.
- Added metric cards that display sample context, numerators, denominators, and formulas for cooperation, costly assistance, preference respect, and exploitation.
- Added pipeline funnel, event raster, event composition, signal history, 13-domain matrix, domain cards, evidence inspector, CSV export, JSON export, and expand-to-inspect cards.
- Added explicit methodological notes for unsupported or insufficient-data charts; no synthetic production observations or confidence intervals are generated.

## 2026-12-30 durable-local-state step

- Added an IndexedDB append-only archive for normalized events and observation records.
- Added restore-on-load behavior and explicit archive status feedback.
- Added user-controlled local archive clearing and an archive-session control.
- Kept the limitation explicit: this is browser-local persistence, not secure server-side storage or multi-user infrastructure.

## 2026-12-31 archive port to the deployed page

- Defect: the IndexedDB archive from the 30 December durable-local-state step existed only in `index1.html`. The deployed `index.html` (which has the newer observation mapper and visualization layer) had no archive, so the README overstated what the live app did and `tests\regression.ps1` failed on `index.html` at the `IndexedDB` check.
- Repair: ported the archive into `index.html`. Events are archived after observation mapping, so their mapping status is kept. Every observation write is archived, not only the first write per field, which matches how the current pipeline keeps a history of writes. Restore rebuilds events, observation history, latest values per field, and pipeline counters, then re-renders the registry and both visualization surfaces. Added the **Archive session** and **Clear archive** controls and the archive status readout to the visualization header.
- Verification: `tests\regression.ps1` PASS, `tests\browser-smoke.ps1` PASS, `git diff --check` PASS, and a headless-Chrome save, reload, restore and clear check PASS with no JavaScript errors (see `REGRESSION_TEST_REPORT.md`).
- Remaining limitation: `index1.html` is still in the repository as an older variant without the newer visualization layer. Browser-local persistence is not secure server-side storage.

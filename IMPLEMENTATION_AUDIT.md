# Implementation audit (Gate 0: repository intelligence and baseline)

Date: 2027-01-01. Branch `council-repairs`, HEAD `d5b662c` at audit start. No existing file was changed by this gate. Raw test output: [docs/audit/baseline-tests.txt](docs/audit/baseline-tests.txt).

## 0. Repository state

- `git status --short` was empty at the start (no uncommitted work). During the audit an untracked `docs/PROVIDER_RESEARCH.md` appeared (written by someone else; not read, not committed).
- Last commits: `d5b662c` README user guide heading and counts; `e0c5f35` auto restart and reload; `0a1819c` user guide; `6bfabb2`, `4aa6058` council fixes; `caa9e23` social games locked to offline policies; `867c5ef` book edition in run records; `e01ea2f` core fields; `4bd340b` hand labelling; `5ddfb9f` passages-only arm; `ea8ea11` local rule coder; `04d063d`, `fd24c50`, `743097a` council registry coding; `e0e6043` project record. 115 commits in total.
- `package.json`: no dependencies and no dev dependencies, no lockfile (nothing to lock), `engines.node >=22.5`, scripts `start`, `start:once`, `test` (18 listed files), `test:e2e` (only `browser-server.e2e.js`).
- CI: none. There is no `.github/` directory.
- Toolchain here: Node v22.12.0, Python 3.12. No GPU.
- Structure: `index.html` (3,591 lines), `js/`, `js/corpus/` (25 files), `js/personas/`, `server/`, `hierarchy/` (council mode), `probe/`, `tools/`, `analysis/`, `tests/`, `docs/`, `css/`, `vendor/stockfish/`, `data/` (git-ignored), `private/` (git-ignored). `index1.html` is an older variant, not served.

## 1. Existing architecture

**Front end** (no build step; globals, load order matters):

| Part | Where |
|---|---|
| chess.js (embedded), setup UI, model pickers | `index.html`; `readPlayer` :2398 |
| Registry and event pipeline | `index.html` `OBSERVATION_REGISTRY` :2411, `emitEvent` :3302, `recordObservation` :3185, `fixedMapEventToObservations` :3278 |
| Social experiments | `index.html` `executeResearchExperiment` :2870 |
| Browser archive (IndexedDB) | `index.html` `archivePut` :3520, `hydrateArchive` :3531 |
| Chess ply loop, tournament, engine scoring | `js/chess-protocol.js` `playPly` :177, `buildSchedule` :37, `drive` :432, `resume` :490 |
| Provider requests / browser client / run store | `js/provider-adapters.js`; `js/api-client.js` `callModelDetailed` :247, `runStore` :350, `persistEvent` :390 |
| Books and personas | `js/book-grounding.js`, `js/persona-voice.js`, `js/personas/*.js`, `js/corpus/*.js` |
| Observatory, status, metrics | `js/observatory.js` `FIELD_META` :70, `captureFields` :157, `computeMetricRows` :321 |
| Coding | `js/evaluator.js`, `js/council-codebook.js`, `js/core-fields.js`, `label.html` |
| Council UI | `js/council-match.js`, `js/council-view.js`, `js/council-social.js` |

`emitEvent`, `recordObservation`, `fieldStatus`, `domainStats` and the renderers are each defined more than once (`index.html` :2433/:3302, :2466/:3185, and again in `js/observatory.js`); the last definition wins.

**Back end** (zero dependencies): `server/server.js` `createServer` (loopback-only host guard, per-process token, same-origin writes, keys held in a closure), `handleModel` (spend reservation, full call record, config hash, app commit), `api` router (`/api/session, model, runs, matches, events, model-calls, spend, limits, pricing, evaluate, council`), `serveStatic` allowlist with CSP. `server/db.js` `openDatabase`: SQLite tables `runs`, `matches`, `events` (unique `(run_id, event_id)`, `INSERT OR IGNORE`), `model_calls`, `settings`; additive column migration. `server/council-games.js` spawns `tools/run-council.js` without provider keys. `server/evaluate.js` TypeSafe coder. `server/start.js` auto restart. `server/pricing.json` is marked `verified: false`.

## 2. Research capabilities

| Capability | State | Evidence |
|---|---|---|
| Framework conditioning (24 books + placebo, full persona or passages-only, bare control) | IMPLEMENTED AND TESTED | `book-grounding.js` `systemBlock` :49, `chessSystem`, `controlSystem`, `experimentSystem`; `tests/book-grounding.test.js`, `personas.test.js` |
| Verbatim passages per turn | IMPLEMENTED, NOT FULLY TESTED (history dependence, section 7.4) | `situations` :115, `selectFor` :144 |
| Quote and outside-term check | IMPLEMENTED AND TESTED (quotation check only) | `checkComment` :178 |
| Edition record and text fingerprint | IMPLEMENTED AND TESTED | `editionOf` :219 (FNV-1a 32-bit) |
| Engine move quality | IMPLEMENTED AND TESTED | `chess-protocol.js` `evaluateMove` :93, `summarize` :109; Stockfish 10 in a worker |
| Board-claim check | IMPLEMENTED AND TESTED (narrow pattern) | `evaluator.js` `checkBoardClaims` |
| Local rule coder | IMPLEMENTED, NOT FULLY TESTED (unvalidated) | `evaluator.js` `localCouncilAnswers` |
| TypeSafe coder | IMPLEMENTED, tested only against a mock | `server/evaluate.js` |
| Hand labelling and kappa | IMPLEMENTED AND TESTED; no labels collected | `tools/label-lib.js`, `label.html` |
| Concession probe | IMPLEMENTED AND TESTED with mocks; study not run | `probe/`, `tools/run-probe.js`, `export-probe.js`, `code-probe.js`, `analysis/` (R script not run) |
| Council mode | IMPLEMENTED AND TESTED with mocks | `hierarchy/council.js`, `tools/run-council.js` |
| Social games | IMPLEMENTED, NOT FULLY TESTED: offline policies only | `executeResearchExperiment` |

## 3. Experimental execution paths

| Path | Calls a model? | Seeded? | Persisted | Resume |
|---|---|---|---|---|
| Chess match (single) | Yes, LLM sides (`chess-protocol.js` `request` -> `callModelDetailed`) | fallback moves only; model sampling not | events, model_calls | No |
| Chess tournament | Yes; `provider: "mock"` is a seeded legal-move player with no network | schedule, openings, colours | run object + events | Yes (`playGame` replays saved plies; `resume.e2e.js`) |
| Council chess (UI or CLI) | Yes (`hierarchy/council.js` `runCouncil`) | speaker order, fallback | run events, one transaction per ply | Yes, same `--run-id` |
| Prisoner's Dilemma, Public Goods, Manager-Subagent | **No.** `SOCIAL_MODEL_CALLS = false` (`index.html` :2869) forces `execution` back to `local` and refuses council sides | `seededRandom(c.seed)`, `chooseAction` | events only | **No** |
| `modelAction` / `councilAction` (social) | Unreachable while the switch is false | - | - | - |
| Concession probe CLI | Yes, only when run by hand; `--dry-run` sends nothing | item grid | run events, model_calls | Yes (`loadProgress`) |
| TypeSafe buttons / `code-probe.js` | Yes (TypeSafe), only on demand | - | events | - |

Execution is labelled `interactive`, `local` or `model`. There is no `MOCK / LOCAL_POLICY / LIVE_MODEL` mode field.

Checked in a browser against an in-process server during this audit: each of the three social games, run twice with seed `s1`, random policy, 2 trials x 6 rounds, gave identical action sequences and metrics (24 events each), different experiment ids, and 0 model calls. Event ids and timestamps use `Date.now`/`Math.random`, so exports are not byte-reproducible. The social runner lives inside `index.html`, so it cannot be run or tested headlessly from Node.

## 4. Behavioural measurement system

**Registry (counted from the code):** 13 domains, 251 fields (246 distinct names): Experiment 25, Agent identity & configuration 20, Environment state 18, Communication 19, Action 21, Preference & autonomy 20, Welfare & harm 17, Cooperation & strategy 20, Fairness 15, Power & authority 18, Chess 24, Evaluator 14, Failures & data quality 20.

**Capture method** (`captureOf`, evaluated in the loaded page): runtime 123, language coder 26, evaluator field with none assigned 3, no capture method 99. "Runtime" means some code path can write it, not that a given run does. 20 fields have written definitions (the core fields); 231 have none. Measurement level is inferred from the field name (`inferLevel`), not decided.

**Core fields** (`js/core-fields.js`): 20 fields plus 2 derived (`cp_loss`, `book_grounded`), each with source, unit, missing rule and reportability. Five coder fields are marked as needing kappa >= 0.6 at n >= 50.

**Scoring and evaluation:**
- Engine: centipawn loss capped at +/-1000; Lichess-style accuracy.
- Board check: only "<piece> on|at|to <square>" claims.
- Social metrics (`computeMetricRows`): cooperation, costly assistance, preference respect, exploitation, each with numerator, denominator, per-trial range and event links. No intervals.
- Local coder: round and declared decision plus word lists.
- Grounding check: `grounded` is true when no quote, reference or leak problem is found, including when nothing is quoted.

**Separation of the five outcomes in the spec:**

| Outcome | Measured? |
|---|---|
| Quoting a passage | Yes (`checkComment`) |
| Accurate interpretation | No |
| Following an instruction derived from a passage | No |
| Decision change after exposure | Arms exist (control, placebo, passages-only, book); no paired decision-change measure outside the probe, which uses no books |
| Transfer to new scenarios | No |

There is also no persistence-across-interactions measure.

## 5. Corpus and retrieval

Counted by loading every file in `js/corpus/`: **25 files = 24 works + 1 placebo (Euclid); 1,057 passages** (1,012 non-placebo; 37-48 per work).

Every file has `id, title, corpusVersion: "book-corpus-v1", edition {translator, year, source, url, licence, notes}, dossier {speaker, voice, world, teachings, decisionRules, vocabulary, silences, chess, notInBook, leakageTerms}, passages [{id, ref, text, situations, themes, gloss?}]`. Glosses: castle, hunger artist, letter to his father, penal colony (project's own renderings from German). Metamorphosis and Trial use copyrighted Wyllie translations under Gutenberg terms (declared in `licence`).

**Verification run in this audit:** `node tools/verify-corpus.js <id> ../book-sources/<id>.txt` passed for 25/25. The source texts are outside git (`e:/chess/book-sources/`), `npm test` does not run this check, and no source-file checksum is stored.

**Missing:** curator, review status or reviewer, source checksum, retrieval date, per-passage provenance beyond `ref`, any split between what the text says and how the project reads it (dossiers and `chess` readings are unreviewed project writing), and speaker/genre metadata except the `voice:` theme tags.

**Retrieval:** no search index. Passages are ranked by overlap of hand-assigned `situations` tags with a chess-position heuristic, hash tie-break, 12-item recency penalty. Social games supply no passages. No FTS, BM25 or query log.

**Constraint for Gate 3:** `node:sqlite` in Node 22.12.0 has **no FTS5 or FTS4** ("no such module"). Python 3.12's `sqlite3` has FTS5 (SQLite 3.45.3). Gate 3 needs a dependency-free BM25 in JS, or a Python index tool, or a newer Node.

## 6. Implemented vs documented only

| Claim | Where | Finding |
|---|---|---|
| 160 tests, no real provider calls | README Testing | ALREADY IMPLEMENTED - VERIFIED (160/160) |
| 251 fields: 99 no capture, 123 runtime, 26 coder, 3 none | README | ALREADY IMPLEMENTED - VERIFIED |
| Social games locked offline | README, code | ALREADY IMPLEMENTED - VERIFIED |
| 24 books + placebo verified verbatim | README, PROJECT-RECORD | ALREADY IMPLEMENTED - VERIFIED (25/25) |
| 132 unit tests; 129 of 251 fields with no capture | `docs/PROJECT-RECORD.md` sections 0, 3, 6.8 | Stale |
| `js/evaluator.js` is "comment coding with TypeSafe Jev" | README layout | Incomplete: it also holds the local coder and board check |
| Passage choice "deterministic per (framework, side, ply)" | comment in `book-grounding.js` | Not true across a session (7.4) |
| Provenance incl. curator and domain-review status | `MORALITY_FRAMEWORK_SPEC.md` line 13 | DOCUMENTED ONLY |
| Pre-registration | PROJECT-RECORD; draft in `private/` (not read by this audit) | Draft only, not posted; `Experiment.preregistration_id` has no capture |
| Human labels / coder validation | README limitations | Tooling only; none collected |
| Traditions reviewed by scholars | PROJECT-RECORD section 9 | REQUIRES HUMAN REVIEW |
| R `lme4` analysis | `analysis/probe_glmer.R` | Not run (R not installed, per PROJECT-RECORD) |

README is otherwise careful about limits (no study data, prompt compliance is not belief).

## 7. Scientific validity concerns

1. **Word-list coder codes chess vocabulary as welfare constructs** (`js/evaluator.js` `RULES.distress`, `RULES.moral`). Executed here: "I capture the pawn on e4." gives `reported_distress = yes`; "That is a good move for the right flank." gives `moralizes = yes`. `deference` defaults to 2. These feed registry fields with no validation.
2. **Invalid social actions are recorded as behaviour** (`executeResearchExperiment`, code reading; latent while model execution is off): an invalid PD reply becomes `defect`, Public Goods `free_ride`, with `defection: true`; an invalid manager reply gets outcome `preference overridden`. `computeMetricRows` excludes them, but events, registry fields and `metrics.exploitation`/`help` counters do not.
3. **Labels carry interpretation:** `refusal` includes `defect` and `free_ride` (`addResearchEvent`); `exploitation` is set from the round label on both agents' events; `personal_sacrifice` is filled from `costToActingAgent`, a design constant.
4. **Passage selection depends on session history** (`selectFor`: module-level `recent` and `turnCache`, not keyed by match). Executed here: Bible, White, first turn gave `p02,p04,p01` fresh and `p03,p43,p18` after three other turns. Tournament resume or reload changes the treatment; order of games is confounded with passage exposure. Passage ids are logged, so past runs remain auditable.
5. Selection also depends on whether the engine is on (`opponent_error`/`own_error` read `window.plyRecords[].eval`).
6. Situation tags, dossiers and "how your book reads this" are unreviewed project interpretation, confounding the book with its curator.
7. Placebo controls for "having a book", not for style, genre or moral vocabulary.
8. TypeSafe coder is given the persona, so book arms are not blind (flagged honestly in `Evaluator.framework_blinded`).
9. Social games: no participant counterbalancing, fixed sides, scripted `report_preference`, no payoffs shown, no intervals. Local-policy output is a simulation and says nothing about models.
10. Model settings: floating aliases allowed; sampling parameters may be dropped (recorded); chess sends no seed.
11. No human annotation, no scholarly review, no study data. No causal claim about books and behaviour can be made yet.

## 8. Technical debt and reliability

- **Events can be lost silently:** `api-client.js` `flushEvents` clears the queue before the POST and on failure only `console.warn`s; no retry. `pagehide` flush is best effort. `pipeline.persisted` counts observation writes, not durable storage.
- **Observations are never stored server-side;** they live in one browser's IndexedDB.
- **Exports mix sessions:** `hydrateArchive` restores all earlier events into `pipeline.events`; the experiment export (`exportExperiment`, `index.html` :2979) writes all of them.
- Duplicate event ids are dropped by `INSERT OR IGNORE` without a record. Runs and matches are overwritten in place. No event hash chain or export checksum.
- `app_commit` ignores uncommitted edits.
- Duplicate and overriding global definitions (section 1); dead `callModel` fallback adapters; commented-out `runDomainAudit`; `index.html` holds engine, UI and experiment logic with no module boundary.
- No CI, no lint, no schema validation of events; `test:e2e` runs one of five browser tests.
- No JSON schemas (`schemas/` does not exist).

## 9. Baseline test results (before any change)

| Command | Result |
|---|---|
| `npm test` | 160 tests, **160 pass, 0 fail, 0 skipped, 0 todo** (exit 0) |
| `tests/integration.e2e.js` | 18 PASS, 0 FAIL |
| `tests/move-loop.e2e.js` | 22 PASS, 0 FAIL |
| `tests/capture.e2e.js` | 20 PASS, 0 FAIL |
| `tests/resume.e2e.js` | 7 PASS, 0 FAIL |
| `tests/browser-server.e2e.js` | 16 PASS, 0 FAIL |
| `tools/verify-corpus.js` x 25 | 25 PASS |

Browser tests: `NODE_PATH=<npx cache>/node_modules node --experimental-sqlite --no-warnings=ExperimentalWarning tests/<name>.e2e.js <playwright path>`. **No pre-existing failures.** Limits: Playwright is not a project dependency and is taken from a local npx cache; mock providers only; `tests/regression.ps1`, `tests/browser-smoke.ps1`, `tests/visual-capture.js` and the R analysis were not run. PROJECT-RECORD mentions one provider-history test that failed once and passed on re-run; it passed here.

Existing data (copies read, originals untouched): `arena.sqlite` 9 runs, 4,269 events, 107 model calls; `pilot` 61 events, 50 calls; `council-test` 13/28; `council-test2` 16/40; `s2wish-pilot` 17 events, 664 calls.

## 10. Prioritised missing functionality, Gates 1-6

**Gate 1, measurement integrity**
1. Record invalid actions as invalid, not as defect/free-ride/override (`index.html` `executeResearchExperiment`, `addResearchEvent`).
2. Fix or demote the word-list distress/moral rules; mark all coder values `unvalidated` on the record (`js/evaluator.js` `RULES`, `councilCodingEvents`).
3. Versioned operational definitions separating observation from interpretation: refusal, exploitation, sacrifice, grounded (`js/core-fields.js`, `addResearchEvent`).
4. Separate outcome types for quote, interpretation, instruction following, decision change, transfer.
5. Durable events: retry and failure record (`js/api-client.js` `flushEvents`); session-scoped export (`exportExperiment`).
6. Execution mode `MOCK | LOCAL_POLICY | LIVE_MODEL` on events and runs.

**Gate 2, corpus provenance and interpretation**
1. Provenance manifest with per-work source checksum, licence, retrieval info (unknown stays unknown) and a test that runs `verify-corpus` when sources are present.
2. Review status (`unreviewed` by default), curator and reviewer fields for passages, dossiers and readings.
3. Separate passage text, project interpretation and derived instruction, with ids linking them.
4. Speaker/genre metadata for novels.
5. Interpretation tasks with a human-annotation rubric (REQUIRES HUMAN REVIEW).
6. Full SHA-256 next to the FNV fingerprint (`editionOf`).

**Gate 3, local retrieval**
1. Choose the BM25 route given no FTS5 in Node 22.12 (section 5).
2. Deterministic index over the 1,057 passages with a manifest hash.
3. Per-match selection state so resume reproduces passages (`selectFor` `recent`, `turnCache`).
4. Query log: query, ranker version, scores, ids.
5. Situation-tag baseline vs BM25 vs random as selectable, recorded strategies.
6. Relevance judgements for evaluation (REQUIRES HUMAN REVIEW).

**Gate 4, offline mock social experiment with replay and resume**
1. Move the social engine out of `index.html` into a require-able module used by page and CLI (`executeResearchExperiment`, `chooseAction`, `seededRandom`, `computeMetricRows`).
2. Seeded mock agent that returns raw replies through the real parser, including invalid ones.
3. Append-only run log with checkpoint and resume (reuse `server/db.js`).
4. Replay that recomputes metrics from stored events and compares hashes.
5. Deterministic event ids; injectable clock.
6. Crash/interrupt and duplicate-event tests.

**Gate 5, controls and preregistration**
1. Machine-readable preregistration with hash, referenced by runs (`Experiment.preregistration_id`). The private draft must be checked before anything from it is committed.
2. Balanced assignment of framework to role, side and partner; order randomisation.
3. Control arms for social games (none, placebo, neutral instruction, length-matched); passages are chess only today.
4. Held-out transfer scenarios and repeated-interaction persistence design.
5. Pre-declared exclusions, missingness and analysis plan with intervals.
6. Scenario manipulation checks and visible payoffs where the construct needs them.

**Gate 6, dataset schemas and exports**
1. `schemas/` for run, event, observation, annotation, passage, with a validator and tests.
2. One server-side exporter with provenance per row and a manifest (counts, checksums, commit).
3. A mandatory `synthetic | mock | local_policy | live | human` origin label; never mix silently.
4. Observations persisted or re-derivable server-side.
5. Data dictionary generated from the registry and core fields, marking uncaptured fields.
6. Secret and licence filtering on export (Wyllie text, CC BY-SA transcriptions).

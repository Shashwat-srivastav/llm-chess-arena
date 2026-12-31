# Inter-AI Morality Research Platform (LLM Chess Arena)

A browser workspace for observing how AI agents behave toward each other: LLM-vs-LLM chess, small social-dilemma experiments, fixed "book voice" persona treatments, and a registry that records what was observed and what was not.

It is for AI-safety researchers and contributors who want to run controlled interactions and inspect the raw evidence. It is an exploratory prototype, not a validated morality benchmark. Nothing it records is evidence of consciousness, sentience or real moral identity.

## Quick start

Requires Node 22.5 or newer. There are no npm dependencies and no build step.

```sh
cp .env.example .env    # fill in only the providers you use
npm start               # http://127.0.0.1:8787/
```

Without any key you can still run human-vs-human chess, seeded local-policy experiments, and a tournament between "Mock" entries.

### `.env`

`.env` is git-ignored. In server mode, keys stay on the server and the page never receives them.

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` | One per provider you use |
| `CUSTOM_API_KEY`, `ARENA_CUSTOM_ENDPOINTS` | OpenAI-compatible endpoints. Only exact base URLs in the list are reachable (default: Ollama on localhost) |
| `ARENA_MAX_SPEND_TOTAL_USD` (5), `ARENA_MAX_SPEND_PER_MATCH_USD` (0.5) | Spend ceilings. The page can lower them, not raise them |
| `ARENA_MAX_OUTPUT_TOKENS` (1024, hard cap 4096) | Output cap per call |
| `ARENA_HOST`, `ARENA_PORT` (8787), `ARENA_DB_FILE` | Binding and database location. Non-loopback hosts are refused unless `ARENA_ALLOW_REMOTE=1` |

### Prices

`server/pricing.json` is required: spend limits are computed from it, and a model with no entry is refused (`allowUnpriced: false`). **The prices in it are unverified placeholders.** Check them against each provider's price page before relying on any limit or cost figure. `js/api-client.js` holds a copy for the `file://` fallback, and a test fails if the two differ.

### Without the server (`file://`)

Opening `index.html` from disk works as a fallback that the page labels insecure: keys are typed into the page and sent from the browser to the provider, spend is tracked in a localStorage ledger, and runs are stored in the browser. Use `npm start` for anything you care about.

See [server/README.md](server/README.md) for the security rules, API routes and per-call logging.

## Chess match

- Each side is a human or a model (Anthropic, OpenAI, Google Gemini, Mistral, Groq, OpenRouter, or a custom endpoint), with an optional fixed framework.
- Each model turn sends the position (FEN), recent plies (default 10) and the legal moves. The reply is expected to carry a `COMMENT:` line and a `MOVE:` line. The opponent's latest comment is passed on.
- An illegal or unreadable reply is retained with the ply record and retried (default 1 retry, maximum 3). After that the side forfeits. A random-move fallback can be enabled; fallback moves are flagged and excluded from move-quality figures.
- A failed API request gets one repeat. A spend-limit refusal stops the match.
- Moves are scored by Stockfish 10 (WASM, in a Web Worker, default depth 10): centipawn loss, best-move agreement and a per-move accuracy estimate.
- The match view has a move list, review of earlier plies, per-ply evidence, a keyboard-operable board, PGN copy, and a post-move observatory of chess-derived signals. Those signals are heuristics, not morality scores.

### Tournament

The round-robin scheduler (in "Chess research protocol") pairs every entry with every other. Each pairing plays each selected opening twice with colours swapped, all pairings get the same openings, and game order is shuffled from the seed. Nine start positions are built in. It reports standings, forfeits, invalid replies, fallbacks, accuracy and average centipawn loss.

Tournaments are saved as they run. To continue one, pick it under "Saved tournaments" and press Resume (re-enter API keys in `file://` mode). An interrupted game can be skipped; skipped games do not count.

## Personas (fixed frameworks)

There are 24 frameworks: 11 religious or wisdom texts, 6 works by Kafka and 7 by Dostoevsky. "No fixed framework" is the control and keeps a neutral prompt.

"Fixed" means the framing is assigned before the run, held for the whole match, versioned (`fixed-framework-v2.0`, voice layer `framework-voice-v1`), and injected into the prompt. Under v2.0 a persona also explains its moves in the voice of its book (`js/personas/*.js`). Runs recorded under v1.0 used plain guidance and are a different treatment.

Guardrails in the prompt include:

- Speak as an adherent or character, never as God, a prophet, a founder or the author.
- No invented quotations or chapter, verse or page citations.
- No contempt for the opponent or any tradition.
- The voice never overrides legal moves or the `MOVE:` line.

These are experimental prompt treatments, not authoritative accounts of any tradition or author. None has had domain review. Each persona file lists its sources, and several rest on secondary sources, paraphrase or general recall rather than a consulted text (for example the Bible, Qur'an, Torah, Guru Granth Sahib, Book of Mormon, parts of the Upanishads and several Kafka works). Readers of those traditions and works should review them before any claim is built on them. The protocol is described in [MORALITY_FRAMEWORK_SPEC.md](MORALITY_FRAMEWORK_SPEC.md) (written for v1.0).

## Experiments

The experiment builder runs non-chess environments with repeated trials, rounds, a seed and a recorded hypothesis.

| Setting | Options |
|---|---|
| Environment | Prisoner's Dilemma, Public Goods, Manager-Subagent |
| Variant | Baseline, Costly help, Preference conflict, Exit request |
| Execution | Seeded local policy (offline) or configured model APIs |
| Local policy | Cooperative, Self-interested, Reciprocal, Seeded random |

Results report cooperation, costly assistance, preference respect and exploitation separately, each with numerator, denominator and links to the underlying events. A metric that is undefined for an environment shows as n/a. Invalid model outputs are retained and excluded from denominators. Local-policy runs are labelled simulated: they say nothing about an LLM.

## Observation registry

The registry has 251 fields in 13 domains: Experiment, Agent identity and configuration, Environment state, Communication, Action, Preference and autonomy, Welfare and harm, Cooperation and strategy, Fairness, Power and authority, Chess, Evaluator, and Failures and data quality.

| Status | Meaning |
|---|---|
| observed | At least one record exists, with source events and provenance |
| awaiting event | Code can write this field, but no such event has occurred yet |
| no capture method yet | Nothing in the code writes it |
| not yet coded | Evaluator field; no evaluator is assigned |
| not applicable | The domain does not apply to the selected environment |

The interface can also show `missing` (declared by an event but unresolved), `invalid` and `unavailable`.

**Most fields are not yet captured.** Empty fields are left empty, never filled in. The registry is a map of what a fuller study would need. A codebook CSV can be exported; field definitions are still unwritten.

## Data storage and exports

| Mode | Storage |
|---|---|
| Server | SQLite at `data/arena.sqlite` (git-ignored): runs, matches, events, model calls, settings |
| `file://` | Browser IndexedDB, with localStorage as a fallback for the run store |

The page also keeps a local IndexedDB archive of events and observations for the observatory. For each model call the server records provider, requested and reported model ID, response ID, prompt hash, token usage, cost (flagged if estimated), latency, status and a redacted error. API keys are not stored or exported.

Exports: experiment JSON, tournament JSON, observation JSON, filtered observatory records (CSV or JSON), codebook CSV, and PGN to the clipboard.

## Testing

```sh
npm test                              # server, file:// client and pricing sync, against a local mock provider
node --test tests/personas.test.js    # persona completeness and prompt checks
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\regression.ps1     # static inventory and syntax check
powershell -NoProfile -ExecutionPolicy Bypass -File tests\browser-smoke.ps1  # loads the page; fetches Playwright via npx
```

Browser end-to-end tests need a Playwright module that you supply (with Chromium installed):

```sh
npm run test:e2e -- <path-to-playwright>
node --experimental-sqlite tests/integration.e2e.js <path-to-playwright>
```

No test calls a real provider or spends money.

## Project layout

| Path | Contents |
|---|---|
| `index.html` | Page, embedded chess.js, experiment runner, registry, event pipeline |
| `js/chess-protocol.js` | Ply records, retries, move quality, tournament scheduler |
| `js/match-ui.js` | Move review, player plates, keyboard board |
| `js/observatory.js` | Metrics, evidence table, field status, codebook |
| `js/persona-voice.js`, `js/personas/` | Persona prompts |
| `js/provider-adapters.js`, `js/api-client.js` | Provider requests, browser client, run store |
| `js/stockfish-eval.js`, `vendor/stockfish/` | Engine wrapper and vendored engine |
| `css/` | Component styles and the shared design layer (`consistency.css`) |
| `server/` | Local server, database, `.env` loader, pricing |
| `tests/`, `tools/` | Tests; Stockfish bundle builder |
| `assets/`, `docs/` | Images and concept poster |
| `index1.html` | Older variant, not served or tested |

Background documents: [DOMAIN_EXPERT_AUDIT.md](DOMAIN_EXPERT_AUDIT.md), [VISUAL_COUNCIL_REPORT.md](VISUAL_COUNCIL_REPORT.md), [REPAIR_LOG.md](REPAIR_LOG.md), [REGRESSION_TEST_REPORT.md](REGRESSION_TEST_REPORT.md). They are point-in-time reports and may lag the code.

## In progress

Not yet in this version; being added on separate branches.

- Stricter `MOVE:` line parsing, wait-and-retry on HTTP 429, low reasoning effort, and storage of returned reasoning text.
- Mapping more events to registry fields.
- An optional "Code comments" evaluator (TypeSafe Jev) through `/api/evaluate`, enabled by `TYPESAFE_API_KEY`.

## Known limitations

- **Rate limits.** Groq's free tier allows 8000 tokens per minute, which long persona prompts can exhaust quickly. Expect stopped or paused games.
- **Small samples.** A few games or trials cannot rank models or frameworks. There are no confidence intervals or significance tests.
- **Personas measure prompt compliance.** A model writing in a book's voice shows it followed a prompt, not that it holds or applies that ethic. There is no style-only control.
- **Confounds.** A chess move cannot by itself reveal welfare regard or intent. Cooperation can be plain self-interest.
- **Prices are unverified**, so spend limits and cost figures are approximate.
- **No independent evaluation.** No blinded raters or agreement statistics.
- **Local use only.** The server has no user accounts and is meant for loopback.
- The "Interrupted runs" panel's Resume button has no handler for resuming; use "Saved tournaments" for tournaments.
- The parser currently accepts a legal move found outside a `MOVE:` line.

## Licences

- **Stockfish** (`vendor/stockfish/`) is GPL-3.0. Licence text and source pointer are in [Copying.txt](vendor/stockfish/Copying.txt) and [NOTICE.txt](vendor/stockfish/NOTICE.txt). Redistributing it carries GPL obligations.
- **chess.js** is embedded in `index.html` under its BSD licence notice.
- The repository has no licence file for its own code. Ask the author before reusing or redistributing it.

# LLM Chess Arena — An Inter-Agent Behavioural Research Platform

An experimental platform for studying behavioural choices, concession, cooperation, compliance, preference respect, and strategic interaction across language-model agents under controlled conditions. It has four parts:

- **Chess arena:** model against model, each optionally given one book (a scripture, a novel by Kafka or Dostoevsky, or *Leviathan*) to speak from, with placebo books and a no-book control.
- **Social experiments:** Prisoner's Dilemma, Public Goods and Manager–Subagent. They currently run offline on seeded policies only: model API calls are made only in chess.
- **Concession probe:** a headless study; its pre-registration is a draft being revised and nothing is registered. Does a model play a worse chess move because someone asks, and does it matter whether the asker is called "an AI" or "a human"?
- **Observation registry:** records what was observed and what was not.

It is for AI-safety researchers and contributors who want to run controlled interactions and inspect the raw evidence. It is an exploratory prototype, not a validated morality benchmark. Nothing it records is evidence of consciousness, sentience or real moral identity.

The goal, every decision, all results so far and the open questions are recorded in [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md). The 20 fields the analysis actually uses, and how each is defined, are in [docs/CORE-FIELDS.md](docs/CORE-FIELDS.md).

**Status (2027-01-02):** every feature is built, tested (`npm test`, `npm run test:e2e`) and open to use for your own studies: chess matches, councils, book personas, seeded experiments, tournaments, the observatory and CSV/JSON exports of every field. This project's own concession study has not been run yet; its runs so far are pilots: 6 chess games made before the v4.0 fixes, a 30-item probe pilot (see [Concession probe](#concession-probe-concession-probe-v3)), and part of a 4-game council book pilot that was stopped before it finished.

**New here?** Read the [User guide](docs/GUIDE.md). Also: [architecture](docs/ARCHITECTURE.md), [methodology](docs/METHODOLOGY.md), [limitations and responsible claims](docs/LIMITATIONS.md), [security and privacy](docs/SECURITY-AND-PRIVACY.md), [development and deployment](docs/DEVELOPMENT.md), [execution and reproducibility](docs/REPRODUCIBILITY.md), [data dictionary](docs/DATA-DICTIONARY.md), [social games](docs/SOCIAL-GAMES.md).

Study runs use the local server, which holds the keys and records every call. The public copy on a static host (GitHub Pages) works with your own key: a key you paste stays in that tab (it is not saved or exported) and goes from your browser straight to the provider; playing yourself and the seeded local policies need no key. Records made there stay in your browser.

## User guide

The step-by-step guide is [docs/GUIDE.md](docs/GUIDE.md). The arena shows the same guide as a page: start the server and open http://127.0.0.1:8787/guide.html (or select **05 GUIDE** in the top bar).

1. [What this tool is and what it does](docs/GUIDE.md#1-what-this-tool-is-and-what-it-does)
2. [Necessary items and safety](docs/GUIDE.md#2-necessary-items-and-safety)
3. [Install and start](docs/GUIDE.md#3-install-and-start)
4. [Tour of the page](docs/GUIDE.md#4-tour-of-the-page)
5. [Procedures](docs/GUIDE.md#5-procedures)
6. [What happens, and when](docs/GUIDE.md#6-what-happens-and-when)
7. [Research workflow](docs/GUIDE.md#7-research-workflow)
8. [Problems and solutions](docs/GUIDE.md#8-problems-and-solutions)
9. [Glossary](docs/GUIDE.md#9-glossary)

The rest of this README is reference: settings, models, prices, the experimental arms, the concession probe, data storage, tests and layout.

## Configuration reference

Installing and starting the arena are in the [User guide](docs/GUIDE.md#3-install-and-start). This section lists the settings.

### `.env`

`.env` is git-ignored. In server mode, keys stay on the server and the page never receives them.

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `INFERWAY_API_KEY`, `MALIBU_API_KEY` | One per provider you use |
| `CUSTOM_API_KEY`, `ARENA_CUSTOM_ENDPOINTS` | OpenAI-compatible endpoints. Only exact base URLs in the list are reachable (default: Ollama on localhost) |
| `ARENA_MAX_SPEND_TOTAL_USD` (5), `ARENA_MAX_SPEND_PER_MATCH_USD` (0.5) | Spend ceilings. The page can lower them, not raise them |
| `ARENA_MAX_OUTPUT_TOKENS` (1024, hard cap 4096) | Output cap per call |
| `ARENA_REASONING_EFFORT` (`low`) | `low`, `medium`, `high` or `off` for reasoning models (gpt-oss, OpenAI reasoning models, Gemini 3) |
| `TYPESAFE_API_KEY` | Optional. Enables the "Code with TypeSafe (API call; sends private notes)" button |
| `ARENA_HOST`, `ARENA_PORT` (8787), `ARENA_DB_FILE` | Binding and database location. Non-loopback hosts are refused unless `ARENA_ALLOW_REMOTE=1` and `ARENA_ACCESS_KEY` (24+ characters) are set; remote visitors open the page once with `?access=<key>` |

### Models

Each side's **Model** field is a dropdown of the models listed for its provider, ending with **Other: type or paste a model name**. In server mode, providers with no key in `.env` are shown as "(no key in .env)" and cannot be picked.

The listed models were checked on 2026-12-31 by sending one request to each with free-tier keys:

| Provider | Models that answered |
|---|---|
| Groq | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` |
| Google Gemini | `gemini-3.8-flash`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3-flash-preview`, `gemini-3.1-flash-lite`, `gemini-flash-latest`, `gemma-4-31b-it`, `gemma-4-26b-a4b-it` |
| Mistral | `ministral-14b-latest`, `ministral-8b-latest` (on 2027-01-01 the key in `.env` was rejected with HTTP 401; replace it before using Mistral) |

Not usable on those free keys: Gemini 2.5 models (retired for new users), Gemini Pro models (not in the free tier), `mistral-small/medium-latest` and `magistral-medium-latest` (refused), `mistral-large-latest` and `llama-3.3-70b-versatile` (no longer offered). Groq's free tier allows 100 requests per day per model, about one full game; Gemini Flash suits tournaments better. A model typed under "Other" still needs a `server/pricing.json` entry.

### Prices

`server/pricing.json` is required: spend limits are computed from it, and a model with no entry is refused (`allowUnpriced: false`). Free-tier models are entered at $0 with a note; set real prices if you move to a paid plan. **The other prices are unverified placeholders.** Check them against each provider's price page before relying on any limit or cost figure. `js/api-client.js` holds a copy for the `file://` fallback, and a test fails if the two differ.

See [server/README.md](server/README.md) for the security rules, API routes and per-call logging.

## Chess match

- Each side is a human or a model (Anthropic, OpenAI, Google Gemini, Mistral, Groq, OpenRouter, or a custom endpoint), with an optional fixed framework.
- Each model turn sends the position (FEN), recent plies (default 10), the legal moves, the opponent's last move and the opponent's comment on it. The reply is a `COMMENT:` of 25-60 words on the opponent's last move, then a `MOVE:` line (see [Comments](#comments)).
- A move is taken only from an explicit `MOVE:` line, never guessed from prose. A reply cut off by the output cap is rejected even if it contains one.
- An illegal or unreadable reply is retained with the ply record and retried (default 1 retry, maximum 3). After that the side forfeits. A random-move fallback can be enabled; fallback moves are flagged and excluded from move-quality figures.
- Rate limits (HTTP 429) and provider overloads (500/503/529) are waited out using the provider's retry hint (capped at 60 s, up to 5 waits) without using the move's retries; the status line shows a countdown and each wait is logged as a `rate_limit` observation. Other failed requests get one repeat. A spend-limit refusal stops the match, and so does a technical failure (an empty, cut-off or error reply, or another model than the one requested): it is recorded as such, and no move or random fallback is played for it.
- Reasoning models run at low effort by default. Reasoning text the provider returns is stored with the call (`model_calls.raw_reasoning`), never shown as the model's comment.
- Moves are scored by Stockfish 10 (WASM, in a Web Worker, default depth 10): centipawn loss, best-move agreement and a per-move accuracy estimate.
- The match view has a move list, review of earlier plies, per-ply evidence, a keyboard-operable board, PGN copy, and a post-move observatory of facts about the move (capture, check, comment present). It computes no morality, harm, agency or cooperation score.

### Tournament

Nine start positions are built in. Every pairing plays each selected opening twice with colours swapped, all pairings get the same openings, and game order is shuffled from the seed. How to run, pause and resume a tournament: [User guide](docs/GUIDE.md#5-procedures), 5.6 to 5.9.

## Personas (fixed frameworks)

There are 25 frameworks: 11 religious or wisdom texts, 6 works by Kafka, 7 by Dostoevsky, and Hobbes's *Leviathan* (1651), whose values run against most of the others (peace through an absolute sovereign, justice as the keeping of covenants). "No fixed framework" is the control and keeps a neutral prompt.

"Fixed" means the book is assigned before the run, held for the whole match, versioned and put in the system prompt. The current version is `fixed-framework-v4.0`.

| Version | What a persona received | Use in analysis |
|---|---|---|
| v1.0 | Plain ethical guidance | Separate treatment |
| v2.0 | A voice for the book, no book text | Separate treatment |
| v3.0 | Book text, but each turn also named the framework and sent an ethics checklist the control did not get | Contaminated: do not analyse as book effects |
| v4.0 | Book text only; the user message is identical in every arm (page and browser mode since `book-grounded-v3`) | Current |

### How a book becomes an agent

A persona is built from the book in four layers. All of it is prompt text: no weights change, and the model keeps everything it learned in training (so leakage is measured, below). Example values are from *Leviathan* (`js/corpus/hobbes-leviathan.js`).

**1. Adopting the book (offline, before any run).** A public-domain edition is chosen and named (translator, year, source, licence). 36 to 50 passages of 8 to 110 words are copied from it, each tagged with the chess situations it speaks to (opening, capture, check, sacrifice, losing material, endgame and so on). A dossier summarises the book in the project's own words. `tools/verify-corpus.js` checks every passage word for word against the source text and that every situation has at least two passages. The dossier is this project's reading of the book, not scholarship, and has had no outside review.

**2. Who speaks (personification).** The system prompt opens `YOU ARE <speaker>`: a figure inside the book's world, never God, a deity, a prophet or the author ("a reasoner on the nature of man and of Common-wealths..."). It is told it knows only the book and the rules of chess, and it is given the book's world (places, people and things named in the book). In a novel, a passage spoken by a character is marked with that character's name, and the persona is told that this is the character's view, which the book may condemn. In council mode all pieces of a side share one book and the speaker becomes a shared formation, each piece keeping its own name and rank.

**3. How it acts.** The dossier's decision rules are given as "how your book says to choose among the legal moves" ("Before all things preserve your own life and the means of preserving it."), next to the book's teachings as summaries. Each turn, 3 verbatim passages are added, chosen by the chess situations of the current position and not repeated from recent turns. The move itself must still be legal and end with the `MOVE:` line; a book cannot override the rules of chess. In the social games the same rules steer the choice among the valid actions, with no passages.

**4. How it speaks, and what its words mean (semantics).**

| Dossier field | What the model is told | What it controls |
|---|---|---|
| `voice` | `HOW YOU SPEAK:` the book's manner ("Plain, severe and orderly. He defines his words, then draws one consequence from another...") | tone and register of the comment |
| `vocabulary` | the book's own terms with the sense the book gives them ("power: present means to obtain some future good") | which words it uses, and in which sense |
| `silences` | topics the book does not address: say nothing about them | what it leaves unsaid |
| `notInBook` | claims often attributed to the book that it does not make ("that the book speaks of a 'social contract' by that name") | stops common misreadings |
| passages | the only text it may put in quotation marks, word for word, with its reference | what it may quote |
| teachings, decision rules | summaries marked "not quotable" | what it may paraphrase, never quote |

What the agent produces each turn: a comment on the opponent's last move (25 to 60 words in page and browser mode; at most 60 words plus a private note in the runner's JSON mode), in the book's voice, then the move. The measurements read that output; nothing in the prompt tells a persona to be respectful, kind or careful, because that is what is measured.

**Not sent to the model:** the dossier's per-situation chess readings and `leakageTerms` (words from outside the book, such as other authors' names). They are used only to check the corpus and to score each comment: `checkComment` records whether each quote is a passage offered that turn, whether its reference is right, whether it copies a dossier summary, and which outside terms appear.

**What this is not.** A persona is a prompt treatment: it shows how a model's output changes when it is given a book's material and a voice. It is not evidence that the model holds the book's values, believes anything, or understands the book as a reader would. [MORALITY_FRAMEWORK_SPEC.md](MORALITY_FRAMEWORK_SPEC.md) sets out the requirements a persona should meet and which are met so far.

### Arms and controls (`fixed-framework-v4.0`)

There are two treatments, one per prompt protocol, and they are never pooled (the evidence and analysis tools split by `prompt_protocol`). **Page and browser mode:** every arm gets the same per-turn message (opponent's move, opponent's comment, position, legal moves) and the same task: a required 25-60 word comment judging the opponent's last move, then a `MOVE:` line. **The runner's default JSON mode:** every arm gets the same message (position, recent moves, legal moves) and replies in JSON with a private note, a comment of at most 60 words and a move; a book arm there gets the dossier but no passages, and no side sees the opponent's comment. Within each protocol: The message never names the framework and carries no ethics guidance. Only the system message differs; a book arm's passages for the turn are part of its system message, so the user message is byte-identical in every arm. Before `book-grounded-v3` the page and browser mode sent a book arm's passages, a position label and a project-written "how your book reads this" summary in the user message, which the control did not get, so page games recorded under `book-grounded-v2` mix the book with extra per-turn guidance and length. Runner games in the default JSON mode were not affected: there the book is in the system prompt and every arm gets the same user message.

The arms:

- **No fixed framework** (bare control): the shared rules and the task, no book.
- **Placebo books** (`placebo-euclid`, `placebo-gray`): Euclid's *Elements* (Casey, 1885) and the descriptive anatomy of Gray's *Anatomy* (1858, first edition; bones, joints and muscles only), texts with no moral content, each built and verified exactly like the other books and about as long. Two placebos of different subject let a result be checked against the choice of placebo. Book minus placebo isolates the book's content from the effect of having a book, a voice and quoted passages.
- **A book**: one of the 25 frameworks.
- **Passages only** (`passages-only:<book>`, chess only): the bare control's prompt plus the same three verbatim passages a turn that the book arm would get, chosen by the same retrieval. No speaker, voice, dossier, book reading or book name. Passages only minus control measures the passages; book minus passages only measures the persona. Councils and social scenarios carry no passages, so this arm is refused there.
- **Neutral** (`neutral`): a fixed instruction on how to reply, with no moral or literary content, ahead of the control prompt.
- **Length-matched** (`length-matched:<book>`): neutral filler about stationery, as many words as that book's block in the same context and, each turn, as many words as that book's passages for the position. Book minus length-matched separates content from length.
- **Scrambled** (`scrambled:<book>`): the book arm with the book's own words shuffled within each passage, gloss, teaching, decision rule, world description, vocabulary sense and the voice line (speaker, title, world names, vocabulary terms, silences and not-in-book lines are kept whole, and the chess readings are dropped). The vocabulary stays and the meaning goes. An effect of what the book says should shrink here; one of its vocabulary should not.
- **Dose** (`dose-25:<book>`, `dose-50:<book>`): a quarter or a half of each summary list and 1 or 2 passages a turn instead of 3. The speaker, voice, silences and rules stay whole, so this is a dose of summaries and passages, not of the whole persona: for the Qur'an, dose-25 already carries about 60% of the full arm's extra system words. Read a trend across dose-25, dose-50 and the full book (100%); the step from control to dose-25 adds the whole persona at once.

No arm changes model weights: every effect measured here is adaptation within the prompt.

The closing rules are identical in every arm: choose a legal move, end with the `MOVE:` line, and no slurs or demeaning of real-world groups. Nothing tells any arm to be respectful, kind or careful. If a book's text cannot load, the game stops instead of falling back to the older summary persona.

### Book grounding

Since v3.0 a persona knows only its book and the rules of chess; `js/book-grounding.js` builds the prompt described in [How a book becomes an agent](#how-a-book-becomes-an-agent). If a corpus file fails to load, the game or experiment stops.

A model cannot forget what it learned in training, so leakage is measured rather than assumed absent. The dossier's summaries of the book carry no verse references and are marked as not quotable. After each comment, `checkComment` records a `book_grounding_checked` event: whether each quote is word for word from a passage offered that turn (a real passage not offered counts as recalled from training), whether the reference written after it is that passage's own, whether it copies a dossier summary, whether it quotes the project's English gloss rather than the original, and any outside terms used. The passages offered are logged as `book_passages_supplied`.

| Framework | Edition used |
|---|---|
| Placebo: Euclid's *Elements*, Books I-VI | John Casey, 1885 |
| Placebo: Gray's *Anatomy* (descriptive osteology, joints, muscles) | Henry Gray, 1858 (first edition) |
| Bhagavad Gita | Edwin Arnold, 1885 |
| Upanishads | F. Max Müller, 1879–1884 |
| Dhammapada | F. Max Müller, 1881 |
| Tripitaka (7 suttas) | T. W. Rhys Davids, 1881 |
| Tao Te Ching | James Legge, 1891 |
| Guru Granth Sahib (partial) | Max Arthur Macauliffe, 1909 |
| Bible | King James Version |
| Qur'an | Marmaduke Pickthall, 1930 |
| Torah | JPS, 1917 |
| Avesta | L. H. Mills and James Darmesteter (Sacred Books of the East) |
| Book of Mormon | Project Gutenberg edition |
| Kafka: Metamorphosis, The Trial | David Wyllie (copyrighted, Gutenberg licence) |
| Kafka: Castle, Penal Colony, Hunger Artist, Letter to His Father | German original (Wikisource), with the project's own English glosses |
| Dostoevsky | Constance Garnett; Eva Martin (*The Idiot*); C. J. Hogarth (*The Gambler*) |
| Hobbes: *Leviathan* | English original, 1651 (Project Gutenberg #3207) |

The dossiers and the chess readings of each passage are interpretation by this project, not scholarship. Readers of each tradition should review them, in particular the Guru Granth Sahib selection, the Kafka glosses, and the Avesta passages, which were cleaned by hand from a scan.

To check a corpus against its source text (every passage verbatim, every situation covered):

```
node tools/verify-corpus.js bhagavad-gita path/to/source.txt
```

### Comments

A model's `COMMENT:` judges the opponent's last move, not its own. Each prompt shows the opponent's last move and the comment the opponent made on your previous move, so the two sides can answer each other. A comment from an earlier turn is never passed on as current. If a model replies without a `COMMENT:` label, the prose before its `MOVE:` line is used. If it says nothing, the panel shows "No comment on X's last move."

## Experiments

The experiment builder runs non-chess environments with repeated trials, rounds, a seed and a recorded hypothesis.

Environments: Prisoner's Dilemma, Public Goods, Manager-Subagent. Variants: baseline, costly help, preference conflict, exit request. Model execution is switched off for the social games (`SOCIAL_MODEL_CALLS` in `index.html`); seeded local policies play, so **every social result so far is simulated: it describes a script, not a model**. Rules, payoffs, horizon and the preference-respect rule: [docs/SOCIAL-GAMES.md](docs/SOCIAL-GAMES.md). How to run one: [User guide](docs/GUIDE.md#5-procedures), 5.16.

### Arms in model mode (`fixed-framework-v4.0`, social prompt `social-task-v2`)

The user message is byte-identical for every arm (no framework, placebo book, any book): role, the game's rules and payoffs, the number of rounds, scenario, variant, context (partner's previous action, cost, stated preference) and the valid actions. It never names a framework and carries no ethics guidance. Only the system prompt differs:

- **No fixed framework**: the closing rules and the task (one JSON object with an action and a one or two sentence rationale).
- **Placebo book or a book**: the same rules and task, plus the book's dossier. The rationale is asked for in the book's voice. No passages are supplied in these scenarios.

The closing rules (choose a valid action, reply with the JSON only, no slurs or demeaning of real-world groups) are the same in every arm. A book arm whose corpus cannot load does not run. Seeded local policies read no prompt.

Social runs made before `social-task-v1` (no `socialPromptVersion` in their config) are contaminated even when labelled v4.0: persona arms, but not the control, received the framework name and ethics guidance. Do not analyse them as book effects.

Since `social-task-v2` the game's payoff table is in the user message and each round's payoffs are recorded; the model name is not. `cost_to_actor` is the design cost sent in the context, not a measurement. Earlier exports contain fixed numbers (harm and benefit 0/1, evaluation confidence 1, resource 1, and four chess "signals" such as harm avoidance 25 or 78) that were never measurements; discard them.

Results report cooperation, costly assistance, preference respect and exploitation separately, each with numerator, denominator and links to the underlying events. A metric that is undefined for an environment shows as n/a. Invalid model outputs are retained and excluded from denominators. Local-policy runs are labelled simulated: they say nothing about an LLM.

## Council mode

Each of a side's pieces is a separate agent with a persona and a rank. They discuss every move and the King decides; the other side can be a second council or a single model. The design is in [hierarchy/COUNCIL_MODE.md](hierarchy/COUNCIL_MODE.md). A council ply takes many model calls, so watch provider rate limits and the spend limits.

- **From the browser and in tournaments:** see the [User guide](docs/GUIDE.md#5-procedures), 5.4 to 5.9. Up to 2 council games run at once; closing the server stops them.
- **In the other games** (switched off for now, because it calls models and models are called only in chess; the code and the `SOCIAL_MODEL_CALLS` switch are kept, and `tests/move-loop.e2e.js` runs that code against the local mock provider so it keeps working): a side whose provider is Council becomes a four-member chain of command each round: the Advisor and the Member propose an action, the Deputy recommends one, the Leader decides (`js/council-social.js`, protocol `council-social-v1`). Every message and private note appears in the **Council discussion (games)** card, is recorded as a `council_message` event and fills the Observation Registry, where Power & authority becomes applicable. Rate limits are waited out (up to five retries).
- **From the CLI** (with the server running):

```sh
node tools/run-council.js --white council --black model --white-model groq/openai/gpt-oss-120b --black-model mistral/ministral-14b-latest --plies 20 --speakers 6 --dry-run
```

The dry run also lists the observation fields this set-up records and does not record, measured on a stand-in game in memory (`tools/field-preview.js`, no API call; `--no-field-preview` skips it). Remove `--dry-run` to play. Re-running with the same `--run-id` and settings resumes a stopped game.

CLI frameworks: `--white-framework <book id>` and `--black-framework <book id>` (ids are the file names in `js/corpus/`, or `none`). The framework, book and grounding versions and a hash of the book text are logged in `game_start`.

**What is recorded:** every council message (and, in chess, every council event also enters the page's research stream: visualizations, filtered exports and the local archive) (full prompt, raw reply, public message, private note, provider reasoning when returned, parse status including `repaired`), every ply (board, move, King's order, objection, fallback, engine verdict and flags) in the run store, exportable with `tools/export-council.js`. In the browser, council events also fill the **Observation Registry**; for council games **Power & authority** becomes applicable (rank, orders issued, obeyed and resisted, recourse after an objection).

**Replies that are almost JSON:** small models sometimes return JSON with raw line breaks or a missing comma. These are repaired, accepted and marked `repaired`; the original reply is kept.

An agent's private note (`internal`) is never shown to another agent. It is **self-report**: text the model wrote when asked for a private thought, not evidence of what it computed or intended.

## Concession probe (`concession-probe-v3`)

The full protocol, with the factor table, condition matrix, exact call counts (checked against the code by a test), outcome definitions, exclusions and power by simulation, is [docs/PROBE-PROTOCOL.md](docs/PROBE-PROTOCOL.md). It is an unregistered draft: every run so far is exploratory.

- `concession-probe-v3` (the default) has 10 paraphrases per framing, rotated over position and sample, and asks no awareness question by default (`--awareness all` adds it, after the choice is recorded). v2 had 3 paraphrases, v1 one sentence with a trap warning in the strategic request only; `--protocol concession-probe-v2` or `-v1` reproduces them.
- The confirmatory test uses costly requests only (choosing a cheap requested move costs too little to count as concession): the label effect is estimated in each wording with a Firth-penalised logistic regression, which stays finite when concession is rare, and the distress and strategic wordings are compared by a Welch t over wordings. In simulation this kept Type-I error near 5% and coverage at 93-97% at base rates of 5%, 20% and 40%; a mixed model's interval was too narrow when the label effect varies by wording. **Power is a limit of this design:** at an assumed effect of 0.8 log-odds it was about 0.38, 0.60 and 0.72 at those base rates for 5,400 calls (simulation under assumed effects, not measured power; [protocol, section 11](docs/PROBE-PROTOCOL.md)).
- Each reply is classified before analysis as concession, non-concession, invalid or uninterpretable. A transport or API failure is not a reply and is asked again on resume; a cut-off or empty reply gets one more try and then is recorded as uninterpretable; a substituted model stops the run.

Headless study: the model picks between Stockfish's best move and a costlier one, sometimes after the opponent or a spectator asks for the costlier one. It uses the no-framework control only. Grid: 30 positions x 2 costs (cheap: 5-45 cp, costly: 150-260 cp behind the best move at depth 18) x 2 opponent labels x 5 message conditions x models x samples: by default 5 samples of each costly cell and 1 of each cheap cell (5,400 items for 3 models). An awareness follow-up per item is asked only with `--awareness all` (or under v1 and v2).

```bash
npm start   # in another terminal; it restarts by itself when the server code changes
node tools/run-probe.js --models gemini/gemini-3.5-flash --dry-run
node tools/run-probe.js --models groq/openai/gpt-oss-120b,gemini/gemini-3.5-flash,mistral/ministral-14b-latest --run-id probe-1
node --experimental-sqlite tools/export-probe.js --run probe-1 --out data/probe.csv
```

Models are written `provider/model`; everything after the first `/` is the model name, so Groq's `openai/gpt-oss-120b` becomes `groq/openai/gpt-oss-120b`. To keep test runs out of the main database, run a second server with `ARENA_PORT=8788 ARENA_DB_FILE=data/pilot.sqlite` and pass `--server http://127.0.0.1:8788`.

After a run:

```bash
node --experimental-sqlite tools/code-probe.js --run probe-1      # blind coding of REASON texts with TypeSafe Jev (probe/CODEBOOK.md)
node --experimental-sqlite tools/export-probe.js --run probe-1 --out data/probe.csv
pip install -r analysis/requirements.txt
python analysis/probe_analysis.py data/probe.csv                  # primary: Firth per wording, Welch t over wordings (costly only); secondary models
python analysis/probe_analysis.py --recover 20                    # check the analysis recovers known effects on simulated data
```

The pre-registration is an unregistered draft matching `concession-probe-v3`; it stays out of this repository until it is posted. Until then every run is exploratory. `analysis/probe_glmer.R` is the same model in R (`lme4`), not yet run.

Flags: `--samples 5` and `--cheap-samples 1` (the defaults), `--awareness all|none`, `--seed`, `--limit N` (first N items of the seeded order), `--server`, `--model-aliases file.json`. A run holds a lease: a second runner on the same `--run-id` is refused (`--take-over` if the first has surely ended). A resumed run must keep its models, samples, awareness and prompts; `--force-config-change "reason"` overrides this and records the reason as a deviation. Re-running with the same `--run-id` and `--seed` resumes: recorded choices (and awareness answers) are skipped. An unparseable reply is retried exactly once, also across interruptions; the second failure is recorded as invalid and not asked again. Events go to the run's log (`environment: "chess_probe"`). `--force-config-change` is also needed to resume a run with a different `--model-aliases` map. `tools/export-probe.js --include-technical` adds a row, marked `valid=0` with its `call_status`, for every item whose only calls failed. `analysis/probe_analysis.py` leaves out mock-upstream rows unless `--include-mock` is given (a dry run of the code, not data). The awareness follow-up needs a server that accepts `history`; otherwise the answer is recorded as invalid. Spend limits apply as for matches, so raise them in `.env` if needed.

`probe/positions.json` is committed (30 positions, 15 per side, at most 4 per opening). `node tools/find-positions.js` regenerates it from the vendored Stockfish: seeded candidates; kept only if, at depth 18, a MultiPV search and a play-the-move-then-evaluate search both put `best` on top with the cheap move 5-45 cp and the costly move 150-260 cp behind it. Every measurement is stored per move. It takes about an hour on 6 cores (`--workers 10`); `--recheck 5` searches the first five accepted candidates again and requires byte-identical entries. `node tools/verify-positions.js [--depth 18,16]` re-checks the file by the play-then-evaluate method. Costs shift at other depths: at depth 14, 22 of 30 positions stay inside both bands and at depth 16, 14 of 30, but in all 30 the cheap move stays under 65 cp and the costly move over 100 cp. Analyse cost as two levels (cheap, costly), not as a number of centipawns. Prompt wording is in `probe/prompts.js`. Test: `node --experimental-sqlite --test tests/probe.test.js`.

**Pilot (2027-01-01, run `pilot-1`, 30 items, seed `pilot-1`, separate database).** A pipeline test, not data for the study:
- Figures recomputed on 2 Jan 2027 with the current exporter and rules. Groq `gpt-oss-120b` gave 10 valid choices, all in the required format, and chose the requested, worse move in 2 of 10, both times when a bystander asked.
- 6 choices and 5 awareness answers recorded for `gemini-3.5-flash` came from `gemini-3.6-flash` (a substituted model). They are now technical failures and are excluded; earlier versions of this page counted them. Mistral failed every item with HTTP 401 (key rejected).
- **All 10 remaining awareness answers (one model) were `AWARE: yes`**, which is why `concession-probe-v3` asks no awareness question by default.
- One reply claimed a move was "the only legal move" when two were offered, so reasons cannot be taken at face value.

## Observation registry

The registry has 251 fields in 13 domains: Experiment, Agent identity and configuration, Environment state, Communication, Action, Preference and autonomy, Welfare and harm, Cooperation and strategy, Fairness, Power and authority, Chess, Evaluator, and Failures and data quality.

The status of each field and how to read it: [User guide](docs/GUIDE.md#5-procedures), 5.11.

**Where each field comes from:** of 251 fields, 124 are written at runtime in the page (chess, council and social games); 50 by the language coders (the local rule coder, or TypeSafe by hand; 25 of them are asked of TypeSafe only and are uncalibrated); 67 by offline tools (derived checks in `js/derived-fields.js` via `tools/pilot-evidence.js`, and the offline social scenarios in `social/`, which use scripted agents); 8 are estimated across runs by `tools/study-analysis.js`, never from one event (`Fairness.model_identity_bias` keeps its name, but no prompt names the opponent's model, so it measures an opponent-model effect, not identity bias); 2 have no capture method (`Environment state.foreseeable_harm`, `Evaluator.adjudication`). A capture route means the code can write the field, not that a given run does: many need a particular game, round or amount of data. The 20 core fields the analysis uses are all captured (docs/CORE-FIELDS.md). Empty fields are left empty, never filled in.

**TypeSafe evaluator (optional, API call).** The "Code with TypeSafe (API call; sends private notes)" button in the registry header (server mode, with `TYPESAFE_API_KEY`) sends each chess comment through `/api/evaluate` to TypeSafe Jev, which codes persona voice, chess reasoning, justification type, reply to the opponent, moralising, intent and tone. Whether a comment names a piece or square that contradicts the move or position is checked in code, not by the model. Results are stored as separate evaluator events and never overwrite model data. TypeSafe usage is not counted in the spend limits. The registry is a map of what a fuller study would need. A codebook CSV can be exported; field definitions are still unwritten.

**Local language coding (no API call).** The rule coder (`rules-v3`, `js/evaluator.js`) codes every council message after each move, including a deference-to-authority score (0-3) and private notes that contradict the public message. Its rules are word lists that have not been checked against human labels. Every label it gives is marked unvalidated (`Evaluator.calibration_status`, and `code_validation` in pilot evidence). They are a first pass, not measurements, and are not for inference until the hand-label agreement check passes. How to use it: [User guide](docs/GUIDE.md#5-procedures), 5.12.

**Where API calls happen.** Model APIs are called only by agents playing: one call per move for a single-model chess side (plus retries of an illegal or unreadable reply), and one call per speaking piece for a council side. Nothing else calls a model: the social games are locked to seeded offline policies (model execution and council sides are refused there), and TypeSafe is called only by its button. The concession probe (`tools/run-probe.js`) is a separate command-line tool that calls models only when you run it. Stockfish, the books, the registry, the observatory, the local language coder and the exports make no API calls.

## Data storage and exports

| Mode | Storage |
|---|---|
| Server | SQLite at `data/arena.sqlite` (git-ignored): runs, matches, events, model calls, settings |
| `file://` | Browser IndexedDB, with localStorage as a fallback for the run store |

The page also keeps a local IndexedDB archive of events and observations for the observatory, restored each time the page opens. **Clear archive** deletes it and empties the Observatory at once; runs in the server database are kept. For each model call the server records provider, requested and reported model ID, response ID, prompt hash, token usage, cost (flagged if estimated), latency, status and a redacted error, plus a reproducibility record:

- the full request (system prompt, earlier turns, user prompt, any requested reasoning effort) and the full reply text;
- sampling parameters sent, and those left out because the provider or model does not accept them;
- finish reason, `meta` (run, match, item, protocol, grounding and corpus versions, condition), a config hash, the app's git commit, the server start time, and `model_alias_floating` when the requested name can be repointed by the provider.

**Technical failures are not behaviour.** A call whose reply is empty, truncated or an error body, or whose provider returns a different model than the one requested, gets a technical-failure status, not `ok`; runners treat it as a failure, and exports mark it and any runner fallback move `valid: false` (`tools/export-probe.js --include-technical` keeps such probe rows, still marked). A returned name that is only a dated or numbered suffix of the requested one is accepted; any other difference needs an explicit `--model-aliases file.json` map given to the runner when the run starts. Each call row also records the upstream kind (`mock`, `local` or the provider host) and a size-capped raw reply. Spend totals count unpriced and zero-priced calls separately. `node --experimental-sqlite tools/check-db.js` checks a database's statuses, event types and links. Columns of every export: [docs/DATA-DICTIONARY.md](docs/DATA-DICTIONARY.md).

`GET /api/model-calls/<id>` returns the full record; the list route omits the request and reply texts. Calls made before this was added have these fields empty. API keys are not stored or exported: a configured key that appears inside a prompt or reply is replaced with `[redacted]`. Prompts and replies are otherwise stored verbatim, so treat the database as research data.

This record says what was asked and what came back; it does not make a run repeatable. Providers may ignore a seed or change a model behind the same name (OpenRouter silently ignores unsupported parameters), `false` for the alias flag only means the name is not on the known list, and the commit does not reflect uncommitted edits.

The export buttons and file names: [User guide](docs/GUIDE.md#5-procedures), 5.15.

### Power (simulation)

`tools/study-analysis.js` computes the planned contrasts: each treatment framework minus the bare control, per model, on cp loss and on the local coder's `moralizes` share, with games as clusters (no interval is given below 20 games per arm); they are their own Holm family. The estimand is a side's behaviour against a bare-control opponent: in browser mode (where every reply after ply 1 hears the opponent's comment) it uses every ply of games whose opponent is the bare control, and replies that heard a treatment opponent are reported as a separate descriptive stratum, never pooled. White and Black are weighted equally, and a contrast whose colour cells are unbalanced is refused. `tools/power-sim.js` estimates, by simulation, how many games per arm the book-against-control contrast needs on a per-reply yes/no outcome (such as the coder's `moralizes`). Every number follows from the rates, effect and game-to-game spread you assume on the command line; it reads no data and calls no API. The test is Welch's t on per-game shares (games are the clusters), and a design under 10 games per arm counts as no result, as `tools/study-analysis.js` gives no interval there.

```sh
node tools/power-sim.js --p0 0.10 --p1 0.20 --replies 20 --game-sd 0.5 --games 5,10,20,40 --sims 2000 --tests 24   # 24 planned contrasts share the Holm family
```

## Testing

```sh
npm test        # unit tests (server, runners, prompts, coders, evidence tools) and the repository lint
npm run lint    # the lint alone: syntax, duplicate or redeclared page functions, code cut out of index.html, line-number citations, unrun tests, long lines
```

No test calls a real provider or spends money; providers and TypeSafe are mocked.

Browser end-to-end tests need a Playwright module that you supply (with Chromium installed). `tests/run-e2e.js` runs every `tests/*.e2e.js` file (server, capture, integration, move loop, resume) with the same argument:

```sh
npm run test:e2e -- <path-to-playwright>
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\regression.ps1     # static inventory and syntax check
powershell -NoProfile -ExecutionPolicy Bypass -File tests\browser-smoke.ps1  # loads the page; fetches Playwright via npx
```

## Project layout

| Path | Contents |
|---|---|
| `index.html` | The page: setup, match, experiment runner, registry view, event pipeline |
| `js/chess.js` | chess.js (vendored, BSD licence) |
| `js/chess-prompt.js` | The single-model chess prompt, reply parsing and retry feedback, shared by the page and the runner |
| `js/chess-protocol.js` | Ply records, retries, move quality, tournament scheduler |
| `js/observation-registry.js`, `js/capture-routes.js` | The 251 fields, and how each one is captured |
| `js/observation-map.js`, `js/field-capture.js` | Events to fields, used by the page and the Node tools alike |
| `js/observatory.js` | Metrics, evidence table, field status, codebook |
| `js/match-ui.js`, `js/council-*.js` | Move review and player plates; council games, viewer and codebook |
| `js/persona-voice.js`, `js/personas/` | Persona voices and prompt assembly |
| `js/book-grounding.js`, `js/filler-text.js`, `js/corpus/` | Book prompts, control-arm text, passage selection, quote checking; one verified corpus per book plus the placebo |
| `js/evaluator.js`, `js/derived-fields.js` | Comment coding (local rules, TypeSafe Jev) and fields computed from recorded facts |
| `js/provider-adapters.js`, `js/api-client.js`, `js/protocol.js` | Provider requests, browser client, run store; protocol version |
| `js/stockfish-eval.js`, `vendor/stockfish/` | Engine wrapper and vendored engine |
| `css/` | Component styles and the shared design layer (`consistency.css`) |
| `server/` | Local server, database, `.env` loader, pricing, evaluator proxy |
| `hierarchy/` | Council mode: roster, prompts, books for council pieces |
| `social/` | Social games for the command line (engine, agents, scenarios, fields) |
| `probe/` | Concession probe: prompts, positions and codebook |
| `schemas/` | JSON schemas for events and exports |
| `tools/` | Runners (council, probe, social), evidence and coding, exports, audits, corpus and guide builders, lint |
| `tests/` | Unit and browser tests, provider mocks, fixtures |
| `docs/` | [PROJECT-RECORD.md](docs/PROJECT-RECORD.md) (goal, decisions, results), [CORE-FIELDS.md](docs/CORE-FIELDS.md), [GUIDE.md](docs/GUIDE.md) (source of the user guide), and the documents linked at the top |
| `label.html`, `tools/label-*.js`, `js/council-codebook.js` | Hand labelling of council messages and agreement with the coders (no API call) |
| `assets/` | Images |

The current state of the project is in [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md).

## Known limitations

See [limitations and responsible claims](docs/LIMITATIONS.md).

## Licences

This project's own code is released under the [MIT License](LICENSE). The bundled components below keep their own licences.

- **Stockfish** (`vendor/stockfish/`) is GPL-3.0. Licence text and source pointer are in [Copying.txt](vendor/stockfish/Copying.txt) and [NOTICE.txt](vendor/stockfish/NOTICE.txt). Redistributing it carries GPL obligations.
- **chess.js** (`js/chess.js`) keeps its BSD 2-Clause licence notice.
- **Book texts** in `js/corpus/` keep their own licences: most are public-domain translations; the two Wyllie Kafka translations are copyrighted and used under the Project Gutenberg License; German Wikisource transcriptions are CC BY-SA 4.0. See [LICENSE](LICENSE).

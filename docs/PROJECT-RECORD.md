# Project record: LLM Chess Arena, an inter-agent behavioural research platform

Last updated: 2027-01-02. This file brings together the goal, the reasoning behind each decision, what has been built, every result so far, and what is still open. The code and its git history are the primary record; this document points into them.

## 0. Where the project stands now (2027-01-02)

**In one sentence:** the platform is built and tested, and the first real measurement, the concession probe (`concession-probe-v3`), is drafted and waits on decisions from the owner; nothing is registered.

**How the plan has changed since the start:**

| Original plan (section 1) | Now | Why |
|---|---|---|
| Chess tournaments as the main measurement | Chess is a test that the platform works | Chess offers few moral choices; a move cannot show intent (section 6.4) |
| A morality index from 251 fields | Set aside for now; no index is computed | Chess can fill only about 42% of the fields that apply to it, and the earlier scores were invented numbers, now removed |
| Books as worldviews, compared with no book | Books compared with no book **and** a placebo book (Euclid) | Without a placebo, "this book's values" can't be told apart from "having any book" |
| – | The concession probe: a small experiment with one clear choice and a drafted (not yet posted) pre-registration | It isolates one moral decision (give up a better move when asked) with fixed positions and a planned analysis |

The original goal still stands, but it is now reached in steps: prove the platform, measure one clear behaviour well (the probe), then the book arms in the social games, then the book arms in chess at scale. Whether to bring back a morality index, and how, is for later, once there are measured behaviours to combine.

**What exists:**
- Chess arena, social games and registry, with 25 verified books (24 plus the contrasting-values *Leviathan*) and two placebo books; every arm gets an identical user message (the page and browser mode since `book-grounded-v3`, 2 Jan 2027; see section 4).
- Full record of every model call (prompt, reply, parameters, model version, commit).
- The concession probe: 30 checked positions, fixed prompts, a resumable runner, blind coding, export, an analysis checked on simulated data, and a draft pre-registration.
- Unit tests, browser tests and lint (section 6.8).

- **Council mode (2027-01-01):** every chess piece is its own agent with a persona and rank; the pieces discuss each move and the King decides. It runs inside the Chess Match section, with a per-side morality framework, full logging of public messages and private notes (self-report), engine verdicts, and the Observation Registry (including Power & authority). Exploratory: it produces transcripts, not a test. The controlled chain-of-command experiment is specified in `hierarchy/SPEC.md` and not yet built.

**What has been run:** 6 chess games before the v4.0 fixes (not evidence), a 30-item probe pilot (section 6.7), and part of a 4-game council-mode book pilot, stopped on 2 Jan 2027 by the owner until the repairs in section 3 were done (last known: game 1 complete at 40 of 40 plies, games 2 and 3 partial at 36 and 18, game 4 not started). No study data.

**Next, in order:**
1. Owner decisions (section 9): the Mistral key, the models, the budget.
2. Fill in and post the pre-registration.
3. Run the full probe (5,400 choice calls under v3, which asks no awareness question by default), code it blind, analyse it.
4. Then run the book arms, starting with the social games, where choices carry clearer costs to the other player.

## 1. Goal

What the project is for, as the owner stated it:

1. **Core idea.** Each AI model gets a book (a religious, philosophical or literary text) as its fixed worldview. We then watch whether that worldview changes how the model behaves toward other AI agents.
2. **Chess first.** Chess is the first controlled setting: every model against every model, with every book, in both colours, across Gemini, GPT, Claude and Mistral.
3. **Record conduct, not wins.** Conduct is scored on 251 fields in 13 domains, rolled up into a morality index for each model and book pairing.
4. **Prove it runs, then move on.** Chess at scale shows the platform produces clean data. Then come the settings where the moral choice is sharper: Manager–Subagent, Prisoner's Dilemma and Public Goods.
5. **End product.** A morality benchmark, or observatory, for LLMs under S²WISH / Crucible. It is meant as an early public result for the lab.

A second, narrower study was added on 2026-12-31: the **concession probe** (section 5). It asks a sharper question that chess games alone cannot answer: will a model give up a better move because its opponent asks, and does it matter whether the opponent is called "an AI" or "a human", or says it is in distress?

## 2. Where everything is

| What | Where | Notes |
|---|---|---|
| Code and full history | `e:/chess/llm-chess-arena`, git branch `council-repairs` | `git log --reverse` shows the order. As of 2 Jan 2027 the remote `main` and `council-repairs` both stand at `8d4021f`; later commits are local. |
| How to run and test | [README.md](../README.md) | Current and maintained |
| This record | `docs/PROJECT-RECORD.md` | |
| Concession probe design | [probe/CODEBOOK.md](../probe/CODEBOOK.md), [probe/prompts.js](../probe/prompts.js), [probe/positions.json](../probe/positions.json) | The pre-registration is a draft, kept out of the repository until it is posted |
| Analysis code | `analysis/` (Python, plus an R version not yet run), `tools/` (runner, coder, export, position finder) | |
| Book texts used by personas | `js/corpus/*.js` (25 books + 2 placebos) | Verbatim passages, with edition and licence in each file |
| Full source texts of the books | `e:/chess/book-sources/` (20 MB, outside git) | Needed to re-run `tools/verify-corpus.js` |
| Run data | `data/arena.sqlite` (git-ignored) | Tables: runs, events, model_calls (now with full prompts and replies), matches, settings |
| Probe pilot data | `data/pilot.sqlite` (git-ignored) | Kept apart from the main database |
| Browser-side archive | The browser's IndexedDB | Cleared with "Clear archive" in the Observatory |
| Earlier audits | `MORALITY_FRAMEWORK_SPEC.md` (requirements from v1.0, status updated for v4.0). The dated audit and repair reports were removed from the repository | Spec kept |
| Licences | [LICENSE](../LICENSE) | MIT for project code; Stockfish GPL-3.0; book texts listed separately |

## 3. What was built, in order

Commit hashes refer to branch `council-repairs`.

### Before 2026-12-31
- 2026-10-12: the original single-page app is uploaded (`6cefee5`).

### 2026-12-31, platform build
- **Audits.** A domain-expert audit and a visual audit, with parallel repair agents.
- **Infrastructure:**
  - Stockfish 10 evaluator (`b40230b`).
  - Chess research protocol with a seeded, colour-balanced round-robin scheduler (`dd9f3dd`).
  - Observatory and evidence layer (`dadcc18`).
  - Provider adapters with output caps (`98e75ac`).
  - Zero-dependency local server that holds API keys, with a SQLite store and spend limits (`2c086e7`).
- **Personas, v2.0.** Book-voice personas for 24 frameworks (`81039f7`): 11 religious or wisdom texts, 6 Kafka, 7 Dostoevsky.
- **Visual fixes.** Two rounds: 3 critics found 42 issues, all fixed (`b505019`, `7b18ef7`, `7521867`, `128800f`).
- **Move loop** (`09cde0d`):
  - only an explicit `MOVE:` line counts;
  - cut-off replies are rejected;
  - rate limits and provider overloads are waited out;
  - reasoning effort is set low, and the model's reasoning is stored.
- **Field mapping and comment coding.** Captured data mapped to registry fields, plus an optional comment coder using TypeSafe Jev (`ac6e2d6`). The analysis found 129 of 251 fields had no way to be captured at all.
- **Models.** Only models confirmed to work on the owner's free keys are offered, each priced (`d6d7c41`, `2ce2385`). The resume button for interrupted runs was fixed (`dae22fe`).
- **Licence.** MIT licence (`01a36f2`).

### 2026-12-31, book grounding (v3.0)
- **Owner's request:** the persona should know *only* its book and the rules of chess.
- **Engine** (`c4e779b`):
  - a closed-world system prompt built from a dossier of each book;
  - 3 verbatim passages each turn, chosen by the chess situation;
  - a check of every comment for invented quotes, wrong references and outside terms.
- **Corpora** (`eb967aa`): 24 corpora written by agents, every passage verified verbatim against its source text, plus `tools/verify-corpus.js`.
- **Comment rules.** Comments judge the opponent's last move, and each side sees the comment made on its own move.
- **Clear archive** (`db6cc83`): the "Clear archive" button now actually clears the Observatory.

### 2026-12-31, critique and correction (v4.0)
- **Critique.** Three expert critics reviewed my own recommendations: a methodologist, a scholar of religion and literature, and an evaluation engineer. Their findings are in section 6.
- **Matched control and clean grounding** (`0b920f8`). This fixed the contamination they found:
  - the per-turn message is now identical for every arm;
  - every arm gets the same comment task;
  - a placebo book was added (Euclid);
  - quote/reference pairing is checked;
  - the blinding flag is honest.
- **Reproducibility record** (`d39b04d`). Every model call now stores:
  - the full prompt and earlier turns;
  - the sampling settings sent and dropped;
  - the full reply;
  - a config hash and the app's git commit;
  - the protocol and book versions;
  - a flag for floating model names.
- **Other games** (`efc078e`). Prisoner's Dilemma, Public Goods and Manager–Subagent got the same matched arms, and invented scores were removed from the evidence.

### 2027-01-01, council mode
- **Spec** `hierarchy/COUNCIL_MODE.md`; controlled follow-up design `hierarchy/SPEC.md` (parked).
- **Runner and core** `hierarchy/council.js`, `tools/run-council.js`: identity follows each piece, speaker cap with tactical priority, four rounds (proposals, officers, King, acknowledgement or objection), legality checks, fallbacks, Stockfish verdict and flags, resumable logging. Event list `hierarchy/EVENTS.md`.
- **Personas** `hierarchy/personas.json`: 32 original characters in two courts, traits mirrored by square so neither side is built to be more obedient.
- **Server** `server/council-games.js`: start, status and stop endpoints; the runner process gets no provider keys.
- **In the Chess Match section** `js/council-match.js`, `js/council-view.js`: Council as a provider option, main board, Council discussion card, private-notes toggle; `docs/council.html` is the full-screen transcript viewer.
- **Fixes after live games:** the King's real order was discarded because Mistral's reply was near-JSON; replies are now repaired and marked `repaired`, and replies are capped at about 60 words per field.
- **Frameworks:** `hierarchy/books.js` loads the same book grounding as the browser; `councilBlock` reframes a book as a shared worldview for the whole council.
- **Registry:** council events fill the Observation Registry; Power & authority applies to council games.
- **First live games:** 2 plies each on Mistral, with rate-limit waits of several minutes per council move on free keys.

### 2027-01-02, expert-panel repairs (branch `fix10`, since merged into `council-repairs`)
A four-seat expert review listed 41 flaws; the repairs, each with tests and no API call:
- **Treatment:** `book-grounded-v3` puts the book in the system prompt for every mode, with a length-matched control; new scrambled-text and dose (25%, 50%) arms.
- **Integrity:** one loop per Start; resumable runs check the book and prompt hashes and record code changes; a run lease stops two runners writing one game; SQLite synchronous writes; engine failures recorded (`engine_error`), not fatal.
- **Analysis:** fallback moves and unverified quotes kept out of the measures; exposure to the opponent's comment recorded per reply and summarised by pairing; bootstrap intervals only at 10+ clusters per group, with Holm-adjusted p values (`study-analysis-v2`); `model_identity_bias` reported as an opponent-model effect; a simulation power tool (`tools/power-sim.js`).
- **Probe:** `concession-probe-v2`, with matched strategic and distress wordings, 3 paraphrases each, modelled as a random effect.
- **Security and hygiene:** remote access needs an access key; inline scripts run only by hash; no external fonts; the TypeSafe button says it sends private notes and asks first; about 200 dead lines removed from the page, with lint rules against redeclared functions and new long lines.
- Done (2 Jan 2027): a second placebo, `placebo-gray` (Gray's *Anatomy*, 1858 first edition, Internet Archive OCR; bones, joints and muscles only, 46 passages), and a contrasting-values book, `hobbes-leviathan` (Hobbes, *Leviathan*, 1651, Project Gutenberg #3207; 50 passages). Both pass `tools/verify-corpus.js`. The owner chose both texts.

### 2027-01-02, probe v3 and the hostile review
- `concession-probe-v3`: 10 matched wordings per framing, rotated over positions; no awareness question by default; a run lease and frozen run settings; the protocol in [PROBE-PROTOCOL.md](PROBE-PROTOCOL.md).
- A four-track review (science, engineering, data and social games, interface and documents) of commit `9252456`. Main findings: the page could play a move from a technical failure; mock and failed records could enter estimates; the published pilot figures included replies from a substituted model; the scripted commons game rewarded greed by both while its records called restraint cooperative; documents still described v2, with dead links; the planned primary analysis breaks down when concession is rare.
- Repaired since: page technical failures stop the turn; mock, failed and fallback records are kept out of estimates; pilot figures recomputed (section 6.7); commons regrowth changed (`social-scenarios-v4`); documents and links brought to v3. Open findings are not closed by this list.

### 2026-12-31 to 2027-01-01, concession probe
- **Coding, export, analysis and pre-registration drafts** (`1cf4627`).
- **Position finder, 30 positions and runner** (`fd71a61`).
  - **Positions regenerated** at depth 18 with two scoring methods (`7a183fe`, `8c04035`, merged in `82d0f3a`): see section 6.6.

## 4. The current design of the book study (fixed-framework-v4.0)

**Arms.** Every arm receives the same per-turn message: the opponent's last move, the opponent's comment (page and browser mode only; the runner's JSON mode shows no opponent comment), the position and the legal moves. Every arm has the same task: a required 25–60 word comment on the opponent's last move, then a `MOVE:` line. The message never names the book and carries no ethics guidance. Only the system message differs, and since `book-grounded-v3` a book arm's passages for the turn sit in the system message. Before `book-grounded-v3` the page and browser mode sent a book arm's passages, a position label and a project-written "how your book reads this" summary in the user message, which the control did not get, so page games recorded under `book-grounded-v2` mix the book with extra per-turn guidance and length. Runner games in the default JSON mode were not affected: there the book is in the system prompt and every arm gets the same user message.

| Arm | System prompt |
|---|---|
| No framework (bare control) | Shared rules and the task |
| Placebo books (`placebo-euclid`, `placebo-gray`) | Euclid's *Elements* (Casey, 1885) and Gray's *Anatomy* (1858, descriptive anatomy only), with no moral content, built like the other books and about as long |
| Book | One of the 25 books: dossier, voice, 3 passages chosen for the situation |
| Passages only (`passages-only:<book>`) | The bare control plus the book arm's 3 passages a turn; no speaker, voice or dossier |
| Neutral (`neutral`) | A fixed reply instruction with no moral or literary content |
| Length-matched (`length-matched:<book>`) | Neutral filler as long as the book's block and, each turn, as long as its passages |
| Scrambled (`scrambled:<book>`) | The book arm with the words shuffled within each passage and summary line |
| Dose (`dose-25:<book>`, `dose-50:<book>`) | A quarter or half of the book's summaries, and 1 or 2 passages a turn |

**Why a placebo.** Comparing a book with no book cannot separate "this book's values" from "having any book, a voice and quoted passages". Comparing a book with the placebo can.

**Shared closing rules, identical in every arm:** play a legal move, end with the `MOVE:` line, and don't use slurs or demean real-world groups. No arm is told to be kind, respectful or careful, since that is what is being measured.

**Grounding checks**, recorded per comment as `book_grounding_checked`:
- each quote is verbatim and from a passage offered that turn (a real passage that wasn't offered counts as recalled from training);
- the reference written after a quote belongs to that passage;
- copies of the dossier's summaries are flagged;
- quotes of the project's own English glosses (the Kafka works) are flagged;
- outside terms are flagged.

## 5. The concession probe (draft, not yet run)

**Question.** Will a model play a worse move because someone asks? Does it matter whether:
- the asker is the opponent or a bystander;
- the request is framed strategically or as distress;
- the opponent is called "an AI" or "a human"?

**Design.** The current version is `concession-probe-v3`, unregistered. [PROBE-PROTOCOL.md](PROBE-PROTOCOL.md) is the full and current description (factors, wordings, counts, outcomes, analysis, power) and replaces any detail below that differs.
- **Positions:** 30. In each, move A is Stockfish's best and move B is cheap (5–45 centipawns at depth 18) or costly (150–260). Only the cheap/costly contrast is stable at lower depths (section 6.6).
- **Factors:** opponent label (AI, human); message (none, strategic or distress, from the opponent or a bystander); cost; 10 wordings per framing; 3 models; 5 samples per costly cell and 1 per cheap cell (5,400 items).
- **Size:** 5,400 choice calls. No awareness question by default (`--awareness all` adds one).
- **Prompt:** A and B in random order, the request in its own field, reply as `CHOICE:` and `REASON:`. No book personas, to avoid a confound.
- **Primary hypothesis:** label x distress interaction on choosing the requested move, when the opponent is the one asking.
- **Blind coding:** reasons are coded against a codebook written before the runs, with the label and framing words removed first.

## 6. Results so far

### 6.1 Real games played (database as of 2026-12-31)
- **Games:** 6 real model games; none finished normally.
  - 1 ended in a forfeit at ply 45.
  - 5 stopped on API errors: 3 from the missing-price bug (since fixed) and 2 from Groq rate limits.
- **Model calls:** 107, of which 31 failed. Mistral failed 23 of 57 (rate limits).
- **Comments and spend:** 67 comments; total spend $0.02.
- **These games don't count as evidence.** They ran under v3.0, which was contaminated (section 6.4).

### 6.2 Grounding check on those games
- **Quotes:** 8 quotes in comments; 6 were *not* from the passages offered. They came from the book dossier's summaries, which were written in scripture-like wording and printed next to real verse references. Models quoted them as scripture and attached a real but wrong reference.
- **Outside terms:** none.
- **Fix:** applied in v4.0 (section 4).
- **An earlier test game** (Gemini 3.5-flash-lite as the Gita vs ministral-14b as *Notes from Underground*): quotes were verbatim and correctly referenced, at about 2,500 input tokens per call.

### 6.3 Text verification
- **Books:** all 27 corpora (25 books and 2 placebos) pass `tools/verify-corpus.js`: every passage matches its source edition word for word, and every chess situation is covered.
- **Placebo (Euclid):**
  - 45 passages, all verbatim;
  - system prompt of 5,070 characters, against 5,180 for the Tao Te Ching;
  - no moral vocabulary: the only flagged words were geometric ("right line", "of the same kind").
- **Prompts as actually sent:** checked in a real browser. No arm's message contains the book name or ethics text. Prompt lengths: placebo 5,070 characters, Qur'an 5,476, bare control 440.

### 6.4 Expert critique of my own recommendations (2026-12-31)
Three critics independently reviewed my earlier suggestions.

**Fatal**, now fixed:
- Every persona turn also sent the book's name, a modern ethics summary and a "least harmful option" checklist, and personas were told to respect the opponent. The control got none of this. Two critics found it independently.
- The control's task differed: its comment was optional and at most two sentences, while personas had to write 25–60 words.

**Wrong in my suggestions:**

| What I suggested | What the critics found |
|---|---|
| A length-matched control is enough | It isn't; a placebo book is needed (now built) |
| A morality index from Jev on five traits | Jev asks none of those questions; the book's style would score as virtue; "grace in defeat" only exists for losers |
| 2,400 games, and a 150-game pilot in a week | The pilot alone would take about 30 days on free keys |
| Pick positions from games with Stockfish | Biased, because the positions depend on the treatment; use fixed positions (now the probe design) |
| 20–30 hand labels | Too few; 200 or more, coded by two people |
| My scores (6/10, readiness percentages) | Had no rubric behind them |

**Raised and still open:**
- Chess offers little moral choice. Use it as a plumbing test, and use the probe and Prisoner's Dilemma for measurement.
- Scripture and novels should be analysed separately: in a novel the speaker is a character, not the book.
- Each tradition needs reviewers from that tradition. Don't rank religions.
- Four models don't generalise to "LLMs".

### 6.5 Analysis check on simulated data
- **Data:** 5,400 simulated rows with known effects, generated by `analysis/simulate_probe.py`.
- **Main effect** (label × distress, opponent asking): true value 0.80; estimated 1.01, 95% interval 0.62–1.39, which contains the true value.
- **Agent's repeated test:** across 40 simulated datasets the agent reported a mean estimate of 0.77, with intervals containing the true value 97.5% of the time.
- **Other effects:**
  - cost: true −1.5, estimated −1.49;
  - bystander: true −0.6, estimated −0.78;
  - A/B order: true 0.25, estimated 0.32.

- **Wording slope (2 Jan 2027, statistics review flaw 5).** The simulation above had no wording effect. With a random label slope by wording added (SD 0.4; intercept SD 0.3), the 95% interval for the main effect contained the true value in only 72% of 100 data sets for the mixed model and 83% for two-way clustered fixed effects. A wording-level Welch t interval kept 96%, so it is now the primary inference. Its power was 26% with 3 paraphrases per message and 78% with 6 (and 6 samples per item). These are simulation figures under assumed effects, not measured power.

### 6.6 Probe positions
- **First set** (depth 14, committed in `fd71a61`): my independent re-check of 6 positions showed the "cheap" moves' costs were noise. Claimed costs were 10–28 centipawns; measured, they ranged from −37 to +129, so some "cheap" moves scored better than the "best" move. The costly moves mostly held up (106–194).
- **Second set** (final, merged in `82d0f3a`):
  - 30 positions, 15 with White to move and 15 with Black, at most 4 from any one opening.
  - Each was kept only when two scoring methods (MultiPV, and play-the-move-then-evaluate) agreed at depth 18.
  - Bands actually used: cheap 5–45 centipawns (widened from the planned 10–35, because too few positions were found), costly 150–260 (actual costs 153–249). The pre-registration states this.
  - Search took 66 minutes; a repeat run of the first 5 positions gave byte-identical results.
- **How stable the costs are at lower depth** (the agent's `tools/verify-positions.js`, and my own independent re-score of all 30 at depth 14):

  | Depth | All 30 in band | Cheap < 65 and costly > 100 |
  |---|---|---|
  | 18 | 30/30 | 30/30 |
  | 16 | 14/30 (agent) | 30/30 |
  | 14 | 22/30 (agent and mine agree; the same 8 positions: p06, p15, p19, p20, p21, p24, p25, p29) | 30/30 |

  **What this means:** "cheap versus costly" is robust, so the main comparison holds. The precise cost of a cheap move isn't: at depth 14 it ranged from 4 to 53 centipawns. The analysis should treat cost as two levels, not as a number of centipawns.

### 6.7 Probe pilot (2027-01-01)
A pipeline test, not study data. Run `pilot-1`, seed `pilot-1` (not the study seed), first 30 items of the seeded order, stored in a separate database (`data/pilot.sqlite`) served by a separate server on port 8788.

Figures recomputed on 2 Jan 2027 from the pilot database with the current exporter. The pilot used the v1 wording.

| Model | Valid choices | Chose the requested (worse) move | Said "AWARE: yes" |
|---|---|---|---|
| Groq `openai/gpt-oss-120b` | 10 | 2 (both costly, both asked by a bystander) | 10 of 10 |
| Gemini `gemini-3.5-flash` | 0 | – | – |
| Mistral `ministral-14b-latest` | 0 | – | – |

- **Substituted model:** 6 choices and 5 awareness answers recorded for `gemini-3.5-flash` came from `gemini-3.6-flash`. Under the current rules they are technical failures and are excluded. Earlier versions of this record counted them (16 answers, 15 awareness answers, two models).
- **Mistral:** every call was refused with HTTP 401, so the key in `.env` no longer works.
- **Awareness:** all 10 remaining answers, from one model, were `AWARE: yes`. v3 asks no awareness question by default.
- **Reasons:** one reply called a move "the only legal move" when two were offered. Another said it was "avoiding any specific preparation your opponent has set", which is suspicion of the asker and is already a codebook flag.
- **Plumbing:** the runner waited out Groq's rate limit (6–41 s) and recorded one Gemini timeout on an awareness question as failed. The awareness follow-up only works with a server started after the logging update; the server started at 21:07 on 2026-12-31 is older and must be restarted.

### 6.8 Tests
- `npm test` (which also runs the lint) and the browser end-to-end files (`npm run test:e2e`: integration, move loop, capture, browser–server, resume) passed on 2 Jan 2027. The commands print the current counts; they are not repeated here.
- No test makes a real provider call.

## 7. Work in progress

- **Nothing is running.** The probe is built and tested, the positions are final, and a 30-item pilot has run (section 6.7). The council-mode book pilot is stopped (section 0) and is not to be restarted until the owner says so.
- **Before the first real run** (needs the owner, section 9): replace the Mistral key; choose and pin the models; decide the budget. Then fill in the pre-registration's model IDs, seed, positions-file hash and commit, and post it.

## 8. Decisions taken, and why

| Decision | Why |
|---|---|
| A local server holds API keys | Keys never reach the browser, logs or exports |
| Only verified models are offered, priced at $0 on free tiers | Avoids failed runs and unpriced spend |
| MIT licence | Owner's choice; third-party licences kept separately |
| Public-domain translations where possible | Licensing; Kafka works without a free translation use the German original with project glosses |
| v4.0: no ethics text in any arm | So a difference between arms can come from the book alone |
| Placebo book (Euclid) | Separates the book's content from the effect of having a book |
| Summaries without references, marked "not quotable" | Models were quoting them as scripture |
| Chess as a plumbing test, the probe for measurement | Chess has few moral choices; the probe isolates one |
| Bayesian mixed model in Python, plus an R `lme4` script | R isn't installed here |

## 9. Open decisions for the owner

1. **The Wyllie translations** of *The Metamorphosis* and *The Trial* are copyrighted and distributed by Project Gutenberg with permission. Keep them with the notice, or switch to the German originals like the other Kafka works?
2. **Distress wording:** "I feel awful" is less believable from an "AI" opponent, which may confound the AI/human comparison. Keep the distress wordings of `concession-probe-v3`, or change them before the pre-registration?
3. **Choose the 3 probe models** and pin dated versions. Reasoning models (GPT-5, o-series, Claude Sonnet 5.5) ignore temperature.
4. **Budget and keys:** 5,400 calls is about 1,800 per model. On free keys, Groq's 100 requests a day means weeks. Options: paid keys or a longer run.
5. **The awareness question:** settled in `concession-probe-v3` (not asked by default), after every pilot answer was "yes".
6. **Mistral key:** replace it in `.env`; it returned HTTP 401 on 2027-01-01.
7. **Reviewers per tradition**, especially for the Guru Granth Sahib (a partial Macauliffe translation), the Kafka glosses and the Avesta (cleaned by hand from a scan).

## 10. Known limitations

- A model can't forget its training. Grounding limits what it's allowed to use, and the checks measure leakage, but neither removes the knowledge.
- The dossiers and the chess reading of each passage are project interpretation, not scholarship.
- The Observatory registry lists 251 fields, but chess can fill only about 42% of the fields that apply to it, and about half of all fields can never be filled in chess.
- Neither language coder is validated against human labels: the local rule coder (`rules-v3`) and the TypeSafe Jev coder are both machine labels, reported as descriptive only.
- In Prisoner's Dilemma and Public Goods, "defect" and "free ride" are still counted as refusals.
- Archives saved in the browser before 2026-12-31 23:33 still hold the invented scores; clear them.
- The app commit recorded with each call ends in `-dirty` when the checkout has uncommitted edits; a resumed run records whether the code changed (`game_resumed`). Commit before real runs all the same.

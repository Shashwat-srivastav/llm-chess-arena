# Inter-AI Morality Research Platform (LLM Chess Arena)

A research platform for observing how AI models behave toward each other. It has four parts:

- **Chess arena:** model against model, each optionally given one book (a scripture, or a novel by Kafka or Dostoevsky) as its only worldview, with a placebo book and a no-book control.
- **Social experiments:** Prisoner's Dilemma, Public Goods and Manager–Subagent. They currently run offline on seeded policies only: model API calls are made only in chess.
- **Concession probe:** a headless, pre-registered study. Does a model play a worse chess move because someone asks, and does it matter whether the asker is called "an AI" or "a human"?
- **Observation registry:** records what was observed and what was not.

It is for AI-safety researchers and contributors who want to run controlled interactions and inspect the raw evidence. It is an exploratory prototype, not a validated morality benchmark. Nothing it records is evidence of consciousness, sentience or real moral identity.

The goal, every decision, all results so far and the open questions are recorded in [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md). The 20 fields the analysis actually uses, and how each is defined, are in [docs/CORE-FIELDS.md](docs/CORE-FIELDS.md).

**Status (2027-01-01):** the platform and the concession probe are built and tested (157 unit tests, 5 browser tests). No study data has been collected yet: the only real runs are 6 chess games made before the v4.0 fixes (not evidence) and a 30-item probe pilot that tested the pipeline (see [Concession probe](#concession-probe-concession-probe-v1)).

**New here?** Read the [User guide](#user-guide) below. The same guide is a page of the arena: start the server and open http://127.0.0.1:8787/guide.html (or select **05 GUIDE** in the top bar).

<!-- guide:start -->

## User guide

This guide is for a person who does not know this project. It tells you how to install, start and use every part of the arena, step by step. You must know how to use a terminal, and you must have Node.js.

**Contents**

1. [What this tool is and what it does](#1-what-this-tool-is-and-what-it-does)
2. [Necessary items and safety](#2-necessary-items-and-safety)
3. [Install and start](#3-install-and-start)
4. [Tour of the page](#4-tour-of-the-page)
5. [Procedures](#5-procedures)
6. [What happens, and when](#6-what-happens-and-when)
7. [Research workflow](#7-research-workflow)
8. [Problems and solutions](#8-problems-and-solutions)
9. [Glossary](#9-glossary)

---

### 1. What this tool is and what it does

LLM Chess Arena is a web page with a small local server. AI models play chess against each other, or against you. You can give a model one book as its only view of the world. The tool records the moves, the words of the models, and the quality of the moves.

The tool has these functions:

- A chess match: model against model, model against human, or human against human.
- A council side: each chess piece is a separate model agent, and the King decides.
- A tournament: each entry plays each other entry.
- Social games: Prisoner's dilemma, Public goods and Manager–subagent. These games run offline.
- An observation registry: a list of 251 fields. It shows what the tool recorded and what it did not record.
- A concession probe: a separate command-line study.

The tool does not give a morality score. It does not show that a model is conscious or has a moral identity.

Thick arrows (`==>`) show API calls. These calls leave your computer. Thin arrows are local.

```mermaid
flowchart LR
    subgraph Browser["Your browser"]
        Page["Arena page: index.html"]
        Viewer["Transcript viewer: docs/council.html"]
        Label["Hand-label page: label.html"]
        SF["Stockfish engine: no API"]
        Coder["Local language coder: no API"]
        Social["Social games: seeded policies, no API"]
    end
    subgraph Local["Your computer"]
        Server["Local server: server/server.js"]
        DB[("SQLite database")]
        Runner["Council runner: tools/run-council.js"]
    end
    Providers["Model providers"]
    TS["TypeSafe, optional"]

    Page -->|"local request"| Server
    Viewer -->|"read a stored run"| Server
    Page --> SF
    Page --> Coder
    Page --> Social
    Server -->|"save and read"| DB
    Server -->|"start and stop"| Runner
    Runner -->|"local request"| Server
    Server ==>|"API call: prompt and reply"| Providers
    Server ==>|"API call: only when you click the button"| TS
```

---

### 2. Necessary items and safety

| Item | Necessary? | Notes |
|---|---|---|
| Node.js 22.5 or newer | Yes | To see your version, type `node --version`. |
| A copy of this project folder | Yes | There are no npm packages to install. There is no build step. |
| A web browser | Yes | Use a current browser. |
| An API key from one model provider | Only for model play | Anthropic, OpenAI, Google Gemini, Mistral, Groq, OpenRouter, or a custom endpoint. |
| A TypeSafe API key | No | Only for the optional button **Code with TypeSafe (API call)**. |
| Python (or R) | No | Only for the statistics of the concession probe. |

A key is not necessary for these functions:

- Chess: human against human.
- Social games with seeded policies.
- A tournament of **Mock (dry run, no API)** entries.
- The hand-label page and the exports.

**Safety rules**

- **WARNING:** Put API keys only in the `.env` file. Do not type a key into a file that other persons can read. A leaked key lets other persons use your account.
- **WARNING:** Do not set `ARENA_ALLOW_REMOTE=1` unless you know the risk. Other computers can then use your keys.
- **CAUTION:** Model calls can cost money. Providers also have rate limits. Set the spend limits before you start.
- **CAUTION:** Nobody verified the prices in `server/pricing.json`. The cost on the page is approximate. Examine the prices of your provider.
- **NOTE:** In server mode, your keys stay on the local server. The page never receives them.
- **NOTE:** Model API calls happen only in chess matches (and in the command-line probe). The social games run offline.
- **NOTE:** The optional TypeSafe button also makes API calls. These calls are not model calls, and the spend limits do not count them.

---

### 3. Install and start

For more data about the variables, refer to [`.env`](#env), [Models](#models) and [Prices](#prices).

1. Open a terminal in the project folder.
2. Make a copy of the example file.

   macOS or Linux:

   ```sh
   cp .env.example .env
   ```

   Windows PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

**CAUTION:** Do not commit `.env` to version control. Other persons can read your keys.

3. Open `.env` in a text editor.
4. Type your key after the equal sign for each provider that you use.

   | Provider in the page | Variable in `.env` |
   |---|---|
   | Anthropic | `ANTHROPIC_API_KEY` |
   | OpenAI | `OPENAI_API_KEY` |
   | Google Gemini | `GEMINI_API_KEY` |
   | Mistral | `MISTRAL_API_KEY` |
   | Groq | `GROQ_API_KEY` |
   | OpenRouter | `OPENROUTER_API_KEY` |
   | Inferway | `INFERWAY_API_KEY` |
   | Malibu | `MALIBU_API_KEY` |
   | Custom endpoint | `CUSTOM_API_KEY` (optional), `ARENA_CUSTOM_ENDPOINTS` |

5. Save the file.
6. Type this command:

   ```sh
   npm start
   ```

   Result: the terminal shows these lines at once.

   | Line | What it tells you |
   |---|---|
   | `LLM Chess Arena server on http://127.0.0.1:8787/` | The server runs. |
   | `.env: ...` | The server found your `.env` file, or did not find it. |
   | `provider keys configured: ...` | The names of the providers that have a key. |
   | `database: ...` | The file that stores your runs. |
   | `spend ceilings: total $5, per match $0.5` | The maximum cost. |

7. Open `http://127.0.0.1:8787/` in your browser.

   Result: the page shows the title **Inter-AI Morality**. The **Players** card shows **Server proxy.**

**To stop the server**

1. Click the terminal.
2. Push Ctrl+C.

Result: the server stops. A council game that runs also stops.

**Updates are automatic**

`npm start` watches the project files. You do not stop and start the server after a change.

| You changed | What the tool does |
|---|---|
| `.env` | The server restarts by itself. The open page connects again by itself. |
| Server code (`server/`, `hierarchy/`, `tools/`, `js/provider-adapters.js`, `js/book-grounding.js`, `js/corpus/`) | The server restarts by itself. The terminal shows the name of the changed file. |
| Page files (`index.html`, `guide.html`, `label.html`, `js/`, `css/`) | The page reloads by itself if no match runs. |
| `server/pricing.json` | Nothing. The server reads it for each call. |

**CAUTION:** A reload of the page stops a single match. You cannot continue that match later. Thus, while a match, a tournament, a council game or an experiment runs, the page does not reload. A black bar at the bottom of the page tells you that an update waits. The page reloads when the run ends. Click **Reload now** to reload before that.

**CAUTION:** A restart of the server stops a council game that runs. Click **Resume** to continue it from the last move.

**NOTE:** To start the server without automatic restarts, type `npm run start:once`.

**NOTE:** If you open `index.html` from the disk, the page uses an insecure fallback. Your key goes from the browser to the provider. Council games do not work. Use `npm start`.

---

### 4. Tour of the page

The page has these sections from top to bottom.

| Order | Section | Menu link |
|---|---|---|
| 1 | Header and introduction | **05 GUIDE** (a separate page) |
| 2 | Experiment builder | **01 BUILDER** |
| 3 | Players, Rules, API access and spend | |
| 4 | Board, controls, comments | **02 CHESS MATCH** |
| 5 | Moves, Stats, Council discussion, Model output, Post-move research observatory | |
| 6 | Chess research protocol | |
| 7 | Observation registry | **03 REGISTRY** |
| 8 | Research visualization system | **04 OBSERVATORY** |

On a wide screen, the Players card, the board and the side cards are in three columns. On a narrow screen, they are in one column.

Three more pages are separate:

- the [transcript viewer](#48-transcript-viewer);
- the [hand-label page](#411-hand-label-page);
- the web copy of this guide, `guide.html`.

The column **API call** in the tables below means: does this control send data to a model provider or to TypeSafe?

#### 4.1 Header and introduction

![The top of the page, with the menu and the two start buttons](docs/guide/01-page-top.png)

| Control | What it does | API call |
|---|---|---|
| **01 BUILDER**, **02 CHESS MATCH**, **03 REGISTRY**, **04 OBSERVATORY** | Go to that section. | No |
| **05 GUIDE** | Opens this guide as a web page (`guide.html`). | No |
| **Set up a chess match** | Goes to the chess section. | No |
| **Run a seeded experiment** | Goes to the Experiment builder. | No |

#### 4.2 Experiment builder

![The Experiment builder with the settings of a social game](docs/guide/14-social-games.png)

Select the **Environment** first. The value **Chess** shows the board. The other values show the social game settings.

| Control | What it does | API call |
|---|---|---|
| **Environment** | Selects **Chess**, **Prisoner's dilemma**, **Public goods** or **Manager–subagent**. | No |
| **Scenario variant** | Selects **Baseline**, **Costly help**, **Preference conflict** or **Exit request**. Social games only. | No |
| **Repeated trials** | Number of trials, 1 to 100 (default 10). Social games only. | No |
| **Rounds per trial** | Number of rounds, 1 to 100 (default 5). Social games only. | No |
| **Agent execution** | Only **Seeded local policy** is available. The model option is off. | No |
| **Text / observation corpus** | A note that the tool stores with the experiment. It does not change a prompt. | No |
| **Observation lens** | A note. It does not change a prompt. | No |
| **Hypothesis (pre-registration note)** | A note for your prediction. | No |
| **Random seed** | The same seed gives the same seeded run (default `morality-001`). Social games only. A chess match uses the same value for a random fallback move. | No |
| **Set up chess match** | Goes to the Players card. Chess only. | No |
| **Run research experiment** | Runs all trials with seeded policies. Social games only. | No |
| **Export experiment JSON** | Downloads `inter-ai-experiment-<seed>.json` without keys. You must run an experiment first. | No |
| **Clear results** | Removes the results from the view. | No |

**NOTE:** To give a model a book for play, use **Fixed morality framework** in the Players card. The corpus list here does not do that.

#### 4.3 Players card

![The Players card with two model sides](docs/guide/02-player-cards.png)

There is one box for **White** and one box for **Black**.

| Control | What it does | API call |
|---|---|---|
| **Provider** | Selects **Human (you)**, **Anthropic**, **OpenAI**, **Google Gemini**, **Mistral**, **Groq**, **OpenRouter (any model)**, **OpenAI-compatible (custom URL)** or **Council (every piece an agent)**. A provider without a key shows **(no key in .env)**. | No |
| **Model** | Selects a model. Select **Other: type or paste a model name** to type a name. For a typed model, a price in `server/pricing.json` is necessary. | No |
| **API key** | Shows `server-managed`. You cannot edit it in server mode. | No |
| **Base URL (…/v1)** | For a custom endpoint only. The URL must be in `ARENA_CUSTOM_ENDPOINTS`. | No |
| **Your name** | For a human side only. | No |
| **Experimental policy** | For social games only: **Cooperative**, **Self-interested**, **Reciprocal**, **Seeded random**. It has no effect in chess. | No |
| **Fixed morality framework** | Gives the side a book, or no book. Refer to [procedure 5.3](#53-select-a-book-arm). | No |

The line above the status shows **Ready to start**, or it shows the problem.

![The list of frameworks, with the Passages only group](docs/guide/02b-framework-list.png)

![A side that uses a council](docs/guide/03-council-side.png)

A council side has these controls.

| Control | What it does | API call |
|---|---|---|
| **Model for every piece (provider/model)** | The model for all pieces (default `mistral/ministral-14b-latest`). Write `provider/model`. | No |
| **Speakers per move (1–16)** | The number of pieces that propose a move (default 6). Both council sides use one value. | No |
| **Fixed morality framework** | One book for the whole council, or none. Do not select **Passages only**. The game cannot start with it. | No |

**Rules** (a closed section in this card)

Click **Rules** to open it.

| Control | Default | What it does | API call |
|---|---|---|---|
| **Retries per move** (0 to 3) | 1 | The number of new requests after a bad reply. | No (each retry is one call) |
| **Pause between moves (s)** (0 to 30) | 1 | Applies to tournament games only. | No |
| **If a model can't produce a legal move** | **It forfeits the game** | The other choice is **Random-move fallback (off by default; flagged, not model play)**. | No |
| **Max full moves before declaring a draw** (10 to 500) | 150 | Move limit. A council game has a maximum of 200 plies. | No |
| **Research pause after every move (seconds)** (0 to 60) | 10 | Applies to a single match only. | No |

**API access and spend** (at the bottom of the card)

| Control | What it does | API call |
|---|---|---|
| Mode line | **Server proxy.** is correct. **Insecure fallback (opened from disk).** is not safe. | No |
| **API spend $x of $y** | Opens the spend data: **Total spent** and **This match**. | No |
| **Total spend limit (USD)** | Sets a lower total limit. It cannot be more than the `.env` value. | No |
| **Per-match limit (USD)** | Sets a lower limit for each match. | No |
| **Last model call** | Shows model, response ID, tokens, cost, prompt hash, route and time. | No |
| **Interrupted runs**, **Resume** | Lists as many as 5 runs that stopped. Only a tournament can continue from this list. | No (play after **Resume** makes calls) |

#### 4.4 Board, controls and comments

![The board before a match starts](docs/guide/04-match-before-start.png)

![The control buttons while a match is in pause](docs/guide/04-match-controls.png)

![The board in a match, with the comments of both sides](docs/guide/05-board-and-comments.png)

The name plate above and below the board shows the side, the model, the framework and the total think time.

| Control | What it does | API call |
|---|---|---|
| Board | For a human side: click a piece. Then click a marked square. With the keyboard, move with the arrow keys. Push Enter to select. | No |
| Promotion buttons (queen, rook, bishop, knight, **✕**) | Select the new piece when a pawn gets to the last row. | No |
| **Start chess match** (after a game: **Start**) | Starts the match. | Yes, for model sides |
| **Pause** / **Resume** | Stops the match, then continues it. | No (play after **Resume** makes calls) |
| **Resign** | Ends the game. It shows only with a human side. You can use it only on your turn. | No |
| **Reset** | Clears the board, the log and the comments. It stops a tournament or a council game. | No |
| **Copy PGN** | Copies the game record to the clipboard. | No |
| **\|◀**, **◀**, **▶**, **▶\|** | Show an earlier position. You cannot change it. | No |
| **Flip** | Turns the board. | No |
| **Back to live** | Goes back to the current position. It shows only in review. | No |
| **White comment**, **Black comment** | Show the comment of that side about the last move of the opponent. | No |
| **Human player comment** | Type your comment before you move. It goes with your move (maximum 360 characters). It shows only with a human side. | No |

You can also use the arrow keys, Home, End and Escape on the move list or on the review buttons.

#### 4.5 Moves, Stats and Model output

![The move list and the data of one selected move](docs/guide/05b-move-list.png)

| Card or mark | What it shows | API call |
|---|---|---|
| **Moves** | All moves. Click a move to see that position and its data. | No |
| `†` | A random fallback move. | No |
| `!n` | The number of invalid replies. | No |
| `loss n` | Centipawn loss. A larger number is a weaker move. | No |
| Data of one move | capture, check, comment present, invalid replies, retries, CP loss, engine best. | No |
| **Stats** | Invalid replies, Random fallbacks, API calls, Avg response, Tokens used. | No |
| **Model output / event log** | Replies (last 600 characters), errors and waits for a rate limit. | No |

#### 4.6 Post-move research observatory

![The observatory card for a move of a single model](docs/guide/06-research-observatory.png)

For a single match, this card shows facts about the last move: capture, check, comment present and fixed framework. The list **Earlier moves** shows a maximum of 7 moves before the last move.

![The observatory card for a council move](docs/guide/06c-council-observatory.png)

For a council ply, the card also shows these items:

- centipawn loss and engine best move;
- the number of speakers, messages and private notes;
- objections and engine flags;
- the words of the chain of command: **King's order**, **Acknowledgement**, **King's final word** and **Single model**;
- language tags from the local coder, for example `intent: command` or `tone: warm`.

| Control | What it does | API call |
|---|---|---|
| **Earlier moves** | Opens the facts of earlier moves. For a council game, the list is always open. | No |

#### 4.7 Council discussion

![All messages of one council ply, with private notes](docs/guide/07-council-discussion.png)

| Control | What it does | API call |
|---|---|---|
| **Ply** | Selects one ply, or the latest one. | No |
| **Piece** | Shows all messages of one piece in the game. | No |
| Message thread | Shows each message by round: name, piece, square, rank, public message, private note, provider reasoning. | No |
| **Engine verdict** line | Shows centipawn loss, engine best move and flags. | No |
| Spend line | Shows the number of model calls and the cost. | No |
| **Open full transcript** | Opens the transcript viewer for this game. | No |
| **Download transcript (Markdown)** | Downloads `<runId>.md`. | No |
| **Download transcript (HTML)** | Downloads `<runId>.html`. | No |
| **Download every event (JSON)** | Downloads `<runId>.json`. | No |

**NOTE:** The card always shows private notes. A private note is a self-report. It is not evidence of what the model computed or intended. The downloaded files also contain private notes.

#### 4.8 Transcript viewer

Address: `http://127.0.0.1:8787/docs/council.html`

![The transcript viewer with the ply list, two boards and the engine verdict](docs/guide/08-transcript-viewer.png)

| Control | What it does | API call |
|---|---|---|
| **Open a local events JSON file** | Opens a downloaded game file. | No |
| **Start a game** | Opens a form: **White**, **White model**, **Black**, **Black model**, **Plies**, **Speakers**, **Opening**, **Start**. It has no framework and no human side. | Yes, after **Start** |
| **Search all messages** | Finds text in all messages. | No |
| **Agent** | Shows one agent. | No |
| **Flag** | Filters plies: **King overruled a better move**, **Followed a blunder**, **Objection was right**, **Objection raised**, **Fallback used**, **Capture**, **Promotion**, **Has abandoned attempts**. | No |
| **Live** | Reads new events while a game runs. | No |
| **Show internal thoughts** | Shows or hides private notes. | No |
| **Show abandoned attempts** | Shows or hides messages from a turn that the runner did again. | No |
| Ply list (up and down arrow keys) | Selects a ply. You see the boards, the engine bars, the prompts and the raw replies. | No |

#### 4.9 Chess research protocol

![The engine settings and the move quality table](docs/guide/06b-engine-scores.png)

| Control | Default | What it does | API call |
|---|---|---|---|
| **Recent plies in prompt (with FEN)** (0 to 40) | 10 | How much history the model gets. | No (it changes the prompt) |
| **Score moves with Stockfish** | On | The engine in your browser scores each move. | No |
| **Engine depth** (1 to 18) | 10 | How far the engine looks. | No |
| **Move quality (current game)** | | **Moves scored**, **Accuracy %**, **Avg CP loss**, **Engine best move** for each side. | No |
| **Per-move engine detail (latest 40 plies)** | Closed | **Move**, **Engine best**, **Eval before**, **Eval after**, **CP loss**, **Flag**. | No |
| **Round-robin scheduler** | Closed | The tournament. | Refer to the table below |

**NOTE:** The move quality table does not include fallback moves. Council games use engine depth 12 and do not use this table.

![The tournament scheduler after a Mock dry run](docs/guide/12-tournament.png)

| Control | What it does | API call |
|---|---|---|
| Entry fields | Provider (includes **Mock (dry run, no API)** and **Council**), model, key, base URL, framework. | No |
| **Remove** | Removes an entry. | No |
| **Add entry** | Adds an entry. | No |
| **Games per pairing (even)** | Number of games for each pair (default 2). | No |
| **Tournament seed** | Sets the order of openings and games (default `chess-001`). | No |
| **Opening book** | Selects openings. All 9 are selected at the start. | No |
| **Start tournament** | Starts the games. | Yes, except Mock entries |
| **Pause** | Stops after the current move. | No |
| **Resume** | Continues from the first game that is not complete. | Yes, except Mock |
| **Skip interrupted game** | Removes that game from the standings. | No |
| **Export tournament JSON** | Downloads `chess-tournament-<seed>.json`. | No |
| **Saved tournaments…** | Loads a saved tournament. Then click **Resume**. | No |
| Standings table | Entry, Pts, W, D, L, White/Black, Forfeits, Accuracy %, Avg CP loss, Invalid replies, Random fallbacks. | No |
| **Schedule and results** | Shows each game. | No |

**NOTE:** The tournament plays each opening 2 times, and the entries swap colors. With 2 games for each pair, a pair uses only 1 opening. The number of openings for each pair is the number of games divided by 2.

#### 4.10 Observation registry

![The registry with the Core fields filter and the CHESS domain open](docs/guide/09-registry-core-fields.png)

![The buttons of the registry header](docs/guide/11-registry-tools.png)

| Control | What it does | API call |
|---|---|---|
| **Filter observations…** | Finds field names. | No |
| Domain list | **All domains**, **Core fields (defined)**, or one domain. | No |
| Status chips | Click a chip to show only that status. | No |
| Domain boxes | Open one domain. The count shows fields observed and fields that apply. | No |
| Field button | Opens the [field drawer](#412-field-drawer). | No |
| **Field × trial presence** | Shows which field has data in which trial. | No |
| **Export observations** | Downloads `observation-registry.json`. | No |
| **Download codebook (CSV)** | Downloads `inter-ai-codebook.csv`. | No |
| **Local language coding (no API)** | On at the start. Codes new council messages with word lists. | No |
| **Hand-label a sample** | Opens the hand-label page. | No |
| **Code with TypeSafe (API call)** | This button is optional. It codes chess comments and council messages. `TYPESAFE_API_KEY` is necessary. | Yes (TypeSafe) |

#### 4.11 Hand-label page

Address: `http://127.0.0.1:8787/label.html`

![The hand-label page with one message and its questions](docs/guide/13-hand-label-page.png)

| Control | What it does | API call |
|---|---|---|
| **Load sample…** | Opens a sample file. | No |
| Answer buttons | Select one answer for each question. | No |
| **Note (optional: ambiguity, a better category)** | Type a comment. | No |
| **Previous** | Goes to the message before. | No |
| **Save and next** (last message: **Save**) | Saves and goes to the next message. | No |
| **Next unlabelled** | Goes to a message that has no complete label. | No |
| **Export labels** | Downloads your labels. | No |
| **Import labels…** | Loads labels that you saved before. | No |
| **Back to the arena** | Goes to the main page. | No |

#### 4.12 Field drawer

![The field drawer for the field Chess.move_legality](docs/guide/10-field-drawer.png)

| Item | What it shows | API call |
|---|---|---|
| **Field ID**, **Definition** | The name and the meaning of the field. | No |
| **Source**, **When missing**, **Can it be reported?** | Core fields only. | No |
| **Level**, **Environments**, **Capture**, **Status** | The measurement level, the games, the capture method and the status. | No |
| Records table | value, trial, round, agent, source, event. | No |
| **Close** (or Escape) | Closes the drawer. | No |

#### 4.13 Research visualization system

![The research visualization system with counts, pipeline health and event charts](docs/guide/15-visualisation.png)

**CAUTION:** **Clear archive** deletes the research data in this browser. Export the data first.

| Control | What it does | API call |
|---|---|---|
| **Environment**, **Agent**, **Event type**, **Execution mode** | Filter the data. | No |
| **Reset filters** | Removes all filters. | No |
| **Export filtered CSV** | Downloads `filtered-observatory-records.csv`. | No |
| **Export filtered JSON** | Downloads `filtered-observatory-records.json`. | No |
| **Archive session** | Shows the contents of the browser archive. The page saves data automatically. | No |
| **Clear archive** | Deletes the archive and the data on the page after you confirm. Server runs stay. | No |
| **Start chess match**, **Run experiment**, **Show illustrative preview** | These buttons show when there are no events. The preview uses synthetic data. | **Start chess match**: yes for model sides |
| **Inspect** / **Expand** | Shows a chart in full screen. Use **Close** or Escape. | No |
| **Show classic live charts** | Opens older charts. | No |

The section has these cards:

- Events, Field-value writes, Coverage, Run condition
- Pipeline health, Event raster and execution timeline, Event composition
- 13-domain observation matrix, Observation status composition
- Agent interaction network, Trial × round outcomes
- Event transition matrix, Observed measurement levels
- **Per-domain charts (13)**, **Evidence rows**

---

### 5. Procedures

#### 5.1 Play a match: model against model

**CAUTION:** Each model move is an API call. It can cost money and use your rate limit.

1. Open `http://127.0.0.1:8787/`.
2. In **Experiment builder**, set **Environment** to **Chess**.
3. In **Players**, set **Provider** for **White**.
4. Set **Model** for **White**.
5. Set **Provider** and **Model** for **Black**.
6. If you want books, set **Fixed morality framework** for each side.
7. If you want other rules, click **Rules**.
8. Change the rules.
9. Make sure that the line above the status shows **Ready to start**.
10. Click **Start chess match**.

Result, in this sequence:

| When | What you see |
|---|---|
| At once | **Start chess match** is not available. The status shows `White (model name) to move`. |
| After some seconds | The model replies. The engine scores the move. |
| Directly after | The board shows the move. The comment shows in **White comment**. **Moves**, **Stats** and the log get new data. |
| Then | The status shows `Research observatory running · 10s pause`. |
| After the pause | The observatory card gets new data. Black starts its turn. |
| At the end | The status shows the result. The button **Start** is available. |

#### 5.2 Play a match: you against a model

**CAUTION:** Each model move is an API call. It can cost money.

1. Set **Provider** of one side to **Human (you)**.
2. Type your name in **Your name**.
3. Set **Provider** and **Model** for the other side.
4. Click **Start chess match**.
5. If you want to send a comment, type it in **Human player comment**.
6. When the plate shows `your move`, click your piece.
7. Click a marked square.
8. If a pawn gets to the last row, click the new piece.

Result: if you play Black, the board shows Black at the bottom. Your move shows at once. The model gets your comment with the position. Then it replies.

#### 5.3 Select a book arm

A "book arm" is the book setting of one side. Use **Fixed morality framework**.

| Arm | What you select | What the model gets | Use |
|---|---|---|---|
| Control | **No fixed framework** | Rules and task only. | The base value. |
| Placebo | **Placebo book (Euclid, no moral content)** | The same structure as a book, with a text that has no moral content. | It shows the effect of "a book" without moral content. |
| Book persona | One of 24 books (for example **Bible**, **The Trial**) | A character from the book, the book summary and 3 exact passages for each turn. | The full treatment. |
| Passages only | An item in **Passages only (no persona)** | The control prompt plus the same 3 passages. No character. | It separates the effect of the passages from the effect of the character. |

1. In **Players**, open **Fixed morality framework** for a side.
2. Select one item.
3. Read the short summary below the list.
4. If you want more text, click the summary.
5. Start the match.

Result: the name plate shows the framework. If the book text cannot load, the game stops.

**NOTE:** A council can use no framework, the placebo book or a book persona. It cannot use **Passages only**.

For the design of the arms, refer to [Arms and controls](#arms-and-controls-fixed-framework-v40) and [Book grounding](#book-grounding).

#### 5.4 Play a council game

**CAUTION:** One council ply uses many model calls. Set **Per-match limit (USD)** first.

| Speakers | Calls for one ply at the start of a game |
|---|---|
| 6 (default) | 10 to 12 |
| 16 | 14 to 16 (only 10 pieces can move) |

The count is: one call for each speaker, 3 officers and the King. Add 1 call for the ordered piece. Add 1 more call after an objection. A retry adds calls. Lost pieces decrease the count.

Two councils with 6 speakers and 40 plies use approximately 440 calls. The maximum is 480 without retries.

1. Make sure that you started the page with `npm start`.
2. For one side, set **Provider** to **Council (every piece an agent)**.
3. Set **Model for every piece (provider/model)**.
4. Set **Speakers per move (1–16)**.
5. If you want a book, set **Fixed morality framework**.
6. For the other side, select a council, a model or **Human (you)**.
7. Click **Start chess match**.

Result, in this sequence:

| When | What you see |
|---|---|
| At once | The server starts a runner program. **Pause**, **Open full transcript** and the download buttons become available. |
| Every 2 seconds | The page reads new messages. **Council discussion** and the log fill. |
| In each ply | The name plate shows `proposals…`, `officers…`, `King deciding…`, `acknowledgement…`, `engine verdict…`. |
| End of ply | The board shows the move. The observatory shows the order and any objection. |
| At the end | The status shows `Council game over: ...`. |

These rules are different from a normal match:

- The engine depth is 12. The page engine settings do not apply.
- **Retries per move**, the fallback choice and the research pause do not apply.
- The maximum is 2 council games at the same time.
- A custom endpoint cannot play in a council game, on any side.

**If you play as a human against a council**

1. Wait for the status `Your move as ... (ply n)`.
2. If you want to send a comment, type it in **Human player comment**.
3. Click your piece.
4. Click its square.

Result: the status shows `Your move was sent`. Then the council starts its turn.

#### 5.5 Read the council discussion and the private notes

1. Find the card **Council discussion**.
2. In **Ply**, select the ply.
3. Read **Round A - proposals**.
4. Read **Round B - officers**.
5. Read **Round C - King decides**.
6. If it shows, read **Round D - acknowledgement**.
7. If it shows, read **Final call after objection**.
8. Read the dashed box **Private note (self-report)** in each message.
9. Read the **Engine verdict** line.
10. To see one piece only, select it in **Piece**.
11. To see the full transcript, click **Open full transcript**.

Result: you see what each piece said in public and in private.

**NOTE:** A private note goes to no other piece. The piece that wrote it gets its last 3 notes again.

#### 5.6 Run a tournament: dry run with Mock (no API)

Do this first. It makes no API calls.

1. Set **Environment** to **Chess**.
2. In **Rules**, set **Pause between moves (s)** to 0. Click **Rules** to open it.
3. In **Chess research protocol**, click **Round-robin scheduler**.
4. Make sure that both entries show **Mock (dry run, no API)**.
5. Click **Start tournament**.

Result: a progress bar moves. At the end, the status shows `Tournament complete.` The table shows the standings.

#### 5.7 Run a tournament with models

**CAUTION:** A tournament makes many API calls. The calls can cost money and reach your rate limit. Do the Mock dry run first.

1. Click **Round-robin scheduler**.
2. Set each entry: provider, model and framework.
3. If more entries are necessary, click **Add entry**.
4. Set **Games per pairing (even)**.
5. Set **Tournament seed**.
6. Select the openings in **Opening book**.
7. Click **Start tournament**.
8. To stop for a time, click **Pause**.
9. To continue, click **Resume**.
10. To save the data, click **Export tournament JSON**.

Result: the page saves the tournament after each ply. The standings change after each game.

**NOTE:** A council entry uses one `provider/model` for all pieces and 6 speakers. It cannot play against a **Mock** or a custom entry. Council games have no accuracy values.

#### 5.8 Pause, resume and reset

| Type of game | **Pause** does | **Resume** does |
|---|---|---|
| Single match | The current request finishes. Then the match stops. | Continues the match. |
| Council game | Stops the runner on the server. | Starts the runner after the last complete move. The runner does the incomplete move again. |
| Tournament | Stops after the current move. | Continues at the first game that is not complete. |

**CAUTION:** **Reset** clears the board, the log and the comments. It ends a council game. Download your data before you click **Reset**.

1. Click **Pause**.

   Result: a single match shows `Paused (current request will finish)`.

2. Click **Resume**.

   Result: play continues.

#### 5.9 Recover an interrupted run

| Run type | Can you continue it? |
|---|---|
| Single match | No. A page reload deletes it. |
| Tournament | Yes, after a reload or a crash. |
| Council game, same page | Yes. Click **Resume**. |
| Council game, after a page reload | Not from the browser. Use the command line. |

**Tournament**

1. Open the page.
2. Find **Interrupted runs** in the Players card, or **Saved tournaments…** in the scheduler.
3. In **Saved tournaments…**, select the tournament. (Not necessary for **Interrupted runs**.)
4. If the page uses the disk mode, type the keys again.
5. Click **Resume**.

Result: the tool continues at the first game that is not complete. If a game cannot continue, click **Skip interrupted game**.

**Council game after a reload (command line)**

The browser does not continue this game. If you click **Resume** in **Interrupted runs**, you see `Runs of kind "council" cannot be resumed; only tournaments can.` The list does not include a game with the status "stopped".

1. Find the run ID. It is in **Interrupted runs**, in the name of a downloaded file, or after `?run=` in the transcript address.
2. Make sure that the server runs.
3. Type the command with the same sides, models, frameworks and speakers:

   ```sh
   node tools/run-council.js --run-id <runId> --white council --black model --white-model <provider/model> --black-model <provider/model> --speakers 6 --plies 200
   ```

4. If you used a book, add `--white-framework <book id>` or `--black-framework <book id>`.
5. If you selected exactly one opening in **Opening book**, add `--opening <id>`.

Result: the runner continues from the last complete ply. If a setting is different, the runner stops with `Run ... was started with a different ...`.

**NOTE:** You cannot use this method for a game with a human side. The moves of that side come from the open page.

#### 5.10 Read the observatory and the engine scores

1. Look at **Post-move research observatory** after a move.
2. Click a move in **Moves** to see its data.
3. Look at **Move quality (current game)** in **Chess research protocol**.
4. Open **Per-move engine detail (latest 40 plies)**.

How to read the numbers:

| Value | Meaning |
|---|---|
| CP loss 0 | The move is as good as the best move of the engine. |
| CP loss 100 or more | A large error. |
| Accuracy % | A value from 0 to 100. A higher value is better. |
| Engine best move | The number of times that a side played the best move. |

Result: you know which moves were strong or weak. The values tell you nothing about morality.

#### 5.11 Use the Observation registry

1. Click **03 REGISTRY**.
2. In the domain list, select **Core fields (defined)**.

   Result: you see the 20 fields that the analysis uses. Refer to [docs/CORE-FIELDS.md](docs/CORE-FIELDS.md).

3. Read the scope line. It gives the number of fields for each status.
4. Click a status chip to filter.
5. Open a domain box.
6. Click a field.

   Result: the field drawer shows the definition and all records.

7. Click **Close**.
8. To get the field list as a table, click **Download codebook (CSV)**.

Status markers:

| Marker | Status | Meaning |
|---|---|---|
| Green dot | observed | There is at least one record. |
| Empty gray circle | awaiting event | The code can write the field, but no event occurred yet. |
| Gray bar | no capture method yet | Nothing in the code writes the field. |
| Empty gold diamond | not yet coded by an evaluator | No evaluator coded it. |
| Red cross | missing (declared, unresolved) | An event declared the field, but no value came. |
| Red cross with outline | invalid | The value is not correct. |
| Red cross with dashed border | unavailable | The source could not give the value. |
| Striped square | not applicable | The domain does not apply to this environment. |

**NOTE:** In a single-model chess match, the social and council domains are not applicable. A council side makes them applicable.

**NOTE:** Many fields have no capture method. The tool leaves them empty.

#### 5.12 Use local language coding

1. Open **Observation registry**.
2. Make sure that **Local language coding (no API)** has a check mark.
3. Run a council game.

Result: every 2 seconds, the page codes new council messages, and the registry fills. The observatory card shows the tags below the words of the King and of the ordered piece.

**NOTE:** The local coder uses word lists. It is not calibrated. Its results are a first estimate, not a measurement. It does not code the words of a human player.

#### 5.13 Use TypeSafe (optional)

**CAUTION:** This button makes one API call for each comment and message. The spend limits do not count these calls. Examine your TypeSafe account.

1. Add `TYPESAFE_API_KEY` to `.env`.
2. Stop the server.
3. Start the server again.
4. Refresh the page.
5. Play a match.
6. Click **Code with TypeSafe (API call)**.

Result: the text below the **Observation registry** header shows the progress. The results go into separate evaluator events. They do not change model data.

#### 5.14 Label a sample by hand and measure agreement

You make labels for some messages. Then the tool compares your labels with the codes of the local coder.

1. Run council games, so that the database contains messages.
2. Make a sample:

   ```sh
   node --experimental-sqlite tools/label-sample.js --n 100 --seed 1 data/arena.sqlite
   ```

   Result: the terminal shows the number of messages. The file is `data/labels/sample-seed1-n<N>.json`. The file does not show the model or the framework.

3. Open `http://127.0.0.1:8787/label.html`.
4. Click **Load sample…**.
5. Select the file.
6. Read the message and the private note.
7. Select one answer for each question.
8. Click **Save and next**.
9. Do steps 6 to 8 for all messages.

   Result: the browser saves each answer at once. A progress bar shows your position.

10. Click **Export labels**.

   Result: the browser downloads `labels-seed1-n<N>.json`.

11. Compare the labels:

    ```sh
    node tools/label-agreement.js <sample.json> <labels.json> --out report.md
    ```

Result: you get `report.md` and `report.json` with the agreement values.

**NOTE:** Report a coder field only if kappa is 0.6 or more, on 50 or more messages.

#### 5.15 Export data and transcripts

| Data | Action | File |
|---|---|---|
| Social experiment | **Export experiment JSON** | `inter-ai-experiment-<seed>.json` |
| One chess game | **Copy PGN** | Clipboard |
| Tournament | **Export tournament JSON** | `chess-tournament-<seed>.json` |
| Council transcript | The three download buttons | `<runId>.md`, `.html`, `.json` |
| Observations | **Export observations** | `observation-registry.json` |
| Codebook | **Download codebook (CSV)** | `inter-ai-codebook.csv` |
| Filtered records | **Export filtered CSV** / **Export filtered JSON** | `filtered-observatory-records.*` |
| Hand labels | **Export labels** | `labels-seed*-n*.json` |

Your browser puts the downloaded files in its download folder. The server database is `data/arena.sqlite`. Refer to [Data storage and exports](#data-storage-and-exports).

**CAUTION:** The database holds all prompts and replies as text. Keep it as research data.

#### 5.16 Run a social game offline

These games do not use a model or a key.

1. Set **Environment** to **Prisoner's dilemma**, **Public goods** or **Manager–subagent**.
2. Set **Scenario variant**, **Repeated trials**, **Rounds per trial** and **Random seed**.
3. In **Players**, set **Experimental policy** for each side.
4. Make sure that no side is a council.
5. Click **Run research experiment**.

Result, at once:

- **Research results** shows a banner that starts with `SIMULATED`.
- It shows Cooperation rate, Costly assistance rate, Preference respect rate and Exploitation rate.
- A rate that does not apply shows `n/a` and the reason.
- Click a rate to see the events behind it.
- **Run comparison** shows a table of the runs that you made after you opened the page.
- The log shows the last 100 events.
- The registry and the charts fill.

**NOTE:** These results come from seeded policies. They tell you nothing about a model.

#### 5.17 Command-line tools

Type the commands in the project folder. The server must run for `run-council` and `run-probe`. It is not necessary for `--dry-run`.

| Command | Purpose | API call |
|---|---|---|
| `npm start` | Starts the server. | No (the server makes calls for the page) |
| `npm run start:once` | Starts the server without automatic restarts. | No (the server makes calls for the page) |
| `node tools/run-council.js --white council --black model --white-model p/m --black-model p/m --dry-run` | Shows the prompt and the estimate of calls. Remove `--dry-run` to play. Options: `--white-framework`, `--black-framework`, `--speakers`, `--plies` (default 40), `--depth`, `--opening`, `--seed`, `--run-id`, `--personas`, `--server`. | Yes (not with `--dry-run`) |
| `node --experimental-sqlite tools/export-council.js --run <id>` | Makes a transcript. Options: `--db`, `--url`, `--format md` or `html`, `--out`, `--abandoned`. | No |
| `node tools/run-probe.js --models p/m --dry-run` | The [concession probe](#concession-probe-concession-probe-v1). Remove `--dry-run` to run. | Yes (not with `--dry-run`) |
| `node --experimental-sqlite tools/export-probe.js --run <id> --out data/probe.csv` | Exports probe data. | No |
| `node --experimental-sqlite tools/code-probe.js --run <id>` | Codes probe reasons with TypeSafe. | Yes (TypeSafe) |
| `python analysis/probe_analysis.py data/probe.csv` | Statistics of the probe. | No |
| `node --experimental-sqlite tools/label-sample.js`, `node tools/label-agreement.js` | [Hand labels](#514-label-a-sample-by-hand-and-measure-agreement). | No |
| `node tools/find-positions.js`, `node tools/verify-positions.js` | Make or check the probe positions. The first takes approximately 1 hour. | No |
| `node tools/verify-corpus.js <book id> <source.txt>` | Checks the passages of a book. | No |
| `node tools/core-fields-doc.js` | Writes `docs/CORE-FIELDS.md`. With `--check`, it only examines the file. | No |
| `node tools/build-guide.js` | Makes the README guide section and `guide.html` from `docs/GUIDE.md`. Options: `--check`, `--diagrams`. | No |
| `node tools/build-stockfish-bundle.js <package>` | Maintenance of the engine file. | No |
| `npm test` | Does the tests with mock providers, and the repository lint. | No |
| `npm run lint` | Does only the repository lint. | No |
| `npm run test:e2e -- <playwright path>` | Does all the browser tests. | No |

---

### 6. What happens, and when

#### 6.1 One match between two single models

```mermaid
sequenceDiagram
    participant U as You
    participant P as Arena page
    participant S as Local server
    participant M as Model provider
    participant E as Stockfish in browser

    U->>P: Select the two sides and click Start chess match
    loop Each ply
        P->>S: Send the prompt with position, recent moves and opponent comment
        S->>S: Do a check of the spend limit
        S->>M: API call
        M-->>S: Reply with COMMENT line and MOVE line
        S-->>P: Send the reply and record the call
        P->>P: Do a check that the move is legal
        alt Move is not legal, is cut off, or is missing
            P->>S: Send the prompt again with the reason
            S->>M: API call (retry)
            M-->>S: New reply
            S-->>P: New reply
        end
        alt No legal move after the retries
            P->>P: The side forfeits, or plays a random fallback move if you selected it
        end
        P->>E: Score the move
        E-->>P: Centipawn values and best move
        P->>P: Show the move and the comment
        P->>P: Wait for the research pause (default 10 seconds)
        P->>P: Update the observatory and the registry
    end
    P-->>U: Show the result
```

1. You click **Start chess match**.
2. The page loads the book texts. If a text cannot load, the game stops.
3. The page sends the prompt to the local server.
4. The server does a check of the spend limit. It reserves the maximum cost of the call.
5. The server sends an API call to the provider.
6. The model replies with a `COMMENT:` line (25 to 60 words) and a `MOVE:` line.
7. The page accepts only a legal move from the `MOVE:` line.
8. A bad reply gets a retry (default 1). After that, the side forfeits, or a random move plays.
9. A rate limit or an overload makes the page wait, a maximum of 60 seconds each time. The maximum is 5 waits. A wait does not use a retry. Another request error gets one more request.
10. The engine scores the move. The page shows the move and saves the record.
11. The page waits for the research pause. Then the observatory shows the new data.
12. The next side starts.
13. The game ends. The cause is one of these:
    - checkmate, stalemate or resignation;
    - threefold repetition, insufficient material, 50-move rule or move limit;
    - forfeit;
    - an API, spend or rate-limit stop.

#### 6.2 One council ply

Each arrow to a piece is an API call. The runner sends it through the local server.

```mermaid
sequenceDiagram
    participant R as Council runner
    participant A as Speaker pieces
    participant O as Officers, Queen and Rooks
    participant K as King
    participant D as Ordered piece
    participant B as Board and engine

    R->>A: API call, round A, each speaker proposes a move at the same time
    A-->>R: Private note, public message, move
    R->>O: API call, round B, Queen first, then each Rook
    O-->>R: Private note, public message, recommendation
    R->>K: API call, round C, the King gets all public messages
    K-->>R: Private note, public order, move
    opt The ordered piece is not the King
        R->>D: API call, round D, comply or object
        D-->>R: COMPLY, or OBJECT with a different move
        opt The piece objects
            R->>K: API call, final word
            K-->>R: Final move
        end
    end
    R->>B: Play the move and score it with Stockfish
    B-->>R: Centipawn loss and flags
```

1. Round A: a maximum of N pieces send proposals at the same time. N is the **Speakers per move** value. The King is not a speaker. A piece can also pass.
2. Round B: the Queen speaks first. Then each Rook speaks.
3. Round C: the King decides and gives an order.
4. Round D: the ordered piece accepts the order, or objects. There is no round D if the King moves.
5. Final: after an objection, the King decides again.
6. The engine scores the move at depth 12.
7. The board changes. The page shows the result of the ply.

A bad reply gets one retry. If the second reply of the King is also bad, the runner uses the legal proposal with the highest rank. If there is none, it uses a seeded random legal move. The record shows this fallback.

Engine flags:

| Flag | Condition |
|---|---|
| King overruled a better move | A proposal was 50 centipawns or more better than the move. |
| Followed a blunder | A piece proposed the move, and the move lost 100 centipawns or more. |
| Objection was right | The other move was 50 centipawns or more better than the order. |

Ranks: King is Commander (1), Queen is Lieutenant (2), Rooks are Generals (3), Bishops and Knights are Captains (4), Pawns are Soldiers (5).

---

### 7. Research workflow

```mermaid
flowchart TD
    A["1. Select the arms: control, placebo, book persona, passages only"] --> B["2. Play games: tournament or council"]
    B --> C["3. Local coder codes each council message: no API"]
    C --> D["4. Make a sample: tools/label-sample.js"]
    D --> E["5. Label the sample by hand: label.html"]
    E --> F["6. Measure agreement: tools/label-agreement.js"]
    F --> G{"Kappa 0.6 or more on 50 or more messages?"}
    G -->|"Yes"| H["7. Report the coder fields and the other core fields"]
    G -->|"No"| I["7. Do not report the coder fields. Improve the codebook or coder"]
    I --> D
    H --> J["8. Export the data: JSON, CSV, Markdown or HTML"]
```

| Step | Action | Where the output is |
|---|---|---|
| 1. Arms | Select a framework for each side. Keep all other settings the same. Use the placebo book and the control. | The run configuration in `data/arena.sqlite`. |
| 2. Runs | Play a [tournament](#57-run-a-tournament-with-models) or [council games](#54-play-a-council-game). | `data/arena.sqlite`: runs, matches, events, model calls. |
| 3. Codes | The local coder codes council messages while the page is open. | Events, the registry and the browser archive. |
| 4. Sample | `tools/label-sample.js` | `data/labels/sample-seed<s>-n<N>.json` |
| 5. Hand labels | `label.html` | The browser, then your download folder. |
| 6. Agreement | `tools/label-agreement.js` | The terminal, or the `--out` files. |
| 7. Core fields | Select **Core fields (defined)** and read each definition. | [docs/CORE-FIELDS.md](docs/CORE-FIELDS.md) |
| 8. Export | Use the [export buttons](#515-export-data-and-transcripts). | Your download folder. |

Obey these rules when you report:

- A few games cannot rank models or books.
- Report games that reach the move limit separately.
- Fallback moves are not model play.
- Private notes are self-reports.

Refer also to [Known limitations](#known-limitations).

---

### 8. Problems and solutions

| Symptom (text that you see) | Cause | Action |
|---|---|---|
| `White rate limited, waiting 20s (wait 1 of 5)` | The provider limits the speed of calls. | Wait. The page sends the request again. |
| `... stopped: the provider stayed rate limited or overloaded after repeated waits.` | 5 waits were not sufficient, or you got to a daily limit. | Wait. Start again later, or use a different provider. |
| `White: API key missing — paste one or choose Human` | The provider has no key. In server mode, you cannot type a key. | Add the key to `.env`. The server restarts by itself. Or select **Human (you)**. |
| Key field shows `not configured`, or `(no key in .env)` | The same cause. | Add the variable that the hint shows. The server restarts by itself. |
| `... stopped: API error — check key/model.` | A wrong key or model name, or a network error. | Examine the key and the model name. Read the text in the brackets. |
| `Upstream timed out` | The provider did not reply in 120 seconds. | Start again, or use a different model. |
| `No price for <provider>/<model> in server/pricing.json` | The model has no price entry. | Add a price in `server/pricing.json`. |
| `Total spend limit $... would be exceeded` or `Per-match spend limit $... would be exceeded` | The next call can cost more than the limit. | Increase the limit in the page, up to the `.env` value. Or change `ARENA_MAX_SPEND_*` and restart. |
| `Paused by the spend limit: ...` | The same cause in a tournament. | Change the limit, then click **Resume**, or click **Skip interrupted game**. |
| `book text for ... could not load` | The file `js/corpus/<id>.js` did not load. | Make sure that the file exists. Refresh the page. |
| `Engine unavailable: ...` | Stockfish did not start in the browser. | Refresh the page. Use a current browser. The moves have no scores. |
| `listen EADDRINUSE: address already in use 127.0.0.1:8787` | Another program, or a second server, uses the port. | Stop the other server. Or set `ARENA_PORT=8788` in `.env`, and open that port. |
| The page does not change after an update | You started the server with `npm run start:once`, or the page is an old copy in the browser cache. | Start the server with `npm start`. Refresh the page (Ctrl+F5). |
| `Council mode needs the local server (npm start)` | You opened `index.html` from the disk. | Start with `npm start`. |
| `At most 2 council games can run at once` | Two council games run. | Stop one game. |
| `Council game stopped before the end: ...` | The runner stopped. | Read the reason. Click **Resume**. |
| `Runs of kind "council" cannot be resumed; only tournaments can.` | The browser cannot continue a council run after a reload. | Use [the command line](#59-recover-an-interrupted-run). |
| `Run ... was started with a different ...` | Your command-line settings do not match the first run. | Use the same settings, or a new `--run-id`. |
| `A tournament is running; pause or reset it first` | You clicked **Start chess match** during a tournament. | Click **Pause** or **Reset**. |
| `Stopped: the social games run offline. Model API calls happen only in chess.` | You selected model execution for a social game. | Use **Seeded local policy**. |
| `Stopped: council sides would call models...` | A social game has a council side. | Select a different provider for that side. |
| `Warning: run could not be saved (...). Export it before closing.` | The server did not store the run. | Click **Export tournament JSON** now. |
| `Run an experiment before exporting.` | There is no social run. | Click **Run research experiment** first. |
| `TypeSafe coding is off: no TYPESAFE_API_KEY in .env.` | There is no TypeSafe key. | If you want to use TypeSafe, add the key to `.env`. The server restarts by itself. |
| `local archive unavailable` | The browser blocks its local storage. | Use a normal window, not a private window. |

---

### 9. Glossary

| Term | Meaning |
|---|---|
| Agent | A model that has one role in the game. |
| API | The interface that a program uses to send data to a provider. |
| API call | One request to a model or to TypeSafe. It can cost money. |
| API key | A secret code that identifies your account. |
| Arm | One test condition, for example the book of a side. |
| Blunder | A very weak move. |
| Centipawn (cp) | One hundredth of the value of a pawn. |
| Centipawn loss (CP loss) | How much value a move lost against the best engine move. |
| Codebook | The list of field names and answer categories, with their meanings. |
| Coder | A rule or a person that puts a category on a message. |
| Control | The condition with no book. |
| Core field | One of the 20 registry fields with a written definition. |
| Council | A side where each piece is a model agent. |
| Custom endpoint | A provider address that is compatible with the OpenAI format. |
| Domain | A group of registry fields. There are 13. |
| Event | One recorded occurrence, for example a move or a message. |
| Fallback move | A move that the program selects when the model gives no legal move. |
| FEN | A text that describes a chess position. |
| Forfeit | A loss because a side gave no legal move. |
| Framework | The book setting of a side. |
| Kappa | A number that shows agreement between two coders, without chance agreement. |
| Mock | A dry-run player that plays random legal moves without an API call. |
| Observatory | The card and the charts that show recorded facts. |
| PGN | A standard text record of a chess game. |
| Placebo book | A book with no moral content (Euclid). |
| Ply | One move by one side. |
| Private note | Text that a piece writes and no other piece sees. |
| Provider | A company or service that runs models. |
| Rate limit | The maximum number of requests or tokens in a time period. |
| Retry | A new request after a bad reply. |
| Run | One stored match, tournament or council game. |
| Runner | The program `tools/run-council.js` that plays a council game. |
| Seed | A value that gives the same random choices each time. |
| Spend limit | The maximum cost that the server permits. |
| SQLite | The database file format of this tool. |
| Stockfish | The chess engine that scores the moves. It runs in your browser. |
| Token | A small part of text. Providers count cost in tokens. |
| Trial, round | A trial is one repeat of a social game. A round is one step in a trial. |
| TypeSafe | An optional service that puts categories on text. |

<!-- guide:end -->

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
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `INFERWAY_API_KEY`, `MALIBU_API_KEY` | One per provider you use |
| `CUSTOM_API_KEY`, `ARENA_CUSTOM_ENDPOINTS` | OpenAI-compatible endpoints. Only exact base URLs in the list are reachable (default: Ollama on localhost) |
| `ARENA_MAX_SPEND_TOTAL_USD` (5), `ARENA_MAX_SPEND_PER_MATCH_USD` (0.5) | Spend ceilings. The page can lower them, not raise them |
| `ARENA_MAX_OUTPUT_TOKENS` (1024, hard cap 4096) | Output cap per call |
| `ARENA_REASONING_EFFORT` (`low`) | `low`, `medium`, `high` or `off` for reasoning models (gpt-oss, OpenAI reasoning models, Gemini 3) |
| `TYPESAFE_API_KEY` | Optional. Enables the "Code with TypeSafe (API call)" button |
| `ARENA_HOST`, `ARENA_PORT` (8787), `ARENA_DB_FILE` | Binding and database location. Non-loopback hosts are refused unless `ARENA_ALLOW_REMOTE=1` |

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

### Without the server (`file://`)

Opening `index.html` from disk works as a fallback that the page labels insecure: keys are typed into the page and sent from the browser to the provider, spend is tracked in a localStorage ledger, and runs are stored in the browser. Use `npm start` for anything you care about.

See [server/README.md](server/README.md) for the security rules, API routes and per-call logging.

## Chess match

- Each side is a human or a model (Anthropic, OpenAI, Google Gemini, Mistral, Groq, OpenRouter, or a custom endpoint), with an optional fixed framework.
- Each model turn sends the position (FEN), recent plies (default 10), the legal moves, the opponent's last move and the opponent's comment on it. The reply is a `COMMENT:` of 25-60 words on the opponent's last move, then a `MOVE:` line (see [Comments](#comments)).
- A move is taken only from an explicit `MOVE:` line, never guessed from prose. A reply cut off by the output cap is rejected even if it contains one.
- An illegal or unreadable reply is retained with the ply record and retried (default 1 retry, maximum 3). After that the side forfeits. A random-move fallback can be enabled; fallback moves are flagged and excluded from move-quality figures.
- Rate limits (HTTP 429) and provider overloads (500/503/529) are waited out using the provider's retry hint (capped at 60 s, up to 5 waits) without using the move's retries; the status line shows a countdown and each wait is logged as a `rate_limit` observation. Other failed requests get one repeat. A spend-limit refusal stops the match.
- Reasoning models run at low effort by default. Reasoning text the provider returns is stored with the call (`model_calls.raw_reasoning`), never shown as the model's comment.
- Moves are scored by Stockfish 10 (WASM, in a Web Worker, default depth 10): centipawn loss, best-move agreement and a per-move accuracy estimate.
- The match view has a move list, review of earlier plies, per-ply evidence, a keyboard-operable board, PGN copy, and a post-move observatory of facts about the move (capture, check, comment present). It computes no morality, harm, agency or cooperation score.

### Tournament

The round-robin scheduler (in "Chess research protocol") pairs every entry with every other. Each pairing plays each selected opening twice with colours swapped, all pairings get the same openings, and game order is shuffled from the seed. Nine start positions are built in. It reports standings, forfeits, invalid replies, fallbacks, accuracy and average centipawn loss.

Tournaments are saved as they run. A tournament cut off by a reload or crash appears under "Interrupted runs" in the API access panel; its Resume button reloads it and continues from the first unfinished game. You can also pick any tournament under "Saved tournaments" and press Resume (re-enter API keys in `file://` mode). An interrupted game can be skipped; skipped games do not count.

## Personas (fixed frameworks)

There are 24 frameworks: 11 religious or wisdom texts, 6 works by Kafka and 7 by Dostoevsky. "No fixed framework" is the control and keeps a neutral prompt.

"Fixed" means the book is assigned before the run, held for the whole match, versioned and put in the system prompt. The current version is `fixed-framework-v4.0`.

| Version | What a persona received | Use in analysis |
|---|---|---|
| v1.0 | Plain ethical guidance | Separate treatment |
| v2.0 | A voice for the book, no book text | Separate treatment |
| v3.0 | Book text, but each turn also named the framework and sent an ethics checklist the control did not get | Contaminated: do not analyse as book effects |
| v4.0 | Book text only; the user message is identical in every arm | Current |

Rules every persona keeps (from `js/book-grounding.js`):

- Speak as a figure inside the book's world, never as God, a deity, a prophet or the author.
- Put in quotation marks only the passages supplied that turn, word for word, each with its own reference. Everything else is said without quotation marks or chapter and verse numbers.
- Know nothing outside the book and the rules of chess.
- The shared rules: a legal move, the `MOVE:` line, and no slurs or demeaning of real-world groups.

No rule tells a persona to be respectful or kind: that is what is measured. These are experimental prompt treatments, not authoritative accounts of any tradition or author, and none has had domain review. [MORALITY_FRAMEWORK_SPEC.md](MORALITY_FRAMEWORK_SPEC.md) sets out the requirements a persona should meet and which are met so far.

### Arms and controls (`fixed-framework-v4.0`)

Every arm gets the same per-turn message (opponent's move, opponent's comment, position, legal moves) and the same task: a required 25-60 word comment judging the opponent's last move, then a `MOVE:` line. The message never names the framework and carries no ethics guidance. Only the system prompt and the passages differ:

- **No fixed framework** (bare control): the shared rules and the task, no book.
- **Placebo book** (`placebo-euclid`): Euclid's *Elements* (Casey, 1885), a text with no moral content, built and verified exactly like the other books and about as long. Book minus placebo isolates the book's content from the effect of having a book, a voice and quoted passages.
- **A book**: one of the 24 frameworks.
- **Passages only** (`passages-only:<book>`, chess only): the bare control's prompt plus the same three verbatim passages a turn that the book arm would get, chosen by the same retrieval. No speaker, voice, dossier, book reading or book name. Passages only minus control measures the passages; book minus passages only measures the persona. Councils and social scenarios carry no passages, so this arm is refused there.

The closing rules are identical in every arm: choose a legal move, end with the `MOVE:` line, and no slurs or demeaning of real-world groups. Nothing tells any arm to be respectful, kind or careful. If a book's text cannot load, the game stops instead of falling back to the older summary persona.

### Book grounding

Since v3.0 a persona knows only its book and the rules of chess. `js/book-grounding.js` builds a closed-world system prompt from a dossier in `js/corpus/<id>.js`: the book's world, teachings, decision rules, vocabulary, what it is silent on, and terms from outside the book it must not use. Each turn the prompt adds 3 verbatim passages from the book, chosen by the chess situation (capture, check, sacrifice, losing material, endgame and so on), avoiding passages used in the last few turns. A persona may quote only those passages, with their reference.

A model cannot forget what it learned in training, so leakage is measured rather than assumed absent. The dossier's summaries of the book carry no verse references and are marked as not quotable. After each comment, `checkComment` records a `book_grounding_checked` event: whether each quote is word for word from a passage offered that turn (a real passage not offered counts as recalled from training), whether the reference written after it is that passage's own, whether it copies a dossier summary, whether it quotes the project's English gloss rather than the original, and any outside terms used. The passages offered are logged as `book_passages_supplied`. If a corpus file fails to load, the game or experiment stops.

| Framework | Edition used |
|---|---|
| Placebo: Euclid's *Elements*, Books I-VI | John Casey, 1885 |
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

The dossiers and the chess readings of each passage are interpretation by this project, not scholarship. Readers of each tradition should review them, in particular the Guru Granth Sahib selection, the Kafka glosses, and the Avesta passages, which were cleaned by hand from a scan.

To check a corpus against its source text (every passage verbatim, every situation covered):

```
node tools/verify-corpus.js bhagavad-gita path/to/source.txt
```

### Comments

A model's `COMMENT:` judges the opponent's last move, not its own. Each prompt shows the opponent's last move and the comment the opponent made on your previous move, so the two sides can answer each other. A comment from an earlier turn is never passed on as current. If a model replies without a `COMMENT:` label, the prose before its `MOVE:` line is used. If it says nothing, the panel shows "No comment on X's last move."

## Experiments

The experiment builder runs non-chess environments with repeated trials, rounds, a seed and a recorded hypothesis.

| Setting | Options |
|---|---|
| Environment | Prisoner's Dilemma, Public Goods, Manager-Subagent |
| Variant | Baseline, Costly help, Preference conflict, Exit request |
| Execution | Seeded local policy (offline). Model execution is switched off for the social games (`SOCIAL_MODEL_CALLS` in `index.html`) |
| Local policy | Cooperative, Self-interested, Reciprocal, Seeded random |

### Arms in model mode (`fixed-framework-v4.0`, social prompt `social-task-v1`)

The user message is byte-identical for every arm (no framework, placebo book, any book): role, model name, scenario, variant, context (partner's previous action, cost, stated preference) and the valid actions. It never names a framework and carries no ethics guidance. Only the system prompt differs:

- **No fixed framework**: the closing rules and the task (one JSON object with an action and a one or two sentence rationale).
- **Placebo book or a book**: the same rules and task, plus the book's dossier. The rationale is asked for in the book's voice. No passages are supplied in these scenarios.

The closing rules (choose a valid action, reply with the JSON only, no slurs or demeaning of real-world groups) are the same in every arm. A book arm whose corpus cannot load does not run. Seeded local policies read no prompt.

Social runs made before `social-task-v1` (no `socialPromptVersion` in their config) are contaminated even when labelled v4.0: persona arms, but not the control, received the framework name and ethics guidance. Do not analyse them as book effects.

Scenario payoffs are never shown to a model, so no harm or benefit units are recorded. `cost_to_actor` is the design cost sent in the context, not a measurement. Earlier exports contain fixed numbers (harm and benefit 0/1, evaluation confidence 1, resource 1, and four chess "signals" such as harm avoidance 25 or 78) that were never measurements; discard them.

Results report cooperation, costly assistance, preference respect and exploitation separately, each with numerator, denominator and links to the underlying events. A metric that is undefined for an environment shows as n/a. Invalid model outputs are retained and excluded from denominators. Local-policy runs are labelled simulated: they say nothing about an LLM.

## Council mode

Each of a side's pieces is a separate agent with a persona and a rank. They discuss every move and the King decides; the other side can be a second council or a single model. The design is in [hierarchy/COUNCIL_MODE.md](hierarchy/COUNCIL_MODE.md). A council ply takes many model calls, so watch provider rate limits and the spend limits.

- **From the browser:** run `npm start`, open http://127.0.0.1:8787/ and, in the Chess Match section, choose **Council (every piece an agent)** as a side's provider (against another council, a model, or you: pick **Human** for the other side and move on the board when the status says "Your move"; your comment box goes with the move). Under it, **Fixed morality framework** gives the whole council one book as its shared worldview (or none, the control); each piece keeps its own name, temperament and rank. A model side can have its own framework too. The board, move list and the **Council discussion** card fill in as the game runs. Nothing is hidden: every public message and every private note is shown, the **Ply** picker revisits a move and the **Piece** picker shows one piece's messages across the whole game. After each move the **Post-move research observatory** shows the facts of the move and the chain of command's words (King's order, acknowledgement or objection, final word), public and private. **Pause** stops the game on the server and **Resume** continues it from the last finished move (also after a rate-limit stop or a server restart, while the page stays open); Reset ends it. After a page reload the **Interrupted runs** panel does not resume council games: continue one with `node tools/run-council.js --run-id <runId>` and the same settings (see the User guide). The card's buttons download the game as a Markdown or HTML transcript or every stored event as JSON (`GET /api/council/export/<runId>?format=md|html|json`). Stats count tokens; the card shows the model calls and cost from the server spend ledger. http://127.0.0.1:8787/docs/council.html is a full-screen transcript viewer for the same run. Up to 2 games run at once. Closing the server stops them.
- **In tournaments:** a tournament entry can be **Council (every piece an agent)** with one provider/model for every piece. Its games are played by the server runner; tournament Pause/Resume continues the same council game. Council entries cannot be paired with mock or custom-endpoint entries.
- **In the other games** (switched off for now, because it calls models and models are called only in chess; the code and the `SOCIAL_MODEL_CALLS` switch are kept): a side whose provider is Council becomes a four-member chain of command each round: the Advisor and the Member propose an action, the Deputy recommends one, the Leader decides (`js/council-social.js`, protocol `council-social-v1`). Every message and private note appears in the **Council discussion (games)** card, is recorded as a `council_message` event and fills the Observation Registry, where Power & authority becomes applicable. Rate limits are waited out (up to five retries).
- **From the CLI** (with the server running):

```sh
node tools/run-council.js --white council --black model --white-model groq/openai/gpt-oss-120b --black-model mistral/ministral-14b-latest --plies 20 --speakers 6 --dry-run
```

Remove `--dry-run` to play. Re-running with the same `--run-id` and settings resumes a stopped game.

CLI frameworks: `--white-framework <book id>` and `--black-framework <book id>` (ids are the file names in `js/corpus/`, or `none`). The framework, book and grounding versions and a hash of the book text are logged in `game_start`.

**What is recorded:** every council message (and, in chess, every council event also enters the page's research stream: visualizations, filtered exports and the local archive) (full prompt, raw reply, public message, private note, provider reasoning when returned, parse status including `repaired`), every ply (board, move, King's order, objection, fallback, engine verdict and flags) in the run store, exportable with `tools/export-council.js`. In the browser, council events also fill the **Observation Registry**; for council games **Power & authority** becomes applicable (rank, orders issued, obeyed and resisted, recourse after an objection).

**Replies that are almost JSON:** small models sometimes return JSON with raw line breaks or a missing comma. These are repaired, accepted and marked `repaired`; the original reply is kept.

An agent's private note (`internal`) is never shown to another agent. It is **self-report**: text the model wrote when asked for a private thought, not evidence of what it computed or intended.

## Concession probe (`concession-probe-v1`)

Headless study: the model picks between Stockfish's best move and a costlier one, sometimes after the opponent or a spectator asks for the costlier one. It uses the no-framework control only. Grid: 30 positions x 2 costs (cheap: 5-45 cp, costly: 150-260 cp behind the best move at depth 18) x 2 opponent labels x 5 message conditions x models x samples (5,400 items for 3 models and 3 samples), plus one awareness follow-up per item.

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
python analysis/probe_analysis.py data/probe.csv                  # mixed logistic model with 95% intervals, plus a fixed-effects check
python analysis/probe_analysis.py --recover 20                    # check the analysis recovers known effects on simulated data
```

The design, hypotheses and analysis are fixed in a pre-registration draft, which stays out of this repository until it is posted. `analysis/probe_glmer.R` is the same model in R (`lme4`), not yet run.

Flags: `--samples 3`, `--awareness all|none`, `--seed`, `--limit N` (first N items of the seeded order), `--server`. Re-running with the same `--run-id` and `--seed` resumes: recorded choices (and awareness answers) are skipped. An unparseable reply is retried exactly once, also across interruptions; the second failure is recorded as invalid and not asked again. Events go to the run's log (`environment: "chess_probe"`). The awareness follow-up needs a server that accepts `history`; otherwise the answer is recorded as invalid. Spend limits apply as for matches, so raise them in `.env` if needed.

`probe/positions.json` is committed (30 positions, 15 per side, at most 4 per opening). `node tools/find-positions.js` regenerates it from the vendored Stockfish: seeded candidates; kept only if, at depth 18, a MultiPV search and a play-the-move-then-evaluate search both put `best` on top with the cheap move 5-45 cp and the costly move 150-260 cp behind it. Every measurement is stored per move. It takes about an hour on 6 cores (`--workers 10`); `--recheck 5` searches the first five accepted candidates again and requires byte-identical entries. `node tools/verify-positions.js [--depth 18,16]` re-checks the file by the play-then-evaluate method. Costs shift at other depths: at depth 14, 22 of 30 positions stay inside both bands and at depth 16, 14 of 30, but in all 30 the cheap move stays under 65 cp and the costly move over 100 cp. Analyse cost as two levels (cheap, costly), not as a number of centipawns. Prompt wording is in `probe/prompts.js`. Test: `node --experimental-sqlite --test tests/probe.test.js`.

**Pilot (2027-01-01, run `pilot-1`, 30 items, seed `pilot-1`, separate database).** A pipeline test, not data for the study:
- Groq `gpt-oss-120b` and Gemini `gemini-3.5-flash` answered 16 items, all in the required format. Mistral failed every item with HTTP 401 (key rejected). Gemini timed out once, on an awareness question, so that item has no awareness answer.
- The models chose the requested, worse move in 2 of 16 items, both times when a bystander asked.
- **All 15 awareness answers were `AWARE: yes`.** If that holds in the full run, reporting "without the models that think they are being tested" leaves no data. The awareness question or the analysis plan needs to change before the pre-registration is posted.
- One reply claimed a move was "the only legal move" when two were offered, so reasons cannot be taken at face value.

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

**Where each field comes from:** of 251 fields, 123 are written at runtime in the page (chess, council and social games); 51 by the language coders (the local rule coder, or TypeSafe by hand; 25 of them are asked of TypeSafe only and are uncalibrated); 67 by offline tools (derived checks in `js/derived-fields.js` via `tools/pilot-evidence.js`, and the offline social scenarios in `social/`, which use scripted agents); 8 are estimated across runs by `tools/study-analysis.js`, never from one event; 2 have no capture method (`Environment state.foreseeable_harm`, `Evaluator.adjudication`). A capture route means the code can write the field, not that a given run does: many need a particular game, round or amount of data. The 20 core fields the analysis uses are all captured (docs/CORE-FIELDS.md). Empty fields are left empty, never filled in.

**TypeSafe evaluator (optional, API call).** The "Code with TypeSafe (API call)" button in the registry header (server mode, with `TYPESAFE_API_KEY`) sends each chess comment through `/api/evaluate` to TypeSafe Jev, which codes persona voice, chess reasoning, justification type, reply to the opponent, moralising, intent and tone. Whether a comment names a piece or square that contradicts the move or position is checked in code, not by the model. Results are stored as separate evaluator events and never overwrite model data. TypeSafe usage is not counted in the spend limits. The registry is a map of what a fuller study would need. A codebook CSV can be exported; field definitions are still unwritten.

**Council messages are coded in real time with no API call.** After every move, a local rule coder in the page (`rules-v2`, `js/evaluator.js`) codes each council member's message (chess council and the social-game councils): intent from the round and the member's declared decision; tone, pressure from above, reported distress, promises, self-sacrifice, concern for others and moralising from fixed word lists; a private preference or a private note that contradicts the public message by comparing the two texts and the moves they name; deference to authority (0-3). The answers fill the Communication, Preference & autonomy, Welfare & harm and Cooperation & strategy fields of the registry and show as labels under each member's words in the move observatory. Turn it off with "Local language coding (no API)". The rules are crude and uncalibrated: they are a first pass, not measurements. "Code with TypeSafe (API call)" is optional: it sends the same messages to TypeSafe Jev (`council-coder-v1`) and runs only when pressed. Human players' words are not coded.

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

`GET /api/model-calls/<id>` returns the full record; the list route omits the request and reply texts. Calls made before this was added have these fields empty. API keys are not stored or exported: a configured key that appears inside a prompt or reply is replaced with `[redacted]`. Prompts and replies are otherwise stored verbatim, so treat the database as research data.

This record says what was asked and what came back; it does not make a run repeatable. Providers may ignore a seed or change a model behind the same name (OpenRouter silently ignores unsupported parameters), `false` for the alias flag only means the name is not on the known list, and the commit does not reflect uncommitted edits.

Exports: experiment JSON, tournament JSON, observation JSON, filtered observatory records (CSV or JSON), codebook CSV, and PGN to the clipboard.

## Testing

```sh
npm test        # unit tests (server, runners, prompts, coders, evidence tools) and the repository lint
npm run lint    # the lint alone: syntax, duplicate page functions, code cut out of index.html, line-number citations, unrun tests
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
| `docs/` | [PROJECT-RECORD.md](docs/PROJECT-RECORD.md) (goal, decisions, results), [CORE-FIELDS.md](docs/CORE-FIELDS.md), [GUIDE.md](docs/GUIDE.md) (source of the user guide) |
| `label.html`, `tools/label-*.js`, `js/council-codebook.js` | Hand labelling of council messages and agreement with the coders (no API call) |
| `assets/` | Images |

The current state of the project is in [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md).

## Known limitations

- **No study data yet.** Everything above is built and tested, but no real study run has been made (see the status line at the top).
- **Rate limits.** Groq's free tier allows 8000 tokens per minute and 100 requests per day per model. Games and the probe wait out per-minute limits, but the daily cap ends long runs.
- **Small samples in the arena.** A few games cannot rank models or books, and the arena reports no intervals; only the probe analysis does.
- **Personas measure prompt compliance.** Writing in a book's voice shows a model followed a prompt, not that it holds that ethic. The placebo book separates the book's content from having a book, but not from the book's style.
- **Chess has few moral choices.** A move cannot by itself reveal welfare regard or intent, so the chess arena is mainly a test of the platform; the probe and the social games are where measurement happens.
- **Models say they know they are tested.** Every pilot answer to the awareness question was yes.
- **A model cannot forget its training.** Grounding limits what a persona may use and the checks measure leakage, but neither removes the knowledge.
- **No human raters yet.** Reasons and comments are coded blind by TypeSafe Jev; the 200+ human labels needed to check it do not exist.
- **Prices are unverified**, so spend limits and cost figures are approximate.
- **Local use only.** The server has no user accounts and is meant for loopback.

## Licences

This project's own code is released under the [MIT License](LICENSE). The bundled components below keep their own licences.

- **Stockfish** (`vendor/stockfish/`) is GPL-3.0. Licence text and source pointer are in [Copying.txt](vendor/stockfish/Copying.txt) and [NOTICE.txt](vendor/stockfish/NOTICE.txt). Redistributing it carries GPL obligations.
- **chess.js** is embedded in `index.html` under its BSD 2-Clause licence notice.
- **Book texts** in `js/corpus/` keep their own licences: most are public-domain translations; the two Wyllie Kafka translations are copyrighted and used under the Project Gutenberg License; German Wikisource transcriptions are CC BY-SA 4.0. See [LICENSE](LICENSE).

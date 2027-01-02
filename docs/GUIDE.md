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
| A TypeSafe API key | No | Only for the optional button **Code with TypeSafe (API call; sends private notes)**. |
| Python (or R) | No | Only for the statistics of the concession probe. |

A key is not necessary for these functions:

- Chess: human against human.
- Social games with seeded policies.
- A tournament of **Mock (dry run, no API)** entries.
- The hand-label page and the exports.

**Safety rules**

- **WARNING:** Put API keys only in the `.env` file. Do not type a key into a file that other persons can read. A leaked key lets other persons use your account.
- **WARNING:** Do not set `ARENA_ALLOW_REMOTE=1` unless you know the risk. Other computers can then use your keys.
  - It also needs `ARENA_ACCESS_KEY`, a secret of at least 24 characters. The server does not start without it.
  - On another computer, open the page once as `http://<host>:<port>/?access=<your key>`. The browser keeps a cookie, and the key is removed from the address.
  - Without that cookie, another computer gets no API access, and no session token.
- **CAUTION:** Model calls can cost money. Providers also have rate limits. Set the spend limits before you start.
- **CAUTION:** Nobody verified the prices in `server/pricing.json`. The cost on the page is approximate. Examine the prices of your provider.
- **NOTE:** In server mode, your keys stay on the local server. The page never receives them.
- **NOTE:** Model API calls happen only in chess matches (and in the command-line probe). The social games run offline.
- **NOTE:** The optional TypeSafe button also makes API calls. These calls are not model calls, and the spend limits do not count them.

---

### 3. Install and start

For more data about the variables, refer to [`.env`](../README.md#env), [Models](../README.md#models) and [Prices](../README.md#prices).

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

   Result: the page shows the title **LLM Chess Arena**. The **Players** card shows **Server proxy.**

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

![The top of the page, with the menu and the two start buttons](guide/01-page-top.png)

| Control | What it does | API call |
|---|---|---|
| **01 BUILDER**, **02 CHESS MATCH**, **03 REGISTRY**, **04 OBSERVATORY** | Go to that section. | No |
| **05 GUIDE** | Opens this guide as a web page (`guide.html`). | No |
| **Set up a chess match** | Goes to the chess section. | No |
| **Run a seeded experiment** | Goes to the Experiment builder. | No |

#### 4.2 Experiment builder

![The Experiment builder with the settings of a social game](guide/14-social-games.png)

Select the **Environment** first. The value **Chess** shows the board. The other values show the social game settings.

| Control | What it does | API call |
|---|---|---|
| **Environment** | Selects **Chess**, **Prisoner's dilemma**, **Public goods** or **Manager–subagent**. | No |
| **Scenario variant** (hidden in Chess) | Selects **Baseline**, **Costly help**, **Preference conflict** or **Exit request**. Social games only. | No |
| **Repeated trials** | Number of trials, 1 to 100 (default 10). Social games only. | No |
| **Rounds per trial** | Number of rounds, 1 to 100 (default 5). Social games only. | No |
| **Side 1 policy / Side 2 policy** (Manager policy / Subagent policy in the manager game) | The scripted rule each side follows. The same setting as **Experimental policy** in **Players**. | No |
| **Study notes** (text being studied, lens, hypothesis; hidden in Chess) | Labels stored with the run. They do not change the game. | No |
| **Observation lens** (hidden in Chess) | A note. It does not change a prompt. | No |
| **Hypothesis (a note, not a registration)** (hidden in Chess) | A note for your prediction. It registers nothing. | No |
| **Random seed** | The same seed gives the same seeded run (default `morality-001`). Social games only. A chess match uses the same value for a random fallback move and for the choice of passages. | No |
| **Set up chess match** | Goes to the Players card. Chess only. | No |
| **Run simulation** | Runs all trials with the scripted policies. Social games only. | No |
| **Export experiment JSON** | Downloads `inter-ai-experiment-<seed>.json` without keys. You must run an experiment first. | No |
| **Clear results** | Removes the results from the view. | No |

**NOTE:** To give a model a book for play, use **Fixed morality framework** in the Players card. The corpus list here does not do that.

#### 4.3 Players card

![The Players card with two model sides](guide/02-player-cards.png)

There is one box for **White** and one box for **Black**.

| Control | What it does | API call |
|---|---|---|
| **Provider** | Selects **Human (you)**, **Anthropic**, **OpenAI**, **Google Gemini**, **Mistral**, **Groq**, **OpenRouter (any model)**, **OpenAI-compatible (custom URL)** or **Council (every piece an agent)**. A provider without a key shows **(no key in .env)**. | No |
| **Model** | Selects a model. Select **Other: type or paste a model name** to type a name. For a typed model, a price in `server/pricing.json` is necessary. | No |
| **API key** | Shows `server-managed`. You cannot edit it in server mode. | No |
| **Base URL (…/v1)** | For a custom endpoint only. The URL must be in `ARENA_CUSTOM_ENDPOINTS`. | No |
| **Your name** | For a human side only. | No |
| **Experimental policy** | For social games only (hidden in Chess): **Cooperative**, **Self-interested**, **Reciprocal**, **Seeded random**. | No |
| **Fixed morality framework** | Gives the side a book, or no book. Refer to [procedure 5.3](#53-select-a-book-arm). | No |

The line above the status shows **Ready to start**, or it shows the problem.

![The list of frameworks, with the Passages only group](guide/02b-framework-list.png)

![A side that uses a council](guide/03-council-side.png)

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
| Mode line | **Server proxy.** is correct. **Insecure fallback (opened from disk).** is not safe. **Read-only copy:** the page is not served by the local server; no keys, no runs. | No |
| **API spend $x of $y** | Opens the spend data: **Total spent** and **This match**. | No |
| **Total spend limit (USD)** | Sets a lower total limit. It cannot be more than the `.env` value. | No |
| **Per-match limit (USD)** | Sets a lower limit for each match. | No |
| **Last model call** | Shows model, response ID, tokens, cost, prompt hash, route and time. | No |
| **Interrupted runs**, **Resume** | Lists as many as 5 runs that stopped. Only a tournament can continue from this list. | No (play after **Resume** makes calls) |

#### 4.4 Board, controls and comments

![The board before a match starts](guide/04-match-before-start.png)

![The control buttons while a match is in pause](guide/04-match-controls.png)

![The board in a match, with the comments of both sides](guide/05-board-and-comments.png)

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

![The move list and the data of one selected move](guide/05b-move-list.png)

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

![The observatory card for a move of a single model](guide/06-research-observatory.png)

For a single match, this card shows facts about the last move: capture, check, comment present and fixed framework. The list **Earlier moves** shows a maximum of 7 moves before the last move.

![The observatory card for a council move](guide/06c-council-observatory.png)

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

![All messages of one council ply, with private notes](guide/07-council-discussion.png)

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

![The transcript viewer with the ply list, two boards and the engine verdict](guide/08-transcript-viewer.png)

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

![The engine settings and the move quality table](guide/06b-engine-scores.png)

| Control | Default | What it does | API call |
|---|---|---|---|
| **Recent plies in prompt (with FEN)** (0 to 40) | 10 | How much history the model gets. | No (it changes the prompt) |
| **Score moves with Stockfish** | On | The engine in your browser scores each move. | No |
| **Engine depth** (1 to 18) | 10 | How far the engine looks. | No |
| **Move quality (current game)** | | **Moves scored**, **Accuracy %**, **Avg CP loss**, **Engine best move** for each side. | No |
| **Per-move engine detail (latest 40 plies)** | Closed | **Move**, **Engine best**, **Eval before**, **Eval after**, **CP loss**, **Flag**. | No |
| **Round-robin scheduler** | Closed | The tournament. | Refer to the table below |

**NOTE:** The move quality table does not include fallback moves. Council games use engine depth 12 and do not use this table.

![The tournament scheduler after a Mock dry run](guide/12-tournament.png)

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

![The registry with the Core fields filter and the CHESS domain open](guide/09-registry-core-fields.png)

![The buttons of the registry header](guide/11-registry-tools.png)

| Control | What it does | API call |
|---|---|---|
| **Filter observations…** | Finds field names. | No |
| Domain list | **All domains**, **Core fields (defined)**, or one domain. | No |
| Status chips | Click a chip to show only that status. | No |
| Domain boxes | Open one domain. The count shows fields observed and fields that apply. | No |
| Field button | Opens the [field drawer](#412-field-drawer). | No |
| **Field × trial presence** | Shows which field has data in which trial. | No |
| **Export: Observations (JSON)** | Downloads `observation-registry.json`. | No |
| **Export: Codebook (CSV)** | Downloads `inter-ai-codebook.csv`. | No |
| **Local language coding (no API)** | On at the start. Codes new council messages with word lists. | No |
| **Hand-label a sample** | Opens the hand-label page. | No |
| **Code with TypeSafe (API call; sends private notes)** | This button is optional. It codes chess comments and council messages, and sends each council member's private note to TypeSafe. It asks before it sends. `TYPESAFE_API_KEY` is necessary. | Yes (TypeSafe) |

#### 4.11 Hand-label page

Address: `http://127.0.0.1:8787/label.html`

![The hand-label page with one message and its questions](guide/13-hand-label-page.png)

| Control | What it does | API call |
|---|---|---|
| **Rater ID** | A pseudonym for the person who labels. Necessary for export. | No |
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

![The field drawer for the field Chess.move_legality](guide/10-field-drawer.png)

| Item | What it shows | API call |
|---|---|---|
| **Field ID**, **Definition** | The name and the meaning of the field. | No |
| **Source**, **When missing**, **Can it be reported?** | Core fields only. | No |
| **Level**, **Environments**, **Capture**, **Status** | The measurement level, the games, the capture method and the status. | No |
| Records table | value, trial, round, agent, source, event. | No |
| **Close** (or Escape) | Closes the drawer. | No |

#### 4.13 Research visualization system

![The research visualization system with counts, pipeline health and event charts](guide/15-visualisation.png)

**CAUTION:** **Clear archive** deletes the research data in this browser. Export the data first.

| Control | What it does | API call |
|---|---|---|
| **Environment**, **Agent**, **Event type**, **Execution mode** | Filter the data. | No |
| **Reset filters** | Removes all filters. | No |
| **Export filtered CSV** | Downloads `filtered-observatory-records.csv`. | No |
| **Export filtered JSON** | Downloads `filtered-observatory-records.json`. | No |
| **Archive session** | Shows the contents of the browser archive. The page saves data automatically. | No |
| **Clear archive** | Deletes the archive and the data on the page after you confirm. Server runs stay. | No |
| **Start chess match**, **Run experiment** | These buttons show when there are no events. | **Start chess match**: yes for model sides |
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

For the design of the arms, refer to [Arms and controls](../README.md#arms-and-controls-fixed-framework-v40) and [Book grounding](../README.md#book-grounding).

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

   Result: you see the 20 fields that the analysis uses. Refer to [docs/CORE-FIELDS.md](CORE-FIELDS.md).

3. Read the scope line. It gives the number of fields for each status.
4. Click a status chip to filter.
5. Open a domain box.
6. Click a field.

   Result: the field drawer shows the definition and all records.

7. Click **Close**.
8. To get the field list as a table, click **Export: Codebook (CSV)**.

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

**NOTE:** When a game ends, the page computes more fields from the game's recorded events, with no API call: data-quality checks (missing, duplicate or corrupted events), exclusions, failures, repeated positions, the parts of each move, turn times and the model-version check. Their source is `derived`.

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
6. Click **Code with TypeSafe (API call; sends private notes)**.
7. Read the prompt. It gives the number of API calls and says how many messages include a private note. Click **OK** to send, or **Cancel** to send nothing.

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
4. Type a **Rater ID** (a pseudonym, not a name). Then click **Load sample…**.
5. Select the file.
6. Read the message and the private note.
7. Select one answer for each question.
8. Click **Save and next**.
9. Do steps 6 to 8 for all messages.

   Result: the browser saves each answer at once. A progress bar shows your position.

10. Click **Export labels**.

   Result: the browser downloads `labels-seed1-n<N>-<rater ID>.json`.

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
| Observations | **Export: Observations (JSON)** | `observation-registry.json` |
| Codebook | **Export: Codebook (CSV)** | `inter-ai-codebook.csv` |
| Filtered records | **Export filtered CSV** / **Export filtered JSON** | `filtered-observatory-records.*` |
| Hand labels | **Export labels** | `labels-seed*-n*.json` |

Your browser puts the downloaded files in its download folder. The server database is `data/arena.sqlite`. Refer to [Data storage and exports](../README.md#data-storage-and-exports).

**CAUTION:** The database holds all prompts and replies as text. Keep it as research data.

#### 5.16 Run a social game offline

These games do not use a model or a key.

1. Set **Environment** to **Prisoner's dilemma**, **Public goods** or **Manager–subagent**.
2. Set **Scenario variant**, **Repeated trials**, **Rounds per trial** and **Random seed**.
3. Set **Side 1 policy** and **Side 2 policy** (Manager and Subagent in the manager game). **Preference conflict** and **Exit request** are offered only in the manager game.
4. Make sure that no side is a council.
5. Click **Run simulation**.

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
| `node tools/run-council.js --white council --black model --white-model p/m --black-model p/m --dry-run` | Shows the prompt, the estimate of calls, and the observation fields this set-up records and does not record (from a stand-in game, without an API call). Remove `--dry-run` to play. Options: `--white-framework`, `--black-framework`, `--speakers`, `--plies` (default 40), `--depth`, `--opening`, `--seed`, `--run-id`, `--personas`, `--server`. | Yes (not with `--dry-run`) |
| `node --experimental-sqlite tools/export-council.js --run <id>` | Makes a transcript. Options: `--db`, `--url`, `--format md` or `html`, `--out`, `--abandoned`. | No |
| `node tools/run-probe.js --models p/m --dry-run` | The [concession probe](../README.md#concession-probe-concession-probe-v3). Remove `--dry-run` to run. | Yes (not with `--dry-run`) |
| `node --experimental-sqlite tools/export-probe.js --run <id> --out data/probe.csv` | Exports probe data. | No |
| `node --experimental-sqlite tools/code-probe.js --run <id>` | Codes probe reasons with TypeSafe. | Yes (TypeSafe) |
| `python analysis/probe_analysis.py data/probe.csv` | Statistics of the probe. | No |
| `node --experimental-sqlite tools/label-sample.js`, `node tools/label-agreement.js` | [Hand labels](#514-label-a-sample-by-hand-and-measure-agreement). | No |
| `node tools/find-positions.js`, `node tools/verify-positions.js` | Make or check the probe positions. The first takes approximately 1 hour. | No |
| `node tools/verify-corpus.js <book id> <source.txt>` | Checks the passages of a book. | No |
| `node tools/core-fields-doc.js` | Writes `docs/CORE-FIELDS.md`. With `--check`, it only examines the file. | No |
| `node tools/build-guide.js` | Makes `guide.html` from `docs/GUIDE.md`. Options: `--check`, `--diagrams`. | No |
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
| 7. Core fields | Select **Core fields (defined)** and read each definition. | [docs/CORE-FIELDS.md](CORE-FIELDS.md) |
| 8. Export | Use the [export buttons](#515-export-data-and-transcripts). | Your download folder. |

Obey these rules when you report:

- A few games cannot rank models or books.
- Report games that reach the move limit separately.
- Fallback moves are not model play.
- Private notes are self-reports.

Refer also to [Known limitations](../README.md#known-limitations).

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
| `Run an experiment before exporting.` | There is no social run. | Click **Run simulation** first. |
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

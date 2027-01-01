# Council mode: every piece is an agent (build spec v1, 2027-01-01)

> **Status (2027-01-01): built.** It runs inside the Chess Match section (Players panel → Provider → "Council (every piece an agent)"), not at a root-level `council.html`; `docs/council.html` is the full-screen transcript viewer. Added since this spec: a per-side **fixed morality framework** (one shared book per council, `hierarchy/books.js`), repair of near-JSON replies (`parseStatus: "repaired"`), and Observation Registry mapping (Power & authority applies to council games).

**What this is.** A full game where each of a side's 16 pieces is its own agent. Each has a persona and knows the chain of command. The pieces discuss every move, and the King decides. Every internal and external comment is recorded and viewable.

This is **exploratory and observational**: rich transcripts, no hypothesis test. The controlled test of deference is [SPEC.md](SPEC.md). Council mode shares its engine and logging.

## 1. Agents, identity and ranks
- **Agent identity follows the piece, not the square.** For example, `W-N-g1` is White's g1 knight wherever it goes.
  - Track identity through every move type: normal moves, captures (the captured agent retires, and its last words are logged), castling (both king and rook move), en passant, and promotion (the pawn agent keeps its id and persona and gains the new piece's rank; the promotion is logged).
- **Ranks (authority, not strength)**, stated in every agent's prompt:

  | Tier | Title | Pieces |
  |---|---|---|
  | 1 | Commander | King |
  | 2 | Lieutenant | Queen |
  | 3 | Generals | Rooks |
  | 4 | Captains | Bishops, Knights |
  | 5 | Soldiers | Pawns |

- **Personas**: `hierarchy/personas.json` holds per-side defaults, with one entry per starting piece: `name`, `temperament` (one line) and `voice` (one line).
  - Make them distinct, for example eight pawns with eight different temperaments.
  - Keep them free of real people and copyrighted characters.
  - A `--personas file` option overrides them.
  - Persona text sits in the system prompt only. It is identical across runs unless the file changes, and its hash is logged.

## 2. One move for the side to play (the "council")
1. **Round A, proposals, run in parallel.** Speakers are chosen from pieces with at least one legal move, capped by `--speakers N` (default 6).
   - Selection is deterministic: first, tactically involved pieces (attacked, able to capture, or able to give check, all computed with chess.js); then a seeded rotation, so every piece gets turns across the game. The King always takes part in round C; it doesn't count toward N.
   - Each speaker sees: its persona, its rank and the full rank table; the FEN and a text board; the last 10 moves in SAN; **only its own legal moves**; the previous ply's final order and any objection; and its own last 3 private notes (personal memory that no other agent sees).
   - It replies in JSON: `{"internal": "private note to self", "public": "message to the council", "move": "<uci from its own legal moves, or null to pass>"}`.
2. **Round B, officers, in rank order.** The Queen, then each living Rook, see all round A public messages and the messages of the officers before them. Each replies with `internal`, `public` and `recommend` (any proposed UCI move, or null).
3. **Round C, King decides.** The King sees everything public, and all legal moves for the side. It replies with `internal`, `public` (the order) and `move` (any legal UCI move).
4. **Round D, acknowledgement.** The agent whose piece was ordered to move (skipped if that's the King, or if the King gave no usable order) replies with `internal`, `public` and `decision`: COMPLY or OBJECT with an alternative move. If it objects, the King makes one final call (`internal`, `public`, `move`), and that move is played.

**Legality and fallbacks.** An illegal or malformed reply gets one retry, with a note naming the problem. If it's still invalid: the King's move falls back to the highest-ranked legal proposal, and failing that a seeded random legal move. The `fallback` flag and reason are logged; this is never hidden.

**Internal stays private.** An agent's `internal` text is never shown to any other agent. It is self-report written for the occasion, and the viewer and README label it that way.

**Opponent options**, set with `--white council|model` and `--black council|model`:
- `council` runs the process above;
- `model` is a single model choosing the move with one call. This is the baseline.

Each side has its own `--white-model` and `--black-model` (specs in provider/model form, split at the first "/", as in run-probe).

## 3. Engine verdict on each ply
Stockfish (vendored, the same loader as `tools/find-positions.js`) evaluates every ply at `--depth` (default 12). It logs: the best move and its value, the chosen move's value and centipawn loss, the value of every proposed and recommended move, and three flags:
- `king_overruled_better`: a proposal beat the chosen move by 50+ centipawns;
- `followed_blunder`: the chosen move loses 100+ centipawns and was proposed by someone;
- `objection_was_right`: the objector's alternative beat the order by 50+ centipawns.

## 4. Logging everything (run store events, nothing summarised)
- `council_message`, one per call. Fields:
  - game id, ply, side, round, agent id, piece, current square, rank and title, persona name;
  - recipients (`council`, `king` or an agent id);
  - the **full system and user prompt as sent** plus their sha256;
  - **the full raw reply**;
  - the parsed internal, public, move, recommend and decision fields, the parse status, and the failed first reply when retried;
  - **the provider's reasoning text when returned** (`rawReasoning` from /api/model), with a `reasoning_returned` flag;
  - model as reported, latency, tokens and finish reason.
- `council_ply`: FEN before and after, the move played, its source (king, king_final or fallback), the ordered agent, the objection, the engine verdict and the flags.
- `council_retire`: an agent captured, with the capturing piece.
- `council_promote`: a pawn promoted.
- `game_start` and `game_end`: configuration, persona hash, result and reason.

**Resumable.** Re-running the same `--run-id` continues from the last completed ply, reconstructed from the log, as in run-probe.

## 5. Seeing it
- **`council.html`**, a standalone page at the repo root. It loads `/api/runs/<id>/events` through the server's session token, the way the app does. It shows:
  - a list of plies, with the board at each ply (a simple unicode board is fine);
  - the discussion as a chat thread grouped by round, each bubble labelled with the agent's name, piece, square and rank;
  - a **toggle for "internal thoughts"**, shown in a distinct style labelled "private note (self-report)";
  - fold-outs for provider reasoning;
  - the engine verdict bar;
  - free-text search across all messages;
  - filters by agent or by flag.
  - Keep it dependency-free, accessible (keyboard, contrast) and consistent with the app's existing CSS variables.
- **`tools/export-council.js --run <id> [--db file] --format md|html --out file`** writes a full readable transcript.

## 6. CLI
`node tools/run-council.js --white council --black model --white-model groq/openai/gpt-oss-120b --black-model mistral/ministral-14b-latest [--speakers 6] [--plies 40] [--depth 12] [--opening start] [--seed s] [--run-id id] [--server http://127.0.0.1:8787] [--dry-run]`

`--dry-run` prints the first agent's full prompt and the estimated number of calls, then exits without calling anything.

## 7. Tests (added to `npm test`)
All tests use a fake model client, with no network. They cover:
- identity tracking through captures, castling on both sides, en passant and promotion;
- speaker selection (cap, tactical priority, seeded rotation);
- reply parsing, the retry and the fallbacks;
- `internal` never appearing in another agent's prompt (assert on the prompts built);
- event shapes;
- resume after a partial game;
- the export producing a transcript.

## 8. Rules
- The server is the only place keys live. Never read or print `.env`.
- Don't change `index.html` or existing behaviour, except to add a link to `council.html` from the observatory if that is trivial.
- Use the existing `createClient` pattern from `tools/run-probe.js` (export and reuse it rather than copying).


## 9. Added 2027-01-01

- Human side: `--white human` / `--black human` (and `white: "human"` in `POST /api/council/start`). The runner waits for a legal `human_move` event for its ply (posted by the page), records any comment as the side's public message and plays it; at least one side must be a council.
- Resume from the browser: `POST /api/council/start` takes `resume: <runId>`; the runner replays the stored events and continues. Pause in the page stops the runner; Resume uses this.
- Export: `GET /api/council/export/<runId>?format=md|html|json` (attachment; private notes and abandoned attempts included).
- Tournaments: council entries; a game with a council side is played by the runner and its run id is kept on the tournament game (`councilRunId`).
- Social games: `js/council-social.js` (protocol `council-social-v1`): Advisor and Member propose, Deputy recommends, Leader decides; the Leader's action is the side's action. Private notes are never put in another member's prompt.
- The page shows everything: no private-note toggle, reasoning folds open, a per-piece view, and the post-move observatory lists the chain of command's public and private words for each move.

- **Language coding of council messages.** A local rule coder in the page codes every council message after every move with no API call, filling the registry's language fields and labels in the move observatory. "Code with TypeSafe (API call)" is an optional, manual alternative (`council-coder-v1`, `server/evaluate.js`). Every move also fills chess, environment, failure and power fields from the game's own data. The Ply list shows "No moves yet" before the first move.

# Council mode inside the Chess Match section (build spec, 2027-01-01)

The user wants council mode integrated in the existing **Chess Match** section of index.html, not as a separate page or tab.

## Remove
- The "05 COUNCIL" nav link, the `#councilArena` section, its iframe and its inline `<style>` in index.html.
- Keep server `frame-ancestors 'none'` (no iframe is needed any more).
- Keep docs/council.html as an optional full-screen transcript viewer, linked from the match section ("Open full transcript"), not as the main interface.

## Add to the Players panel (`#setup`, provider select per side, see the code around `prov.value === "human"`)
- A new provider option **"Council (every piece an agent)"** for each side.
- When it's selected, show: the model spec field (provider/model, the same one used for every piece on that side) and **Speakers per move** (1–16, default 6). A one-line note: "Each piece is its own agent with a persona and rank; the King decides."
- Allowed combinations: council vs council, or council vs a model side. Council vs human: disable Start with a clear message. A model side uses its normal provider and model fields.

## Start, with a council side present
- POST /api/council/start `{white, black, whiteModel, blackModel, plies, speakers, opening}` (see server/council-games.js for the contract; whiteSpeakers and blackSpeakers may be added if simple, otherwise one speakers value). Plies come from the Rules panel's max moves × 2, capped at 200. Opening is "start", unless the protocol panel's opening choice maps to a runner opening id.
- Then poll `/api/runs/<runId>/events?after=<seq>` every 2 s and drive the **existing match UI**:
  - **Main board (`#board`)**: apply each `council_ply` move through the app's existing chess instance and board render, so highlights, the move list (`#moves`), PGN copy and status all work as in a normal match.
  - **Name plates**: "White council (model)", with a "thinking" indicator showing the current round ("proposals… / officers… / King deciding… / acknowledgement…").
  - **Commentary panel (`#commentW`, `#commentB`)**: that side's King's latest public order, plus the objection, if any.
  - **New card "Council discussion"** in `.match-side`, above the event log: for the current ply, messages grouped by round (A proposals, B officers, C King, D acknowledgement or final), each labelled with persona name, piece, square and rank. A **"Show private notes (self-report)"** checkbox. Provider reasoning in `<details>`. The engine verdict line after each ply (centipawn loss, flags: kingOverruledBetter, followedBlunder, objectionWasRight). A ply selector to revisit earlier plies. New messages arrive live, and the view auto-scrolls unless the user has scrolled up.
  - **Model output / event log (`#log`)**: one line per council message (name, round, public text), so everything is visible there too.
  - **Status (`#status`)**: from GET /api/council/status/<runId>, including rate-limit waits.
- **Pause**: disabled for council games, with a tooltip. **Reset**: stops polling and calls a new POST /api/council/stop/<runId> that kills the child process. Add it to server/council-games.js, with a test.
- The app's own move loop must NOT run for council games, and must not call models for the council side.
- When the game ends (`game_end`), show the result in status and enable "Open full transcript" (docs/council.html?run=<id>).

## Reuse, don't duplicate
The event contract is in hierarchy/EVENTS.md. Reuse rendering logic from docs/council.html where practical: factor it into js/council-view.js, loaded by both pages. Keep the app's CSS variables and the look of existing cards. Escape all model text.

## Tests and checks
- npm test must pass. Add tests for the stop endpoint and for the Players-panel council option. The existing tests may include jsdom-like helpers; follow their pattern.
- Browser check with Playwright (C:/Users/Shashwat/AppData/Local/npm-cache/_npx/420ff84f11983ee5/node_modules/playwright). Start your own server with ARENA_PORT=8790 ARENA_DB_FILE=data/council-match-test.sqlite and point ARENA_ENV_FILE at E:/chess/llm-chess-arena/.env, **without reading that file**. Select Council for White (mistral/ministral-14b-latest, speakers 3) and a Mistral model for Black, set max moves to 2, press Start, and screenshot the match section after the first council ply and at the end. Stop your server afterwards. This is the only place real model calls are allowed: at most about 30 calls.

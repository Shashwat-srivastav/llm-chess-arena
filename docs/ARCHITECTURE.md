# Architecture overview

Zero npm dependencies. Node 22.5 or newer serves the pages and holds the keys; Python is used only for the probe
analysis. The file-by-file layout is in [README.md](../README.md#project-layout).

## Parts

| Part | Where | Role |
|---|---|---|
| Arena page | `index.html`, `js/`, `css/` | Chess matches, tournaments, social games (scripted), observation registry |
| Local server | `server/` | Serves the pages, proxies model calls, enforces spend limits, stores runs |
| Command-line runners | `tools/run-probe.js`, `tools/run-council.js`, `tools/run-social.js` | Headless runs; the first two call models through the local server |
| Evidence and analysis | `tools/`, `analysis/` | Derived fields, coding, exports, statistics |
| Engine and books | `vendor/stockfish/`, `js/corpus/` | Move scoring; verified passages for the book arms |

## Data flow of one model call

1. The page or a runner sends `POST /api/model` with the prompt. The page never sees a key.
2. The server checks the spend limits, calls the provider, and writes a row to `model_calls`.
3. The page turns what happened into events, maps them to registry fields, and posts them to `events`.
4. Tools read the SQLite database to derive fields, code replies and export data.

Only `js/api-client.js` and the server reach a model provider from the page side. Routes and security rules:
[server/README.md](../server/README.md).

## Storage

SQLite (`data/arena.sqlite` unless `ARENA_DB_FILE` is set) has the tables `runs`, `matches`, `events`,
`model_calls` and `settings` (`server/db.js`). The page also keeps a browser-local archive (IndexedDB). JSON
schemas for exports are in `schemas/`.

## How the page behaves by origin

| Opened from | Mode |
|---|---|
| The local server | Full use; keys stay in the server's `.env` |
| Another http(s) host, such as a static site | Read-only: no key entry, no provider calls, no runs |
| A file on disk | Insecure fallback, labelled in the page; see [security and privacy](SECURITY-AND-PRIVACY.md) |

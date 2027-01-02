# Execution and reproducibility

A recorded run can be inspected and re-analysed exactly. It cannot be replayed from the provider: models, aliases
and sampling can differ, and some providers ignore seeds. Everything in [the dry run](#dry-run-with-mocks) below
works with no key and no call to a provider.

## Environment

- Node 22.5 or newer (developed on 22.12). No npm packages. `node:sqlite` needs `--experimental-sqlite`, as in the
  commands below.
- Python (recorded on 3.12.6), for the probe analysis only:

```sh
python -m pip install -r analysis/requirements.txt
```

- Stockfish 10 (WASM) is vendored. Books are in `js/corpus/`, each with its edition.
- Check out the commit you are reproducing (`git checkout <commit>`). Records carry it, marked `-dirty` for
  uncommitted edits to tracked files.

```sh
npm test        # unit tests and lint; mocks only
```

## Server, keys and database

`npm start` (or `npm run start:once`) serves http://127.0.0.1:8787/. Keys are read by the server from `.env` (copy
`.env.example`), or from another file named by `ARENA_ENV_FILE`; they are never needed for tests, scripted games or
the dry run. The database is `data/arena.sqlite`; `ARENA_DB_FILE` and `ARENA_PORT` change the file and the port, and
the runners take `--server <url>`. Spend limits: [README.md](../README.md#env).

## Dry run with mocks

Three terminals, from the repository root. The mock provider answers with fixed replies and marks them, so the server
records them as a mock upstream. Nothing here is data about a model.

Terminal 1:

```sh
MOCK_PORT=8798 node tests/mock-provider.js
```

Terminal 2 (bash; the key is a placeholder):

```sh
ARENA_PORT=8799 ARENA_DB_FILE=data/mock.sqlite ARENA_ENV_FILE=none GROQ_API_KEY=mock \
  ARENA_GROQ_BASE_URL=http://127.0.0.1:8798/groq/v1 node --experimental-sqlite server/server.js
```

In PowerShell, set the same names first (`$env:MOCK_PORT = '8798'`, `$env:ARENA_PORT = '8799'` and so on) and then run
the `node` command alone.

Terminal 3, the concession probe (20 items):

```sh
node tools/run-probe.js --models groq/openai/gpt-oss-120b --run-id mock-1 --seed mock --limit 20 --server http://127.0.0.1:8799 --dry-run
node tools/run-probe.js --models groq/openai/gpt-oss-120b --run-id mock-1 --seed mock --limit 20 --server http://127.0.0.1:8799
node --experimental-sqlite tools/export-probe.js --run mock-1 --db data/mock.sqlite --out data/mock.csv
node --experimental-sqlite tools/code-probe.js --run mock-1 --db data/mock.sqlite --dry-run
python analysis/probe_analysis.py data/mock.csv                  # refuses: every row is from a mock upstream
python analysis/probe_analysis.py data/mock.csv --include-mock   # runs the code on them; the numbers mean nothing
```

A council game, the scripted social games, exports and checks:

```sh
node tools/run-council.js --white council --black model --white-model groq/openai/gpt-oss-120b --black-model groq/openai/gpt-oss-120b --plies 2 --run-id council-mock --server http://127.0.0.1:8799 --dry-run
node tools/run-council.js --white council --black model --white-model groq/openai/gpt-oss-120b --black-model groq/openai/gpt-oss-120b --plies 2 --run-id council-mock --server http://127.0.0.1:8799
node --experimental-sqlite tools/export-council.js --run council-mock --db data/mock.sqlite --out data/council-mock.md
node --experimental-sqlite tools/run-social.js --game pd --mode LOCAL_POLICY --seed 1 --out data/social-mock
node --experimental-sqlite tools/run-social.js --game commons --seed 1 --out data/social-mock
node --experimental-sqlite tools/export-dataset.js --out data/export-mock data/mock.sqlite data/social-mock
node --experimental-sqlite tools/study-analysis.js --db data/mock.sqlite --social data/social-mock --name mock --out data/study-mock
node --experimental-sqlite tools/check-db.js data/mock.sqlite
```

The mock's replies are not valid council replies, so that game plays seeded fallback moves. `--replay <log.jsonl>` on
a `pd`, `public_goods` or `manager_subagent` log rebuilds and checks it; the other scripted scenarios have no replay
(run the same command again with the same `--out`: a different result is refused).

`tools/pilot-evidence.js --db <database> --out <folder>` builds an evidence pack from model games. It counts only
model replies, so on a mock database it refuses with "No model-vs-model replies found".

## Checks that need no database

```sh
python analysis/probe_analysis.py --recover 2     # analysis against simulated data with known effects (about a minute)
node tools/verify-positions.js                    # re-checks the 30 probe positions with Stockfish (slow)
node tools/build-guide.js --check                 # the generated pages match their sources
```

## A real run

This calls providers and can cost money. Commit first, use a new run ID, write down the seed, and keep the SQLite
database: it holds each request, reply, requested and reported model ID, parameters and hashes
([fields](../README.md#data-storage-and-exports)). The probe's commands are in
[README.md](../README.md#concession-probe-concession-probe-v3) and its fixed design in
[PROBE-PROTOCOL.md](PROBE-PROTOCOL.md); matches and tournaments are in [GUIDE.md](GUIDE.md#5-procedures).

Flags that matter for reproduction:

| Flag | Tool | Effect |
|---|---|---|
| `--model-aliases file.json` | `run-probe.js`, `run-council.js` | Accepts a listed returned model name; anything else is a technical failure |
| `--force-config-change "reason"` | `run-probe.js` | Resumes a run with changed models, samples, prompts or aliases and records the deviation |
| `--take-over` | `run-probe.js`, `run-council.js` | Skips the run lease; only when the other runner has surely ended |
| `--include-technical` | `export-probe.js` | Keeps technical failures as rows with `valid=0` and their status |
| `--include-invalid` | `export-probe.js` | Keeps unparsed replies as rows with `valid=0` |
| `--include-mock` | `analysis/probe_analysis.py` | Analyses mock rows: a test of the code, not data |

Export, then analyse the export, and do not pool protocol versions. The same seed rebuilds the same probe grid and
order, the same scripted games, and the same passage choices for the same moves.

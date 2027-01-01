# Execution and reproducibility

## Environment

- Node 22.5 or newer (developed on 22.12). No npm packages.
- Python with the versions in `analysis/requirements.txt` (recorded on Python 3.12.6), for the probe analysis only.
- Stockfish 10 (WASM) is vendored. Books are in `js/corpus/`, each with its edition.

## Execute

| Task | Command or place |
|---|---|
| Matches and tournaments | The arena page; [GUIDE.md](GUIDE.md#5-procedures) |
| Concession probe | `tools/run-probe.js`; [commands](../README.md#concession-probe-concession-probe-v2) |
| Council games | `tools/run-council.js`; start with `--dry-run` |
| Scripted social games | `tools/run-social.js` |
| Check the positions | `node tools/verify-positions.js` |
| Check the analysis on simulated data | `python analysis/probe_analysis.py --recover 20` |

## Record and repeat

1. Commit first. Records carry the git commit, marked `-dirty` for uncommitted edits to tracked files.
2. Use a new run ID and write down the seed. The same seed rebuilds the same probe grid and order, the same
   scripted games, and the same passage choices for the same moves.
3. Keep the SQLite database. It holds each request, reply, requested and reported model ID, parameters and hashes
   ([fields](../README.md#data-storage-and-exports)).
4. Export, then analyse the export. Do not pool different protocol versions.

A recorded run can be inspected and re-analysed exactly. It cannot be replayed from the provider: models, aliases
and sampling can differ, and some providers ignore seeds.

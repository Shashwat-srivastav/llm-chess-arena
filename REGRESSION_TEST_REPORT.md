# Regression Test Report

> **Historical report (2026-12-31).** It describes the code as it was then and is kept as a record. For the current state, see [docs/PROJECT-RECORD.md](docs/PROJECT-RECORD.md) and the [README](README.md).

Date: 31 December 2026 (re-run after the archive fix)

## Correction to the 30 December 2026 report

The 30 December report recorded **PASS** for the static regression test. That result did not hold for the deployed `index.html`: the local IndexedDB archive described in the README had been built in `index1.html` only, so `tests\regression.ps1` failed on `index.html` at the check `protected capability or repair present: IndexedDB`.

The archive has now been ported into `index.html`, adapted to the current observation pipeline (see `REPAIR_LOG.md`, 31 December 2026). All results below were produced against that version of `index.html`. `index1.html` is an older variant and is not tested.

## Tests executed

### Static JavaScript and inventory test

Command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\regression.ps1
```

Result: **PASS**

Verified:

- Embedded JavaScript parses with Node.js.
- Anthropic, OpenAI, Gemini, Mistral, Groq, OpenRouter, and custom provider adapters remain present.
- All 24 framework identifiers remain present.
- Chess/social experiment identifiers remain present.
- `fixed-framework-v1.0` remains present.
- Commentary, observation registry, schema versioning, safe export, URL validation, and bounded response parsing remain present.
- Centralized event ingestion, event IDs, explicit status categories, applicable denominators, event inspection, and pipeline-health rendering remain present.
- The IndexedDB archive (`ARCHIVE_STORE`, `hydrateArchive`) is present.

This test checks that code is present and parses. It does not check that the code behaves correctly.

### Browser smoke test

Command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\browser-smoke.ps1
```

Result: **PASS**

The static application loaded in Chromium (Playwright, Desktop Chrome profile) and produced a screenshot. This shows the page renders; it does not exercise any interaction.

### Archive persistence check (manual, not yet in `tests\`)

Method: the app was served with `python -m http.server` and driven in headless Chrome through the DevTools protocol, with one browser profile kept across reloads. One event was emitted with `emitEvent` and one observation written with `recordObservation`, then the page was reloaded; then **Clear archive** was used and the page reloaded again.

Result: **PASS**

| Step | Events | Observations | Archive status shown |
|---|---|---|---|
| First load, empty profile | 0 | 0 | local archive empty |
| After one event and one observation | 1 | 1 | (unchanged) |
| After reload | 1 | 1 | 1 events · 1 observations restored from local archive |
| After **Clear archive** and reload | 0 | 0 | local archive empty |

The restored event and observation matched the ones written. No JavaScript exceptions or console errors were raised on any load.

### Diff hygiene

Command:

```powershell
git diff --check
```

Result: **PASS**

## Not tested

- Paid provider calls; no API keys were used in tests.
- Provider rate limits, network failures, malformed provider payloads, and provider-specific tool responses.
- Full chess lifecycle automation, including castling, en passant, promotion, checkmate, stalemate, reset, pause during a pending request, and resignation.
- Archive behaviour under browser storage limits, private browsing, several open tabs, or very large sessions.
- Statistical correctness of research metrics.
- Accessibility with a screen reader or keyboard-only workflow.
- Security of arbitrary custom endpoints beyond client-side URL validation.
- Server-side storage, replay, import, authentication, or server-side execution; these do not yet exist. The only persistence is the browser-local archive.

## Testing classification

The current checks establish a static/browser smoke baseline, protect against accidental removal of major capabilities, and confirm that the local archive saves, restores and clears records. They do not establish that the platform is a validated research benchmark.

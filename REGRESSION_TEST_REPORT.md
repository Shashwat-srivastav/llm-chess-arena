# Regression Test Report

Date: 30 December 2026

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

### Browser smoke test

Command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\browser-smoke.ps1
```

Result: **PASS**

The static application loaded in Chromium and produced a browser screenshot. The board and current visual surfaces were visually inspected during the repair pass.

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
- Statistical correctness of research metrics.
- Accessibility with a screen reader or keyboard-only workflow.
- Security of arbitrary custom endpoints beyond client-side URL validation.
- Durable storage, replay, import, authentication, or server-side execution; these do not yet exist.

## Testing classification

The current checks establish a static/browser smoke baseline and protect against accidental removal of major capabilities. They do not establish that the platform is a validated research benchmark.

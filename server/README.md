# Local server: key-holding model proxy, run database, spend limits

Zero npm dependencies. Node 22.5 or newer (`node:sqlite`; `npm start` passes `--experimental-sqlite`,
which Node 22.13+ no longer needs).

```sh
cp .env.example .env      # fill in only the providers you use; .env is git-ignored
npm start                 # http://127.0.0.1:8787/
npm test                  # all unit tests and the lint, against local mock providers
node --experimental-sqlite tests/browser-server.e2e.js <path-to-playwright>   # optional browser e2e
```

## Two ways to open the page

| Opened as | Mode | Where keys live | Where runs are stored |
|---|---|---|---|
| `http://127.0.0.1:8787/` (this server) | **server proxy** | `.env` on the server only. The page shows "server-managed" and never receives a key. | SQLite `data/arena.sqlite` |
| Any other http(s) host (no `/api/session`) | **read-only**: no key fields, no provider calls, no runs | none | none |
| `index.html` from disk (`file://`) | **insecure fallback**, labelled in the page | Typed into the page, sent from the browser directly to the provider | IndexedDB (`arena-runstore`), localStorage if IndexedDB is unavailable |

## Security rules the server enforces

- Keys are read once from the environment/`.env` into a closure. They are never returned by any route,
  written to the database, logged, or included in exports; provider error messages are scrubbed of the
  key and of common key shapes before they are stored or returned.
- Binds to `127.0.0.1`. Any other `ARENA_HOST` is refused unless `ARENA_ALLOW_REMOTE=1`, and that needs `ARENA_ACCESS_KEY` (24+ characters).
  The server speaks plain HTTP: the key travels in the first URL and then in a cookie, so reach a remote server only through
  a TLS tunnel (for example SSH port forwarding), never over an open network.
  - From another machine every `/api` route, `/api/session` included, answers only with the access cookie.
  - Opening the page with `?access=<key>` sets the cookie (HttpOnly, SameSite=Strict) and removes the key from the address.
- `Host` must be a loopback name (DNS-rebinding guard; extend with `ARENA_ALLOWED_HOSTS`).
- Every `/api` route except `GET /api/session` needs the per-process `X-Arena-Token`; writes also need a
  same-origin `Origin`. There is no CORS, so other websites cannot read or drive the proxy.
- Not an open proxy: each provider has one fixed upstream. The `custom` provider can reach only base URLs
  listed exactly in `ARENA_CUSTOM_ENDPOINTS` (default: Ollama on localhost). Credentials, queries and
  fragments in the URL are refused and upstream redirects are not followed.
- Static files are an allowlist: `index.html`, `label.html`, `guide.html`, `js/`, `css/`, `vendor/`, `assets/`, `docs/`;
  no dotfiles.
  The page is served with a CSP whose `connect-src 'self'` stops it from calling providers directly
  (`ARENA_CSP=off` disables it if another feature needs a new origin; prefer adding that origin instead).
  Inline scripts run only by their SHA-256, computed from the page when it is served (no `'unsafe-inline'` for scripts),
  and the pages load no external fonts: they use installed or system fonts, so opening a page contacts no other host.
- `ARENA_<PROVIDER>_BASE_URL` overrides exist for tests; they are operator settings, not client input.

## Output limits (no unrestricted reasoning)

Every adapter (`js/provider-adapters.js`, shared by server and fallback) sends an explicit output cap:
default 1024 tokens (`ARENA_MAX_OUTPUT_TOKENS`), hard ceiling 4096, per-call `maxOutputTokens` is clamped.
No adapter enables extended thinking. Reasoning models are pinned low: OpenAI o-series/gpt-5
`reasoning_effort: "low"` inside `max_completion_tokens`; Gemini 2.5 `thinkingBudget: 0` (Pro: 128, its
minimum); Gemini 3 `thinkingLevel: "low"`. Anthropic requests carry no `thinking` block.

## Spend limits

- Ceilings from `.env`: `ARENA_MAX_SPEND_TOTAL_USD` (default 5) and `ARENA_MAX_SPEND_PER_MATCH_USD`
  (default 0.5). The page panel "API access & spend" can lower the active limits, never raise them above
  the ceilings.
- Before each call the server reserves the worst case (estimated prompt tokens at ~3 chars/token plus the
  full output cap) and refuses with HTTP 402 `SpendLimitError` if total or per-match spend would exceed
  the limit. After the call the actual cost from reported usage is recorded; if a provider omits usage
  the worst case is charged and flagged `cost_estimated`.
- The match scope is `opts.matchId`, defaulting to `window.activeExperimentId`.
- **Prices in `pricing.json` are unverified placeholders. Check them against each provider's price page.**
  Models with no entry are refused while `allowUnpriced` is false. `js/api-client.js` carries a copy for
  the file:// fallback; `tests/pricing-sync.test.js` fails if the two differ.
- The file:// fallback enforces the same rules against a localStorage ledger.

## What is recorded per model call (`model_calls` table)

provider, requested model, **model ID reported by the provider**, **provider response ID**, **SHA-256
prompt hash** (of `JSON.stringify({system, user})`, identical in browser and server), output cap,
input/output/total/reasoning tokens, cost (and whether estimated), latency, status, HTTP status, finish
reason, redacted error, run and match IDs.

Reproducibility columns (added by migration; NULL in older rows): `request` (JSON: system, history, user,
reasoningEffort), `response_text`, `params_sent`, `params_dropped`, `meta`, `config_hash` (SHA-256 of
provider, model, system, history, user and requested params; see `configHashInput`), `app_commit`,
`server_started_at`, `model_alias_floating`. With `history`, the prompt hash covers
`{system, history, user}`. Only the configured keys are removed from stored prompts and replies.

## API (all JSON; token header required except for /api/session)

| Route | Purpose |
|---|---|
| `GET /api/session` | token, which provider keys are configured (booleans only), limits, spend |
| `POST /api/model` | `{provider, model, system, user, history?, params?, meta?, matchId?, runId?, maxOutputTokens?, customUrl?}`; `history` is `[{role: "user"\|"assistant", content}]` before `user`, `params` is `{temperature?, seed?, topP?}`, `meta` is an object up to 4 KB. The reply includes `callId`, `configHash`, `paramsSent`, `paramsDropped` |
| `GET /api/model-calls/:id` | full record of one call |
| `GET /api/spend?matchId=` · `GET/PUT /api/limits` · `GET /api/pricing` | spend readout and limits |
| `POST /api/council/start` · `POST /api/council/stop/:id` · `GET /api/council/status/:id` | council games run by the server |
| `GET /api/council/export/:id?format=md\|html\|json` | a whole council game as a file, private notes included |
| `GET/POST /api/evaluate` | TypeSafe coder status and one coding request |
| `GET /api/runs` · `GET/PUT /api/runs/:id` · `GET/POST /api/runs/:id/events` | run store |
| `GET/PUT /api/matches/:id` · `GET /api/runs/:id/matches` · `GET /api/model-calls?runId=&matchId=` | matches, call log |

## Browser contracts (js/api-client.js)

- `callModelDetailed(p, system, user, opts)` returns `{ text, usage, responseId, modelId, promptHash,
  costUsd, costEstimated, provider, latencyMs, finishReason, maxOutputTokens, via, spend, raw }` and
  throws `SpendLimitError` (`err.name === "SpendLimitError"`, `err.scope` = total | match | pricing).
  The legacy `callModel(p, system, user)` returns `.text` of the same call.
- `runStore`: `available, backend, saveRun, getRun, listRuns, appendEvent(s), listEvents, saveMatch,
  getMatch, listModelCalls, listRecoverable`; same API on server and file://. Objects pass through
  `stripSecrets` (drops `key`, `apiKey`, `authorization`, ... fields) before storage.
- `persistEvent(event)` (called at the end of `emitEvent`) batches events into the run named by
  `event.experimentId`. Runs whose status is `running`/`paused` are offered under "Interrupted runs";
  "Resume" dispatches `document` event `arena-resume-run` with the stored run in `detail`.
- `document` event `model-call-recorded` fires after every call with the metadata; `window.lastModelCall`
  holds the latest.

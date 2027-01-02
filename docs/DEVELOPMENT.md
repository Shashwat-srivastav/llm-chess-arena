# Development and deployment

## Set up and run

```sh
cp .env.example .env     # only the providers you use; not needed for tests or scripted games
npm start                # http://127.0.0.1:8787/ (restarts itself when server code or .env changes)
npm run start:once       # without restarts
```

There is nothing to `npm install`. Settings: [README.md](../README.md#env). Running experiments step by step:
[GUIDE.md](GUIDE.md).

## Check a change

```sh
npm test                                  # unit tests and repository lint; mocks only
npm run lint                              # the lint alone
npm run test:e2e -- <path-to-playwright>  # browser tests; you supply Playwright and Chromium
node tools/build-guide.js                 # rebuild guide.html and docs/*.html after editing their Markdown
```

`.github/workflows/ci.yml` runs the lint and `npm test` on Node 22 with Python 3.12 and `analysis/requirements.txt`,
then `probe_analysis.py --recover 2`; no secrets and no provider calls. Without those packages the analysis tests
skip themselves: `pip install -r analysis/requirements.txt`.

## Deployment

The supported deployment is the local server on the researcher's own machine.

- A static host (for example GitHub Pages) serves a bring-your-own-key copy: visitors paste their own key, which
  goes from their browser to the provider; records stay in their browser. It needs no
  build step and no configuration.
- Remote access to the server: set `ARENA_ALLOW_REMOTE=1`, `ARENA_ACCESS_KEY` and `ARENA_ALLOWED_HOSTS`, and reach
  it only through a TLS tunnel. It is not a multi-user service.

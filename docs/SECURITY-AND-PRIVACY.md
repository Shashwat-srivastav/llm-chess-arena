# Security and privacy

## Keys and network

- Keys belong in `.env` on the machine that runs the server. The server never returns, logs or stores them.
- A hosted copy of the page (GitHub Pages) and a page opened from disk (`file://`) run in bring-your-own-key mode:
  a key typed there stays in that field (never saved, exported or sent to the host) and goes from the browser
  straight to the chosen provider, where any script on the page could read it. Use a key with a low spending limit,
  or the local server, which keeps keys off the page entirely.
- The server listens on loopback. Remote access needs `ARENA_ALLOW_REMOTE=1` and an access key, speaks plain HTTP,
  and must go through a TLS tunnel. There are no user accounts. Rules: [server/README.md](../server/README.md).

## What is stored, and where

| Data | Where |
|---|---|
| Runs, matches, events, and every model call with its full prompt and reply | `data/arena.sqlite`, or `ARENA_DB_FILE` |
| Human player's name and comments | In those events |
| Exports, label samples, search query log | `data/` |
| Page archive, interrupted runs, hand labels, rater ID, local spend ledger | The browser's IndexedDB and localStorage |

Stored text is verbatim, apart from removal of configured keys.

## What leaves the machine

- Prompts go to the model provider you choose, including a human player's comment. Do not enter personal data.
- TypeSafe receives text only when you press its button or run a coding tool that uses it. Council coding sends
  private notes. The page asks first.
- Each provider keeps data under its own terms, which this project does not control or verify.

## Retention and deletion

Nothing expires. There is no delete button or API route for the server database.

- Server data: stop the server, then delete the database file and its `-wal` and `-shm` files, and any other
  copies under `data/`. This deletes every run, so keep a copy of anything you need.
- Page archive: **Clear archive** in the Observatory.
- Everything else in the browser: clear the site data for the page's address.

## Human participants

The probe and model matches have no human participants; the probe's distress message is scripted. Before
recruiting outside raters, or collecting human-against-model play as data, prepare an information sheet and get an
institutional or independent ethics determination. Raters use a pseudonym, not a name or email address.

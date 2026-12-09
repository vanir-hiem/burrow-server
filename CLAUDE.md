# Burrow Server

A self-running archive of public footage (Node 22.13+, plain JS, built-in SQLite, burrow-core). Public repo.

- Check: `npm test` (offline; `test/fake-sources.js` stands in for archive.org and YouTube). Add a test for every rule change.
- Try for real: `node bin/burrow-server.js --dir <scratch folder> init`, then `check` (dry run) before `run`.
- `src/sources/<name>.js`: one module per source, exporting `discover(http, source, opts)` that returns normalised items. Read-only.
- `src/rules.js` decides, `src/runner.js` runs a watchlist, `src/catalog.js` is the SQLite data model (docs/data-model.md), `src/download.js` downloads with resume and checksums, `src/scheduler.js` runs on its own.

Rules:
- Rights first: restricted items keep their record only, the file is never requested. YouTube is catalogue-only unless the watchlist has `download` and `rightsConfirmed`.
- Never delete archive files, and never record a file in the catalogue before it passes its checksum.
- Every decision (kept, skipped, claimed, failed) is written to the catalogue with its reason in words.
- Only read from sources: no uploads, edits or deletes anywhere. Be polite: one request at a time, `politeDelayMs` between calls, the `contact` in the User-Agent.
- No torrent or peer-to-peer downloading.
- Secrets (the ntfy topic) only through `config.setSecrets()` / `config.secret()`.

Dashboard (`src/dashboard/`):
- New actions are POST routes in `server.js` behind the existing Host, Origin, token and JSON checks; never add a GET that changes anything.
- The page (`public/app.js`) builds every element with `h()` and `textContent`. No `innerHTML` or string-built HTML (a test greps for it). Only https links.
- Never put absolute paths in API responses (they can contain a user name); the summary shows the data folder's name only.
- Schema changes go in `MIGRATIONS` in `src/catalog.js`, never by editing an existing step; add a test that opens the previous version.

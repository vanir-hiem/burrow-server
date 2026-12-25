# Burrow Server

A self-running archive of public footage (Node 22.13+, plain JS, built-in SQLite, burrow-core, burrow-ui for the dashboard). Public repo.

- Check: `npm test` (offline; `test/fake-sources.js` stands in for archive.org, YouTube, loc.gov, Commons and a feed). Add a test for every rule change.
- Try for real: `node bin/burrow-server.js --dir <scratch folder> init`, then `check` (dry run) before `run`.
- `src/sources/<name>.js`: one module per source, all the same shape (see the top of `src/sources/index.js`): `check`, `describe`, `keeps`, `discover`, `decide`. Register it in `index.js`, add a stand-in to `test/fake-sources.js` and an end-to-end test in `test/sources.test.js`, and try a dry run (`check`) against the real site before calling it done. Read-only.
- Rights text goes through `src/rights.js` `classify()`, so every source uses one rule; only `restricted` is decided by the source.
- Text from a source goes through `src/sources/text.js` (`plain`, `webUrl`, `fileName`): never trust a source's HTML, links, file names or sizes.
- `src/rules.js` decides, `src/runner.js` runs a watchlist, `src/catalog.js` is the SQLite data model (docs/data-model.md), `src/download.js` downloads with resume and checksums, `src/scheduler.js` runs on its own.

Rules:
- Rights first: restricted items keep their record only, the file is never requested. YouTube, and feeds without an open licence, are catalogue-only unless the watchlist has `download` and `rightsConfirmed`.
- Never delete archive files, and never record a file in the catalogue before it passes its checksum.
- Every decision (kept, skipped, claimed, failed) is written to the catalogue with its reason in words.
- Updates (`src/update.js`): only when a person asks, only to this repo's releases. A git clone moves fast-forward only, and back to the old version if a step fails. An installed copy (`src/installed.js`) runs the next installer after its checksum matches.
- Windows installer (`installer/`, `src/desktop.js`, `tools/release/`): the uninstaller deletes named files only, never the archive. CI's `windows-installed` job runs it for real; keep it passing.
- Only read from sources: no uploads, edits or deletes anywhere. Be polite: one request at a time, `politeDelayMs` between calls, the `contact` in the User-Agent.
- No torrent or peer-to-peer downloading.
- Secrets (the ntfy topic) only through `config.setSecrets()` / `config.secret()`.

Preservation (`src/bagit.js`, `src/fixity.js`): bags are copies, made only from rights-cleared or open items, after checking each file's stored SHA-256; the CI bagit job validates them with bagit-python. Fixity never deletes or repairs; it reports and alerts.

Pilot (`src/pilot.js`, docs/pilot-plan.md): every measure is counted from the catalogue; the only estimate (time saved) needs the partner's own baseline and is labelled as one. Don't add hand-entered numbers.

Running as a server (`Dockerfile`, `compose.yaml`, `deploy/`): CI runs each for real (the docker and systemd jobs); keep them passing. The dashboard may listen on 0.0.0.0 only with an allow-host list, never without.

Dashboard (`src/dashboard/`):
- New actions are POST routes in `server.js` behind the existing Host, Origin, token and JSON checks; never add a GET that changes anything.
- People who use it don't know a terminal: anything they need day to day must work in the dashboard. Watchlists made there go through `src/watchlists.js`, with problems said in their words.
- The look comes from burrow-ui (pinned in package.json; `SHARED` in `server.js` lists the files that are served: css, script and four fonts): use its `bu-` parts and `--bu-` values, never a colour of your own in `public/style.css`, which is layout only. Content is rows and rules, never boxes; a state is a `bu-state` mark with words; one filled `bu-btn` on a page. `test/look.test.js` runs the package's checker over our files.
- `public/state.js` holds what needs no page (the saved look, every sentence with a count), so Node can test it.
- The page (`public/app.js`) builds every element with `h()` and `textContent`. No `innerHTML` or string-built HTML (a test greps for it). Only https links.
- Never put absolute paths in API responses (they can contain a user name); the summary shows the data folder's name only.
- Schema changes go in `MIGRATIONS` in `src/catalog.js`, never by editing an existing step; add a test that opens the previous version.

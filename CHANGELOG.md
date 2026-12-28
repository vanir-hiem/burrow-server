# Changelog

## 0.14.0 (2026-12-27): dark colours, slowly moving
- **Six dark gradients for Glass:** Noir is black with smoky grey light. Ember glows red from below, and Amber, Jade, Cobalt and Amethyst are the same in gold, green, blue and violet.
- **The colours drift slowly** in every look that has a gradient. "No movement" in Settings holds them still, and so does the computer's own setting for less movement.
- **Sunrise is easy to read.** Words, buttons and marks are deep plum on a paler sky, in place of orange on orange.
- **Looks are one drop-down list** again.

## 0.13.1 (2026-12-26): your desktop stays yours
- **Fixed:** updating the installed Windows copy no longer puts a new icon on your desktop. Only a first install adds one, so an icon you moved or deleted stays that way.

## 0.13.0 (2026-12-25): colour behind Glass
- **Glass has colour.** It lies over a gradient you pick: Aurora, Sunset or Tide, in Settings under Look. Kept in that browser only, like the look.
- **Clear glass** lets more of that colour through.
- Small print and marks in Glass are lighter, so they read easier.

## 0.12.0 (2026-12-25): the new Burrow look
- **The overview opens with a sentence** in place of the five tiles: how many files are kept, how many items need a rights review and how many downloads failed. The last two are links. Free space and the last fixity check stand under it.
- Watchlists, runs, reviews and failed downloads are rows with a line between them, no boxes or pills. A state is a mark with a shape of its own (round, triangle, diamond, ring) and words. Two new typefaces, served by the dashboard itself.
- **An item opens beside the list** and stays open while you search, as long as it is still listed. Press its row again, Close or Esc to close it. Rows under Rights review and Failed open it too.
- **Add a watchlist** has what you ask on the left and what it finds on the right.
- **Settings**: Look (Burrow and Daylight are new), the thread's colour, No movement and Magnetic pull. The outline and its wave are gone.
- A browser that has a look saved keeps its look, its colour and its magnetic pull. One where nothing was ever chosen now opens in Burrow, with the pull off. Cyan (the old default) and Black now mean the look's own colour.

## 0.11.0 (2026-12-23): settings for the look
- **Settings** (top right, it was called Look): the skin, the outline, its wave animation and colour, and the magnetic pull.
- The outline and its wave are separate now: turn off Wave animation to keep a still outline.
- The dashboard opens in Glass instead of Paper. A browser where you chose something under Look keeps it; one where you never did changes to Glass.

## 0.10.0 (2026-12-22): a Windows installer, and no terminal needed
- **Download, double-click, done.** `Burrow-Server-Setup-0.10.0.exe` brings everything it needs, including Node. It asks where the archive should live, starts in the background when you sign in, starts again after a crash, and puts a **Burrow Server** icon on the desktop that opens the dashboard. No admin rights.
- **Update** in the dashboard downloads the next installer, checks its SHA-256, runs it and comes back by itself. The old installer is deleted. The update waits for a running watchlist.
- **Add a watchlist** in the dashboard: pick where to look, type what to look for, and see what it finds before it starts. Nothing is saved until you press *Start watching*. Each watchlist can be paused or removed there too; everything it found stays in the archive.
- What a removed watchlist had queued but not downloaded becomes a record only, so a new watchlist can still keep it.
- **Burrow Server commands** in the Start menu, for the rarer jobs (backups, bags, alerts), opens a window where `burrow-server ...` works on your archive.
- Uninstalling removes the program only. The archive folder always stays.
- Fixed: when the port was already taken, `start` said so but kept hanging instead of closing.
- Already running from a git clone? Nothing changes. To switch, stop that copy (`deploy\install-windows.ps1 -Remove`), then point the installer at the same archive folder.

## 0.9.0 (2026-12-22): updates from the dashboard
- **Updates** at the bottom of the overview: it looks for a new version once a day, and **Update** installs it and starts again. It moves the program folder to the release's git tag, installs the pinned dependencies, and puts the old version back if anything fails. The archive, settings and catalogue are never touched. It waits for a running watchlist, and won't overwrite program files you changed yourself.
- `burrow-server update` does the same from a terminal, for the Linux service (which can't write to its own program folder).
- A Docker image can't replace itself: the dashboard says when a new version is out, and the README has the two commands.
- `"checkForUpdates": false` in settings.json turns the daily look off.
- **Updating to this one** still needs a terminal, one last time: `git pull && npm install`, then restart it.

## 0.8.0 (2026-12-21): the shared Burrow look
- The dashboard's colours, buttons, cards, tabs and movement now come from [burrow-ui](https://github.com/vanir-hiem/burrow-ui), the same as the other Burrow apps. **Look** at the top right replaces the Glass button: nine skins (Burrow Classic, Dark, Sunrise, Lilac, Dusk, Midnight, Glass, Paper and Notebook). It still opens in Paper, light or dark as the computer asks, and a browser that had Glass on keeps Glass.
- A wave outline follows what you point at, and buttons lean toward the pointer a little. Both have a switch under Look, and hold still when the computer asks for less motion. The choices are kept in that browser only.
- The overview no longer rebuilds everything every 15 seconds, so a button you have tabbed to stays selected unless its own card changes.
- On a phone, the tabs fit on one line under the name.
- **Updating:** run `npm install` (or rebuild the Docker image) after getting this version. burrow-ui is a new dependency, and the server won't start without it.

## 0.7.1 (2026-12-21): checked in a real Archivematica
- New CI workflow (`archivematica.yml`): builds Archivematica 1.18.0 from Artefactual's Docker setup and sends sample bags with real MP4 footage through it as *Unzipped bag* transfers via the API (processing configuration "automated"). `scripts/archivematica-check.js` reads each stored AIP's METS and checks: bag verification passed, no job failed, every object's SHA-256 matches ours, `metadata.csv` became the Dublin Core (title and identifier), `item.json` is in the AIP, and preservation planning ran. All pass for both bags, including the file name with spaces, a comma and a `%`. Runs when the hand-off changes, monthly, and by hand.
- Found along the way: Archivematica 1.18's format policy keeps MPEG-4 as it is (no preservation copy), and its pinned ClamAV image tag has been pruned from Docker Hub (the workflow uses ClamAV's maintained 1.4 tag).
- `scripts/sample-bag.js` takes `SAMPLE_VIDEO=<file>` for real footage. The offline stand-in's `_meta.xml` now has an XML declaration, as archive.org's do.

## 0.7.0 (2026-12-14): Glass look for the dashboard
- A **Glass** button in the dashboard's top bar switches to a Liquid Glass look: frosted stats, watchlists, tables, review cards and item drawer over a soft teal-and-sand wash, a floating top bar and pill buttons. Light glass by day, dark glass when the computer asks for dark. The choice is kept in that browser only; nothing on the server changes.

## 0.6.1 (2026-12-08): checked with a real Jellyfin
- Tested against Jellyfin 10.11.1 (a throwaway instance on its own data folder) with two stored films: title, year, source, credits, keywords, the burrow id, provenance and rights all show.
- Fixed: Jellyfin splits a name at / and |, so "J. Stuart Blackton and/or Albert E. Smith" became two people. Credits are now written as one name each ("... or ...", commas).
- No movie.nfo.bak backups are left beside the videos; an NFO is rebuilt from the catalogue whenever needed.
- README: if Jellyfin shows a folder name after a library's first scan, *Scan library* once more.

## 0.6.0 (2026-12-08): ready for a pilot
- [docs/pilot-plan.md](docs/pilot-plan.md): four weeks with one organisation: who it suits, the schedule, the measures and what counts as success, feedback questions, and a short note to send. Written before a partner is found.
- `burrow-server pilot-report [--since <date>] [--minutes-per-item <n>]`: items screened, kept and set aside; rights restrictions and decisions with the median wait; files stored; download failures; the last fixity check; bags handed off. All counted from the catalogue. Time saved appears only with the partner's own baseline, labelled as an estimate. Writes reports/pilot-<date>.md and .json.
- 38 tests (1 new).

## 0.5.0 (2026-12-08): preservation hand-off
- `burrow-server bag <folder>`: one BagIt bag (RFC 8493) per item, laid out for Archivematica's "Unzipped bag" transfer: footage in data/objects, and Dublin Core metadata.csv, item.json and the source's record in data/metadata. SHA-256 and SHA-512 manifests, tag manifest, Payload-Oxum. `--watchlist`, `--item`, `--organisation`.
- Only openly licensed or rights-cleared items are bagged (`--include-unreviewed` to override); withdrawn items never. Each file is checked against its stored SHA-256 first, so a changed file is refused. Bags are copies, appear whole or not at all, and never overwrite.
- Scheduled fixity checks every `fixityEveryDays` (30): dated reports in reports/, a phone alert when files changed or went missing, cleared by the next clean check. The first comes 30 days after first start. `verify --report` runs one now; the dashboard shows the last result.
- 37 tests (3 new). A new CI job validates sample bags with the Library of Congress's bagit-python. It caught that bagit-python does not decode %25 in manifest paths, so a % in a file name becomes _ inside a bag.

## 0.4.0 (2026-12-08): runs as a real server
- **Docker:** a `Dockerfile` (unprivileged user, health check, clean stop) and `compose.yaml` with Jellyfin, which sees the archive read-only. Both ports are published on this computer only.
- **Jellyfin:** a `movie.nfo` beside every stored item (title, description, year, source, keywords, rights, review), rewritten when a rights review changes. `burrow-server jellyfin` writes them for items stored earlier. Turn it off with `"jellyfinNfo": false`.
- **Linux service:** `deploy/burrow-server.service` for systemd, locked down to its data folder.
- **Windows:** `deploy/install-windows.ps1` registers a scheduled task that starts at sign-in and restarts on failure; `-Remove` takes it away.
- **Backups:** `burrow-server backup <folder>`: a consistent catalogue copy taken while running (SQLite `VACUUM INTO`, integrity-checked), with settings and encrypted secrets. The key only with `--with-key`.
- The dashboard can listen on every address (in a container) only with a list of names it answers to (`--allow-host`, `BURROW_ALLOW_HOSTS`), so the DNS-rebinding check still holds. `GET /api/health` for monitors.
- 34 tests (3 new). CI now builds and runs the image until Docker reports it healthy, installs and runs the systemd service, and dry-runs the Windows script.

## 0.3.0 (2026-12-08): more sources
- **Library of Congress** (`add-loc`): a loc.gov film and video search, or one collection. Keeps the MP4 viewing copy, the QuickTime master, or both, with LoC's own record as `loc-item.json`. Items LoC restricts are recorded only, and their files are never requested.
- **Wikimedia Commons** (`add-commons`): a category or a search. Each file is checked against Commons' SHA-1. Categories are searched like keywords, so `--exclude` rules out whole categories.
- **Any RSS or Atom feed** (`add-feed`): video enclosures are kept when the feed gives an open licence or the operator confirms the rights; otherwise the record only, as for YouTube. A feed's file size is never trusted as a check (archive.org's feeds say 111111 for every file).
- Every source now has the same shape (`src/sources/index.js`), and one rights rule (`src/rights.js`) applies to all of them.
- Read requests are tried again after a dropped connection or a busy site (429, 502-504): twice more, waiting 2 s then 4 s. Found by loc.gov, which cut off and refused replies during testing.
- `catalog.db` schema 3: a thumbnail for the dashboard, from sources whose pictures can't be worked out from the id.
- 31 tests (7 new).

## 0.2.0 (2026-12-08): the dashboard
- A local dashboard, served by `burrow-server start` (or `burrow-server dashboard`): storage and problems, watchlists with Run now, a rights review queue, a searchable list of every item with its record, files, checksums and history, and failed downloads with Retry.
- **Rights review.** Kept or queued items whose source gives no rights statement, or one a person should read, wait for a reviewer to clear or withdraw them, with their name and a note. The decision is in the catalogue's history and in `item.json`. A withdrawn item is never downloaded; nothing is deleted.
- The scheduler and Run now share one lock, so two runs never overlap in one archive.
- `catalog.db` schema version 2 (review columns). Older catalogues upgrade in place; newer ones are refused.
- Dashboard safety: this computer only by default, Host header check against DNS rebinding, a per-session token and same-origin JSON for every change, a strict Content-Security-Policy, source text shown only as text, only https links.
- 24 tests (8 new for the dashboard and the migration), plus a browser check of every tab.

## 0.1.0 (2026-12-08): watch, select, keep
- Internet Archive and YouTube watchlists; keyword, phrase, wildcard and date rules with the reason for every decision.
- Rights status for every item; restricted files never requested; YouTube catalogue-only unless rights are confirmed.
- SQLite catalogue; resumable downloads checked against the source's MD5/SHA-1 plus a SHA-256; `item.json` provenance; `verify`.
- Scheduler with low-disk and failing-source alerts.

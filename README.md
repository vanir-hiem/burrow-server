# Burrow Server

A self-running archive of publicly available footage. Tell it what to look for, and it keeps watching
**Internet Archive**, **YouTube**, the **Library of Congress**, **Wikimedia Commons** and **any RSS or Atom feed** for new footage that matches your keywords. It keeps each
match with a record of where it came from, why it was kept, what the rights are, and checksums that prove the
file hasn't changed since.

Built for the people who look after local history and need this to run without a developer:
historical societies, university special collections, research labs, and personal projects.

| | |
| --- | --- |
| **Status** | 0.10.0: a Windows installer, watchlists made in the dashboard, five sources, a dashboard for rights review, a real server setup, preservation hand-off (BagIt bags checked in a real Archivematica, scheduled fixity checks), and a [pilot plan](docs/pilot-plan.md) with measures counted from the archive ([roadmap](docs/roadmap.md)) |
| **Stack** | Node.js 22+, built-in SQLite, [burrow-core](https://github.com/vanir-hiem/burrow-core) for settings, encrypted secrets and alerts, [burrow-ui](https://github.com/vanir-hiem/burrow-ui) for the dashboard's look. No other dependencies |
| **Sources** | Internet Archive, YouTube, Library of Congress, Wikimedia Commons, any RSS/Atom feed ([details](#sources)) |
| **My role** | Product owner: problem, requirements, design decisions, acceptance. Built by directing Claude Code (see [How this was built](#how-this-was-built)) |

## The problem
Archives post their footage where people watch it. SMU's Jones Film collection, for example, puts newsreels
from WFAA's archive on YouTube a few at a time ("Police Provide Tips For Automobile Security In Parking Lots,
December 1973"). A historical society that cares about one neighbourhood, or a researcher studying one decade,
has to check by hand, keep their own spreadsheet of what they found, and hope the links still work next year.

## What it does

```
$ burrow-server add-youtube smu-jones @smujonesfilm --include dallas,texas,"fair park" --after 1950 --before 1985
$ burrow-server check smu-jones

CATALOGUED  Fifth District American Legion And Auxiliary December 7th Memorial In Dallas - December 1961
  https://www.youtube.com/watch?v=ZiL-Re9o6g8
  why: mentions "dallas"; catalogue only (record, link and thumbnail)

Skipped 9: "Archeologists Work And Make Discoveries In Downtown Dallas - February 1988" (dated 1988, after 1985); …
15 seen, 15 not yet in the catalogue, 6 match the keywords.
```
*(real output, Dec 8, 2026)*

1. **Watchlists** say where to look: an Internet Archive search, a YouTube channel, a Library of Congress search, a Commons category or a feed ([sources](#sources)).
2. **Keyword rules** say what to keep: whole words, phrases, wildcards, words to rule out, and a date range. Old footage titles usually carry their year, so YouTube items are dated from the title.
3. **Every decision is written down**, the skips too: *"mentions "dallas""*, *"dated 1988, after 1985"*, *"archive.org restricts access, so only the record is kept"*.
4. **Rights come first.** Each item is marked *open* (Creative Commons or public domain), *stated* (some other statement, kept with the file), *not stated* (flagged for a person to review) or *restricted* (only the record is kept; the file is never requested).
5. **Files arrive intact or not at all.** Downloads resume after a restart, are checked against the source's own MD5 and SHA-1, and get a SHA-256 of their own. A file that fails its check is removed and retried, three times at most.
6. **Each item folder explains itself**: `item.json` beside the files holds the source, link, description, rights, the keywords that matched, the checksums and when it was retrieved.
7. **It runs on its own.** `burrow-server start` runs each watchlist when due, pauses downloads when disk space runs low, and sends a phone alert if a source keeps failing.
8. **Fixity checks.** `burrow-server verify` re-hashes every stored file and reports anything changed or missing.

### YouTube and feeds: catalogue only, by default
A channel's videos stay its owner's. burrow-server records each match (title, link, thumbnail, why it matched)
without downloading it. A watchlist downloads only when it says `"download": true` **and**
`"rightsConfirmed": true`, meaning the organisation running the archive has the right to keep copies (its own
channel, or a written agreement). Even then the file comes from [yt-dlp](https://github.com/yt-dlp/yt-dlp),
which you install yourself. A feed's videos are kept when the feed gives an open licence, and otherwise follow the same rule.

## Sources

| Source | Watch | Rights | Files kept | Checked against |
| --- | --- | --- | --- | --- |
| **Internet Archive** | a search (`collection:prelinger AND texas`) | the item's licence or rights field; lending-library and TV items are *restricted* | viewing copy, originals, or both, plus archive.org's `_meta.xml` | archive.org's MD5 and SHA-1 |
| **YouTube** | a channel's new uploads | stay with the channel | the record only, unless you hold the rights (`rightsConfirmed`, via yt-dlp) | |
| **Library of Congress** | a loc.gov film and video search, or one collection | LoC's rights statement, for a person to read; `download_restricted` items are *restricted* | the MP4 viewing copy, the QuickTime master, or both, plus LoC's record as `loc-item.json` | SHA-256 on arrival (LoC publishes no checksums) |
| **Wikimedia Commons** | a category (best: people have already sorted it) or a search | the file's licence; almost always *open* | the original file | Commons' SHA-1 |
| **Any RSS or Atom feed** | a museum's or society's "new videos" feed | the feed's licence tags | the video only if the feed gives an open licence or you hold the rights; otherwise the record | SHA-256 on arrival |

```
burrow-server add-loc galveston-1900 "galveston" --include galveston,hurricane,storm --exclude "desert storm" --before 1930
burrow-server add-commons galveston-videos --category "Videos of Galveston, Texas" --exclude pornographic
burrow-server add-feed museum https://museum.example/films.rss --include texas
```

On a Commons keyword search, "dallas" also finds an adult film. A category is the better watch. Commons categories are searched like keywords, so `--exclude` can rule out whole categories as well as words.

## Install on Windows

Download **Burrow-Server-Setup** from the [latest release](https://github.com/vanir-hiem/burrow-server/releases/latest) and open it. It asks where the archive should live, and nothing else needs installing. Windows may warn about an unknown publisher, because the installer isn't signed: choose *More info*, then *Run anyway*.

The **Burrow Server** icon opens the dashboard. Press **Add a watchlist**, pick where to look, and type what to look for. It shows what it finds before it starts. No terminal needed; **Burrow Server commands** in the Start menu is there for backups, bags and phone alerts. It runs whenever you're signed in. Uninstalling leaves the archive where it is.

## Try it from source

Node.js 22.13 or newer.

```
git clone https://github.com/vanir-hiem/burrow-server && cd burrow-server
npm install
node bin/burrow-server.js init --contact "archives@example.org"
node bin/burrow-server.js add-ia texas-home-movies "collection:prelinger AND texas" --include texas,dallas --max 2
node bin/burrow-server.js check texas-home-movies     # dry run: what it would keep, and why
node bin/burrow-server.js run texas-home-movies       # keep the first two
node bin/burrow-server.js status
node bin/burrow-server.js start                       # keep going on its own; dashboard at http://127.0.0.1:8420
```

`--contact` goes in the User-Agent of every request, so the sites you archive from can reach you. A full settings
file with both kinds of watchlist is in [examples/settings.example.json](examples/settings.example.json).

## The dashboard

`burrow-server start` also serves a dashboard at http://127.0.0.1:8420 (or run `burrow-server dashboard` on its own).

![Dashboard: overview](docs/screenshots/dashboard-overview.png)

- **Overview**: opens with a sentence that says how things stand (files kept, reviews waiting, failed downloads), then problems, each watchlist with its keywords, what it has kept and when it runs next, with **Run now**, **Pause** and **Remove**. **Add a watchlist** shows what it would find first, and saves nothing until you say so.
- **Rights review**: everything kept, or about to be, whose source gives no rights statement, or one a person should read. A reviewer clears it ("rights are fine: keep") or withdraws it, with their name and a note. The decision goes in the catalogue's history and in the item's `item.json`. A withdrawn item is never downloaded; files already on disk are never deleted by the program.
- **Items**: search and filter everything the archive has seen, including what it skipped and why. Each item opens to its record, files with checksums and verification, and full history.
- **Failed**: downloads that failed three times, with **Retry**.
- **Settings** (top right): eleven looks, the colour of the line that marks where you are, no movement, and the magnetic pull. A new browser opens in Burrow. The choice stays in that browser; nothing on the server changes.

![Dashboard: rights review](docs/screenshots/dashboard-review.png)

**Safety.** A page on any website can try to talk to a server on your computer, so the dashboard:
- listens on this computer only unless you give it a network address;
- answers only requests addressed to its own name (this stops DNS-rebinding tricks);
- needs a token printed into the page, plus a same-site JSON request, for every change;
- sends a strict Content-Security-Policy;
- shows source text only as text, and makes only `https` links clickable.

The tests check each of these, and a browser check confirmed a title carrying an HTML injection stays inert.

## Running it as a server

Pick one. Each keeps the archive running and restarts it if it stops. CI really runs Docker, the Linux service and the Windows installer.

| | Best for | How |
| --- | --- | --- |
| **Docker** (with Jellyfin) | a spare PC or NAS | `docker compose up -d` ([compose.yaml](compose.yaml)) |
| **Linux service** | a Linux server without Docker | [deploy/burrow-server.service](deploy/burrow-server.service) (systemd, locked down to its own data folder) |
| **Windows installer** | the archivist's own PC | [download and open it](#install-on-windows) |
| **Windows, from source** | developers | `deploy\install-windows.ps1 -DataDir D:\Archive` (a scheduled task at sign-in; `-Remove` takes it away) |

```
mkdir data
docker compose run --rm burrow-server init --contact "archives@example.org"
docker compose run --rm burrow-server add-loc galveston "galveston" --include galveston,storm --before 1930
docker compose up -d
```

- **Dashboard:** http://localhost:8420. Inside a container it listens on every address, but answers only to the names listed in `BURROW_ALLOW_HOSTS` (by default `localhost:8420`), so the DNS-rebinding protection still holds. Both ports are published on this computer only. To share them on your network, see the comment at the top of compose.yaml.
- **Jellyfin:** http://localhost:8096. Add a *Movies* library at `/media/archive`. The archive is mounted read-only, so Jellyfin can show it but never change it. Each stored item has a `movie.nfo` beside it, so Jellyfin shows the catalogue's title, description, year, source, keywords and rights instead of a file name. For items stored before 0.4.0, run `burrow-server jellyfin`. Tested with a real Jellyfin 10.11.1 on two stored films (Library of Congress and Wikimedia Commons): title, year, source, credits, keywords, provenance and rights all show. Jellyfin sometimes misses one item on a library's very first scan and shows its folder name; running *Scan library* once more picks it up.
- **Health:** `GET /api/health` answers `{ ok, version, running }` and nothing about what's in the archive. Docker's `HEALTHCHECK` uses it.
- **Backups:** `burrow-server backup <folder>` copies the catalogue while it keeps running, plus the settings and encrypted secrets, and checks the copy's integrity. The encryption key is left out unless you add `--with-key`. Footage isn't included: copy `archive/` with your usual tools and run `verify` on the copy.

## Updating

Nothing installs unless someone asks for it, and the archive itself is never touched.

| Setup | How |
| --- | --- |
| **Windows, or `start` from a git clone** | press **Update** at the bottom of the dashboard's overview |
| **Linux service** | `sudo -u burrow -H sh -c 'cd /srv/burrow/app && node bin/burrow-server.js --dir /srv/burrow/data update'`, then `sudo systemctl restart burrow-server` |
| **Docker** | `git pull && docker compose up -d --build` |

It looks for a new version on GitHub once a day. `"checkForUpdates": false` in settings.json turns that off.

## Handing off to preservation

burrow-server finds and keeps footage. Long-term preservation (format migration, AIPs, PREMIS) belongs to a preservation system such as Archivematica. This is the hand-off.

```
burrow-server bag D:\Transfers --organisation "Dallas Historical Society"
BAGGED   commons:USS Texas at Grants Tomb, 1898.ogv  (3 files, valid)
skipped  loc:00694277: rights not yet reviewed (clear it in the dashboard, or use --include-unreviewed)
```
*(real output)*

- **One BagIt bag per item** ([RFC 8493](https://www.rfc-editor.org/rfc/rfc8493)): SHA-256 and SHA-512 manifests, a tag manifest, and `bag-info.txt` with the organisation, contact, the item's id and `Payload-Oxum`.
- **Laid out for Archivematica's "Unzipped bag" transfer:** footage in `data/objects/`, and in `data/metadata/` a Dublin Core `metadata.csv` (title, creator, date, description, source, rights and the review decision), `item.json`, and the source's own record.
- **Rights first, again:** only items whose licence is open, or that a person cleared in the rights review, are bagged. Withdrawn items never are.
- **Checked before it leaves:** every file is compared with the SHA-256 taken when it was stored, so a file that has changed on disk is refused, not bagged. Bags are copies, appear whole or not at all, and never overwrite an earlier bag.
- **Checked independently:** CI validates sample bags with the Library of Congress's [bagit-python](https://github.com/LibraryOfCongress/bagit-python), including a file name with spaces and a comma. (A `%` in a file name becomes `_` inside a bag: the standard and bagit-python disagree on how to write it, and CI caught it. The original name stays in `item.json`.)
- **Checked in a real Archivematica:** a CI workflow ([archivematica.yml](.github/workflows/archivematica.yml)) builds Archivematica 1.18.0 from Artefactual's own Docker setup, starts each sample bag (with real MP4 footage) as an *Unzipped bag* transfer through its API, and reads the stored AIP's METS ([scripts/archivematica-check.js](scripts/archivematica-check.js)). Both bags pass Archivematica's bag verification with no failed job; each file's SHA-256, computed by Archivematica, matches ours; `metadata.csv` becomes the AIP's Dublin Core; and `item.json` travels in the AIP. Archivematica's format policy keeps MPEG-4 footage as it is rather than making a preservation copy. It runs when the hand-off changes, monthly, and by hand for any Archivematica version.

### Scheduled fixity checks
Every 30 days (`fixityEveryDays`), `start` re-hashes every stored file against the checksum taken when it was stored, and writes `reports/fixity-<date>.txt` and `.json`. Anything changed or missing raises a problem with a phone alert, and the next clean check clears it. Nothing is deleted or repaired automatically: the report says what to restore. The dashboard shows the last result; `burrow-server verify --report` runs one now. On a new or upgraded archive, the first check comes 30 days after first start, so an archive with terabytes already on disk doesn't start re-hashing at once.

## Pilot

burrow-server is ready for its first real organisation. The [pilot plan](docs/pilot-plan.md) sets out four weeks with one archive, the measures, and what counts as success, written before a partner is found. The measures come from the archive itself:

```
burrow-server pilot-report --since 2027-01-11 --minutes-per-item 3
```

This counts items screened, kept and set aside, rights restrictions and decisions (with the median wait), files stored, download failures, the last fixity check and bags handed off, all from the catalogue's recorded runs and events. The one estimate, time saved, appears only when the partner gives their own minutes per item from a timed manual search, and is labelled as an estimate. It writes `reports/pilot-<date>.md` and `.json`.

## What you get on disk

```
archive-data/
  settings.json            watchlists and limits (no secrets)
  secrets.bin, secret.key  the ntfy topic, AES-256-GCM encrypted
  catalog.db               every item seen, every file kept, every run and event (SQLite)
  status.json              last state, for monitoring
  reports/                 fixity-<date>.txt and .json from each scheduled check; pilot-<date>.md and .json
  archive/
    texas-home-movies/
      208464_Garcia_Collection_006195/
        208464_Garcia_Collection_006195_master.intros.mp4
        208464_Garcia_Collection_006195_meta.xml      (the source's own record)
        item.json                                     (provenance, rights, why, checksums)
        movie.nfo                                     (the same record, for Jellyfin, Kodi or Emby)
```

The catalogue's tables and the life of an item (`skipped`, `catalogued`, `restricted`, `queued`, `stored`, `failed`)
are in [docs/data-model.md](docs/data-model.md).

## Being a good neighbour
- One request at a time with a pause between calls (`politeDelayMs`), and incremental searches: after the first run, only items published since the last one are requested.
- Restricted Internet Archive items (lending library, TV news) are recorded but their files are never requested.
- Everything here only reads from the sources. Nothing is uploaded, edited or deleted anywhere.
- Archive files are never deleted by the program: not after a failed check, not when a watchlist changes.

## Tests

```
npm test
```

39 tests run offline against local stand-ins for archive.org, YouTube, loc.gov, Commons and a feed, which can fail on purpose:
- a download that drops halfway and resumes;
- a corrupted file that never becomes an archive file and gives up after three tries;
- a restricted item whose file is never requested;
- a second run that re-processes nothing;
- a stored file changed on disk, caught by `verify`;
- a source that fails twice and raises one alert, then clears it;
- YouTube staying catalogue-only until rights are confirmed;
- the keyword, date, rights and file-choice rules;
- the dashboard turning away other hosts, other sites and changes without its token;
- a rights review recorded in the catalogue and in item.json;
- a withdrawn item never downloading;
- an old catalogue upgrading in place;
- each new source end to end: a loc.gov file restricted from download is never requested, a Commons file with the wrong SHA-1 never becomes an archive file, an unlicensed feed video is only recorded, and a feed's placeholder file size isn't trusted;
- dropped connections and busy sites tried again, missing pages not;
- movie.nfo files that are valid XML and change when a rights review does, backups that leave out the key, and a dashboard that listens everywhere but answers only to its own names.

Plus bags that validate, refuse a changed file and leave nothing half-made, and fixity checks that alert and clear.

CI also validates sample bags with the Library of Congress's bagit-python, builds the Docker image and runs it until Docker reports it healthy, installs and starts the systemd service, and dry-runs the Windows script.

CI runs them on Linux and Windows.

## Why build it
Tube Archivist, ArchiveBox and Archivematica were the obvious alternatives. Why this exists anyway is in
[docs/decisions/0001-build-vs-existing-tools.md](docs/decisions/0001-build-vs-existing-tools.md).

## How this was built
I directed [Claude Code](https://claude.com/claude-code), an AI coding agent: I set the problem, the users and
the rules (rights first, never delete, explain every decision), reviewed each part against real Internet Archive
and YouTube data, and accepted it when the tests and a live run agreed. Claude is credited as co-author on the
commits it wrote.

## Family of apps
[burrow-core](https://github.com/vanir-hiem/burrow-core) (shared foundation: settings, encrypted secrets,
alerts) · [burrow-ui](https://github.com/vanir-hiem/burrow-ui) (shared look) · [burrow-buddy](https://github.com/vanir-hiem/burrow-buddy) · [burrow-hub](https://github.com/vanir-hiem/burrow-hub)

## License
MIT. The footage you archive keeps its own rights; burrow-server records them but doesn't change them.

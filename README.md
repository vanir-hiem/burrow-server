# Burrow Server

A self-running archive of publicly available footage. Tell it what to look for, and it keeps watching
**Internet Archive** searches and **YouTube channels** for new uploads that match your keywords. It keeps each
match with a record of where it came from, why it was kept, what the rights are, and checksums that prove the
file hasn't changed since.

Built for the people who look after local history and need this to run without a developer:
historical societies, university special collections, research labs, and personal projects.

| | |
| --- | --- |
| **Status** | 0.2.0: watch, select, keep, run on its own, and a dashboard for rights review ([roadmap](docs/roadmap.md)) |
| **Stack** | Node.js 22+, built-in SQLite, [burrow-core](https://github.com/vanir-hiem/burrow-core) for settings, encrypted secrets and alerts. No other dependencies |
| **Sources** | Internet Archive (search, metadata, files with MD5/SHA-1), YouTube channel feeds |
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

1. **Watchlists** say where to look: an Internet Archive search (`collection:prelinger AND texas`) or a YouTube channel.
2. **Keyword rules** say what to keep: whole words, phrases, wildcards, words to rule out, and a date range. Old footage titles usually carry their year, so YouTube items are dated from the title.
3. **Every decision is written down**, the skips too: *"mentions "dallas""*, *"dated 1988, after 1985"*, *"archive.org restricts access, so only the record is kept"*.
4. **Rights come first.** Each item is marked *open* (Creative Commons or public domain), *stated* (some other statement, kept with the file), *not stated* (flagged for a person to review) or *restricted* (only the record is kept; the file is never requested).
5. **Files arrive intact or not at all.** Downloads resume after a restart, are checked against the source's own MD5 and SHA-1, and get a SHA-256 of their own. A file that fails its check is removed and retried, three times at most.
6. **Each item folder explains itself**: `item.json` beside the files holds the source, link, description, rights, the keywords that matched, the checksums and when it was retrieved.
7. **It runs on its own.** `burrow-server start` runs each watchlist when due, pauses downloads when disk space runs low, and sends a phone alert if a source keeps failing.
8. **Fixity checks.** `burrow-server verify` re-hashes every stored file and reports anything changed or missing.

### YouTube: catalogue only, by default
A channel's videos stay its owner's. burrow-server records each match (title, link, thumbnail, why it matched)
without downloading it. A watchlist downloads only when it says `"download": true` **and**
`"rightsConfirmed": true`, meaning the organisation running the archive has the right to keep copies (its own
channel, or a written agreement). Even then the file comes from [yt-dlp](https://github.com/yt-dlp/yt-dlp),
which you install yourself.

## Try it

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

- **Overview**: storage, free space, problems, each watchlist with its keywords, what it has kept and when it runs next, and **Run now**.
- **Rights review**: everything kept, or about to be, whose source gives no rights statement, or one a person should read. A reviewer clears it ("rights are fine: keep") or withdraws it, with their name and a note. The decision goes in the catalogue's history and in the item's `item.json`. A withdrawn item is never downloaded; files already on disk are never deleted by the program.
- **Items**: search and filter everything the archive has seen, including what it skipped and why. Each item opens to its record, files with checksums and verification, and full history.
- **Failed**: downloads that failed three times, with **Retry**.

![Dashboard: rights review](docs/screenshots/dashboard-review.png)

**Safety.** A page on any website can try to talk to a server on your computer, so the dashboard:
- listens on this computer only unless you give it a network address;
- answers only requests addressed to its own name (this stops DNS-rebinding tricks);
- needs a token printed into the page, plus a same-site JSON request, for every change;
- sends a strict Content-Security-Policy;
- shows source text only as text, and makes only `https` links clickable.

The tests check each of these, and a browser check confirmed a title carrying an HTML injection stays inert.

## What you get on disk

```
archive-data/
  settings.json            watchlists and limits (no secrets)
  secrets.bin, secret.key  the ntfy topic, AES-256-GCM encrypted
  catalog.db               every item seen, every file kept, every run and event (SQLite)
  status.json              last state, for monitoring
  archive/
    texas-home-movies/
      208464_Garcia_Collection_006195/
        208464_Garcia_Collection_006195_master.intros.mp4
        208464_Garcia_Collection_006195_meta.xml      (the source's own record)
        item.json                                     (provenance, rights, why, checksums)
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

24 tests run offline against a local stand-in for archive.org and YouTube that can fail on purpose:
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
- an old catalogue upgrading in place.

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
alerts) · [burrow-buddy](https://github.com/vanir-hiem/burrow-buddy) · [burrow-hub](https://github.com/vanir-hiem/burrow-hub)

## License
MIT. The footage you archive keeps its own rights; burrow-server records them but doesn't change them.

# 0001: Build a small watcher instead of adopting an existing archiving tool

- **Status:** accepted
- **Date:** 2026-12-08

## Context
The users are small organisations (historical societies, special collections, research groups) that want new
public footage on a topic gathered automatically, with a record good enough to cite and defend: where it came
from, why it was kept, what the rights are, and proof the file hasn't changed. Most have no developer and one
spare computer.

## Options considered

| Option | What it's for | Why not, for this |
| --- | --- | --- |
| **Tube Archivist** | Self-hosted YouTube mirror with search and a player | YouTube only; downloads everything from a channel, no keyword selection, no rights field or decision record; runs as several containers (Elasticsearch, Redis) |
| **ArchiveBox** | Saving web pages (HTML, screenshots, WARC) from URLs you give it | Built around pages, not video collections; doesn't watch sources or choose by keyword |
| **Archivematica** | Full digital preservation workflow (OAIS, METS, normalisation) | The right tool once material is in hand, and far heavier than a small society can run; it doesn't find material |
| **A script with yt-dlp / `ia download`** | Fetching files | No memory of what was seen or why, no rights, no fixity record, nobody gets told when it breaks |
| **Build a small watcher** | Find, select, record and keep | Fewer features than any of the above; its own code to maintain |

## Decision
Build burrow-server as the **front of the pipeline**: watch sources, select by explicit rules, record every
decision and the rights, and keep files with checksums. Keep it one program with no services to run (Node and
the SQLite built into it). Leave preservation packaging to the tools that do it well. The roadmap adds BagIt
export so a collection can be handed to Archivematica or a repository.

## Consequences
- Each new source is a module (`src/sources/`) with a `discover` function; Library of Congress and Wikimedia Commons are next.
- YouTube is catalogue-only by default: building our own tool means owning that rights decision, not inheriting a mirror-everything default.
- No player or browsing UI yet; the dashboard milestone covers looking at the archive, and Jellyfin can serve the files for viewing.
- If a user outgrows it, the catalogue and `item.json` files are plain, documented formats that move to another system.

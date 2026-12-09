# Roadmap

Each milestone ships on its own, with tests, and is tried against real sources before it's called done.

| # | Milestone | What it gives an archive | Status |
| --- | --- | --- | --- |
| 1 | **Watch, select, keep** | Internet Archive and YouTube watchlists, keyword and date rules, rights status, catalogue, resumable checksummed downloads, `item.json`, `verify` | **Done (0.1.0)** |
| 2 | **Runs on its own** | Scheduler, low-disk pause, failing-source alerts (ntfy), `status.json` | **Done (0.1.0)** |
| 3 | **Dashboard** | A local web page: storage, problems, watchlists with Run now; a rights review queue (clear or withdraw, with name and note); search every item; retry failures | **Done (0.2.0)** |
| 4 | **More sources** | Library of Congress (loc.gov JSON API), Wikimedia Commons, any RSS/Atom feed; one shape for every source | **Done (0.3.0)** |
| 5 | **Real server setup** | Docker image and compose file with Jellyfin (movie.nfo for every item), a systemd service, a Windows task, health check, backups | **Done (0.4.0)** |
| 6 | **Preservation hand-off** | BagIt bags per item laid out for Archivematica (validated by LoC's bagit-python, and in CI by a real Archivematica 1.18), rights-cleared items only; scheduled fixity checks with dated reports and alerts | **Done (0.5.0; Archivematica-tested 0.6.2)** |
| 7 | **Pilot** | Run it for a month with one real organisation; a written pilot plan, success measures (items found, hours saved, rights issues caught), and their feedback in the README | Ready (0.6.0): [pilot plan](pilot-plan.md) and `pilot-report`. Next: a partner organisation |

## Not planned
- Torrents or any peer-to-peer download.
- Downloading anything a source marks restricted.
- Deleting files automatically.

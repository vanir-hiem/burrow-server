# Changelog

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

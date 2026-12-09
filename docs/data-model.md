# Data model

Everything burrow-server knows lives in one SQLite file, `catalog.db`, plus an `item.json` beside each stored item
(so the archive folder still explains itself if the database is ever lost). Schema: [src/catalog.js](../src/catalog.js).

```mermaid
erDiagram
  items ||--o{ files : "kept as"
  items ||--o{ events : "history"
  runs }o--|| items : "found by watchlist"
  items {
    text id PK "source:source_id"
    text watchlist "the watchlist that claimed it"
    text status "skipped | catalogued | restricted | queued | stored | failed"
    text rights_status "open | stated | not-stated | restricted"
    text matched "keywords that matched (JSON)"
    text why "the decision in words"
    text plan "files chosen to download (JSON)"
    int tries
    text review "null | cleared | withdrawn (a person)"
    text review_by_at_note "who, when, why"
    text thumbnail "https picture for the dashboard (schema 3)"
  }
  files {
    text item_id FK
    text name
    text kind "access | master | original | metadata | video"
    text path "relative to archive/"
    text md5_sha1_sha256 "computed on disk"
    text source_md5_sha1 "published by the source"
    int verify_ok "last fixity check"
  }
  runs {
    int id PK
    text watchlist
    int seen_new_matched_stored_failed
    text error
  }
  events {
    int t
    text item_id
    text action "found | skipped | claimed | stored | download-failed | retry | rights-cleared | rights-withdrawn | verified | fixity-failed | bagged"
    text detail
  }
```

## The life of an item

```mermaid
stateDiagram-v2
  [*] --> skipped: no keyword match / outside the dates / excluded word
  [*] --> restricted: source restricts access (record only)
  [*] --> catalogued: record only (YouTube default, copy none, no video file)
  [*] --> queued: matched, rights allow, files chosen
  skipped --> catalogued: another watchlist matches it
  skipped --> queued: another watchlist matches it
  catalogued --> queued: a watchlist with confirmed rights
  queued --> stored: every file arrived and passed its checks
  queued --> queued: download failed (tries < 3)
  queued --> failed: third failure
  stored --> [*]
```

Rules the code enforces:
- **One record per source item** across the whole archive. A second watchlist may *raise* an item (skipped → catalogued → queued) and the change is logged as `claimed`; nothing ever lowers it.
- **`restricted`, `stored` and `failed` are final** for automatic runs. A person decides what happens next.
- **Skipped items are kept** with their reason, so "why isn't this in the archive?" has an answer.
- **Files are only recorded once they pass their checks**; a `.part` file is never in the `files` table.
- **A person's rights review sits beside the status, not in it.** Items kept or queued whose rights are *not stated* or *stated* wait for review. *Cleared* and *withdrawn* are recorded with who, when and a note, in the history and in `item.json`. A withdrawn queued item is never downloaded.
- **Schema changes are migrations.** `catalog.db` carries its version (`PRAGMA user_version`); opening an older one upgrades it in place, one transaction per step (version 2 added the review columns, version 3 the thumbnail). A newer one is refused rather than misread.
- **Nothing is deleted.** `verify` marks a changed or missing file (`verify_ok = 0`, a `fixity-failed` event) and leaves the decision to a person.

## item.json (beside each stored item)

```json
{
  "id": "internet-archive:208464_Garcia_Collection_006195",
  "url": "https://archive.org/details/208464_Garcia_Collection_006195",
  "title": "Home Movie: Garcia Collection: 006195",
  "rights": { "status": "not-stated", "statement": "" },
  "selection": { "watchlist": "texas-home-movies", "matched": ["texas"], "why": "mentions \"texas\"" },
  "retrievedAt": "2026-12-09T02:13:54.618Z",
  "retrievedBy": "burrow-server 0.1.0",
  "files": [{ "name": "…mp4", "kind": "access", "size": 118742647, "md5": "290ef448…", "sha256": "8d1634af…", "sourceChecked": ["md5", "sha1", "size"] }]
}
```

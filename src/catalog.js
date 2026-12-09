'use strict';
// The catalogue: one SQLite file (catalog.db) next to the archive. Every item a watchlist saw is recorded,
// including the ones it skipped and why, so "why is this here?" and "why isn't that?" both have answers.
// Schema and status flow: docs/data-model.md.
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  id            TEXT PRIMARY KEY,           -- "<source>:<source id>", e.g. internet-archive:prelinger_0042
  source        TEXT NOT NULL,
  source_id     TEXT NOT NULL,
  watchlist     TEXT NOT NULL,
  title         TEXT,
  description   TEXT,
  creator       TEXT,
  date          TEXT,                       -- the footage's own date, when known
  published     TEXT,                       -- when the source published it
  url           TEXT,
  rights        TEXT,
  rights_status TEXT,                       -- open | stated | not-stated | restricted
  matched       TEXT,                       -- JSON array of the keywords that matched
  why           TEXT,                       -- the rule decision in words
  status        TEXT NOT NULL,              -- skipped | catalogued | restricted | queued | stored | failed
  tries         INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  plan          TEXT,                       -- JSON: the files chosen to download
  found_at      INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS items_status ON items(status);
CREATE INDEX IF NOT EXISTS items_watchlist ON items(watchlist, status);
CREATE TABLE IF NOT EXISTS files (
  item_id     TEXT NOT NULL REFERENCES items(id),
  name        TEXT NOT NULL,
  kind        TEXT,                         -- access | master | metadata | video
  path        TEXT NOT NULL,                -- relative to the archive folder
  size        INTEGER,
  md5         TEXT, sha1 TEXT, sha256 TEXT, -- computed here, on the bytes on disk
  source_md5  TEXT, source_sha1 TEXT,       -- what the source published, checked at download
  stored_at   INTEGER,
  verified_at INTEGER,
  verify_ok   INTEGER,
  PRIMARY KEY (item_id, name)
);
CREATE TABLE IF NOT EXISTS runs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  watchlist TEXT NOT NULL,
  started   INTEGER NOT NULL,
  finished  INTEGER,
  seen      INTEGER DEFAULT 0, new INTEGER DEFAULT 0, matched INTEGER DEFAULT 0,
  stored    INTEGER DEFAULT 0, failed INTEGER DEFAULT 0,
  error     TEXT
);
CREATE TABLE IF NOT EXISTS events (
  t       INTEGER NOT NULL,
  item_id TEXT,
  action  TEXT NOT NULL,                    -- found | skipped | queued | stored | failed | verified | fixity-failed ...
  detail  TEXT
);
CREATE INDEX IF NOT EXISTS events_item ON events(item_id);
`;
const VERSION = 1;
const STATUSES = ['skipped', 'catalogued', 'restricted', 'queued', 'stored', 'failed'];
const MAX_TRIES = 3;
// Only these can be raised by another watchlist; restricted, stored and failed are final.
const RANK = { skipped: 0, catalogued: 1, queued: 2 };

function openCatalog(file, { now = () => Date.now() } = {}) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const v = db.prepare('PRAGMA user_version').get().user_version;
  if (v > VERSION) throw new Error(`catalog.db is from a newer burrow-server (schema ${v}); update burrow-server first.`);
  if (v < VERSION) db.exec(`PRAGMA user_version = ${VERSION}`);

  const q = {
    get: db.prepare('SELECT * FROM items WHERE id = ?'),
    insert: db.prepare(`INSERT INTO items (id, source, source_id, watchlist, title, description, creator, date, published, url, rights, rights_status, matched, why, status, plan, found_at, updated_at)
      VALUES (:id, :source, :source_id, :watchlist, :title, :description, :creator, :date, :published, :url, :rights, :rights_status, :matched, :why, :status, :plan, :t, :t)`),
    status: db.prepare('UPDATE items SET status = ?, error = ?, updated_at = ? WHERE id = ?'),
    claim: db.prepare(`UPDATE items SET watchlist = :watchlist, rights = :rights, rights_status = :rights_status, matched = :matched, why = :why,
      status = :status, plan = :plan, tries = 0, error = NULL, updated_at = :t WHERE id = :id`),
    fail: db.prepare('UPDATE items SET tries = tries + 1, error = ?, updated_at = ?, status = CASE WHEN tries + 1 >= ? THEN \'failed\' ELSE \'queued\' END WHERE id = ? RETURNING status, tries'),
    queued: db.prepare("SELECT * FROM items WHERE watchlist = ? AND status = 'queued' ORDER BY published DESC, found_at LIMIT ?"),
    file: db.prepare(`INSERT INTO files (item_id, name, kind, path, size, md5, sha1, sha256, source_md5, source_sha1, stored_at, verified_at, verify_ok)
      VALUES (:item_id, :name, :kind, :path, :size, :md5, :sha1, :sha256, :source_md5, :source_sha1, :t, :t, 1)
      ON CONFLICT(item_id, name) DO UPDATE SET kind = excluded.kind, path = excluded.path, size = excluded.size, md5 = excluded.md5, sha1 = excluded.sha1,
        sha256 = excluded.sha256, source_md5 = excluded.source_md5, source_sha1 = excluded.source_sha1, stored_at = excluded.stored_at, verified_at = excluded.verified_at, verify_ok = 1`),
    files: db.prepare('SELECT * FROM files WHERE item_id = ? ORDER BY name'),
    allFiles: db.prepare('SELECT * FROM files ORDER BY item_id, name'),
    verified: db.prepare('UPDATE files SET verified_at = ?, verify_ok = ? WHERE item_id = ? AND name = ?'),
    event: db.prepare('INSERT INTO events (t, item_id, action, detail) VALUES (?, ?, ?, ?)'),
    events: db.prepare('SELECT * FROM events WHERE item_id = ? ORDER BY t'),
    runStart: db.prepare('INSERT INTO runs (watchlist, started) VALUES (?, ?) RETURNING id'),
    runEnd: db.prepare('UPDATE runs SET finished = :t, seen = :seen, new = :new, matched = :matched, stored = :stored, failed = :failed, error = :error WHERE id = :id'),
    lastRun: db.prepare('SELECT * FROM runs WHERE watchlist = ? AND finished IS NOT NULL ORDER BY id DESC LIMIT 1'),
    runs: db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?'),
    counts: db.prepare('SELECT watchlist, status, COUNT(*) AS n FROM items GROUP BY watchlist, status'),
    bytes: db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files FROM files'),
  };

  const event = (itemId, action, detail = '') => q.event.run(now(), itemId, action, typeof detail === 'string' ? detail : JSON.stringify(detail));

  return {
    db,
    has: (id) => !!q.get.get(id),
    get: (id) => q.get.get(id) || null,
    // First sighting of an item. Returns false if the catalogue already has it (nothing changes then).
    add(item, watchlist, decision) {
      const id = `${item.source}:${item.sourceId}`;
      if (q.get.get(id)) return false;
      if (!STATUSES.includes(decision.status)) throw new Error(`Unknown status ${decision.status}`);
      q.insert.run({
        id, source: item.source, source_id: item.sourceId, watchlist, title: item.title ?? null, description: item.description ?? null,
        creator: item.creator ?? null, date: item.date ?? null, published: item.published ?? null, url: item.url ?? null,
        rights: decision.rights?.text ?? item.rights ?? null, rights_status: decision.rights?.status ?? null,
        matched: JSON.stringify(decision.terms || []), why: decision.why ?? null, status: decision.status,
        plan: decision.plan ? JSON.stringify(decision.plan) : null, t: now(),
      });
      event(id, decision.status === 'skipped' ? 'skipped' : 'found', decision.why || '');
      return true;
    },
    // Another watchlist wants an item the catalogue already has. It may raise the item's status
    // (skipped < catalogued < queued), never lower it, and never touches restricted, stored or failed items.
    claim(item, watchlist, decision) {
      const id = `${item.source}:${item.sourceId}`, row = q.get.get(id);
      if (!row || !(RANK[decision.status] > (RANK[row.status] ?? Infinity))) return false;
      q.claim.run({ id, watchlist, rights: decision.rights?.text ?? row.rights, rights_status: decision.rights?.status ?? row.rights_status,
        matched: JSON.stringify(decision.terms || []), why: decision.why ?? null, status: decision.status, plan: decision.plan ? JSON.stringify(decision.plan) : null, t: now() });
      event(id, 'claimed', `${row.watchlist} → ${watchlist}: ${row.status} → ${decision.status} (${decision.why || ''})`);
      return true;
    },
    setStatus(id, status, error = null) {
      if (!STATUSES.includes(status)) throw new Error(`Unknown status ${status}`);
      q.status.run(status, error, now(), id); event(id, status, error || '');
    },
    // A download failed: back to the queue, or 'failed' after MAX_TRIES runs.
    failed(id, error) { const r = q.fail.get(String(error), now(), MAX_TRIES, id); event(id, 'download-failed', String(error)); return r; },
    queued: (watchlist, limit) => q.queued.all(watchlist, limit).map(r => ({ ...r, plan: r.plan ? JSON.parse(r.plan) : [] })),
    addFile(itemId, f) {
      q.file.run({ item_id: itemId, name: f.name, kind: f.kind ?? null, path: f.path, size: f.size ?? null, md5: f.md5 ?? null, sha1: f.sha1 ?? null,
        sha256: f.sha256 ?? null, source_md5: f.sourceMd5 ?? null, source_sha1: f.sourceSha1 ?? null, t: now() });
    },
    files: (itemId) => q.files.all(itemId),
    allFiles: () => q.allFiles.all(),
    markVerified(itemId, name, ok) { q.verified.run(now(), ok ? 1 : 0, itemId, name); event(itemId, ok ? 'verified' : 'fixity-failed', name); },
    event,
    events: (itemId) => q.events.all(itemId),
    startRun: (watchlist) => q.runStart.get(watchlist, now()).id,
    finishRun(id, c = {}, error = null) {
      q.runEnd.run({ id, t: now(), seen: c.seen || 0, new: c.new || 0, matched: c.matched || 0, stored: c.stored || 0, failed: c.failed || 0, error });
    },
    lastRun: (watchlist) => q.lastRun.get(watchlist) || null,
    runs: (n = 10) => q.runs.all(n),
    counts() {
      const out = {};
      for (const r of q.counts.all()) (out[r.watchlist] = out[r.watchlist] || {})[r.status] = r.n;
      return out;
    },
    size: () => q.bytes.get(),
    close: () => db.close(),
  };
}

module.exports = { openCatalog, STATUSES, MAX_TRIES, SCHEMA };

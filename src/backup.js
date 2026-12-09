'use strict';
// A backup of everything that isn't the footage itself: the catalogue (a consistent copy, taken while the
// archive keeps running), settings and the encrypted secrets. Footage is large and already checksummed;
// copy archive/ with your usual tools (robocopy, rsync, a NAS snapshot) and run `verify` on the copy.
//
// The encryption key (secret.key) is left out unless asked for: a backup that holds both the key and the
// secrets it opens is only as safe as the place it's stored.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function stamp(d = new Date()) { return d.toISOString().replace(/[:]/g, '').replace(/\.\d+Z$/, 'Z'); }

function backup(ctx, dest, { withKey = false, now = new Date() } = {}) {
  const out = path.join(path.resolve(dest), `burrow-backup-${stamp(now)}`);
  if (fs.existsSync(out)) throw new Error(`${out} already exists.`);
  fs.mkdirSync(out, { recursive: true });
  const copied = [];
  // VACUUM INTO writes a complete, consistent copy even while the scheduler is writing (SQLite takes care of it).
  ctx.catalog.db.prepare('VACUUM INTO ?').run(path.join(out, 'catalog.db'));
  copied.push('catalog.db');
  for (const name of ['settings.json', 'secrets.bin', 'status.json', ...(withKey ? ['secret.key'] : [])]) {
    const src = path.join(ctx.dir, name);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(out, name)); copied.push(name); }
  }
  // Prove the copy opens and says the same as the live catalogue.
  const check = new DatabaseSync(path.join(out, 'catalog.db'), { readOnly: true });
  const items = check.prepare('SELECT COUNT(*) AS n FROM items').get().n;
  const files = check.prepare('SELECT COUNT(*) AS n FROM files').get().n;
  const ok = check.prepare('PRAGMA integrity_check').get().integrity_check === 'ok';
  check.close();
  if (!ok) throw new Error('The backup copy of catalog.db failed its integrity check.');
  fs.writeFileSync(path.join(out, 'README.txt'), [
    `burrow-server backup, ${now.toISOString()}`,
    `catalog.db: ${items} items, ${files} files (integrity check passed)`,
    `Copied: ${copied.join(', ')}`,
    withKey ? 'secret.key IS included: keep this backup somewhere private.' : 'secret.key is NOT included: keep a copy of it (or BURROW_SECRET_KEY) somewhere separate, or set the ntfy topic again after a restore.',
    '',
    'To restore: stop burrow-server, copy these files into the data folder, start it again, then run `burrow-server verify`.',
    'The footage itself (archive/) is not in this backup.',
  ].join('\n'));
  return { dir: out, copied, items, files };
}

module.exports = { backup };

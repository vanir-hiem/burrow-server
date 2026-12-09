'use strict';
// 0.4.0, running as a real server: Jellyfin NFO files, backups, the dashboard in a container (listening on every
// address but answering only to listed names) and its health check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { DatabaseSync } = require('node:sqlite');
const { startFake, iaItem } = require('./fake-sources');
const { openArchive } = require('../src/app');
const { runWatchlist, archiveRoot } = require('../src/runner');
const { nfo } = require('../src/jellyfin');
const { backup } = require('../src/backup');
const { createDashboard, recordReview } = require('../src/dashboard/server');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');

async function storedArchive(t) {
  const fake = await startFake({ items: [iaItem('dallas_parade', { title: 'Dallas & Fort Worth "parade"', description: 'Floats\u0000 on Main Street', date: '1961-07-04', publicdate: '2026-12-05T00:00:00Z' })] });
  t.after(fake.close);
  const ctx = openArchive(tmp('bs-setup-'), { endpoints: fake.endpoints, retryMs: 1 }); t.after(() => ctx.close());
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0 });
  await runWatchlist(ctx, { id: 'dallas', source: { type: 'internet-archive', query: 'dallas' }, include: ['dallas'] });
  return ctx;
}

// GET with any Host header (fetch can't set one).
const get = (port, p, host) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { Host: host } }, (res) => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', reject);
});

test('jellyfin: a movie.nfo beside each stored item, valid XML, updated by a rights review', async (t) => {
  const ctx = await storedArchive(t);
  const dir = path.join(archiveRoot(ctx), 'dallas', 'dallas_parade');
  const file = path.join(dir, 'movie.nfo');
  assert.ok(fs.existsSync(file), 'written when the item is stored');
  const xml = fs.readFileSync(file, 'utf8');
  assert.match(xml, /<title>Dallas &amp; Fort Worth &quot;parade&quot;<\/title>/);
  assert.match(nfo({ id: 'x:1', source: 'feed', title: 'A <b>bold</b> title', matched: '[]' }), /<title>A &lt;b&gt;bold&lt;\/b&gt; title<\/title>/);
  assert.ok(!xml.includes('\u0000'), 'characters XML cannot hold are dropped');
  assert.match(xml, /<year>1961<\/year>\s*<premiered>1961-07-04<\/premiered>/);
  assert.match(xml, /<studio>Internet Archive<\/studio>/);
  assert.match(xml, /<tag>dallas<\/tag>/);
  assert.match(xml, /<uniqueid type="burrow" default="true">internet-archive:dallas_parade<\/uniqueid>/);

  recordReview(ctx, 'internet-archive:dallas_parade', { decision: 'cleared', by: 'A. Archivist', note: '' });
  assert.match(fs.readFileSync(file, 'utf8'), /Rights review: cleared by A\. Archivist\./);
  assert.ok(!fs.existsSync(`${file}.bak`), 'no backup copy left in the media folder');

  // Jellyfin splits names at / and |, so each credit stays one name.
  const credits = nfo({ id: 'x:1', source: 'commons', title: 't', creator: 'J. Stuart Blackton and/or Albert E. Smith; Edison / Vitagraph', matched: '[]' });
  assert.match(credits, /<credits>J\. Stuart Blackton or Albert E\. Smith<\/credits>/);
  assert.match(credits, /<credits>Edison, Vitagraph<\/credits>/);

  // Long rights text is cut in the NFO only.
  assert.match(nfo({ id: 'x:1', source: 'loc', title: 't', rights_status: 'stated', rights: 'r'.repeat(500), matched: '[]' }), /r{300}…\)/);
});

test('backup: a consistent catalogue copy with settings and secrets; the key only when asked', async (t) => {
  const ctx = await storedArchive(t);
  ctx.config.setSecrets({ ntfy: 'secret-topic' });
  const dest = tmp('bs-bak-');
  const r = backup(ctx, dest, { now: new Date('2026-12-08T10:00:00Z') });
  assert.equal(path.basename(r.dir), 'burrow-backup-2026-12-08T100000Z');
  assert.deepEqual(r.copied, ['catalog.db', 'settings.json', 'secrets.bin']);
  assert.ok(!fs.existsSync(path.join(r.dir, 'secret.key')), 'the key is left out by default');
  const db = new DatabaseSync(path.join(r.dir, 'catalog.db'), { readOnly: true });
  assert.equal(db.prepare("SELECT status FROM items WHERE id = 'internet-archive:dallas_parade'").get().status, 'stored');
  db.close();
  assert.ok(!fs.readFileSync(path.join(r.dir, 'secrets.bin')).includes('secret-topic'), 'secrets stay encrypted');
  assert.throws(() => backup(ctx, dest, { now: new Date('2026-12-08T10:00:00Z') }), /already exists/, 'never overwrites a backup');
  const withKey = backup(ctx, dest, { withKey: true, now: new Date('2026-12-08T11:00:00Z') });
  assert.ok(withKey.copied.includes('secret.key') || !fs.existsSync(path.join(ctx.dir, 'secret.key')));
});

test('dashboard in a container: every address only with named hosts; health says nothing private', async (t) => {
  const ctx = await storedArchive(t);
  assert.throws(() => createDashboard(ctx, { host: '0.0.0.0', port: 0 }), /--allow-host/);

  const dash = createDashboard(ctx, { host: '0.0.0.0', port: 0, allowHosts: ['archive.local:8420'] });
  const { port, url } = await dash.listen(); t.after(() => dash.close());
  assert.equal(url, 'http://archive.local:8420/');
  assert.equal((await get(port, '/api/health', 'archive.local:8420')).status, 200, 'a listed name works');
  assert.equal((await get(port, '/api/health', `127.0.0.1:${port}`)).status, 200, 'the container\'s own check works');
  assert.equal((await get(port, '/api/health', 'evil.example:8420')).status, 421, 'anything else is turned away');
  const h = JSON.parse((await get(port, '/api/health', `localhost:${port}`)).body);
  assert.deepEqual(Object.keys(h).sort(), ['ok', 'running', 'version']);
  assert.equal(h.version, require('../package.json').version);
});

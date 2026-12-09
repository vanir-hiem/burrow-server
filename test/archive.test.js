'use strict';
// End-to-end against a local fake archive.org and YouTube: downloads, checksums, resume, dedupe, fixity, scheduler.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake, iaItem, bytes, md5, sha1 } = require('./fake-sources');
const { openArchive } = require('../src/app');
const { runWatchlist, verifyAll } = require('../src/runner');
const { fetchFile, FixityError } = require('../src/download');
const scheduler = require('../src/scheduler');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');

function archive(fake) {
  const ctx = openArchive(tmp('bs-arc-'), { endpoints: fake.endpoints, retryMs: 1 });
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0 });
  return ctx;
}

test('download: checksums match, a dropped download resumes, a bad checksum never becomes a file', async (t) => {
  const it = iaItem('film1', { title: 'Film', size: 200000 });
  const fake = await startFake({ items: [it] }); t.after(fake.close);
  const dir = tmp('bs-dl-'), dest = path.join(dir, 'film1.mp4'), blob = it.blobs['film1.mp4'];
  const expected = { size: blob.length, md5: md5(blob), sha1: sha1(blob) };
  const url = `${fake.base}/download/film1/film1.mp4`;

  fake.state.dropAfter = 70000; // the connection drops partway
  await assert.rejects(fetchFile({ url, dest, expected }));
  assert.equal(fs.statSync(`${dest}.part`).size, 70000, 'the partial download is kept');
  const h = await fetchFile({ url, dest, expected });
  assert.equal(h.md5, expected.md5); assert.deepEqual(h.checked, ['md5', 'sha1', 'size']);
  assert.ok(!fs.existsSync(`${dest}.part`));
  assert.ok(fake.state.hits.length >= 2);

  await assert.rejects(fetchFile({ url, dest: path.join(dir, 'bad.mp4'), expected: { ...expected, md5: '0'.repeat(32) } }), FixityError);
  assert.ok(!fs.existsSync(path.join(dir, 'bad.mp4')) && !fs.existsSync(path.join(dir, 'bad.mp4.part')));
  await assert.rejects(fetchFile({ url, dest: path.join(dir, 'big.mp4'), expected, maxBytes: 1000 }), /limit per item/);
});

test('internet archive watchlist: keeps matches with provenance, records restricted and skipped items', async (t) => {
  const fake = await startFake({ items: [
    iaItem('dallas_parade', { title: 'Dallas parade', date: '1961', publicdate: '2026-12-05T00:00:00Z', licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/', seed: 1 }),
    iaItem('tv_news', { title: 'Dallas evening news', publicdate: '2026-12-04T00:00:00Z', restricted: true, seed: 2 }),
    iaItem('ohio_fair', { title: 'Ohio county fair', publicdate: '2026-12-03T00:00:00Z', seed: 3 }),
    iaItem('dallas_bad', { title: 'Dallas skyline', publicdate: '2026-12-02T00:00:00Z', corrupt: true, seed: 4 }),
  ] }); t.after(fake.close);
  const ctx = archive(fake); t.after(() => ctx.close());
  const w = { id: 'dallas', source: { type: 'internet-archive', query: 'dallas' }, include: ['dallas'] };

  const dry = await runWatchlist(ctx, w, { dryRun: true });
  assert.equal(dry.preview.length, 4); assert.equal(ctx.catalog.runs().length, 0, 'a dry run writes nothing');

  const r = await runWatchlist(ctx, w);
  assert.deepEqual(r.counts, { seen: 4, new: 4, matched: 3, stored: 1, failed: 1 });
  const st = (id) => ctx.catalog.get(`internet-archive:${id}`);
  assert.equal(st('dallas_parade').status, 'stored');
  assert.equal(st('dallas_parade').rights_status, 'open');
  assert.equal(st('tv_news').status, 'restricted');
  assert.equal(st('ohio_fair').status, 'skipped'); assert.equal(st('ohio_fair').why, 'none of the keywords');
  assert.equal(st('dallas_bad').status, 'queued', 'a checksum failure goes back to the queue');

  const folder = path.join(ctx.dir, 'archive', 'dallas', 'dallas_parade');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['dallas_parade.mp4', 'dallas_parade_meta.xml', 'item.json', 'movie.nfo']);
  const side = JSON.parse(fs.readFileSync(path.join(folder, 'item.json'), 'utf8'));
  assert.deepEqual(side.selection.matched, ['dallas']);
  assert.equal(side.files[0].sourceChecked.includes('md5'), true);
  assert.equal(side.rights.status, 'open');
  assert.ok(!fake.state.hits.some(h => h.includes('tv_news.mp4')), 'never asks for a restricted file');

  // Next run: nothing new is re-processed; the corrupted one keeps failing and gives up after 3 tries.
  const r2 = await runWatchlist(ctx, w); assert.equal(r2.counts.new, 0);
  await runWatchlist(ctx, w);
  assert.equal(st('dallas_bad').status, 'failed');
  assert.ok(ctx.store.get('cursor.dallas'), 'remembers how far it has looked');

  // Fixity: change a stored byte and verify notices.
  assert.deepEqual(await verifyAll(ctx), { ok: 2, bad: 0, missing: 0 });
  const f = path.join(folder, 'dallas_parade.mp4'); const b = fs.readFileSync(f); b[10] ^= 0xff; fs.writeFileSync(f, b);
  assert.deepEqual(await verifyAll(ctx), { ok: 1, bad: 1, missing: 0 });
  assert.ok(ctx.catalog.events('internet-archive:dallas_parade').some(e => e.action === 'fixity-failed'));
});

test('youtube watchlist: catalogue only unless rights are confirmed; yt-dlp is handed the link', async (t) => {
  const videos = [
    { id: 'aaaaaaaaaa1', title: 'Fair Park opening - October 1963', published: '2026-12-08T00:00:00Z', description: 'WFAA Collection' },
    { id: 'aaaaaaaaaa2', title: 'Dallas skyline - 1989', published: '2026-12-07T00:00:00Z' },
    { id: 'aaaaaaaaaa3', title: 'Houston traffic - 1970', published: '2026-12-06T00:00:00Z' },
  ];
  const fake = await startFake({ videos }); t.after(fake.close);
  const ctx = archive(fake); t.after(() => ctx.close());
  const channel = 'UC' + 'a'.repeat(22);
  const r = await runWatchlist(ctx, { id: 'jones', source: { type: 'youtube', channel }, include: ['dallas', 'fair park'], before: '1985' });
  assert.deepEqual([r.counts.matched, r.counts.stored], [1, 0]);
  assert.equal(ctx.catalog.get('youtube:aaaaaaaaaa1').status, 'catalogued');
  assert.match(ctx.catalog.get('youtube:aaaaaaaaaa2').why, /dated 1989/);

  // With rights confirmed, the file comes from yt-dlp (stubbed here) and is hashed on arrival.
  const calls = [];
  ctx.run = async (cmd, args) => { calls.push([cmd, args]); const out = args[args.indexOf('-o') + 1].replace('%(id)s', 'aaaaaaaaaa1').replace('%(ext)s', 'mkv'); fs.writeFileSync(out, bytes(1000, 9)); return { ok: true, out: '', err: '' }; };
  const ctx2w = { id: 'jones-owned', source: { type: 'youtube', channel }, include: ['fair park'], download: true, rightsConfirmed: true };
  const r2 = await runWatchlist(ctx, ctx2w);
  assert.equal(r2.counts.stored, 1);
  assert.equal(calls[0][0], 'yt-dlp'); assert.ok(calls[0][1].includes('https://www.youtube.com/watch?v=aaaaaaaaaa1'));
  assert.equal(ctx.catalog.files('youtube:aaaaaaaaaa1')[0].sha256.length, 64);
});

test('scheduler: runs what is due, then waits; a failing source raises one problem and clears it', async (t) => {
  const fake = await startFake({ items: [iaItem('dallas_parade', { title: 'Dallas parade', publicdate: '2026-12-05T00:00:00Z' })] }); t.after(fake.close);
  const alerts = [];
  const ctx = openArchive(tmp('bs-sch-'), { endpoints: fake.endpoints, retryMs: 1, transports: [(e) => alerts.push(e)] }); t.after(() => ctx.close());
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0, watchlists: [{ id: 'dallas', source: { type: 'internet-archive', query: 'dallas' }, include: ['dallas'], everyHours: 6 }] });

  const s1 = await scheduler.tick(ctx);
  assert.equal(s1.counts.dallas.stored, 1);
  assert.ok(fs.existsSync(path.join(ctx.dir, 'status.json')));
  const hits = fake.state.hits.length;
  await scheduler.tick(ctx);
  assert.equal(fake.state.hits.length, hits, 'not due again for 6 hours');

  fake.state.down = true;
  const later = Date.now() + 7 * 3600e3;
  await scheduler.tick(ctx, { now: later });
  assert.equal(ctx.notify.getProblems().length, 0, 'one failure is not a problem yet');
  ctx.catalog.db.exec('UPDATE runs SET finished = finished - 8 * 3600000');
  await scheduler.tick(ctx, { now: later + 7 * 3600e3 });
  assert.equal(ctx.notify.getProblems()[0].key, 'source:dallas');
  fake.state.down = false;
  ctx.catalog.db.exec('UPDATE runs SET finished = finished - 8 * 3600000');
  await scheduler.tick(ctx, { now: later + 14 * 3600e3 });
  assert.equal(ctx.notify.getProblems().length, 0, 'cleared by the next good run');
  assert.ok(alerts.some(e => e.kind === 'resolved'));
});

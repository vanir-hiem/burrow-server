'use strict';
// The sources added in 0.3.0 (Library of Congress, Wikimedia Commons, any RSS/Atom feed), the shared rights rule
// and the retry on brief outages. End-to-end against the local stand-ins in fake-sources.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake, locItem, commonsFile, bytes } = require('./fake-sources');
const { openArchive, retrying } = require('../src/app');
const { runWatchlist, validate, withDefaults, archiveRoot } = require('../src/runner');
const { classify } = require('../src/rights');
const feedSource = require('../src/sources/feed');
const { SOURCE_TYPES } = require('../src/sources');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');

function archive(fake) {
  const ctx = openArchive(tmp('bs-src-'), { endpoints: fake.endpoints, retryMs: 1 });
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0 });
  return ctx;
}

test('rights: one rule for every source', () => {
  assert.equal(classify('http://creativecommons.org/licenses/by/4.0/').status, 'open');
  assert.equal(classify('CC BY-SA 4.0').status, 'open');
  assert.equal(classify('Public domain').status, 'open');
  assert.equal(classify('PD-USGov').status, 'open');
  assert.equal(classify('This film is not in the public domain.').status, 'stated');
  assert.equal(classify('All rights reserved. Public domain footage used under licence.').status, 'stated');
  assert.equal(classify('No known restrictions on publication.').status, 'stated', 'a person reads anything else');
  assert.equal(classify('').status, 'not-stated');
});

test('every source type checks its own settings', () => {
  assert.deepEqual(SOURCE_TYPES, ['internet-archive', 'youtube', 'loc', 'commons', 'feed']);
  const v = (source, extra = {}) => validate(withDefaults({ id: 'w', source, ...extra }));
  assert.deepEqual(v({ type: 'loc', query: 'galveston' }), []);
  assert.deepEqual(v({ type: 'loc', collection: 'national-screening-room' }), []);
  assert.match(v({ type: 'loc' }).join(), /source\.query/);
  assert.match(v({ type: 'loc', query: 'x', collection: 'Not A Slug!' }).join(), /source\.collection/);
  assert.deepEqual(v({ type: 'commons', category: 'Videos of Galveston' }), []);
  assert.match(v({ type: 'commons', category: 'A', search: 'b' }).join(), /either category/);
  assert.match(v({ type: 'commons' }).join(), /either category/);
  assert.deepEqual(v({ type: 'feed', url: 'https://museum.example/films.rss' }), []);
  assert.match(v({ type: 'feed', url: 'javascript:alert(1)' }).join(), /source\.url/);
  assert.match(v({ type: 'feed', url: 'https://x.example/f' }, { download: true }).join(), /rightsConfirmed/);
  assert.match(v({ type: 'flickr' }).join(), /source\.type: one of internet-archive, youtube, loc, commons, feed/);
});

test('library of congress: keeps the viewing copy and LoC\'s record, never asks for restricted files', async (t) => {
  const fake = await startFake({ loc: [
    locItem('00694267', { title: 'Panorama of Galveston power house', date: '1900', seed: 1 }),
    locItem('00694301', { title: 'Searching ruins on Broadway, Galveston', date: '1900', downloadRestricted: true, seed: 2 }),
    locItem('99000001', { title: 'Niagara Falls', date: '1901', seed: 3 }),
    locItem('99000002', { title: 'Galveston beach', date: '1950', seed: 4 }),
  ] }); t.after(fake.close);
  const ctx = archive(fake); t.after(() => ctx.close());
  const w = { id: 'galveston', source: { type: 'loc', query: 'galveston' }, include: ['galveston'], before: '1930' };

  const r = await runWatchlist(ctx, w);
  assert.deepEqual(r.counts, { seen: 4, new: 4, matched: 2, stored: 1, failed: 0 });
  const kept = ctx.catalog.get('loc:00694267');
  assert.equal(kept.status, 'stored');
  assert.equal(kept.rights_status, 'stated', 'LoC\'s statement goes to a person');
  assert.equal(kept.thumbnail, 'https://tile.loc.gov/storage-services/service/mbrs/ntscrm/00694267/00694267.gif', 'protocol-relative links become https');
  assert.deepEqual(ctx.catalog.files('loc:00694267').map(f => [f.name, f.kind]), [['00694267.mp4', 'access'], ['loc-item.json', 'metadata']]);
  const dir = path.join(archiveRoot(ctx), 'galveston', '00694267');
  assert.deepEqual(fs.readFileSync(path.join(dir, '00694267.mp4')), fake.state.files['00694267.mp4']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'item.json'))).rights.statement, 'No known restrictions on publication.');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'loc-item.json'))).item.title, 'Panorama of Galveston power house');

  assert.equal(ctx.catalog.get('loc:00694301').status, 'restricted');
  assert.ok(!fake.state.hits.some(h => h.includes('00694301.m')), 'a restricted file is never requested');
  assert.equal(ctx.catalog.get('loc:99000002').status, 'skipped');
  assert.match(ctx.catalog.get('loc:99000002').why, /dated 1950, after 1930/);

  // copy: both adds the QuickTime master.
  const both = await runWatchlist(ctx, { id: 'galveston-masters', source: { type: 'loc', query: 'niagara' }, include: ['niagara'], copy: 'both' }, { dryRun: true });
  assert.deepEqual(both.preview.find(p => p.status === 'queued').files, ['99000001.mp4', '99000001.mov', 'loc-item.json']);
});

test('wikimedia commons: follows a category, checks Commons\' SHA-1, rules out categories', async (t) => {
  const fake = await startFake({ commons: [
    commonsFile('Galveston seawall construction 1905.webm', { categories: ['Galveston, Texas', 'Videos of Texas'], date: '1905', seed: 1 }),
    commonsFile('Galveston pier 1965.webm', { categories: ['Galveston, Texas'], seed: 2, badSha1: true }),
    commonsFile('Galveston night 1978.webm', { categories: ['Pornographic videos'], seed: 3 }),
    commonsFile('Galveston harbour 1960.webm', { copyrighted: 'False', licence: 'Public domain', licenceUrl: '', categories: ['Galveston, Texas'], seed: 4 }),
  ] }); t.after(fake.close);
  const ctx = archive(fake); t.after(() => ctx.close());
  const w = { id: 'galveston-commons', source: { type: 'commons', category: 'Videos of Galveston' }, exclude: ['pornographic'] };

  const r = await runWatchlist(ctx, w);
  assert.equal(fake.state.commonsQueries[0].gcmtitle, 'Category:Videos of Galveston');
  assert.deepEqual(r.counts, { seen: 4, new: 4, matched: 3, stored: 2, failed: 1 });
  const ok = ctx.catalog.files('commons:Galveston seawall construction 1905.webm')[0];
  assert.equal(ok.source_sha1, ok.sha1, 'checked against Commons\' own SHA-1');
  assert.equal(ctx.catalog.get('commons:Galveston seawall construction 1905.webm').rights_status, 'open');
  assert.equal(ctx.catalog.get('commons:Galveston seawall construction 1905.webm').date, '1905');
  assert.equal(ctx.catalog.get('commons:Galveston harbour 1960.webm').rights_status, 'open');
  assert.equal(ctx.catalog.get('commons:Galveston pier 1965.webm').status, 'queued', 'a bad checksum is tried again later');
  assert.equal(ctx.catalog.files('commons:Galveston pier 1965.webm').length, 0, 'and never becomes an archive file');
  assert.match(ctx.catalog.get('commons:Galveston night 1978.webm').why, /excluded: mentions "pornographic"/);
  assert.ok(!JSON.parse(ctx.catalog.db.prepare("SELECT plan FROM items WHERE id = 'commons:Galveston pier 1965.webm'").get().plan)[0].url.includes('utm_'), 'tracking parameters are dropped');
});

test('feeds: videos kept only with an open licence or confirmed rights; a placeholder length is not a check', async (t) => {
  const fake = await startFake({
    rssEntries: [
      { guid: 'film-1', title: 'Fair Park opening day, 1936', file: 'film-1.mp4', rights: 'CC BY 4.0' },
      { guid: 'film-2', title: 'Fair Park midway, 1950', file: 'film-2.mp4' },
      { guid: 'film-3', title: 'Fair Park poster scan', file: null, rights: 'CC BY 4.0' },
      { guid: 'https://museum.example/films/4?x=1', title: 'Fair Park at night, 1962', file: 'film-4/format=h.264', type: 'video/h264', rights: 'Public domain' },
    ],
    files: { 'film-1.mp4': bytes(20000, 1), 'film-2.mp4': bytes(20000, 2), 'film-4/format=h.264': bytes(15000, 4) },
  }); t.after(fake.close);
  const ctx = archive(fake); t.after(() => ctx.close());
  const w = { id: 'museum', source: { type: 'feed', url: `${fake.base}/rss.xml` }, include: ['fair park'] };

  const r = await runWatchlist(ctx, w);
  assert.deepEqual(r.counts, { seen: 4, new: 4, matched: 4, stored: 2, failed: 0 });
  const byTitle = Object.fromEntries(ctx.catalog.list({ watchlist: 'museum' }).rows.map(x => [x.title, x]));
  assert.equal(byTitle['Fair Park opening day, 1936'].status, 'stored', 'stored even though the feed says length=111111');
  assert.equal(byTitle['Fair Park opening day, 1936'].date, '1936');
  assert.equal(byTitle['Fair Park midway, 1950'].status, 'catalogued');
  assert.match(byTitle['Fair Park midway, 1950'].why, /no open licence, so catalogue only/);
  assert.match(byTitle['Fair Park poster scan'].why, /no video file/);
  const night = byTitle['Fair Park at night, 1962'];
  assert.match(night.source_id, /^127\.0\.0\.1:\d+-[0-9a-f]{16}$/, 'a long guid becomes a short stable id');
  assert.deepEqual(ctx.catalog.files(night.id).map(f => f.name), [`${night.source_id.replace(/:/g, '_')}.mp4`], 'named after the entry, typed from its MIME type');

  // The operator says they hold the rights: the unlicensed film is kept too, and says so.
  const ctx2 = archive(fake); t.after(() => ctx2.close());
  await runWatchlist(ctx2, { ...w, download: true, rightsConfirmed: true });
  const midway = ctx2.catalog.list({ watchlist: 'museum', q: 'midway' }).rows[0];
  assert.equal(midway.status, 'stored');
  assert.match(ctx2.catalog.get(midway.id).rights, /Rights confirmed by this archive's operator/);
});

test('feeds: Atom, CDATA and unsafe links', () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Films</title><rights>CC BY 4.0</rights>
    <entry><id>tag:museum.example,2026:7</id><title type="html"><![CDATA[Dallas &amp; Fort Worth, 1958]]></title>
      <link rel="alternate" href="javascript:alert(1)"/><link rel="enclosure" type="video/webm" href="https://cdn.museum.example/7.webm" length="1234"/>
      <published>2026-11-30T10:00:00Z</published><author><name>Museum</name></author><category term="Texas"/></entry></feed>`;
  const [e] = feedSource.parseFeed(xml, 'https://museum.example/atom');
  assert.equal(e.title, 'Dallas & Fort Worth, 1958');
  assert.equal(e.rights, 'CC BY 4.0', 'the feed\'s rights apply to its entries');
  assert.equal(e.url, 'https://cdn.museum.example/7.webm', 'a javascript: link is dropped');
  assert.deepEqual(e.file, { url: 'https://cdn.museum.example/7.webm', type: 'video/webm', size: 1234 });
  assert.deepEqual(e.subjects, ['Texas']);
  assert.equal(e.published, '2026-11-30T10:00:00.000Z');
});

test('retry: dropped connections and busy sites are tried again, other errors are not', async () => {
  const flaky = (fails, err) => { let n = 0; const f = async () => { n++; if (n <= fails) throw err; return 'ok'; }; f.calls = () => n; return f; };
  const net = flaky(2, Object.assign(new Error('terminated'), {}));
  assert.equal(await retrying(net, { baseMs: 1 })('u'), 'ok'); assert.equal(net.calls(), 3);
  const busy = flaky(1, Object.assign(new Error('HTTP 503'), { status: 503 }));
  assert.equal(await retrying(busy, { baseMs: 1 })('u'), 'ok');
  const gone = flaky(5, Object.assign(new Error('HTTP 404'), { status: 404 }));
  await assert.rejects(retrying(gone, { baseMs: 1 })('u'), /404/); assert.equal(gone.calls(), 1);
  const down = flaky(5, Object.assign(new Error('HTTP 503'), { status: 503 }));
  await assert.rejects(retrying(down, { baseMs: 1 })('u'), /503/); assert.equal(down.calls(), 3, 'gives up after three tries');
});

'use strict';
// Unit tests: keyword rules, the Internet Archive and YouTube readers, the catalogue.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rules = require('../src/rules');
const ia = require('../src/sources/internet-archive');
const yt = require('../src/sources/youtube');
const { openCatalog } = require('../src/catalog');
const { validate, withDefaults } = require('../src/runner');
const { feed } = require('./fake-sources');

const item = (o) => ({ title: '', description: '', subjects: [], creator: '', ...o });

test('rules: whole words, phrases and wildcards', () => {
  const w = { include: ['dallas', 'fair park', 'texa*'] };
  assert.equal(rules.match(item({ title: 'Parade in Dallas' }), w).match, true);
  assert.equal(rules.match(item({ title: 'Dallasite moves away' }), w).match, false, 'whole words only');
  assert.deepEqual(rules.match(item({ description: 'Opening day at Fair  Park' }), w).terms, ['fair park']);
  assert.deepEqual(rules.match(item({ subjects: ['Texans'] }), w).terms, ['texa*']);
  assert.equal(rules.match(item({ title: 'Houston' }), w).why, 'none of the keywords');
});

test('rules: exclude wins, and no keywords keeps everything', () => {
  const w = { include: ['dallas'], exclude: ['football'] };
  const r = rules.match(item({ title: 'Dallas football highlights' }), w);
  assert.equal(r.match, false); assert.match(r.why, /excluded: mentions "football"/);
  assert.equal(rules.match(item({ title: 'Anything' }), {}).match, true);
});

test('rules: date limits, with a note when the item has no date', () => {
  const w = { include: ['dallas'], after: '1950', before: '1979-12-31' };
  assert.equal(rules.match(item({ title: 'Dallas', date: '1963-11-22' }), w).match, true);
  assert.match(rules.match(item({ title: 'Dallas', date: '1988' }), w).why, /dated 1988, after 1979-12-31/);
  assert.match(rules.match(item({ title: 'Dallas', date: '1949-05' }), w).why, /before 1950/);
  const unknown = rules.match(item({ title: 'Dallas' }), w);
  assert.equal(unknown.match, true); assert.match(unknown.why, /no date on the item/);
});

test('internet archive: search asks for newest first, only what is new since last time', () => {
  const u = new URL(ia.searchUrl({ query: 'collection:prelinger', mediatype: 'movies' }, { since: '2026-12-01T00:00:00Z', rows: 50, page: 2 }));
  assert.equal(u.searchParams.get('q'), '(collection:prelinger) AND mediatype:(movies) AND publicdate:[2026-12-01T00:00:00Z TO null]');
  assert.equal(u.searchParams.get('sort[]'), 'publicdate desc');
  assert.equal(u.searchParams.get('page'), '2');
  assert.ok(u.searchParams.getAll('fl[]').includes('licenseurl'));
});

test('internet archive: rights are open, stated, not stated or restricted', () => {
  assert.equal(ia.rights({ metadata: { licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/' } }).status, 'open');
  assert.equal(ia.rights({ metadata: { rights: 'Copyright WFAA; research use only' } }).status, 'stated');
  assert.equal(ia.rights({ metadata: {} }).status, 'not-stated');
  assert.equal(ia.rights({ metadata: { 'access-restricted-item': 'true', licenseurl: 'http://creativecommons.org/licenses/by/4.0/' } }).status, 'restricted');
});

test('internet archive: picks the h.264 access copy, the originals, never private files or thumbnails', () => {
  const meta = { metadata: { identifier: 'film1' }, files: [
    { name: 'film1.mov', source: 'original', format: 'QuickTime', size: '900', md5: 'a' },
    { name: 'film1_512kb.mp4', source: 'derivative', format: '512Kb MPEG4', size: '50' },
    { name: 'film1.mp4', source: 'derivative', format: 'h.264', size: '100', md5: 'b', sha1: 'c' },
    { name: 'film1.thumbs/film1_0001.jpg', source: 'derivative', format: 'Thumbnail', size: '1' },
    { name: 'film1_meta.xml', source: 'original', format: 'Metadata', size: '5' },
    { name: 'film1_hidden.mp4', source: 'original', format: 'MPEG4', private: 'true' },
  ] };
  assert.deepEqual(ia.pickFiles(meta, 'access').map(f => [f.name, f.kind]), [['film1.mp4', 'access'], ['film1_meta.xml', 'metadata']]);
  assert.deepEqual(ia.pickFiles(meta, 'master').map(f => f.name), ['film1.mov', 'film1_meta.xml']);
  assert.deepEqual(ia.pickFiles(meta, 'both').map(f => f.name), ['film1.mp4', 'film1.mov', 'film1_meta.xml']);
  assert.deepEqual(ia.pickFiles(meta, 'none'), []);
  assert.equal(ia.pickFiles(meta, 'access')[0].url, 'https://archive.org/download/film1/film1.mp4');
});

test('youtube: reads the channel feed, decodes text, takes the year from the title', () => {
  const v = yt.parseFeed(feed([{ id: 'abc123def45', title: 'Fair Park &amp; State Fair - October 1963', published: '2026-12-08T20:30:20+00:00', description: 'WFAA Collection' }]));
  assert.equal(v.length, 1);
  assert.equal(v[0].title, 'Fair Park & State Fair - October 1963');
  assert.equal(v[0].date, '1963');
  assert.equal(v[0].creator, 'Test Film Archive');
  assert.equal(v[0].url, 'https://www.youtube.com/watch?v=abc123def45');
  assert.equal(yt.yearFromTitle('No year here'), null);
});

test('youtube: channel ids and links resolve without a network call', async () => {
  const id = 'UC525GtyXp_qqNW4ptnVTn2Q';
  const never = () => { throw new Error('no network expected'); };
  assert.equal(await yt.resolveChannel(never, id), id);
  assert.equal(await yt.resolveChannel(never, `https://www.youtube.com/channel/${id}/videos`), id);
  await assert.rejects(yt.resolveChannel(never, 'not a channel'), /channel id/);
});

test('watchlists: problems are explained, and YouTube downloads need confirmed rights', () => {
  assert.deepEqual(validate(withDefaults({ id: 'ok', source: { type: 'internet-archive', query: 'texas' } })), []);
  assert.match(validate(withDefaults({ id: 'Bad Id', source: { type: 'internet-archive', query: 'x' } })).join(), /lower-case/);
  assert.match(validate(withDefaults({ id: 'y', source: { type: 'youtube', channel: 'UC' + 'a'.repeat(22) }, download: true })).join(), /rightsConfirmed/);
  assert.match(validate(withDefaults({ id: 'z', source: { type: 'internet-archive', query: 'x' }, copy: 'everything' })).join(), /copy/);
});

test('catalogue: an item is recorded once; failed downloads retry three times', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-cat-'));
  const c = openCatalog(path.join(dir, 'catalog.db'));
  const it = { source: 'internet-archive', sourceId: 'film1', title: 'Film' };
  assert.equal(c.add(it, 'w', { status: 'queued', terms: ['texas'], why: 'mentions "texas"', plan: [{ name: 'a' }] }), true);
  assert.equal(c.add(it, 'w', { status: 'skipped', why: 'x' }), false, 'second sighting changes nothing');
  assert.equal(c.queued('w', 10)[0].plan[0].name, 'a');
  assert.equal(c.failed('internet-archive:film1', 'timeout').status, 'queued');
  assert.equal(c.failed('internet-archive:film1', 'timeout').status, 'queued');
  assert.equal(c.failed('internet-archive:film1', 'timeout').status, 'failed');
  assert.deepEqual(c.counts(), { w: { failed: 1 } });
  assert.deepEqual(c.events('internet-archive:film1').map(e => e.action), ['found', 'download-failed', 'download-failed', 'download-failed']);
  assert.throws(() => c.setStatus('internet-archive:film1', 'deleted'), /Unknown status/);
  c.close();
});

test('catalogue: another watchlist can raise an item, never lower it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-cat-'));
  const c = openCatalog(path.join(dir, 'catalog.db'));
  const it = { source: 'youtube', sourceId: 'v1', title: 'Fair Park - 1963' };
  c.add(it, 'a', { status: 'skipped', why: 'none of the keywords' });
  assert.equal(c.claim(it, 'b', { status: 'catalogued', terms: ['fair park'], why: 'mentions "fair park"' }), true);
  assert.equal(c.claim(it, 'c', { status: 'skipped', why: 'x' }), false, 'never lowered');
  assert.equal(c.claim(it, 'd', { status: 'queued', terms: ['fair park'], why: 'owned', plan: [{ name: 'video' }] }), true);
  assert.equal(c.get('youtube:v1').watchlist, 'd');
  c.setStatus('youtube:v1', 'stored');
  assert.equal(c.claim(it, 'e', { status: 'queued', why: 'again' }), false, 'stored items are final');
  assert.match(c.events('youtube:v1').find(e => e.action === 'claimed').detail, /a → b: skipped → catalogued/);
  c.close();
});

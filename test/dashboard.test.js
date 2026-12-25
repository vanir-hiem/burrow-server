'use strict';
// The dashboard's API and its safety checks, against a real archive on a local fake source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { startFake, iaItem } = require('./fake-sources');
const { openArchive } = require('../src/app');
const { runWatchlist } = require('../src/runner');
const { createDashboard } = require('../src/dashboard/server');
const { openCatalog, SCHEMA, VERSION } = require('../src/catalog');

process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

async function setup(t) {
  const fake = await startFake({ items: [
    iaItem('parade', { title: 'Dallas parade', publicdate: '2026-12-05T00:00:00Z', seed: 1 }),
    iaItem('xss', { title: 'Dallas <img src=x onerror=alert(1)>', publicdate: '2026-12-04T00:00:00Z', seed: 2 }),
    iaItem('openfilm', { title: 'Dallas open film', publicdate: '2026-12-03T00:00:00Z', licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/', seed: 3 }),
    iaItem('later', { title: 'Dallas later', publicdate: '2026-12-02T00:00:00Z', seed: 4 }),
  ] });
  const ctx = openArchive(tmp('bs-dash-'), { endpoints: fake.endpoints, retryMs: 1 });
  const w = { id: 'dallas', name: 'Dallas films', source: { type: 'internet-archive', query: 'dallas' }, include: ['dallas'], maxPerRun: 3 };
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0, watchlists: [w] });
  await runWatchlist(ctx, w);
  const dash = createDashboard(ctx, { port: 0 });
  const { url, port } = await dash.listen();
  t.after(async () => { await dash.close(); ctx.close(); await fake.close(); });
  const origin = `http://127.0.0.1:${port}`;
  const post = (p, body, headers = {}) => fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Burrow-Token': dash.token, ...headers }, body: JSON.stringify(body) });
  return { ctx, dash, url, origin, post, fake, w };
}

test('dashboard: serves the page with a fresh token and strict security headers', async (t) => {
  const { url, dash } = await setup(t);
  const res = await fetch(url);
  const html = await res.text();
  assert.ok(html.includes(`content="${dash.token}"`));
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal((await fetch(`${url}../etc/passwd`)).status, 404);
  assert.equal((await fetch(`${url}%2e%2e%2fpackage.json`)).status, 404, 'no files outside public/');
});

test('dashboard: the page and everything it loads are served, the shared look included', async (t) => {
  const { url } = await setup(t);
  const html = await (await fetch(url)).text();
  const files = [...html.matchAll(/<(?:link|script)[^>]* (?:href|src)="([^"]+)"/g)].map(m => m[1]);
  assert.ok(files.includes('burrow-ui.css') && files.includes('burrow-ui.js'));
  for (const f of files) assert.equal((await fetch(url + f)).status, 200, f);
  assert.ok(!/ style="/.test(html), 'the Content-Security-Policy would drop inline styles');
});

test('dashboard: the fonts the look asks for are served, and nothing else from that folder', async (t) => {
  const { url } = await setup(t);
  const css = await (await fetch(url + 'burrow-ui.css')).text();
  const fonts = [...css.matchAll(/url\((fonts\/[^)]+)\)/g)].map(m => m[1]);
  assert.equal(fonts.length, 4);
  for (const f of fonts) { const r = await fetch(url + f); assert.equal(r.status, 200, f); assert.equal(r.headers.get('content-type'), 'font/woff2'); }
  // fetch would tidy these paths up first, so ask with Node's http module
  const { hostname, port } = new URL(url);
  const ask = (p) => new Promise((resolve, reject) => { require('http').get({ hostname, port, path: p }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject); });
  for (const p of ['/fonts/../../package.json', '/fonts/..%2f..%2fpackage.json', '/fonts/%2e%2e/check.js', '/fonts/LICENSE-literata.txt', '/fonts/style.css', '/fonts', '/check.js']) assert.equal(await ask(p), 404, p);
});

test('dashboard: summary never shows the full data path', async (t) => {
  const { origin, ctx } = await setup(t);
  const s = await (await fetch(`${origin}/api/summary`)).json();
  assert.equal(s.name, path.basename(ctx.dir));
  assert.ok(!JSON.stringify(s).includes(os.tmpdir().replace(/\\/g, '\\\\')), 'no absolute paths');
  assert.equal(s.watchlists[0].name, 'Dallas films');
  assert.equal(s.review, 3, 'three kept items have no rights statement');
  assert.deepEqual(s.items, { total: 4, stored: 3 }, 'every item on record, for the sentence on Items');
});

test('dashboard: rejects other hosts, other sites, and changes without the token', async (t) => {
  const { origin, post } = await setup(t);
  const id = encodeURIComponent('internet-archive:parade');
  // fetch won't forge a Host header, so ask with Node's http module (what a DNS-rebinding page would produce).
  const status = await new Promise((resolve, reject) => {
    const u = new URL(origin);
    require('http').get({ host: u.hostname, port: u.port, path: '/api/summary', headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(status, 421, 'DNS rebinding');
  assert.equal((await post(`/api/items/${id}/review`, { decision: 'cleared', by: 'A' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(`/api/items/${id}/review`, { decision: 'cleared', by: 'A' }, { 'X-Burrow-Token': 'wrong' })).status, 403);
  assert.equal((await post(`/api/items/${id}/review`, { decision: 'cleared', by: 'A' }, { 'Content-Type': 'text/plain' })).status, 415, 'no simple cross-site form posts');
  assert.equal((await fetch(`${origin}/api/summary`, { method: 'DELETE' })).status, 405);
});

test('dashboard: source text comes back as data, never as markup', async (t) => {
  const { origin, ctx } = await setup(t);
  // Internet Archive titles are already stripped of tags when read; a feed or a future source might not be.
  ctx.catalog.add({ source: 'youtube', sourceId: 'evil0000001', title: 'Dallas <img src=x onerror=alert(1)>' }, 'dallas', { status: 'catalogued', why: 'test' });
  const r = await (await fetch(`${origin}/api/items?q=onerror`)).json();
  assert.equal(r.total, 1);
  assert.equal(r.rows[0].title, 'Dallas <img src=x onerror=alert(1)>', 'stored as text; the page sets it with textContent');
  const app = fs.readFileSync(path.join(__dirname, '../src/dashboard/public/app.js'), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(app), 'the page never builds HTML from strings');
  assert.equal((await (await fetch(`${origin}/api/items?q=${encodeURIComponent('%')}`)).json()).total, 0, 'LIKE wildcards are matched literally');
});

test('dashboard: a rights review is recorded with the name, in the catalogue and in item.json', async (t) => {
  const { origin, post, ctx } = await setup(t);
  const id = 'internet-archive:parade';
  assert.equal((await post(`/api/items/${encodeURIComponent(id)}/review`, { decision: 'cleared' })).status, 400, 'a name is required');
  assert.equal((await post(`/api/items/${encodeURIComponent(id)}/review`, { decision: 'approve', by: 'A' })).status, 400);
  const res = await post(`/api/items/${encodeURIComponent(id)}/review`, { decision: 'cleared', by: 'J. Archivist', note: 'Donor agreement on file' });
  assert.equal(res.status, 200);
  const item = await (await fetch(`${origin}/api/items/${encodeURIComponent(id)}`)).json();
  assert.equal(item.review, 'cleared'); assert.equal(item.review_by, 'J. Archivist');
  assert.ok(item.history.some(e => e.action === 'rights-cleared' && e.detail.includes('Donor agreement')));
  const side = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'archive', 'dallas', 'parade', 'item.json'), 'utf8'));
  assert.deepEqual([side.review.decision, side.review.by, side.review.note], ['cleared', 'J. Archivist', 'Donor agreement on file']);
  const pending = await (await fetch(`${origin}/api/items?review=pending`)).json();
  assert.ok(!pending.rows.some(r => r.id === id), 'no longer waiting');
  assert.ok(!pending.rows.some(r => r.id === 'internet-archive:openfilm'), 'open-licence items never need review');
});

test('dashboard: a withdrawn queued item is never downloaded, and nothing is deleted', async (t) => {
  const { post, ctx, w } = await setup(t);
  assert.equal(ctx.catalog.get('internet-archive:later').status, 'queued', 'over maxPerRun, still waiting');
  await post(`/api/items/${encodeURIComponent('internet-archive:later')}/review`, { decision: 'withdrawn', by: 'J. Archivist' });
  await post(`/api/items/${encodeURIComponent('internet-archive:parade')}/review`, { decision: 'withdrawn', by: 'J. Archivist' });
  await runWatchlist(ctx, w);
  assert.equal(ctx.catalog.get('internet-archive:later').status, 'queued');
  assert.equal(ctx.catalog.files('internet-archive:later').length, 0);
  assert.ok(fs.existsSync(path.join(ctx.dir, 'archive', 'dallas', 'parade', 'parade.mp4')), 'stored files stay until a person removes them');
});

test('dashboard: retry a failed item, and run a watchlist now (queued behind a running one)', async (t) => {
  const { origin, post, ctx } = await setup(t);
  ctx.catalog.db.exec("UPDATE items SET status = 'failed', tries = 3, error = 'HTTP 503' WHERE id = 'internet-archive:later'");
  assert.equal((await post(`/api/items/${encodeURIComponent('internet-archive:parade')}/retry`, {})).status, 409, 'only failed items');
  assert.equal((await post(`/api/items/${encodeURIComponent('internet-archive:later')}/retry`, { by: 'J' })).status, 200);
  assert.equal(ctx.catalog.get('internet-archive:later').status, 'queued');

  let release; const held = ctx.lock(() => new Promise(r => { release = r; }), 'another-watchlist');
  const r = await (await post('/api/watchlists/dallas/run', {})).json();
  assert.match(r.msg, /Queued: it starts when another-watchlist finishes/);
  assert.equal((await (await fetch(`${origin}/api/summary`)).json()).running, 'another-watchlist');
  release(); await held;
  for (let i = 0; i < 50 && ctx.catalog.get('internet-archive:later').status !== 'stored'; i++) await new Promise(res => setTimeout(res, 20));
  assert.equal(ctx.catalog.get('internet-archive:later').status, 'stored');
  assert.equal((await post('/api/watchlists/nope/run', {})).status, 404);
});

test('catalogue: a version 1 catalogue is upgraded in place, keeping its items', () => {
  const file = path.join(tmp('bs-mig-'), 'catalog.db');
  const old = new DatabaseSync(file);
  old.exec(SCHEMA); old.exec('PRAGMA user_version = 1');
  old.exec("INSERT INTO items (id, source, source_id, watchlist, status, found_at, updated_at, rights_status) VALUES ('internet-archive:a', 'internet-archive', 'a', 'w', 'stored', 1, 1, 'not-stated')");
  old.close();
  const c = openCatalog(file);
  assert.equal(c.db.prepare('PRAGMA user_version').get().user_version, VERSION);
  assert.equal(c.reviewCount(), 1);
  assert.equal(c.review('internet-archive:a', 'cleared', 'A').review, 'cleared');
  assert.equal(VERSION, 3); assert.equal(c.get('internet-archive:a').thumbnail, null, 'schema 3 adds the thumbnail column to old items');
  c.close();
});

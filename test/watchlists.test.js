'use strict';
// Watchlists made in the dashboard: try, add, pause and remove, against the stand-in sources.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake, iaItem } = require('./fake-sources');
const { openArchive } = require('../src/app');
const { createDashboard } = require('../src/dashboard/server');
const { fromForm } = require('../src/watchlists');

process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
async function setup(t) {
  const fake = await startFake({ items: [
    iaItem('parade', { title: 'Dallas parade 1955', publicdate: '2026-12-05T00:00:00Z', seed: 1 }),
    iaItem('rodeo', { title: 'Houston rodeo', publicdate: '2026-12-04T00:00:00Z', seed: 2 }),
    iaItem('fair', { title: 'Dallas fair', publicdate: '2026-12-03T00:00:00Z', seed: 3 }),
  ] });
  const ctx = openArchive(fs.mkdtempSync(path.join(os.tmpdir(), 'bs-wl-')), { endpoints: fake.endpoints, retryMs: 1 });
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0, watchlists: [] });
  const dash = createDashboard(ctx, { port: 0 }), { port } = await dash.listen(), origin = `http://127.0.0.1:${port}`;
  t.after(async () => { await dash.close(); ctx.close(); await fake.close(); });
  const post = async (p, body = {}, headers = {}) => { const r = await fetch(`${origin}/api/watchlists${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Burrow-Token': dash.token, ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  const idle = async () => { for (let i = 0; i < 200; i++) { const r = ctx.catalog.runs(1)[0]; if (r?.finished && !ctx.lock.busy) return; await new Promise(x => setTimeout(x, 20)); } assert.fail('the run never finished'); };
  return { ctx, fake, post, idle, list: () => ctx.config.get().watchlists };
}
const FORM = { where: 'internet-archive', look: 'Texas films', include: 'dallas, "fair park"', exclude: '', after: '', before: '', name: '', copy: 'access' };

test('watchlists: trying one shows what matches and why, and saves nothing', async (t) => {
  const { ctx, post, list } = await setup(t); const r = await post('/preview', FORM);
  assert.equal(r.status, 200); assert.equal(r.seen, 3); assert.equal(r.matched, 2);
  assert.match(r.items[0].why, /mentions "dallas"/); assert.equal(r.skipped[0].title, 'Houston rodeo');
  assert.deepEqual(list(), []); assert.equal(ctx.catalog.runs(1).length, 0); assert.equal(ctx.catalog.get('internet-archive:parade') ?? null, null);
});

test('watchlists: adding saves it, runs it, and keeps the contact', async (t) => {
  const { ctx, post, idle, list } = await setup(t); const r = await post('', { ...FORM, contact: 'a@example.org' });
  assert.equal(r.status, 201); assert.equal(r.id, 'texas-films'); await idle();
  assert.deepEqual(list()[0].include, ['dallas', 'fair park']); assert.equal(ctx.config.get().contact, 'a@example.org');
  assert.equal(ctx.catalog.get('internet-archive:parade').status, 'stored');
});

test('watchlists: every change needs the page\'s token', async (t) => {
  const { post, list } = await setup(t);
  for (const p of ['', '/preview', '/x/pause', '/x/remove']) assert.equal((await post(p, FORM, { 'X-Burrow-Token': 'wrong' })).status, 403, p);
  assert.deepEqual(list(), []); assert.equal((await post('/x/remove')).status, 404);
});

test('watchlists: pause and remove; the archive keeps everything, and a new one can keep what the old one never got to', async (t) => {
  const { ctx, post, idle, list } = await setup(t); await post('', FORM); await idle();
  assert.equal((await post('/texas-films/pause', { paused: true })).ok, true); assert.equal(list()[0].enabled, false);
  await post('/texas-films/pause', { paused: false }); assert.equal(list()[0].enabled, true);
  ctx.catalog.setStatus('internet-archive:fair', 'queued');
  await post('/texas-films/remove'); assert.deepEqual(list(), []);
  assert.equal(ctx.catalog.get('internet-archive:parade').status, 'stored'); assert.ok(ctx.catalog.files('internet-archive:parade').length);
  assert.equal(ctx.catalog.get('internet-archive:fair').status, 'catalogued');
  const again = await post('', FORM); assert.equal(again.id, 'texas-films-2', 'its folder and history are not shared');
  for (let i = 0; i < 200 && ctx.catalog.get('internet-archive:fair').watchlist !== 'texas-films-2'; i++) await new Promise(x => setTimeout(x, 20)); await idle();
  assert.equal(ctx.catalog.get('internet-archive:fair').watchlist, 'texas-films-2');
});

test('watchlists: what people type becomes the right source, or a plain sentence', async (t) => {
  const { ctx } = await setup(t); const src = async (where, look) => (await fromForm(ctx, { where, look })).source;
  assert.match((await src('youtube', 'smujonesfilm')).channel, /^UC/); assert.match((await src('youtube', 'https://www.youtube.com/@smujonesfilm/videos')).channel, /^UC/);
  assert.equal((await src('commons-category', 'https://commons.wikimedia.org/wiki/Category:Videos_of_Dallas')).category, 'Videos of Dallas');
  assert.equal((await src('feed', 'museum.example/films.rss')).url, 'https://museum.example/films.rss');
  assert.equal((await fromForm(ctx, { where: 'loc', look: 'Ünïcode & Söhne!' })).id, 'unicode-sohne'); assert.equal((await fromForm(ctx, { where: 'loc', look: '映画' })).id, 'watchlist');
  await assert.rejects(fromForm(ctx, { where: 'loc', look: '  ' }), /what to look for/);
  await assert.rejects(fromForm(ctx, { where: 'loc', look: 'x', after: 'fifties' }), /"From" needs a year/);
  await assert.rejects(fromForm(ctx, { where: 'loc', look: 'x', after: '1980', before: '1950' }), /later than/);
  await assert.rejects(fromForm(ctx, { where: 'elsewhere', look: 'x' }), /where to look/);
});

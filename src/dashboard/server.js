'use strict';
// The dashboard: a small web server on this computer for looking after the archive.
//   GET  /                      the page (public/, with its look from burrow-ui)
//   GET  /api/health            {ok, version} for Docker and uptime checks
//   GET  /api/summary           storage, problems, watchlists, recent runs, how many need review or failed
//   GET  /api/items?…           filtered list (status, watchlist, review=pending|cleared|withdrawn, q, limit, offset)
//   GET  /api/items/<id>        one item: record, files with checksums, history
//   POST /api/items/<id>/review {decision: cleared|withdrawn, by, note}
//   POST /api/items/<id>/retry  {by}
//   POST /api/watchlists/preview {where, look, name, include, exclude, after, before, copy}   what it would find; saves nothing
//   POST /api/watchlists         the same, plus contact: adds it and runs it (src/watchlists.js)
//   POST /api/watchlists/<id>/run, /pause {paused}, /remove
//   POST /api/update/check, /api/update/install   a new version of burrow-server (src/update.js)
//
// Safety, because a page on any website can try to talk to a server on your computer:
//  - It listens on 127.0.0.1 unless told otherwise.
//  - Every request must name this server in its Host header (stops DNS-rebinding tricks).
//  - Every change (POST) needs the token printed into the page at load time and a same-origin Origin header,
//    so another site can't make changes even if it guesses the address.
//  - Responses are JSON or the page's own files; source text is shown with textContent, never as HTML.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { withDefaults, runWatchlist, archiveRoot } = require('../runner');
const { freeBytes } = require('../download');
const { atomic } = require('burrow-core');
const { sourceFor } = require('../sources');
const { writeNfo } = require('../jellyfin');
const watchlists = require('../watchlists');
const VERSION = require('../../package.json').version;

const PUBLIC = path.join(__dirname, 'public');
// The shared look, from its package: these files and no others.
const SHARED = Object.fromEntries(['burrow-ui.css', 'burrow-ui.js', 'fonts/atkinson-400.woff2', 'fonts/atkinson-700.woff2', 'fonts/literata.woff2', 'fonts/literata-italic.woff2']
  .map(f => [f, require.resolve(`burrow-ui/${f}`)]));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' https://archive.org https://*.archive.org https://i.ytimg.com https://*.ytimg.com https://tile.loc.gov https://upload.wikimedia.org; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SECURITY_HEADERS = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store' };

function nextDue(ctx, w) {
  const last = ctx.catalog.lastRun(w.id);
  return last ? last.finished + w.everyHours * 3600e3 : null;
}

function summary(ctx) {
  const root = archiveRoot(ctx), free = freeBytes(fs.existsSync(root) ? root : ctx.dir);
  const counts = ctx.catalog.counts(), all = {}; // all: how many of each status, also from watchlists that were removed
  for (const c of Object.values(counts)) for (const [status, n] of Object.entries(c)) all[status] = (all[status] || 0) + n;
  return {
    name: path.basename(ctx.dir), // never the full path: it can contain a user name
    contact: ctx.config.get().contact ? 'set' : 'missing',
    size: ctx.catalog.size(), freeBytes: free, minFreeGB: ctx.config.get().minFreeGB,
    problems: ctx.notify.getProblems().map(p => ({ key: p.key, title: p.title, message: p.message, since: p.since })),
    running: ctx.lock?.busy || null,
    review: ctx.catalog.reviewCount(), failed: all.failed || 0,
    items: { total: Object.values(all).reduce((a, n) => a + n, 0), stored: all.stored || 0 },
    fixity: ctx.store.get('fixity.last') || null, fixityEveryDays: ctx.config.get().fixityEveryDays,
    watchlists: (ctx.config.get().watchlists || []).map(withDefaults).map(w => ({
      id: w.id, name: w.name || w.id, enabled: w.enabled, type: w.source.type,
      where: sourceFor(w.source.type)?.describe(w.source) || w.source.type,
      keywords: w.include, exclude: w.exclude, after: w.after || null, before: w.before || null, everyHours: w.everyHours,
      keeps: sourceFor(w.source.type)?.keeps(w) || w.copy,
      counts: counts[w.id] || {}, lastRun: ctx.catalog.lastRun(w.id), nextDue: nextDue(ctx, w),
    })),
    runs: ctx.catalog.runs(8),
  };
}

// The review goes in the catalogue and, for stored items, into item.json beside the files.
function recordReview(ctx, id, { decision, by, note }) {
  const row = ctx.catalog.review(id, decision, by, note);
  const files = ctx.catalog.files(id);
  if (row.status === 'stored' && files.length) {
    const side = path.join(archiveRoot(ctx), path.dirname(files[0].path), 'item.json');
    try {
      const j = JSON.parse(fs.readFileSync(side, 'utf8'));
      j.review = { decision: row.review, by: row.review_by, at: new Date(row.review_at).toISOString(), note: row.review_note || '' };
      atomic.atomicWrite(side, `${JSON.stringify(j, null, 2)}\n`);
    } catch (e) { ctx.errlog.record(`item.json review ${id}`, e); }
    if (ctx.config.get().jellyfinNfo !== false) try { writeNfo(archiveRoot(ctx), row, files); } catch (e) { ctx.errlog.record(`movie.nfo review ${id}`, e); }
  }
  return row;
}

// allowHosts: extra "name:port" values the browser may use to reach it, e.g. "192.168.1.20:8420" or, in Docker,
// "localhost:8420" for a published port. Needed to listen on 0.0.0.0: the Host check is what stops DNS rebinding.
function createDashboard(ctx, { host = '127.0.0.1', port = 8420, allowHosts = [], log = () => {}, updates } = {}) {
  const wildcard = ['0.0.0.0', '::'].includes(host);
  if (wildcard && !allowHosts.length) throw new Error('Listening on every address needs the names it may be reached by (--allow-host).');
  const token = crypto.randomBytes(24).toString('base64url');
  let allowedHosts = new Set();

  const send = (res, code, body, headers = {}) => {
    const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
    res.writeHead(code, { ...SECURITY_HEADERS, ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers });
    res.end(isJson ? JSON.stringify(body) : body);
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', (c) => { n += c.length; if (n > 16384) { reject(new Error('Too much data')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch { reject(new Error('Not JSON')); } });
    req.on('error', reject);
  });

  function runNow(w) {
    const busy = ctx.lock?.busy;
    runWatchlist(ctx, w, { log: (l) => log(`  ${l}`) })
      .then((r) => log(`run ${w.id} from the dashboard: ${r.counts.new} new, ${r.counts.stored} stored`))
      .catch((e) => { ctx.errlog.record(`watchlist ${w.id}`, e); log(`run ${w.id} failed: ${e.message}`); });
    return busy ? `Queued: it starts when ${busy} finishes.` : 'Started.';
  }

  async function handle(req, res) {
    if (!allowedHosts.has(String(req.headers.host || '').toLowerCase())) return send(res, 421, { ok: false, msg: 'Unknown host' });
    const u = new URL(req.url, 'http://local');
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (!origin || !allowedHosts.has(origin.replace(/^https?:\/\//, '').toLowerCase())) return send(res, 403, { ok: false, msg: 'Changes are only accepted from this dashboard.' });
      const t = String(req.headers['x-burrow-token'] || '');
      if (t.length !== token.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token))) return send(res, 403, { ok: false, msg: 'Reload the dashboard and try again.' });
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { ok: false, msg: 'JSON only' });
      let body; try { body = await readBody(req); } catch (e) { return send(res, 400, { ok: false, msg: e.message }); }
      try {
        if (parts[0] === 'api' && parts[1] === 'items' && parts[2] && parts[3] === 'review') {
          const row = recordReview(ctx, parts[2], { decision: body.decision, by: body.by, note: body.note });
          log(`review ${parts[2]}: ${row.review} by ${row.review_by}`);
          return send(res, 200, { ok: true, item: row });
        }
        if (parts[0] === 'api' && parts[1] === 'items' && parts[2] && parts[3] === 'retry') {
          const ok = ctx.catalog.retry(parts[2], body.by);
          return send(res, ok ? 200 : 409, ok ? { ok: true, msg: 'Back in the queue for the next run.' } : { ok: false, msg: 'Only failed items can be retried.' });
        }
        if (parts[0] === 'api' && parts[1] === 'watchlists' && parts[2] && parts[3] === 'run') {
          const w = (ctx.config.get().watchlists || []).find(x => x.id === parts[2]);
          if (!w) return send(res, 404, { ok: false, msg: 'No such watchlist.' });
          return send(res, 202, { ok: true, msg: runNow(w) });
        }
        if (parts[0] === 'api' && parts[1] === 'watchlists' && parts.length <= 3 && (!parts[2] || parts[2] === 'preview')) {
          const w = await watchlists.fromForm(ctx, body);
          if (parts[2]) return send(res, 200, { ok: true, ...await watchlists.preview(ctx, w) });
          if (String(body.contact || '').trim()) ctx.config.save({ contact: String(body.contact).replace(/[^\x20-\x7e]|[();]/g, '').trim().slice(0, 120) });
          watchlists.add(ctx, w); log(`added ${w.id} from the dashboard`);
          return send(res, 201, { ok: true, id: w.id, msg: `Watching "${w.name}". ${runNow(w)}` });
        }
        if (parts[0] === 'api' && parts[1] === 'watchlists' && parts[2] && ['pause', 'remove'].includes(parts[3])) {
          const ok = parts[3] === 'pause' ? watchlists.pause(ctx, parts[2], !!body.paused) : watchlists.remove(ctx, parts[2]);
          if (ok) log(`${parts[3]} ${parts[2]} from the dashboard`);
          return send(res, ok ? 200 : 404, ok ? { ok: true, msg: parts[3] === 'remove' ? 'Removed. Everything it found is still in the archive.' : body.paused ? 'Paused.' : 'Watching again.' } : { ok: false, msg: 'No such watchlist.' });
        }
        if (updates && parts[0] === 'api' && parts[1] === 'update' && parts[2] === 'check') return send(res, 200, { ok: true, update: await updates.check() });
        if (updates && parts[0] === 'api' && parts[1] === 'update' && parts[2] === 'install') {
          const r = await updates.install(); log(`update: ${r.msg}`);
          return send(res, r.ok ? 200 : 409, r);
        }
      } catch (e) { return send(res, 400, { ok: false, msg: e.message }); }
      return send(res, 404, { ok: false, msg: 'Not found' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { ok: false, msg: 'Method not allowed' });
    if (parts[0] === 'api') {
      // For Docker's HEALTHCHECK and uptime monitors: the catalogue answers. Nothing about the archive's contents.
      if (parts[1] === 'health') { ctx.catalog.reviewCount(); return send(res, 200, { ok: true, version: VERSION, running: !!ctx.lock?.busy }); }
      if (parts[1] === 'summary') return send(res, 200, { ...summary(ctx), update: updates?.view() || null });
      if (parts[1] === 'items' && parts[2]) {
        const item = ctx.catalog.get(parts[2]); if (!item) return send(res, 404, { ok: false, msg: 'No such item.' });
        const { plan, ...rest } = item;
        return send(res, 200, { ...rest, matched: JSON.parse(item.matched || '[]'), files: ctx.catalog.files(item.id), history: ctx.catalog.events(item.id) });
      }
      if (parts[1] === 'items') {
        const p = Object.fromEntries(['status', 'watchlist', 'review', 'q', 'limit', 'offset'].map(k => [k, u.searchParams.get(k) || undefined]));
        return send(res, 200, ctx.catalog.list(p));
      }
      return send(res, 404, { ok: false, msg: 'Not found' });
    }
    // Static files: only names in public/, no paths, and the shared ones by their exact address.
    const shared = Object.hasOwn(SHARED, u.pathname.slice(1)) && u.pathname.slice(1);
    const name = shared || (u.pathname === '/' ? 'index.html' : parts.length === 1 && /^[\w.-]+$/.test(parts[0]) ? parts[0] : null);
    if (!name || !TYPES[path.extname(name)]) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    const file = shared ? SHARED[shared] : path.join(PUBLIC, name);
    if (!fs.existsSync(file)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    let body = fs.readFileSync(file);
    if (name === 'index.html') body = Buffer.from(body.toString('utf8').replace('__TOKEN__', token));
    return send(res, 200, body, { 'Content-Type': TYPES[path.extname(name)] });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => { ctx.errlog.record('dashboard', e); try { send(res, 500, { ok: false, msg: 'Something went wrong; see Recent problems.' }); } catch { /* already sent */ } });
  });

  return {
    token,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          const p = server.address().port;
          // This computer's own names always work on the real port (a Docker health check uses them from inside).
          const local = host === '127.0.0.1' || host === 'localhost' || wildcard ? ['127.0.0.1', 'localhost'] : [host];
          allowedHosts = new Set([...local.map(h => `${h}:${p}`), ...allowHosts].map(h => String(h).trim().toLowerCase()).filter(Boolean));
          resolve({ url: `http://${wildcard ? allowHosts[0] : `${local[0]}:${p}`}/`, port: p });
        });
      });
    },
    close: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

module.exports = { createDashboard, summary, recordReview };

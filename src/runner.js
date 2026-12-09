'use strict';
// One run of one watchlist:
//   1. discover: ask the source what's new (Internet Archive search, YouTube channel feed)
//   2. decide:   keyword rules, then rights, then which files to keep
//   3. record:   every item goes in the catalogue with its decision, skipped ones too
//   4. download: up to maxPerRun queued items, checksummed, with an item.json beside the files
// A run never deletes anything it stored. Failed downloads go back to the queue (3 tries).
const fs = require('fs');
const path = require('path');
const rules = require('./rules');
const ia = require('./sources/internet-archive');
const yt = require('./sources/youtube');
const { fetchFile, hashFile, freeBytes } = require('./download');
const VERSION = require('../package.json').version;

const SOURCE_TYPES = ['internet-archive', 'youtube'];
const COPIES = ['access', 'master', 'both', 'none'];
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_').replace(/^\.+/, '_').slice(0, 120);
const GB = 1e9;

// Problems with a watchlist, in words. Empty = fine.
function validate(w) {
  const p = [];
  if (!w || typeof w !== 'object') return ['not a watchlist'];
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(w.id || '')) p.push('id: lower-case letters, digits and dashes');
  const t = w.source?.type;
  if (!SOURCE_TYPES.includes(t)) p.push(`source.type: one of ${SOURCE_TYPES.join(', ')}`);
  if (t === 'internet-archive' && !String(w.source.query || '').trim()) p.push('source.query: an Internet Archive search, e.g. collection:prelinger AND texas');
  if (t === 'youtube' && !yt.CHANNEL_ID.test(w.source.channel || '')) p.push('source.channel: a channel id starting with UC');
  if (w.copy && !COPIES.includes(w.copy)) p.push(`copy: one of ${COPIES.join(', ')}`);
  for (const k of ['include', 'exclude']) if (w[k] && !Array.isArray(w[k])) p.push(`${k}: a list of words`);
  for (const k of ['after', 'before']) if (w[k] && !rules.dateKey(w[k])) p.push(`${k}: a year or YYYY-MM-DD`);
  if (w.download && t === 'youtube' && !w.rightsConfirmed) p.push('download: set rightsConfirmed: true to say your organisation may keep copies of this channel\'s videos');
  return p;
}

const withDefaults = (w) => ({ enabled: true, everyHours: 6, include: [], exclude: [], copy: 'access', maxPerRun: 5, scanLimit: 200, download: false, rightsConfirmed: false, ...w });

function userAgent(cfg) { return `burrow-server/${VERSION} (archival watcher${cfg.contact ? `; ${cfg.contact}` : ''})`; }

function archiveRoot(ctx) { const d = ctx.config.get().archiveDir; return path.isAbsolute(d) ? d : path.join(ctx.dir, d); }

// What to do with one matched item. IA needs a metadata read for rights and files.
async function decide(ctx, w, item, m) {
  if (item.source === 'internet-archive') {
    const meta = await ia.metadata(ctx.http, item.sourceId, ctx.endpoints?.ia);
    const r = ia.rights(meta);
    if (r.status === 'restricted') return { status: 'restricted', rights: r, terms: m.terms, why: `${m.why}; archive.org restricts access, so only the record is kept` };
    const plan = ia.pickFiles(meta, w.copy, ctx.endpoints?.ia);
    if (!plan.length) return { status: 'catalogued', rights: r, terms: m.terms, why: w.copy === 'none' ? `${m.why}; this watchlist keeps records only` : `${m.why}; no video file to keep` };
    return { status: 'queued', rights: r, terms: m.terms, why: m.why, plan };
  }
  // YouTube
  const r = { status: 'not-stated', text: 'YouTube: rights stay with the channel unless your organisation holds them' };
  if (w.download && w.rightsConfirmed) return { status: 'queued', rights: { status: 'stated', text: 'Rights confirmed by this archive\'s operator for this channel' }, terms: m.terms, why: m.why, plan: [{ name: 'video', kind: 'video', url: item.url, tool: 'yt-dlp' }] };
  return { status: 'catalogued', rights: r, terms: m.terms, why: `${m.why}; catalogue only (record, link and thumbnail)` };
}

function sidecar(row, files) {
  return {
    id: row.id, source: row.source, sourceId: row.source_id, url: row.url,
    title: row.title, description: row.description, creator: row.creator, date: row.date, published: row.published,
    rights: { status: row.rights_status, statement: row.rights },
    selection: { watchlist: row.watchlist, matched: JSON.parse(row.matched || '[]'), why: row.why },
    retrievedAt: new Date().toISOString(), retrievedBy: `burrow-server ${VERSION}`,
    files: files.map(f => ({ name: f.name, kind: f.kind, size: f.size, md5: f.md5, sha1: f.sha1, sha256: f.sha256, sourceChecked: f.checked || [] })),
  };
}

async function downloadItem(ctx, w, row) {
  const cfg = ctx.config.get();
  const dir = path.join(archiveRoot(ctx), safe(w.id), safe(row.source_id));
  const got = [];
  for (const f of row.plan) {
    if (f.tool === 'yt-dlp') {
      fs.mkdirSync(dir, { recursive: true });
      const r = await ctx.run('yt-dlp', ['--no-progress', '--no-playlist', '-f', 'bv*+ba/b', '-o', path.join(dir, '%(id)s.%(ext)s'), f.url], 4 * 3600e3);
      if (!r.ok) throw new Error(/ENOENT|not recognized|not found/i.test(r.err) ? 'yt-dlp is not installed; see the README' : `yt-dlp: ${r.err.trim().split('\n').pop()}`);
      for (const name of fs.readdirSync(dir).filter(n => n.startsWith(row.source_id) && !n.endsWith('.part'))) {
        const h = await hashFile(path.join(dir, name)); got.push({ name, kind: 'video', ...h, checked: [] });
      }
      continue;
    }
    const h = await fetchFile({ url: f.url, dest: path.join(dir, f.name), expected: { size: f.size, md5: f.md5, sha1: f.sha1 }, userAgent: userAgent(cfg), maxBytes: cfg.maxItemGB * GB, fetchImpl: ctx.fetch });
    got.push({ ...f, ...h, sourceMd5: f.md5, sourceSha1: f.sha1, md5: h.md5, sha1: h.sha1 });
  }
  if (!got.length) throw new Error('Nothing was downloaded');
  const row2 = ctx.catalog.get(row.id);
  fs.writeFileSync(path.join(dir, 'item.json'), `${JSON.stringify(sidecar(row2, got), null, 2)}\n`);
  for (const f of got) ctx.catalog.addFile(row.id, { ...f, path: path.relative(archiveRoot(ctx), path.join(dir, f.name)).split(path.sep).join('/') });
  ctx.catalog.setStatus(row.id, 'stored');
  return got;
}

// dryRun: discover and decide, but write nothing and download nothing. Returns what would happen.
// Real runs take the archive's lock (ctx.lock), so the scheduler and the dashboard's Run now never overlap.
function runWatchlist(ctx, wIn, opts = {}) {
  if (opts.dryRun || !ctx.lock) return runOnce(ctx, wIn, opts);
  return ctx.lock(() => runOnce(ctx, wIn, opts), wIn.id);
}

async function runOnce(ctx, wIn, { dryRun = false, log = () => {} } = {}) {
  const w = withDefaults(wIn);
  const problems = validate(w);
  if (problems.length) throw new Error(`Watchlist "${w.id}" needs fixing: ${problems.join('; ')}`);
  const cfg = ctx.config.get();
  const pause = () => new Promise(r => setTimeout(r, cfg.politeDelayMs));
  const c = { seen: 0, new: 0, matched: 0, stored: 0, failed: 0 };
  const preview = [];
  const runId = dryRun ? null : ctx.catalog.startRun(w.id);
  try {
    const cursorKey = `cursor.${w.id}`;
    const items = w.source.type === 'internet-archive'
      ? await ia.discover(ctx.http, w.source, { since: ctx.store.get(cursorKey) || null, scanLimit: w.scanLimit, pause, endpoints: ctx.endpoints?.ia })
      : await yt.discover(ctx.http, w.source, { endpoints: ctx.endpoints?.youtube });
    c.seen = items.length;
    let newest = ctx.store.get(cursorKey) || '';
    for (const item of items) {
      if (item.published && item.published > newest) newest = item.published;
      // An item is catalogued once for the whole archive. One another watchlist skipped or only catalogued is
      // looked at again here, because this watchlist's keywords or copy setting may want more of it.
      const known = ctx.catalog.get(`${item.source}:${item.sourceId}`);
      if (known && (known.watchlist === w.id || !['skipped', 'catalogued'].includes(known.status))) continue;
      if (!known) c.new++;
      const m = rules.match(item, w);
      if (known && !m.match) continue;
      let d = { status: 'skipped', terms: [], why: m.why };
      if (m.match) { c.matched++; if (item.source === 'internet-archive') await pause(); d = await decide(ctx, w, item, m); }
      if (dryRun) { preview.push({ title: item.title, url: item.url, status: d.status, why: d.why, rights: d.rights?.status, files: (d.plan || []).map(f => f.name), alsoIn: known?.watchlist }); continue; }
      const changed = known ? ctx.catalog.claim(item, w.id, d) : ctx.catalog.add(item, w.id, d);
      if (changed && d.status !== 'skipped') log(`${d.status.padEnd(10)} ${item.title}  (${d.why})`);
    }
    if (dryRun) return { counts: c, preview };
    // IA's search is by publish date, so next time only ask for what's newer (one day of overlap for clock skew).
    if (w.source.type === 'internet-archive' && newest) ctx.store.set(cursorKey, new Date(Date.parse(newest) - 864e5).toISOString().replace(/\.\d+Z$/, 'Z'));

    for (const row of ctx.catalog.queued(w.id, w.maxPerRun)) {
      const free = freeBytes(fs.existsSync(archiveRoot(ctx)) ? archiveRoot(ctx) : ctx.dir);
      const need = row.plan.reduce((a, f) => a + (f.size || 0), 0);
      if (free != null && free - need < cfg.minFreeGB * GB) { log(`paused: under ${cfg.minFreeGB} GB free`); ctx.lowDisk?.(free); break; }
      try { const got = await downloadItem(ctx, w, row); c.stored++; log(`stored     ${row.title}  (${got.length} file${got.length === 1 ? '' : 's'}, checksums match)`); }
      catch (e) { c.failed++; const r = ctx.catalog.failed(row.id, e.message); ctx.errlog?.record(`download ${row.id}`, e); log(`${r.status === 'failed' ? 'gave up' : 'will retry'}  ${row.title}: ${e.message}`); }
    }
    ctx.catalog.finishRun(runId, c);
    return { counts: c };
  } catch (e) {
    if (runId) ctx.catalog.finishRun(runId, c, e.message);
    throw e;
  }
}

// Re-hash every stored file and compare with the SHA-256 taken when it was stored.
async function verifyAll(ctx, { log = () => {} } = {}) {
  const root = archiveRoot(ctx); let ok = 0, bad = 0, missing = 0;
  for (const f of ctx.catalog.allFiles()) {
    const p = path.join(root, f.path);
    if (!fs.existsSync(p)) { missing++; ctx.catalog.markVerified(f.item_id, f.name, false); log(`MISSING  ${f.path}`); continue; }
    const h = await hashFile(p);
    const good = h.sha256 === f.sha256;
    ctx.catalog.markVerified(f.item_id, f.name, good);
    if (good) ok++; else { bad++; log(`CHANGED  ${f.path}`); }
  }
  return { ok, bad, missing };
}

module.exports = { runWatchlist, verifyAll, validate, withDefaults, userAgent, archiveRoot, SOURCE_TYPES, COPIES };

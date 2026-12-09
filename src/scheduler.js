'use strict';
// `burrow-server start`: runs each enabled watchlist when it's due (everyHours after its last finished run),
// one at a time, and watches itself:
//  - low disk:      a problem while free space is under minFreeGB (downloads pause on their own)
//  - source failing: a problem after 2 failed runs in a row of one watchlist, cleared by the next good run
//  - fixity:        every fixityEveryDays, re-check every stored file and write reports/fixity-<date>.txt
// Problems go to the notifier (ntfy phone push after ntfy.afterMinutes) and to status.json for a dashboard.
// Stopping (Ctrl+C, service stop) mid-download is safe: the .part file resumes next run.
const fs = require('fs');
const path = require('path');
const { runWatchlist, withDefaults, archiveRoot } = require('./runner');
const { freeBytes } = require('./download');
const { atomic } = require('burrow-core');
const { fixityDue, runFixity } = require('./fixity');

function due(ctx, w, now = Date.now()) {
  const last = ctx.catalog.lastRun(w.id);
  return !last || now - last.finished >= w.everyHours * 3600e3;
}

function writeStatus(ctx, extra = {}) {
  const free = freeBytes(fs.existsSync(archiveRoot(ctx)) ? archiveRoot(ctx) : ctx.dir);
  const s = { at: new Date().toISOString(), freeGB: free == null ? null : Math.round(free / 1e8) / 10, problems: ctx.notify.getProblems(), counts: ctx.catalog.counts(), size: ctx.catalog.size(), runs: ctx.catalog.runs(10), ...extra };
  try { atomic.atomicWrite(path.join(ctx.dir, 'status.json'), JSON.stringify(s, null, 2)); } catch (e) { ctx.errlog.record('status.json', e); }
  return s;
}

function checkDisk(ctx) {
  const cfg = ctx.config.get();
  const free = freeBytes(fs.existsSync(archiveRoot(ctx)) ? archiveRoot(ctx) : ctx.dir);
  if (free == null) return;
  if (free < cfg.minFreeGB * 1e9) ctx.notify.problem('disk', 'Low disk space', `${(free / 1e9).toFixed(1)} GB free, under ${cfg.minFreeGB} GB. Downloads are paused.`);
  else ctx.notify.resolve('disk', `${(free / 1e9).toFixed(0)} GB free again`);
}

async function tick(ctx, { log = () => {}, now = Date.now() } = {}) {
  checkDisk(ctx);
  const fails = ctx.store.get('fails', {});
  for (const w of (ctx.config.get().watchlists || []).map(withDefaults).filter(x => x.enabled)) {
    if (!due(ctx, w, now)) continue;
    log(`run ${w.id}`);
    try {
      const r = await runWatchlist(ctx, w, { log: (l) => log(`  ${l}`) });
      log(`  done: ${r.counts.new} new, ${r.counts.matched} matched, ${r.counts.stored} stored, ${r.counts.failed} failed`);
      if (fails[w.id]) { delete fails[w.id]; ctx.notify.resolve(`source:${w.id}`, 'working again'); }
      if (r.counts.stored) ctx.notify.say('info', w.name || w.id, `${r.counts.stored} new item${r.counts.stored === 1 ? '' : 's'} archived`);
    } catch (e) {
      fails[w.id] = (fails[w.id] || 0) + 1;
      ctx.errlog.record(`watchlist ${w.id}`, e);
      log(`  failed (${fails[w.id]} in a row): ${e.message}`);
      if (fails[w.id] >= 2) ctx.notify.problem(`source:${w.id}`, `${w.name || w.id} is failing`, e.message);
    }
    ctx.store.set('fails', fails);
  }
  if (fixityDue(ctx, now)) {
    log('fixity check');
    try { const f = await runFixity(ctx, { log: (l) => log(`  ${l}`) }); log(`  ${f.unchanged} unchanged, ${f.changed.length} changed, ${f.missing.length} missing`); } catch (e) { ctx.errlog.record('fixity check', e); }
  }
  ctx.store.set('heartbeat', Date.now());
  return writeStatus(ctx);
}

function start(ctx, { log = console.log } = {}) {
  let timer = null, running = false, stopped = false;
  const loop = async () => {
    if (running || stopped) return;
    running = true;
    try { await tick(ctx, { log }); } catch (e) { ctx.errlog.record('scheduler', e); log(`scheduler: ${e.message}`); } finally { running = false; }
    if (!stopped) timer = setTimeout(loop, Math.max(1, ctx.config.get().checkEveryMinutes) * 60e3);
  };
  loop();
  return { stop() { stopped = true; clearTimeout(timer); } };
}

module.exports = { start, tick, due, checkDisk, writeStatus };

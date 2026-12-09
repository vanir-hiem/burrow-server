'use strict';
// Scheduled fixity checks: every fixityEveryDays (default 30) the scheduler re-hashes every stored file against the
// SHA-256 taken when it was stored, writes a dated report to reports/, and raises a problem (with a phone alert)
// if anything changed or went missing. The next clean check clears it. Nothing is ever deleted or repaired
// automatically: a person decides (restore from a backup copy, or re-download).
const fs = require('fs');
const path = require('path');
const { verifyAll } = require('./runner');
const { atomic } = require('burrow-core');

function fixityDue(ctx, now = Date.now()) {
  const days = ctx.config.get().fixityEveryDays;
  if (!days || days <= 0) return false;
  const last = ctx.store.get('fixity.last');
  if (last) return now - Date.parse(last.at) >= days * 864e5;
  // Never checked: the clock starts now, so upgrading an archive with terabytes on disk doesn't start a full
  // re-hash on the spot. `verify --report` runs one whenever a person wants.
  const since = ctx.store.get('fixity.since');
  if (!since) { ctx.store.set('fixity.since', new Date(now).toISOString()); return false; }
  return now - Date.parse(since) >= days * 864e5;
}

async function runFixity(ctx, { now = () => new Date(), log = () => {} } = {}) {
  const started = now();
  const changed = [], missing = [];
  const job = () => verifyAll(ctx, { log: (l) => { log(l); const m = l.match(/^(CHANGED|MISSING)\s+(.+)$/); if (m) (m[1] === 'CHANGED' ? changed : missing).push(m[2]); } });
  const r = ctx.lock ? await ctx.lock(job, 'fixity check') : await job();
  const report = { at: started.toISOString(), finished: now().toISOString(), checked: r.ok + r.bad + r.missing, unchanged: r.ok, changed, missing };
  const dir = path.join(ctx.dir, 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const name = `fixity-${report.at.slice(0, 10)}`;
  atomic.atomicWrite(path.join(dir, `${name}.json`), `${JSON.stringify(report, null, 2)}\n`);
  atomic.atomicWrite(path.join(dir, `${name}.txt`), [
    `Fixity check, ${report.at}`,
    `${report.checked} files checked: ${report.unchanged} unchanged, ${changed.length} changed, ${missing.length} missing.`,
    ...changed.map(p => `CHANGED  ${p}`), ...missing.map(p => `MISSING  ${p}`),
    changed.length || missing.length ? '\nNothing was deleted or repaired. Restore these from a backup copy, or re-download them.' : '',
  ].join('\n') + '\n');
  ctx.store.set('fixity.last', { at: report.at, checked: report.checked, changed: changed.length, missing: missing.length, report: `reports/${name}.txt` });
  if (changed.length || missing.length) {
    ctx.notify.problem('fixity', 'Fixity check found problems', `${changed.length} changed, ${missing.length} missing of ${report.checked} files. See reports/${name}.txt`);
  } else ctx.notify.resolve('fixity', `all ${report.checked} files unchanged`);
  return report;
}

module.exports = { fixityDue, runFixity };

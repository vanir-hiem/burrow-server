'use strict';
// The pilot's measures, read from the catalogue: what the archive found, kept and refused, what people decided,
// and whether the files stayed intact, over a period. Everything is counted from recorded runs, items, files and
// events; the only estimate is time saved, and only when the partner gives their own minutes-per-item baseline.
// `burrow-server pilot-report` writes reports/pilot-<date>.md and .json.
const fs = require('fs');
const path = require('path');
const { atomic } = require('burrow-core');

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function pilotReport(ctx, { since, until = Date.now() + 1, minutesPerItem = null } = {}) {
  const db = ctx.catalog.db;
  const from = since ?? (db.prepare('SELECT MIN(started) AS t FROM runs').get().t || until);
  const one = (sql, ...a) => db.prepare(sql).get(from, until, ...a);
  const all = (sql, ...a) => db.prepare(sql).all(from, until, ...a);

  const runs = one(`SELECT COUNT(*) AS runs, COALESCE(SUM(seen),0) AS seen, COALESCE(SUM(new),0) AS new, COALESCE(SUM(matched),0) AS matched,
    COALESCE(SUM(stored),0) AS stored, COALESCE(SUM(failed),0) AS failed, COALESCE(SUM(error IS NOT NULL),0) AS errors FROM runs WHERE started >= ? AND started < ?`);
  const status = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM items WHERE found_at >= ? AND found_at < ? GROUP BY status').map(r => [r.status, r.n]));
  const found = Object.values(status).reduce((a, b) => a + b, 0);
  const kept = (status.catalogued || 0) + (status.queued || 0) + (status.stored || 0) + (status.failed || 0);

  const reviewed = all('SELECT review, review_at - found_at AS wait FROM items WHERE review IS NOT NULL AND review_at >= ? AND review_at < ?');
  const cleared = reviewed.filter(r => r.review === 'cleared').length, withdrawn = reviewed.filter(r => r.review === 'withdrawn').length;
  const waitDays = median(reviewed.map(r => r.wait / 864e5));

  const stored = one('SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM files WHERE stored_at >= ? AND stored_at < ?');
  const ev = Object.fromEntries(all('SELECT action, COUNT(*) AS n FROM events WHERE t >= ? AND t < ? GROUP BY action').map(r => [r.action, r.n]));
  const fixity = ctx.store.get('fixity.last') || null;

  const r = {
    period: { from: new Date(from).toISOString(), until: new Date(until).toISOString(), days: Math.max(0, Math.round((until - from) / 864e5)) },
    watchlists: (ctx.config.get().watchlists || []).length,
    runs: runs.runs, runErrors: runs.errors,
    screened: runs.new, // new items the rules decided on, each with a written reason
    found, kept, skipped: status.skipped || 0, byStatus: status,
    rightsRestricted: status.restricted || 0, // the source restricts them: recorded, files never requested
    review: { decided: reviewed.length, cleared, withdrawn, waiting: ctx.catalog.reviewCount(), medianDaysToDecision: waitDays == null ? null : Math.round(waitDays * 10) / 10 },
    stored: { files: stored.files, gb: Math.round(stored.bytes / 1e7) / 100 },
    downloads: { failedAttempts: ev['download-failed'] || 0, givenUp: status.failed || 0, retriedByPerson: ev.retry || 0 },
    fixity: fixity && { at: fixity.at, checked: fixity.checked, changed: fixity.changed, missing: fixity.missing },
    bagged: ev.bagged || 0,
    estimate: minutesPerItem > 0 ? { minutesPerItem, hoursOfScreening: Math.round(runs.new * minutesPerItem / 6) / 10 } : null,
  };
  return r;
}

function asText(r, organisation = '') {
  const n = (x) => Number(x).toLocaleString('en-US');
  const L = [
    `# Pilot report${organisation ? `: ${organisation}` : ''}`,
    `${r.period.from.slice(0, 10)} to ${r.period.until.slice(0, 10)} (${r.period.days} days), ${r.watchlists} watchlist(s), ${n(r.runs)} runs${r.runErrors ? `, ${r.runErrors} with a source error` : ''}.`,
    '',
    '## Finding',
    `- ${n(r.screened)} new items screened by the rules, each with the reason recorded.`,
    `- ${n(r.kept)} kept (record or files), ${n(r.skipped)} set aside as not relevant.`,
    `- ${n(r.stored.files)} files stored (${r.stored.gb} GB).`,
    '',
    '## Rights',
    `- ${n(r.rightsRestricted)} items the source restricts: recorded, files never requested.`,
    `- ${n(r.review.decided)} rights decisions by people: ${n(r.review.cleared)} cleared, ${n(r.review.withdrawn)} withdrawn${r.review.medianDaysToDecision != null ? `; median ${r.review.medianDaysToDecision} days from found to decision` : ''}.`,
    `- ${n(r.review.waiting)} waiting for a decision now.`,
    '',
    '## Keeping it safe',
    `- Downloads: ${n(r.downloads.failedAttempts)} failed attempts, ${n(r.downloads.givenUp)} given up after 3 tries, ${n(r.downloads.retriedByPerson)} retried by a person.`,
    r.fixity ? `- Last fixity check ${r.fixity.at.slice(0, 10)}: ${n(r.fixity.checked)} files, ${r.fixity.changed} changed, ${r.fixity.missing} missing.` : '- No scheduled fixity check yet (the first comes 30 days after first start; `verify --report` runs one now).',
    `- ${n(r.bagged)} ${r.bagged === 1 ? 'item' : 'items'} handed to preservation as BagIt bags.`,
    '',
    '## Time',
    r.estimate
      ? `- Estimate: screening ${n(r.screened)} items by hand at ${r.estimate.minutesPerItem} min each would take about ${r.estimate.hoursOfScreening} hours. The minutes per item are the partner's own baseline; the item count is measured.`
      : '- No estimate: give `--minutes-per-item` from a timed manual search to add one.',
    '',
    'Every number above except the time estimate is counted from the archive\'s catalogue (runs, items, files and events).',
  ];
  return `${L.join('\n')}\n`;
}

function writePilotReport(ctx, opts = {}) {
  const r = pilotReport(ctx, opts);
  const dir = path.join(ctx.dir, 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const name = `pilot-${r.period.until.slice(0, 10)}`;
  atomic.atomicWrite(path.join(dir, `${name}.json`), `${JSON.stringify(r, null, 2)}\n`);
  const text = asText(r, ctx.config.get().organisation);
  atomic.atomicWrite(path.join(dir, `${name}.md`), text);
  return { report: r, text, file: path.join(dir, `${name}.md`) };
}

module.exports = { pilotReport, asText, writePilotReport };

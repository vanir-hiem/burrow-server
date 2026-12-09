'use strict';
// 0.5.0, preservation hand-off: BagIt bags for Archivematica, and scheduled fixity checks with reports. 0.6.0: the pilot report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake, iaItem } = require('./fake-sources');
const { openArchive } = require('../src/app');
const { runWatchlist, archiveRoot } = require('../src/runner');
const { bagItem, bagMany, validateBag } = require('../src/bagit');
const { fixityDue, runFixity } = require('../src/fixity');
const { pilotReport, writePilotReport } = require('../src/pilot');
const scheduler = require('../src/scheduler');
const { recordReview } = require('../src/dashboard/server');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
const OPEN = 'http://creativecommons.org/publicdomain/mark/1.0/';

async function archive(t, alerts = []) {
  const fake = await startFake({ items: [
    iaItem('dallas_open', { title: 'Dallas parade, "Fair Park"', description: 'Floats, bands\nand crowds', date: '1961', publicdate: '2026-12-05T00:00:00Z', licenseurl: OPEN, seed: 1 }),
    iaItem('dallas_unknown', { title: 'Dallas skyline', date: '1962', publicdate: '2026-12-04T00:00:00Z', seed: 2 }),
    iaItem('dallas_withdrawn', { title: 'Dallas home movie', publicdate: '2026-12-03T00:00:00Z', seed: 3 }),
  ] }); t.after(fake.close);
  const ctx = openArchive(tmp('bs-pres-'), { endpoints: fake.endpoints, retryMs: 1, transports: [(e) => alerts.push(e)] }); t.after(() => ctx.close());
  ctx.config.save({ politeDelayMs: 0, minFreeGB: 0, organisation: 'Test Historical Society', contact: 'archives@example.org' });
  await runWatchlist(ctx, { id: 'dallas', source: { type: 'internet-archive', query: 'dallas' }, include: ['dallas'] });
  return ctx;
}

test('bagit: a valid bag per item, laid out for Archivematica, only when the rights allow', async (t) => {
  const ctx = await archive(t);
  recordReview(ctx, 'internet-archive:dallas_withdrawn', { decision: 'withdrawn', by: 'A. Archivist', note: 'family asked' });
  const dest = tmp('bs-bags-');
  const res = await bagMany(ctx, dest, { now: new Date('2026-12-08T12:00:00Z') });
  const by = Object.fromEntries(res.map(r => [r.id, r]));
  assert.ok(by['internet-archive:dallas_open'].bag, 'open licence: bagged');
  assert.match(by['internet-archive:dallas_unknown'].skipped, /not yet reviewed/);
  assert.equal(by['internet-archive:dallas_withdrawn'].skipped, 'rights withdrawn');

  const bag = by['internet-archive:dallas_open'].bag;
  assert.equal(path.relative(dest, bag).split(path.sep).join('/'), 'dallas/dallas_open');
  assert.deepEqual(validateBag(bag), []);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(bag, path.join(d, e.name)).split(path.sep).join('/')]));
  assert.deepEqual(walk(bag).sort(), ['bag-info.txt', 'bagit.txt', 'data/metadata/dallas_open_meta.xml', 'data/metadata/item.json', 'data/metadata/metadata.csv',
    'data/objects/dallas_open.mp4', 'manifest-sha256.txt', 'manifest-sha512.txt', 'tagmanifest-sha256.txt']);
  const info = fs.readFileSync(path.join(bag, 'bag-info.txt'), 'utf8');
  assert.match(info, /^Source-Organization: Test Historical Society$/m);
  assert.match(info, /^Contact-Email: archives@example\.org$/m);
  assert.match(info, /^External-Identifier: internet-archive:dallas_open$/m);
  assert.match(info, /^Bagging-Date: 2026-12-08$/m);
  const csv = fs.readFileSync(path.join(bag, 'data/metadata/metadata.csv'), 'utf8').split('\r\n');
  assert.equal(csv[0].split(',')[0], 'filename');
  assert.match(csv[1], /^objects,"Dallas parade, ""Fair Park""",/, 'CSV quoting');
  assert.match(csv.slice(1).join('\n'), /"Floats, bands\nand crowds"/, 'a line break stays inside its quoted field');
  assert.ok(ctx.catalog.events('internet-archive:dallas_open').some(e => e.action === 'bagged'));

  // Bagging again never overwrites; a person clearing the rights lets the other one out.
  assert.equal((await bagItem(ctx, 'internet-archive:dallas_open', dest)).skipped, 'already bagged here');
  recordReview(ctx, 'internet-archive:dallas_unknown', { decision: 'cleared', by: 'A. Archivist', note: 'society footage' });
  const again = await bagItem(ctx, 'internet-archive:dallas_unknown', dest);
  assert.deepEqual(validateBag(again.bag), []);
  assert.match(fs.readFileSync(path.join(again.bag, 'data/metadata/metadata.csv'), 'utf8'), /Rights review: cleared by A\. Archivist \(society footage\)/);

  // The validator notices tampering.
  fs.appendFileSync(path.join(bag, 'data/objects/dallas_open.mp4'), 'x');
  assert.ok(validateBag(bag).some(p => /sha256 differs/.test(p)));
});

test('bagit: a file that changed on disk is never bagged, and no half-made bag is left', async (t) => {
  const ctx = await archive(t);
  fs.appendFileSync(path.join(archiveRoot(ctx), 'dallas', 'dallas_open', 'dallas_open.mp4'), 'bitrot');
  const dest = tmp('bs-bags-');
  await assert.rejects(bagItem(ctx, 'internet-archive:dallas_open', dest), /has changed since it was stored/);
  assert.deepEqual(fs.readdirSync(path.join(dest, 'dallas')), [], 'nothing left behind');
});

test('pilot report: counted from the catalogue, with the time estimate only from a given baseline', async (t) => {
  const ctx = await archive(t);
  recordReview(ctx, 'internet-archive:dallas_withdrawn', { decision: 'withdrawn', by: 'A. Archivist', note: 'family asked' });
  recordReview(ctx, 'internet-archive:dallas_unknown', { decision: 'cleared', by: 'A. Archivist' });
  await bagMany(ctx, tmp('bs-bags-'));
  const r = pilotReport(ctx);
  assert.equal(r.runs, 1);
  assert.equal(r.screened, 3);
  assert.deepEqual([r.review.decided, r.review.cleared, r.review.withdrawn, r.review.waiting], [2, 1, 1, 0]);
  assert.equal(r.bagged, 2, 'the open one and the cleared one');
  assert.equal(r.estimate, null, 'no baseline, no estimate');
  assert.ok(r.stored.files >= 2);

  const w = writePilotReport(ctx, { minutesPerItem: 4 });
  assert.equal(w.report.estimate.hoursOfScreening, 0.2, '3 items × 4 min');
  assert.match(fs.readFileSync(w.file, 'utf8'), /2 rights decisions by people: 1 cleared, 1 withdrawn/);
  assert.match(w.text, /^# Pilot report: Test Historical Society$/m);
  assert.equal(pilotReport(ctx, { since: Date.now() + 1000, until: Date.now() + 2000 }).screened, 0, 'a period with nothing in it');
});

test('fixity: scheduled, reported, alerted, and cleared when fixed', async (t) => {
  const alerts = [];
  const ctx = await archive(t, alerts);
  ctx.config.save({ fixityEveryDays: 30, watchlists: [] });
  const t0 = Date.parse('2026-12-08T00:00:00Z');
  assert.equal(fixityDue(ctx, t0), false, 'never checked: the clock starts now');
  assert.equal(fixityDue(ctx, t0 + 29 * 864e5), false);
  assert.equal(fixityDue(ctx, t0 + 31 * 864e5), true);

  const file = path.join(archiveRoot(ctx), 'dallas', 'dallas_open', 'dallas_open.mp4');
  const good = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.concat([good.subarray(0, 100), Buffer.from('X'), good.subarray(101)]));
  await scheduler.tick(ctx, { now: t0 + 31 * 864e5 });
  const last = ctx.store.get('fixity.last');
  assert.equal(last.changed, 1);
  assert.equal(ctx.notify.getProblems()[0].key, 'fixity');
  const txt = fs.readFileSync(path.join(ctx.dir, last.report), 'utf8');
  assert.match(txt, /CHANGED {2}dallas\/dallas_open\/dallas_open\.mp4/);
  assert.match(txt, /Nothing was deleted or repaired/);
  assert.ok(fs.existsSync(file), 'the changed file is left for a person to deal with');

  fs.writeFileSync(file, good);
  const r = await runFixity(ctx);
  assert.deepEqual([r.changed, r.missing], [[], []]);
  assert.equal(ctx.notify.getProblems().length, 0, 'cleared by a clean check');
  assert.ok(alerts.some(e => e.kind === 'resolved'));
  assert.equal(fixityDue(ctx, Date.now() + 864e5), false, 'next one is 30 days after this one');
});

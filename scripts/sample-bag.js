'use strict';
// Makes real bags from the offline stand-in, for an independent check in CI with the Library of Congress's
// bagit-python validator:  node scripts/sample-bag.js <folder>   then   bagit.py --validate <folder>/*/*
// One file name has spaces, a comma and a percent sign (renamed in the bag: see bagName in src/bagit.js).
// SAMPLE_VIDEO=<file.mp4> puts a real video in each bag instead of stand-in bytes (the Archivematica check uses one).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake, iaItem } = require('../test/fake-sources');
const { openArchive } = require('../src/app');
const { runWatchlist } = require('../src/runner');
const { bagMany, validateBag } = require('../src/bagit');

(async () => {
  const dest = path.resolve(process.argv[2] || 'sample-bags');
  process.env.BURROW_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
  const video = process.env.SAMPLE_VIDEO ? fs.readFileSync(process.env.SAMPLE_VIDEO) : undefined;
  const fake = await startFake({ items: [
    iaItem('parade 100% Texas, 1961', { title: 'Parade, 100% Texas', date: '1961', publicdate: '2026-12-05T00:00:00Z', licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/', seed: 1, video }),
    iaItem('fair_park_1936', { title: 'Fair Park, 1936', date: '1936', publicdate: '2026-12-04T00:00:00Z', licenseurl: 'https://creativecommons.org/licenses/by/4.0/', seed: 2, video }),
  ] });
  const ctx = openArchive(fs.mkdtempSync(path.join(os.tmpdir(), 'bs-sample-')), { endpoints: fake.endpoints, retryMs: 1 });
  try {
    ctx.config.save({ politeDelayMs: 0, minFreeGB: 0, organisation: 'Sample Historical Society', contact: 'archives@example.org' });
    await runWatchlist(ctx, { id: 'texas', source: { type: 'internet-archive', query: 'texas' } });
    const res = await bagMany(ctx, dest);
    for (const r of res) {
      if (!r.bag) throw new Error(`${r.id}: ${r.skipped || r.error}`);
      const p = validateBag(r.bag);
      if (p.length) throw new Error(`${r.bag}: ${p.join(', ')}`);
      console.log(r.bag);
    }
  } finally { ctx.close(); await fake.close(); }
})().catch((e) => { console.error(e.message); process.exitCode = 1; });

'use strict';
// Sends burrow-server's bags through a real Archivematica and checks what comes out. Used by the Archivematica CI
// workflow against Archivematica's own Docker setup; it only ever talks to that throwaway instance.
//
//   node scripts/archivematica-check.js <bags folder on this machine> <same folder as Archivematica sees it> <report folder>
//
// For each bag: start an "Unzipped bag" transfer through the API with the built-in "automated" processing
// configuration, wait until the AIP is stored, then read the AIP's METS file and check that
//   1. the bag passed Archivematica's own bag verification,
//   2. every file in data/objects arrived unchanged (Archivematica's SHA-256 equals the one in our manifest),
//   3. our Dublin Core (data/metadata/metadata.csv) became the AIP's descriptive metadata,
//   4. our provenance record (item.json) is in the AIP,
//   5. the footage went through preservation planning (whether Archivematica makes a copy or keeps the original is
//      its own format policy's call: as of 1.18 it keeps MPEG-4 as it is; the report says which), and
//   6. no Archivematica job failed anywhere in the transfer or ingest.
// Settings: AM_URL (http://127.0.0.1:62080), SS_URL (http://127.0.0.1:62081), AM_USER / AM_API_KEY (test / test,
// the development defaults of Archivematica's Docker setup), AM_TIMEOUT_MIN (45).
const fs = require('fs');
const path = require('path');

const AM = process.env.AM_URL || 'http://127.0.0.1:62080';
const SS = process.env.SS_URL || 'http://127.0.0.1:62081';
const AUTH = `ApiKey ${process.env.AM_USER || 'test'}:${process.env.AM_API_KEY || 'test'}`;
const TIMEOUT = (+process.env.AM_TIMEOUT_MIN || 45) * 60e3;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function call(base, p, { method = 'GET', body, raw = false } = {}) {
  const res = await fetch(base + p, { method, headers: { Authorization: AUTH, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) { const e = new Error(`${method} ${p}: HTTP ${res.status} ${text.slice(0, 300)}`); e.status = res.status; throw e; }
  return raw ? text : JSON.parse(text);
}

// Bags are <folder>/<watchlist>/<item>/ (see src/bagit.js).
const findBags = (root) => fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())
  .flatMap(w => fs.readdirSync(path.join(root, w.name), { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join(root, w.name, d.name, 'bagit.txt')))
    .map(d => `${w.name}/${d.name}`));

// Wait for a transfer or ingest to finish. Anything waiting for a person is a failure: the automated config
// should never stop to ask.
async function waitFor(kind, uuid, deadline) {
  let last = '';
  while (Date.now() < deadline) {
    let st;
    try { st = await call(AM, `/api/${kind}/status/${uuid}/`); } catch (e) { if (e.status === 400 || e.status === 404) { await sleep(5e3); continue; } throw e; }
    const now = `${st.status} ${st.microservice || ''}`.trim();
    if (now !== last) { console.log(`  ${kind} ${uuid.slice(0, 8)}: ${now}`); last = now; }
    if (st.status === 'COMPLETE' && (kind !== 'transfer' || (st.sip_uuid && st.sip_uuid !== 'BACKLOG'))) return st;
    if (['FAILED', 'REJECTED', 'USER_INPUT'].includes(st.status)) throw new Error(`${kind} stopped: ${st.status} at "${st.microservice}"`);
    await sleep(10e3);
  }
  throw new Error(`${kind} ${uuid} did not finish within ${TIMEOUT / 60e3} minutes (last: ${last})`);
}

async function checkBag(rel, { bagsDir, seenAs, location, outDir }) {
  const dir = path.join(bagsDir, rel);
  const name = path.basename(rel);
  const result = { bag: rel, checks: [], failedJobs: [] };
  const check = (label, ok, detail = '') => { result.checks.push({ label, ok: !!ok, detail }); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`); };

  // What we sent: object checksums from our own manifest, and the title from our metadata.csv.
  const manifest = fs.readFileSync(path.join(dir, 'manifest-sha256.txt'), 'utf8').trim().split('\n')
    .map(l => ({ sum: l.slice(0, 64), rel: l.slice(66) })).filter(m => m.rel.startsWith('data/objects/'));
  const item = JSON.parse(fs.readFileSync(path.join(dir, 'data/metadata/item.json'), 'utf8'));

  const started = await call(AM, '/api/v2beta/package/', { method: 'POST', body: {
    name, type: 'unzipped bag', path: b64(`${location.uuid}:${seenAs}/${rel}`), processing_config: 'automated', auto_approve: true,
  } });
  console.log(`\n${rel}: transfer ${started.id}`);
  const deadline = Date.now() + TIMEOUT;
  const transfer = await waitFor('transfer', started.id, deadline);
  const sip = transfer.sip_uuid;
  await waitFor('ingest', sip, deadline);
  result.transfer = started.id; result.sip = sip;

  // 1. Archivematica's own bag check, and anything that failed along the way (reported, so nothing hides).
  const jobs = [...await call(AM, `/api/v2beta/jobs/${started.id}/`), ...await call(AM, `/api/v2beta/jobs/${sip}/`)];
  const bagJobs = jobs.filter(j => /bag/i.test(j.name));
  check('Archivematica verified the bag', bagJobs.length && bagJobs.every(j => j.status === 'COMPLETE'), bagJobs.map(j => `${j.name}: ${j.status}`).join('; ') || 'no bag job found');
  result.failedJobs = jobs.filter(j => j.status === 'FAILED').map(j => `${j.microservice}: ${j.name}`);
  check('no Archivematica job failed', !result.failedJobs.length, result.failedJobs.join('; '));
  const normalize = jobs.filter(j => j.name === 'Normalize for preservation');

  // The stored AIP and its METS file.
  let aip;
  for (let i = 0; i < 30; i++) { aip = await call(SS, `/api/v2/file/${sip}/`); if (aip.status === 'UPLOADED') break; await sleep(5e3); }
  check('AIP stored', aip.status === 'UPLOADED' && aip.package_type === 'AIP', `${aip.package_type} ${aip.status}, ${(aip.size / 1e6).toFixed(1)} MB`);
  const aipDir = path.basename(aip.current_path).replace(/\.(7z|tar\.gz|tar\.bz2|zip)$/, '');
  const mets = await call(SS, `/api/v2/file/${sip}/extract_file/?relative_path_to_file=${encodeURIComponent(`${aipDir}/data/METS.${sip}.xml`)}`, { raw: true });
  fs.writeFileSync(path.join(outDir, `METS.${name}.xml`), mets);

  // 2. Every object arrived bit for bit: Archivematica computed its own SHA-256 on ingest.
  const digests = new Set([...mets.matchAll(/<(?:\w+:)?messageDigest>([0-9a-f]{64})<\//g)].map(m => m[1]));
  for (const m of manifest) check(`${m.rel} arrived unchanged`, digests.has(m.sum), `SHA-256 ${m.sum.slice(0, 12)}...`);

  // 3. Our Dublin Core is the AIP's descriptive metadata.
  const dmd = mets.match(/<(?:\w+:)?dublincore\b[\s\S]*?<\/(?:\w+:)?dublincore>/)?.[0] || '';
  check('Dublin Core title from metadata.csv', dmd.includes(`<dc:title>${xmlEsc(item.title)}</dc:title>`), item.title);
  check('Dublin Core identifier from metadata.csv', dmd.includes(`<dc:identifier>${xmlEsc(item.id)}</dc:identifier>`), item.id);

  // 4. Provenance travels with it.
  check('item.json is in the AIP', /item\.json"/.test(mets));

  // 5. Footage went through preservation planning: a copy if Archivematica's policy asks for one, else the original kept.
  const pres = mets.match(/<(?:\w+:)?fileGrp USE="preservation">([\s\S]*?)<\/(?:\w+:)?fileGrp>/)?.[1] || '';
  const presFiles = [...pres.matchAll(/xlink:href="([^"]+)"/g)].map(m => path.basename(m[1]));
  const formats = [...mets.matchAll(/<(?:\w+:)?object\b[\s\S]*?<\/(?:\w+:)?object>/g)].map(m => ({
    name: m[0].match(/<(?:\w+:)?originalName>[^<]*data\/objects\/([^<]+)</)?.[1], format: m[0].match(/<(?:\w+:)?formatName>([^<]+)</)?.[1] || 'unknown',
  })).filter(o => o.name).map(o => `${o.name}: ${o.format}`);
  check('preservation planning ran on the footage', normalize.length && normalize.every(j => j.status === 'COMPLETE'),
    presFiles.length ? `preservation copy: ${presFiles.join(', ')}` : `original kept by Archivematica's format policy (${formats.join('; ') || 'format not recorded'})`);
  return result;
}

(async () => {
  const [bagsDir, seenAs, outDir = 'archivematica-report'] = process.argv.slice(2);
  if (!bagsDir || !seenAs) throw new Error('Usage: node scripts/archivematica-check.js <bags folder> <folder as Archivematica sees it> [report folder]');
  fs.mkdirSync(outDir, { recursive: true });
  const bags = findBags(bagsDir);
  if (!bags.length) throw new Error(`no bags in ${bagsDir}`);

  // The transfer source location that holds the bags (Archivematica's Docker setup mounts it at /home).
  const locations = (await call(SS, '/api/v2/location/?purpose=TS')).objects;
  const location = locations.find(l => seenAs === l.path || seenAs.startsWith(l.path.replace(/\/?$/, '/')));
  if (!location) throw new Error(`no transfer source location contains ${seenAs} (have: ${locations.map(l => l.path).join(', ')})`);
  const version = await fetch(`${AM}/api/processing-configuration/`, { headers: { Authorization: AUTH } }).then(r => r.headers.get('x-archivematica-version') || '');

  const results = [];
  for (const rel of bags) {
    try { results.push(await checkBag(rel, { bagsDir, seenAs, location, outDir })); } catch (e) { console.log(`  FAIL  ${e.message}`); results.push({ bag: rel, error: e.message, checks: [], failedJobs: [] }); }
  }

  const ok = results.every(r => !r.error && r.checks.length && r.checks.every(c => c.ok));
  const lines = [`## burrow-server bags in Archivematica${version ? ` ${version}` : ''}`, '',
    `${results.length} bag(s), ${ok ? 'all checks passed' : 'SOME CHECKS FAILED'}. Transfer type "Unzipped bag", processing configuration "automated".`, ''];
  for (const r of results) {
    lines.push(`### ${r.bag}`, r.error ? `- FAIL: ${r.error}` : `Transfer \`${r.transfer}\`, AIP \`${r.sip}\``, '');
    for (const c of r.checks) lines.push(`- ${c.ok ? 'PASS' : 'FAIL'} ${c.label}${c.detail ? `: ${c.detail}` : ''}`);
    if (r.failedJobs.length) lines.push('', `Jobs that reported a failure (not part of the checks): ${r.failedJobs.join('; ')}`);
    lines.push('');
  }
  const md = lines.join('\n');
  fs.writeFileSync(path.join(outDir, 'report.md'), md);
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ archivematica: version, ok, results }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  console.log(`\n${md}`);
  if (!ok) process.exitCode = 1;
})().catch((e) => { console.error(e.message); process.exitCode = 1; });

'use strict';
// Preservation hand-off: BagIt bags (RFC 8493), one per item, for Archivematica or any digital-preservation system.
//
//   <dest>/<watchlist>/<item>/            (a bag)
//     bagit.txt, bag-info.txt
//     manifest-sha256.txt, manifest-sha512.txt, tagmanifest-sha256.txt
//     data/objects/<the footage>
//     data/metadata/metadata.csv          (Dublin Core; Archivematica reads it into the AIP's METS)
//     data/metadata/item.json             (burrow-server's provenance record)
//     data/metadata/<the source's own record: _meta.xml, loc-item.json>
//
// Bags are copies: the archive is never changed. Every file is checked against the SHA-256 taken when it was stored
// before it goes into a bag, so a bag never carries a file that changed on disk. By default only items whose rights
// are open or were cleared by a person are bagged: unreviewed rights don't leave the archive.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { archiveRoot } = require('./runner');
const VERSION = require('../package.json').version;

const LABELS = { 'internet-archive': 'Internet Archive', youtube: 'YouTube', loc: 'Library of Congress', commons: 'Wikimedia Commons', feed: 'RSS/Atom feed' };
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_').replace(/^\.+/, '_').slice(0, 120);

// Who may leave: open licences, or a person cleared it. Never withdrawn items, never anything not stored.
function eligible(row, { includeUnreviewed = false } = {}) {
  if (!row || row.status !== 'stored') return { ok: false, why: 'not stored' };
  if (row.review === 'withdrawn') return { ok: false, why: 'rights withdrawn' };
  if (row.rights_status === 'open' || row.review === 'cleared') return { ok: true };
  return includeUnreviewed ? { ok: true } : { ok: false, why: 'rights not yet reviewed (clear it in the dashboard, or use --include-unreviewed)' };
}

// Copy a file and hash it on the way (sha256 to compare with the catalogue, sha512 for the second manifest).
async function copyHashed(src, dest) {
  const h256 = crypto.createHash('sha256'), h512 = crypto.createHash('sha512');
  let size = 0;
  await pipeline(fs.createReadStream(src), async function* (chunks) {
    for await (const c of chunks) { h256.update(c); h512.update(c); size += c.length; yield c; }
  }, fs.createWriteStream(dest, { flags: 'wx' }));
  return { size, sha256: h256.digest('hex'), sha512: h512.digest('hex') };
}
const hashBuf = (b, alg) => crypto.createHash(alg).update(b).digest('hex');

// A file's name inside a bag. RFC 8493 says a % in a manifest path is written %25, but the Library of Congress's
// bagit-python (as of 1.9) doesn't decode %25 and rejects such a bag; an unencoded % could be misread by strict
// readers. So no % ever goes into a bag: it becomes _. The original name stays in item.json and the catalogue.
const bagName = (n) => n.replace(/%/g, '_');

// RFC 8493 section 2.1.3: in a manifest, %, CR and LF in a path are percent-encoded.
const encodePath = (p) => p.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const decodePath = (p) => p.replace(/%0A/gi, '\n').replace(/%0D/gi, '\r').replace(/%25/g, '%');

// RFC 4180 CSV.
const csv = (rows) => rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';
// bag-info.txt values: one line each (RFC 8493 allows folding, but plain is safest for every tool).
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

async function bagItem(ctx, id, destRoot, { includeUnreviewed = false, organisation, now = new Date() } = {}) {
  const row = ctx.catalog.get(id);
  const can = eligible(row, { includeUnreviewed });
  if (!can.ok) return { id, skipped: can.why };
  const files = ctx.catalog.files(id);
  const root = archiveRoot(ctx);
  const itemDir = files[0] ? path.join(root, path.dirname(files[0].path)) : null;
  if (!itemDir) return { id, skipped: 'no files' };

  const bag = path.join(path.resolve(destRoot), safe(row.watchlist), safe(row.source_id));
  if (fs.existsSync(bag)) return { id, skipped: 'already bagged here', bag };
  const tmp = `${bag}.partial`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'data', 'objects'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data', 'metadata'), { recursive: true });

  try {
    const payload = []; // { rel, size, sha256, sha512 }
    for (const f of files) {
      const where = f.kind === 'metadata' ? 'metadata' : 'objects';
      const rel = `data/${where}/${bagName(path.basename(f.path))}`;
      const got = await copyHashed(path.join(root, f.path), path.join(tmp, rel));
      if (got.sha256 !== f.sha256) throw new Error(`${f.path} has changed since it was stored (SHA-256 differs); run verify. Nothing was bagged.`);
      payload.push({ rel, ...got });
    }
    const add = (rel, buf) => { fs.writeFileSync(path.join(tmp, rel), buf); payload.push({ rel, size: buf.length, sha256: hashBuf(buf, 'sha256'), sha512: hashBuf(buf, 'sha512') }); };
    const sidecar = path.join(itemDir, 'item.json');
    if (fs.existsSync(sidecar)) add('data/metadata/item.json', fs.readFileSync(sidecar));
    // Dublin Core for Archivematica: "filename" names the folder the record describes.
    const matched = JSON.parse(row.matched || '[]');
    add('data/metadata/metadata.csv', Buffer.from(csv([
      ['filename', 'dc.title', 'dc.creator', 'dc.date', 'dc.description', 'dc.publisher', 'dc.source', 'dc.identifier', 'dc.rights', 'dc.subject', 'dc.type'],
      ['objects', row.title, row.creator, row.date, row.description, LABELS[row.source] || row.source, row.url, row.id,
        [row.rights_status, row.rights, row.review ? `Rights review: ${row.review} by ${row.review_by}${row.review_note ? ` (${row.review_note})` : ''}` : ''].filter(Boolean).join('. '),
        matched.join('; '), 'Moving Image'],
    ]), 'utf8'));

    payload.sort((a, b) => a.rel.localeCompare(b.rel));
    const octets = payload.reduce((a, p) => a + p.size, 0);
    const w = (name, text) => fs.writeFileSync(path.join(tmp, name), text, 'utf8');
    w('bagit.txt', 'BagIt-Version: 1.0\nTag-File-Character-Encoding: UTF-8\n');
    const cfg = ctx.config.get();
    w('bag-info.txt', [
      ['Source-Organization', organisation || cfg.organisation || ''],
      ['Contact-Email', /@/.test(cfg.contact || '') ? cfg.contact : ''],
      ['External-Identifier', row.id],
      ['External-Description', `${row.title} (${LABELS[row.source] || row.source}). Kept by watchlist "${row.watchlist}": ${row.why || ''}`],
      ['Bagging-Date', now.toISOString().slice(0, 10)],
      ['Bag-Software-Agent', `burrow-server ${VERSION}`],
      ['Payload-Oxum', `${octets}.${payload.length}`],
      ['Bag-Size', octets >= 1e9 ? `${(octets / 1e9).toFixed(2)} GB` : `${(octets / 1e6).toFixed(1)} MB`],
    ].filter(([, v]) => v !== '').map(([k, v]) => `${k}: ${oneLine(v)}`).join('\n') + '\n');
    w('manifest-sha256.txt', payload.map(p => `${p.sha256}  ${encodePath(p.rel)}`).join('\n') + '\n');
    w('manifest-sha512.txt', payload.map(p => `${p.sha512}  ${encodePath(p.rel)}`).join('\n') + '\n');
    const tags = ['bag-info.txt', 'bagit.txt', 'manifest-sha256.txt', 'manifest-sha512.txt'];
    w('tagmanifest-sha256.txt', tags.map(t => `${hashBuf(fs.readFileSync(path.join(tmp, t)), 'sha256')}  ${t}`).join('\n') + '\n');
    fs.renameSync(tmp, bag); // a bag appears whole or not at all
    ctx.catalog.event(id, 'bagged', path.basename(path.dirname(bag)) + '/' + path.basename(bag));
    return { id, bag, files: payload.length, bytes: octets };
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

async function bagMany(ctx, dest, { watchlist, ids, ...opts } = {}) {
  const pick = ids || [...new Set(ctx.catalog.allFiles().map(f => f.item_id))].filter(id => !watchlist || ctx.catalog.get(id)?.watchlist === watchlist);
  const out = [];
  for (const id of pick) {
    try { out.push(await bagItem(ctx, id, dest, opts)); } catch (e) { ctx.errlog.record(`bag ${id}`, e); out.push({ id, error: e.message }); }
  }
  return out;
}

// A small validator for our own bags (and the tests): every manifest line matches, nothing extra, Oxum agrees.
function validateBag(dir) {
  const problems = [];
  const read = (n) => fs.readFileSync(path.join(dir, n), 'utf8');
  if (!/^BagIt-Version: 1\.0\nTag-File-Character-Encoding: UTF-8\n$/.test(read('bagit.txt'))) problems.push('bagit.txt');
  const listed = new Set();
  for (const alg of ['sha256', 'sha512']) {
    for (const line of read(`manifest-${alg}.txt`).trim().split('\n')) {
      const [sum, rel] = [line.slice(0, line.indexOf('  ')), decodePath(line.slice(line.indexOf('  ') + 2))];
      listed.add(rel);
      const p = path.join(dir, rel);
      if (!fs.existsSync(p)) problems.push(`missing ${rel}`);
      else if (hashBuf(fs.readFileSync(p), alg) !== sum) problems.push(`${alg} differs: ${rel}`);
    }
  }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const onDisk = walk(path.join(dir, 'data')).map(p => path.relative(dir, p).split(path.sep).join('/'));
  for (const rel of onDisk) if (!listed.has(rel)) problems.push(`not in the manifest: ${rel}`);
  const oxum = (read('bag-info.txt').match(/^Payload-Oxum: (\d+)\.(\d+)$/m) || []);
  const bytes = onDisk.reduce((a, rel) => a + fs.statSync(path.join(dir, rel)).size, 0);
  if (+oxum[1] !== bytes || +oxum[2] !== onDisk.length) problems.push('Payload-Oxum');
  for (const line of read('tagmanifest-sha256.txt').trim().split('\n')) {
    const [sum, rel] = line.split(/ {2}/);
    if (hashBuf(fs.readFileSync(path.join(dir, rel)), 'sha256') !== sum) problems.push(`tag file changed: ${rel}`);
  }
  return problems;
}

module.exports = { bagItem, bagMany, validateBag, eligible };

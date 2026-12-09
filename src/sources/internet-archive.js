'use strict';
// Internet Archive (archive.org): find items with the public search API, read each item's metadata, choose which
// files to keep, and say what the rights are. Read-only: nothing here changes anything on archive.org.
//   search:   https://archive.org/advancedsearch.php   (Lucene query, JSON)
//   metadata: https://archive.org/metadata/<identifier> (every file with size, md5 and sha1)
//   files:    https://archive.org/download/<identifier>/<file>
const ENDPOINTS = {
  search: 'https://archive.org/advancedsearch.php',
  metadata: 'https://archive.org/metadata/',
  download: 'https://archive.org/download/',
  details: 'https://archive.org/details/',
};
const FIELDS = ['identifier', 'title', 'description', 'creator', 'date', 'publicdate', 'subject', 'collection', 'licenseurl', 'rights', 'mediatype'];
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|ogv|avi|mpe?g|mxf|dv|wmv|mts)$/i;
const ACCESS_FORMATS = ['h.264', 'h.264 hd', 'mpeg4', '512kb mpeg4', 'h.264 720p', 'h.264 480p'];

const { arr, first, plain } = require('./text');
const { classify } = require('../rights');

function searchUrl(source, { since, rows = 100, page = 1 } = {}, ep = ENDPOINTS) {
  let q = `(${source.query})`;
  if (source.mediatype) q += ` AND mediatype:(${source.mediatype})`;
  if (since) q += ` AND publicdate:[${since} TO null]`;
  const p = new URLSearchParams({ q, rows: String(rows), page: String(page), output: 'json' });
  for (const f of FIELDS) p.append('fl[]', f);
  p.append('sort[]', 'publicdate desc');
  return `${ep.search}?${p}`;
}

function normalize(doc, ep = ENDPOINTS) {
  return {
    source: 'internet-archive',
    sourceId: doc.identifier,
    title: plain(first(doc.title), 300) || doc.identifier,
    description: plain(arr(doc.description).join('\n')),
    creator: arr(doc.creator).join('; '),
    subjects: arr(doc.subject).flatMap(s => String(s).split(/\s*;\s*/)).filter(Boolean),
    collections: arr(doc.collection),
    date: first(doc.date) || null,
    published: first(doc.publicdate) || null,
    url: `${ep.details}${encodeURIComponent(doc.identifier)}`,
    rights: first(doc.licenseurl) || first(doc.rights) || '',
  };
}

// Newest first, up to scanLimit items, a polite pause between pages.
async function discover(http, source, { since, scanLimit = 200, rows = 100, pause = () => Promise.resolve(), endpoints = ENDPOINTS } = {}) {
  const out = [];
  for (let page = 1; out.length < scanLimit; page++) {
    if (page > 1) await pause();
    const j = await http(searchUrl(source, { since, rows, page }, endpoints), { timeout: 30000 });
    const docs = j?.response?.docs || [];
    out.push(...docs.filter(d => d.identifier).map(d => normalize(d, endpoints)));
    if (docs.length < rows) break;
  }
  return out.slice(0, scanLimit);
}

const metadata = (http, id, endpoints = ENDPOINTS) => http(`${endpoints.metadata}${encodeURIComponent(id)}`, { timeout: 30000 });

// What may we do with it?
//  restricted: archive.org only lends or streams it (e.g. TV news); keep the record, never the file.
//  open:       a Creative Commons licence or public domain mark.
//  stated:     some other rights statement; keep it with the file and let a person check.
//  not-stated: no rights information at all; flagged for review.
function rights(meta) {
  const m = meta?.metadata || {};
  const restricted = String(m['access-restricted-item']) === 'true' || meta?.is_dark === true;
  const text = [first(m.licenseurl), first(m.rights)].filter(Boolean).join(' | ');
  if (restricted) return { status: 'restricted', text: text || 'archive.org restricts access to this item' };
  return classify(text);
}

const fileUrl = (id, name, endpoints = ENDPOINTS) => `${endpoints.download}${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`;

// copy: 'access' (one viewing copy, usually h.264), 'master' (the uploaded originals), 'both', or 'none'.
// Always adds the item's _meta.xml when there is a copy to keep, for provenance.
function pickFiles(meta, copy = 'access', endpoints = ENDPOINTS) {
  if (copy === 'none') return [];
  const id = meta?.metadata?.identifier;
  const files = (meta?.files || []).filter(f => !f.private && f.name && !f.name.includes('.thumbs/'));
  const video = files.filter(f => VIDEO.test(f.name) && (f.source === 'original' || f.source === 'derivative'));
  const originals = video.filter(f => f.source === 'original');
  let access = null;
  for (const fmt of ACCESS_FORMATS) { access = video.find(f => f.source === 'derivative' && String(f.format).toLowerCase() === fmt); if (access) break; }
  if (!access) access = video.filter(f => /\.mp4$/i.test(f.name)).sort((a, b) => (+a.size || 0) - (+b.size || 0))[0] || originals[0] || null;
  const chosen = [];
  if ((copy === 'access' || copy === 'both') && access) chosen.push({ ...access, kind: 'access' });
  if (copy === 'master' || copy === 'both') for (const f of originals) if (!chosen.some(c => c.name === f.name)) chosen.push({ ...f, kind: 'master' });
  if (!chosen.length) return [];
  const metaXml = files.find(f => f.name === `${id}_meta.xml`);
  if (metaXml) chosen.push({ ...metaXml, kind: 'metadata' });
  return chosen.map(f => ({ name: f.name, kind: f.kind, size: f.size ? Number(f.size) : null, md5: f.md5 || null, sha1: f.sha1 || null, url: fileUrl(id, f.name, endpoints) }));
}

// What to do with one item that matched the keywords: read its metadata for rights and files.
async function decide(http, w, item, m, endpoints = ENDPOINTS) {
  const meta = await metadata(http, item.sourceId, endpoints);
  const r = rights(meta);
  if (r.status === 'restricted') return { status: 'restricted', rights: r, terms: m.terms, why: `${m.why}; archive.org restricts access, so only the record is kept` };
  const plan = pickFiles(meta, w.copy, endpoints);
  if (!plan.length) return { status: 'catalogued', rights: r, terms: m.terms, why: w.copy === 'none' ? `${m.why}; this watchlist keeps records only` : `${m.why}; no video file to keep` };
  return { status: 'queued', rights: r, terms: m.terms, why: m.why, plan };
}

module.exports = {
  TYPE: 'internet-archive', KEY: 'ia', LABEL: 'Internet Archive',
  usesCursor: true, // search is by publish date, so later runs ask only for what's newer
  decideFetches: true, // decide() reads the item's metadata, so the runner pauses politely first
  check: (s) => (String(s.query || '').trim() ? [] : ['source.query: an Internet Archive search, e.g. collection:prelinger AND texas']),
  describe: (s) => `Internet Archive: ${s.query}`,
  keeps: (w) => w.copy,
  thumbnail: (id) => `https://archive.org/services/img/${encodeURIComponent(id)}`,
  ENDPOINTS, searchUrl, normalize, discover, decide, metadata, rights, pickFiles, fileUrl,
};

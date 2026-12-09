'use strict';
// Library of Congress (loc.gov): films and videos through the public JSON API (add fo=json to any loc.gov page).
// Read-only. A watchlist names a search, and optionally one collection (its loc.gov slug).
//   search:  https://www.loc.gov/film-and-videos/?q=<words>&fo=json      (or /collections/<slug>/?q=…)
//   item:    https://www.loc.gov/item/<id>/?fo=json                       (rights, and every file with its size)
// LoC publishes no checksums, so files get the SHA-256 taken on arrival only.
const { arr, first, plain, webUrl, fileName } = require('./text');
const { classify } = require('../rights');

const ENDPOINTS = { site: 'https://www.loc.gov/' };
const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
const idFrom = (url) => (String(url).match(/\/item\/([^/?#]+)/) || [])[1] || null;

function searchUrl(source, { rows = 50, page = 1 } = {}, ep = ENDPOINTS) {
  const base = source.collection ? `${ep.site}collections/${source.collection}/` : `${ep.site}film-and-videos/`;
  const p = new URLSearchParams({ fo: 'json', at: 'results,pagination', c: String(rows), sp: String(page) });
  if (source.query) p.set('q', source.query);
  if (source.collection) p.set('fa', 'online-format:video');
  return `${base}?${p}`;
}

function normalize(r) {
  const id = idFrom(r.id || r.url);
  return {
    source: 'loc', sourceId: id,
    title: plain(r.title, 300) || id,
    description: plain(arr(r.description).join('\n')),
    creator: arr(r.contributor).join('; '),
    subjects: arr(r.subject),
    collections: arr(r.partof),
    date: r.date || null,
    published: null, // loc.gov gives no "added on" date
    url: webUrl(r.url) || `https://www.loc.gov/item/${id}/`,
    thumbnail: webUrl(first(r.image_url)),
    rights: '',
    restricted: r.access_restricted === true,
  };
}

// Newest pages first, up to scanLimit items with video online. A polite pause between pages: loc.gov rate-limits searches.
async function discover(http, source, { scanLimit = 200, rows = 50, pause = () => Promise.resolve(), endpoints = ENDPOINTS } = {}) {
  const out = [];
  for (let page = 1; out.length < scanLimit; page++) {
    if (page > 1) await pause();
    const j = await http(searchUrl(source, { rows, page }, endpoints), { timeout: 60000 });
    const results = j?.results || [];
    out.push(...results.filter(r => idFrom(r.id || r.url) && arr(r.online_format).includes('video')).map(normalize));
    if (!j?.pagination?.next || results.length < rows) break;
  }
  return out.slice(0, scanLimit);
}

const itemRecord = (http, id, ep = ENDPOINTS) => http(`${ep.site}item/${encodeURIComponent(id)}/?fo=json`, { timeout: 60000 });

// Every file the record lists, flattened: [{ url, mimetype, size }].
const filesOf = (rec) => arr(rec?.resources).flatMap(res => arr(res.files).flat()).filter(f => webUrl(f.url) && f.mimetype);

function rights(rec) {
  const it = rec?.item || {};
  const res = arr(rec?.resources);
  const restricted = it.access_restricted === true || (res.length > 0 && res.every(r => r.download_restricted === true));
  const text = plain(arr(it.rights).join(' '), 1500);
  if (restricted) return { status: 'restricted', text: text || 'The Library of Congress restricts access to this item' };
  return classify(text);
}

// copy: access (the MP4 viewing copy), master (the largest other video file, usually QuickTime), both, none.
// LoC's own record is kept beside the files as loc-item.json, for provenance.
function pickFiles(rec, id, copy = 'access', ep = ENDPOINTS) {
  if (copy === 'none') return [];
  const video = filesOf(rec).filter(f => /^video\//.test(f.mimetype));
  const seen = new Set(), uniq = video.filter(f => !seen.has(f.url) && seen.add(f.url));
  const access = uniq.find(f => f.mimetype === 'video/mp4') || null;
  const master = uniq.filter(f => f !== access).sort((a, b) => (+b.size || 0) - (+a.size || 0))[0] || null;
  const chosen = [];
  if ((copy === 'access' || copy === 'both') && (access || master)) chosen.push({ f: access || master, kind: 'access' });
  if ((copy === 'master' || copy === 'both') && master && !chosen.some(c => c.f === master)) chosen.push({ f: master, kind: 'master' });
  if (copy === 'master' && !master && access) chosen.push({ f: access, kind: 'access' });
  if (!chosen.length) return [];
  const plan = chosen.map(({ f, kind }) => ({ name: fileName(decodeURIComponent(new URL(webUrl(f.url)).pathname.split('/').pop())), kind, size: f.size ? Number(f.size) : null, md5: null, sha1: null, url: webUrl(f.url) }));
  plan.push({ name: 'loc-item.json', kind: 'metadata', size: null, md5: null, sha1: null, url: `${ep.site}item/${encodeURIComponent(id)}/?fo=json` });
  return plan;
}

async function decide(http, w, item, m, endpoints = ENDPOINTS) {
  if (item.restricted) return { status: 'restricted', rights: { status: 'restricted', text: 'The Library of Congress restricts access to this item' }, terms: m.terms, why: `${m.why}; loc.gov restricts access, so only the record is kept` };
  const rec = await itemRecord(http, item.sourceId, endpoints);
  const r = rights(rec);
  if (r.status === 'restricted') return { status: 'restricted', rights: r, terms: m.terms, why: `${m.why}; loc.gov restricts access, so only the record is kept` };
  const plan = pickFiles(rec, item.sourceId, w.copy, endpoints);
  if (!plan.length) return { status: 'catalogued', rights: r, terms: m.terms, why: w.copy === 'none' ? `${m.why}; this watchlist keeps records only` : `${m.why}; no video file to keep` };
  return { status: 'queued', rights: r, terms: m.terms, why: m.why, plan };
}

module.exports = {
  TYPE: 'loc', KEY: 'loc', LABEL: 'Library of Congress',
  usesCursor: false, decideFetches: true,
  check: (s) => [
    ...(String(s.query || '').trim() || s.collection ? [] : ['source.query: words to search loc.gov films and videos for (or give source.collection)']),
    ...(s.collection && !SLUG.test(s.collection) ? ['source.collection: the collection\'s loc.gov slug, e.g. national-screening-room'] : []),
  ],
  describe: (s) => `Library of Congress${s.collection ? ` (${s.collection})` : ''}: ${s.query || 'everything with video'}`,
  keeps: (w) => w.copy,
  thumbnail: () => null,
  ENDPOINTS, searchUrl, normalize, discover, decide, itemRecord, rights, pickFiles, idFrom,
};

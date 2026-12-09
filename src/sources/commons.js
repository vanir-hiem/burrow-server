'use strict';
// Wikimedia Commons: freely licensed video files, through the MediaWiki API. Read-only.
// A watchlist follows a category (best: people have already sorted the files) or a search.
//   https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers|search&prop=imageinfo…
// Every file comes with its licence and a SHA-1, so downloads are checked against Commons' own checksum.
// Categories become the item's subjects, so a watchlist's exclude words can rule out whole categories.
const { plain, dateIn, webUrl, fileName } = require('./text');
const { classify } = require('../rights');

const ENDPOINTS = { api: 'https://commons.wikimedia.org/w/api.php', page: 'https://commons.wikimedia.org/wiki/' };
const META = ['LicenseShortName', 'LicenseUrl', 'UsageTerms', 'Copyrighted', 'Artist', 'DateTimeOriginal', 'ImageDescription', 'Categories'];
const isVideo = (mime) => /^video\//.test(mime || '') || mime === 'application/ogg';
const noTracking = (u) => { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (k.startsWith('utm_')) x.searchParams.delete(k); return x.toString(); };

function queryParams(source, rows) {
  const p = {
    action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo',
    iiprop: 'url|size|sha1|mime|timestamp|extmetadata', iiextmetadatafilter: META.join('|'), iiurlwidth: '320',
  };
  if (source.category) Object.assign(p, { generator: 'categorymembers', gcmtitle: `Category:${source.category.replace(/^Category:/i, '')}`, gcmtype: 'file', gcmlimit: String(rows), gcmsort: 'timestamp', gcmdir: 'desc' });
  else Object.assign(p, { generator: 'search', gsrsearch: `filetype:video ${source.search}`, gsrnamespace: '6', gsrlimit: String(rows), gsrsort: 'create_timestamp_desc' });
  return p;
}

function normalize(page) {
  const ii = page.imageinfo?.[0] || {}, x = ii.extmetadata || {};
  const v = (k) => (x[k] ? String(x[k].value ?? '') : '');
  const name = String(page.title || '').replace(/^File:/, '');
  const description = plain(v('ImageDescription'));
  const licence = v('Copyrighted') === 'False' ? `Public domain${v('UsageTerms') && !/public domain/i.test(v('UsageTerms')) ? ` (${v('UsageTerms')})` : ''}` : [v('LicenseShortName'), v('LicenseUrl')].filter(Boolean).join(' | ');
  return {
    source: 'commons', sourceId: name,
    title: name.replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' '),
    description,
    creator: plain(v('Artist'), 300),
    subjects: v('Categories').split('|').filter(Boolean),
    collections: [],
    date: dateIn(plain(v('DateTimeOriginal'))),
    published: ii.timestamp || null,
    url: webUrl(ii.descriptionurl) || `${ENDPOINTS.page}${encodeURIComponent(page.title || '')}`,
    thumbnail: webUrl(ii.thumburl),
    rights: licence,
    file: webUrl(ii.url) ? { url: noTracking(ii.url), size: ii.size || null, sha1: ii.sha1 || null, mime: ii.mime } : null,
  };
}

async function discover(http, source, { scanLimit = 200, rows = 50, pause = () => Promise.resolve(), endpoints = ENDPOINTS } = {}) {
  const out = [];
  let cont = {};
  for (let page = 1; out.length < scanLimit; page++) {
    if (page > 1) await pause();
    const j = await http(`${endpoints.api}?${new URLSearchParams({ ...queryParams(source, rows), ...cont })}`, { timeout: 30000 });
    if (j?.error) throw new Error(`Commons: ${j.error.info || j.error.code}`);
    const pages = (j?.query?.pages || []).filter(p => isVideo(p.imageinfo?.[0]?.mime));
    out.push(...pages.map(normalize));
    if (!j?.continue) break;
    cont = j.continue;
  }
  // The API returns a page of results in no set order; newest upload first, like the other sources.
  return out.sort((a, b) => String(b.published).localeCompare(String(a.published))).slice(0, scanLimit);
}

// Everything on Commons is meant to be freely licensed, but the licence still decides: "open" is kept without review.
function decide(http, w, item, m) {
  const r = classify(item.rights);
  if (w.copy === 'none') return { status: 'catalogued', rights: r, terms: m.terms, why: `${m.why}; this watchlist keeps records only` };
  if (!item.file) return { status: 'catalogued', rights: r, terms: m.terms, why: `${m.why}; no file to keep` };
  const plan = [{ name: fileName(item.sourceId), kind: 'original', size: item.file.size, md5: null, sha1: item.file.sha1, url: item.file.url }];
  return { status: 'queued', rights: r, terms: m.terms, why: m.why, plan };
}

module.exports = {
  TYPE: 'commons', KEY: 'commons', LABEL: 'Wikimedia Commons',
  usesCursor: false, decideFetches: false,
  check: (s) => (!!String(s.category || '').trim() !== !!String(s.search || '').trim() ? [] : ['source: give either category (e.g. "Videos of Dallas") or search, not both']),
  describe: (s) => (s.category ? `Wikimedia Commons: Category:${s.category.replace(/^Category:/i, '')}` : `Wikimedia Commons search: ${s.search}`),
  keeps: (w) => (w.copy === 'none' ? 'none' : 'original file'),
  thumbnail: () => null,
  ENDPOINTS, queryParams, normalize, discover, decide,
};

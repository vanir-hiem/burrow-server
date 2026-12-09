'use strict';
// Any RSS or Atom feed: a museum's "new videos" feed, a podcast with video episodes, a Vimeo or PeerTube channel feed.
// Read-only. Video enclosures are downloaded only when the feed gives an open licence (Creative Commons or public
// domain) or the watchlist says the organisation holds the rights (rightsConfirmed). Otherwise: the record only,
// the same rule as YouTube.
const crypto = require('crypto');
const { plain, decodeEntities, yearFromTitle, webUrl, fileName } = require('./text');
const { classify } = require('../rights');

const VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm|ogv|avi|mpe?g)(?:$|\?)/i;
const EXT = { 'video/mp4': '.mp4', 'video/h264': '.mp4', 'video/webm': '.webm', 'video/ogg': '.ogv', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv', 'video/mpeg': '.mpg' };
const unCdata = (s) => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const esc = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The text of the first <name>…</name> (any attributes), or ''.
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${esc(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(name)}>`, 'i')); return m ? unCdata(m[1]).trim() : ''; };
// Every <name …> start tag's attributes, as objects.
const tagsWithAttrs = (xml, name) => [...xml.matchAll(new RegExp(`<${esc(name)}\\s([^>]*?)/?>`, 'gi'))].map(m => {
  const o = {}; for (const a of m[1].matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) o[a[1].toLowerCase()] = decodeEntities(a[3] ?? a[4]); return o;
});
const iso = (d) => { const t = Date.parse(d); return Number.isNaN(t) ? null : new Date(t).toISOString(); };
const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return 'feed'; } };

// Rights words a feed may carry, item first, then the whole feed.
const RIGHTS_TAGS = ['dc:rights', 'media:license', 'creativeCommons:license', 'cc:license', 'copyright', 'rights'];
const rightsIn = (xml) => { for (const t of RIGHTS_TAGS) { const v = plain(tag(xml, t), 500); if (v) return v; } const l = tagsWithAttrs(xml, 'link').find(a => a.rel === 'license'); return l?.href || ''; };

function videoOf(xml) {
  const cands = [
    ...tagsWithAttrs(xml, 'enclosure').map(a => ({ url: a.url, type: a.type, size: a.length })),
    ...tagsWithAttrs(xml, 'media:content').map(a => ({ url: a.url, type: a.type, size: a.filesize })),
    ...tagsWithAttrs(xml, 'link').filter(a => a.rel === 'enclosure').map(a => ({ url: a.href, type: a.type, size: a.length })),
  ].filter(c => webUrl(c.url) && (/^video\//i.test(c.type || '') || VIDEO_EXT.test(c.url)));
  const v = cands[0];
  return v ? { url: webUrl(v.url), type: v.type || null, size: +v.size > 0 ? +v.size : null } : null;
}

// A short, stable id for one feed entry: its guid if it's short and plain, else a hash of it.
function entryId(feedUrl, guid) {
  const g = String(guid || '').trim();
  return `${host(feedUrl)}-${/^[\w.-]{1,40}$/.test(g) ? g : crypto.createHash('sha1').update(`${feedUrl}\n${g}`).digest('hex').slice(0, 16)}`;
}

function parseFeed(xml, feedUrl) {
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const split = isAtom ? /<entry[\s>]/i : /<item[\s>]/i;
  const parts = xml.split(split);
  const head = parts[0];
  const feedTitle = plain(tag(head, 'title'), 200);
  const feedRights = rightsIn(head);
  return parts.slice(1).map((e) => {
    const title = plain(tag(e, 'title'), 300);
    const link = isAtom ? (tagsWithAttrs(e, 'link').find(a => !a.rel || a.rel === 'alternate')?.href || '') : plain(tag(e, 'link'), 500);
    const guid = plain(tag(e, isAtom ? 'id' : 'guid'), 500) || link || title;
    const video = videoOf(e);
    const thumb = tagsWithAttrs(e, 'media:thumbnail')[0]?.url || tagsWithAttrs(e, 'itunes:image')[0]?.href || '';
    const published = iso(tag(e, isAtom ? 'published' : 'pubDate') || tag(e, 'updated') || tag(e, 'dc:date'));
    return {
      source: 'feed', sourceId: entryId(feedUrl, guid),
      title: title || guid,
      description: plain(tag(e, isAtom ? 'summary' : 'description') || tag(e, 'content') || tag(e, 'media:description')),
      creator: plain(tag(e, 'dc:creator') || tag(tag(e, 'author'), 'name') || tag(e, 'author'), 200) || feedTitle,
      subjects: [...e.matchAll(/<category(?:\s[^>]*?term="([^"]*)")?[^>]*?(?:\/>|>([\s\S]*?)<\/category>)/gi)].map(m => plain(m[1] || m[2], 100)).filter(Boolean),
      collections: [feedTitle].filter(Boolean),
      date: yearFromTitle(title), // the footage's date; a feed's own dates are when it was posted
      published,
      url: webUrl(link) || video?.url || '',
      thumbnail: webUrl(thumb),
      rights: rightsIn(e) || feedRights,
      file: video,
    };
  }).filter(i => i.title);
}

async function discover(http, source, { scanLimit = 200 } = {}) {
  const res = await http(source.url, { json: false, timeout: 30000, headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5' } });
  if (!res.ok) throw new Error(`The feed answered HTTP ${res.status}`);
  const xml = await res.text();
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error('That address did not return an RSS or Atom feed');
  return parseFeed(xml, source.url).slice(0, scanLimit);
}

function decide(http, w, item, m) {
  const stated = classify(item.rights);
  const confirmed = w.download && w.rightsConfirmed;
  const r = confirmed && stated.status !== 'open' ? { status: 'stated', text: `Rights confirmed by this archive's operator for this feed${stated.text ? ` (feed says: ${stated.text})` : ''}` } : stated;
  if (w.copy === 'none') return { status: 'catalogued', rights: r, terms: m.terms, why: `${m.why}; this watchlist keeps records only` };
  if (!item.file) return { status: 'catalogued', rights: r, terms: m.terms, why: `${m.why}; no video file in the feed entry` };
  if (stated.status !== 'open' && !confirmed) return { status: 'catalogued', rights: r, terms: m.terms, why: `${m.why}; the feed gives no open licence, so catalogue only (record and link)` };
  // Use the URL's file name when it is a video file name; otherwise name it after the entry, typed from its MIME type.
  const last = decodeURIComponent(new URL(item.file.url).pathname.split('/').pop() || '');
  const name = VIDEO_EXT.test(last) ? fileName(last) : `${fileName(item.sourceId)}${EXT[String(item.file.type).toLowerCase()] || '.mp4'}`;
  // A feed's length attribute is often a placeholder (archive.org's says 111111), so it is never used as a check.
  return { status: 'queued', rights: r, terms: m.terms, why: m.why, plan: [{ name, kind: 'video', size: null, md5: null, sha1: null, url: item.file.url }] };
}

module.exports = {
  TYPE: 'feed', KEY: 'feed', LABEL: 'RSS/Atom feed',
  usesCursor: false, decideFetches: false,
  check: (s) => (/^https?:\/\/[^\s]+$/i.test(s.url || '') ? [] : ['source.url: the feed\'s address, starting with https://']),
  describe: (s) => `Feed: ${String(s.url).replace(/^https?:\/\/(www\.)?/, '')}`,
  keeps: (w) => (w.copy === 'none' ? 'none' : w.download && w.rightsConfirmed ? 'video (rights confirmed)' : 'video if openly licensed, else record only'),
  thumbnail: () => null,
  parseFeed, discover, decide, entryId,
};

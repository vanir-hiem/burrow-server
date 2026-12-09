'use strict';
// A local stand-in for archive.org and YouTube, so the tests run offline and can break things on purpose
// (a corrupted file, a source that's down, a server that drops a download halfway).
const http = require('http');
const crypto = require('crypto');

const bytes = (n, seed) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) % 251; return b; };
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');

function iaItem(id, { title, description = '', subject = [], date, publicdate, licenseurl, restricted = false, size = 50000, seed = 1, corrupt = false, privateVideo = false, video: real }) {
  const video = real || bytes(size, seed), meta = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<metadata><identifier>${id}</identifier></metadata>\n`);
  const doc = { identifier: id, title, description, subject, date, publicdate, licenseurl, mediatype: 'movies', collection: ['test'] };
  const files = [
    { name: `${id}.mov`, source: 'original', format: 'QuickTime', size: String(size * 4), md5: 'x', sha1: 'y' },
    { name: `${id}.mp4`, source: 'derivative', format: 'h.264', size: String(video.length), md5: corrupt ? '0'.repeat(32) : md5(video), sha1: corrupt ? null : sha1(video), ...(privateVideo ? { private: 'true' } : {}) },
    { name: `${id}_meta.xml`, source: 'original', format: 'Metadata', size: String(meta.length), md5: md5(meta), sha1: sha1(meta) },
    { name: `${id}.thumbs/${id}_000001.jpg`, source: 'derivative', format: 'Thumbnail', size: '10' },
  ];
  const metadata = { identifier: id, title, ...(licenseurl ? { licenseurl } : {}), ...(restricted ? { 'access-restricted-item': 'true' } : {}) };
  return { doc, meta: { metadata, files }, blobs: { [`${id}.mp4`]: video, [`${id}_meta.xml`]: meta } };
}

const feed = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <title>Test Film Archive</title>
${entries.map(e => ` <entry>
  <id>yt:video:${e.id}</id><yt:videoId>${e.id}</yt:videoId>
  <title>${e.title}</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=${e.id}"/>
  <author><name>Test Film Archive</name></author>
  <published>${e.published}</published>
  <media:group><media:title>${e.title}</media:title><media:thumbnail url="https://i.ytimg.com/vi/${e.id}/hqdefault.jpg" width="480" height="360"/><media:description>${e.description || ''}</media:description></media:group>
 </entry>`).join('\n')}
</feed>`;

// A loc.gov film: the search result and the item record, with an MP4 viewing copy and a QuickTime master.
function locItem(id, { title, date = '1900', rights = 'No known restrictions on publication.', restricted = false, downloadRestricted = false, size = 40000, seed = 11, subjects = [] }) {
  const mp4 = bytes(size, seed), mov = bytes(size * 2, seed + 1);
  const result = { id: `http://www.loc.gov/item/${id}/`, url: `https://www.loc.gov/item/${id}/`, title, date, description: [`<p>${title}, filmed ${date}.</p>`],
    contributor: ['edison manufacturing co'], subject: subjects, partof: ['national screening room'], online_format: ['video', 'image'], access_restricted: restricted,
    image_url: [`//tile.loc.gov/storage-services/service/mbrs/ntscrm/${id}/${id}.gif`] };
  const record = { item: { title, date, rights: [`<p>${rights}</p>`], access_restricted: restricted },
    resources: [{ download_restricted: downloadRestricted, files: [[
      { mimetype: 'application/x-video', download: `{{BASE}}/files/${id}.mp4` },
      { mimetype: 'video/mp4', size: mp4.length, url: `{{BASE}}/files/${id}.mp4` },
      { mimetype: 'image/jpeg', size: 10, url: `{{BASE}}/files/${id}.jpg` },
      { mimetype: 'video/quicktime', size: mov.length, url: `{{BASE}}/files/${id}.mov` },
    ]] }] };
  return { id, result, record, blobs: { [`${id}.mp4`]: mp4, [`${id}.mov`]: mov } };
}

// A Commons video file: imageinfo with licence, categories and Commons' SHA-1 (wrong on purpose with badSha1).
function commonsFile(name, { licence = 'CC BY-SA 4.0', licenceUrl = 'https://creativecommons.org/licenses/by-sa/4.0', copyrighted = 'True', categories = [], date = '1965', size = 30000, seed = 21, badSha1 = false, timestamp = '2026-11-01T00:00:00Z' }) {
  const b = bytes(size, seed), file = name.replace(/ /g, '_');
  const meta = { LicenseShortName: licence, LicenseUrl: licenceUrl, Copyrighted: copyrighted, Categories: categories.join('|'), DateTimeOriginal: date, ImageDescription: `<p>${name}</p>`, Artist: '<a href="x">A. Filmmaker</a>' };
  const page = { pageid: seed, ns: 6, title: `File:${name}`, imageinfo: [{ url: `{{BASE}}/files/${encodeURIComponent(file)}?utm_source=x`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${file}`,
    thumburl: `https://upload.wikimedia.org/thumb/${file}.jpg`, size: b.length, sha1: badSha1 ? '0'.repeat(40) : sha1(b), mime: 'video/webm', timestamp,
    extmetadata: Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, { value: v }])) }] };
  return { name, page, blobs: { [file]: b } };
}

// An RSS 2.0 feed. Each entry: { guid, title, file (served from /files/), type, rights, length }.
const rss = (entries, { rights = '' } = {}) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/"><channel>
<title>Test Museum: new films</title>${rights ? `<copyright>${rights}</copyright>` : ''}
${entries.map(e => `<item><title><![CDATA[${e.title}]]></title><link>https://museum.example/films/${e.guid}</link><guid>${e.guid}</guid>
<description>&lt;p&gt;${e.title}&lt;/p&gt;</description><pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>${e.rights ? `<dc:rights>${e.rights}</dc:rights>` : ''}
${e.file ? `<enclosure url="{{BASE}}/files/${e.file}" type="${e.type || 'video/mp4'}" length="${e.length || 111111}"/>` : ''}</item>`).join('\n')}
</channel></rss>`;

async function startFake({ items = [], videos = [], loc = [], commons = [], rssEntries = null, rssOptions = {}, files = {}, channelId = 'UC' + 'a'.repeat(22) } = {}) {
  const state = { items: [...items], videos, loc, commons, commonsQueries: [], rss: rssEntries ? rss(rssEntries, rssOptions) : '', files: { ...files }, down: false, dropAfter: null, hits: [] };
  for (const x of [...loc, ...commons]) Object.assign(state.files, x.blobs);
  let base = '';
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); state.hits.push(u.pathname);
    if (state.down) { res.writeHead(503); return res.end('down'); }
    if (u.pathname === '/advancedsearch.php') {
      const rows = +u.searchParams.get('rows'), page = +u.searchParams.get('page');
      const docs = state.items.map(i => i.doc).slice((page - 1) * rows, page * rows);
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ response: { numFound: state.items.length, start: 0, docs } }));
    }
    let m = u.pathname.match(/^\/metadata\/(.+)$/);
    if (m) { const it = state.items.find(i => i.doc.identifier === decodeURIComponent(m[1])); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(it ? it.meta : {})); }
    // Library of Congress, Wikimedia Commons and a plain RSS feed. Fixtures say {{BASE}} where this server's address goes.
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(o).replaceAll('{{BASE}}', base)); };
    if (/^\/loc\/(film-and-videos|collections\/[\w-]+)\/$/.test(u.pathname)) {
      const rows = +u.searchParams.get('c'), page = +u.searchParams.get('sp');
      const results = state.loc.map(i => i.result).slice((page - 1) * rows, page * rows);
      return json({ results, pagination: { next: page * rows < state.loc.length ? 'more' : null } });
    }
    m = u.pathname.match(/^\/loc\/item\/([^/]+)\/$/);
    if (m) { const it = state.loc.find(i => i.id === decodeURIComponent(m[1])); if (!it) { res.writeHead(404); return res.end(); } return json(it.record); }
    if (u.pathname === '/commons/api.php') { state.commonsQueries.push(Object.fromEntries(u.searchParams)); return json({ batchcomplete: true, query: { pages: state.commons.map(c => c.page) } }); }
    if (u.pathname === '/rss.xml') { res.writeHead(200, { 'Content-Type': 'application/rss+xml' }); return res.end(state.rss.replaceAll('{{BASE}}', base)); }
    m = u.pathname.match(/^\/download\/([^/]+)\/(.+)$/) || u.pathname.match(/^\/(files)\/(.+)$/);
    if (m) {
      const it = m[1] === 'files' ? { blobs: state.files } : state.items.find(i => i.doc.identifier === decodeURIComponent(m[1])); const b = it?.blobs[decodeURIComponent(m[2])];
      if (!b) { res.writeHead(404); return res.end(); }
      const range = (req.headers.range || '').match(/bytes=(\d+)-/);
      const from = range ? +range[1] : 0;
      if (from >= b.length) { res.writeHead(416); return res.end(); }
      res.writeHead(range ? 206 : 200, { 'Content-Length': b.length - from, ...(range ? { 'Content-Range': `bytes ${from}-${b.length - 1}/${b.length}` } : {}) });
      // Send the headers and part of the body, then cut the connection once those bytes have reached the client.
      if (state.dropAfter != null) { const n = state.dropAfter; state.dropAfter = null; res.flushHeaders(); res.write(b.subarray(from, from + n)); return setTimeout(() => res.destroy(), 150); }
      return res.end(b.subarray(from));
    }
    if (u.pathname === '/feeds/videos.xml') { res.writeHead(200, { 'Content-Type': 'application/xml' }); return res.end(feed(state.videos)); }
    if (u.pathname.startsWith('/@')) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(`<html><link rel="canonical" href="https://www.youtube.com/channel/${channelId}"></html>`); }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    state, base,
    endpoints: {
      ia: { search: `${base}/advancedsearch.php`, metadata: `${base}/metadata/`, download: `${base}/download/`, details: 'https://archive.org/details/' },
      youtube: { feed: `${base}/feeds/videos.xml?channel_id=`, site: `${base}/` },
      loc: { site: `${base}/loc/` },
      commons: { api: `${base}/commons/api.php`, page: 'https://commons.wikimedia.org/wiki/' },
    },
    close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }),
  };
}

module.exports = { startFake, iaItem, locItem, commonsFile, rss, bytes, md5, sha1, feed };

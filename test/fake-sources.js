'use strict';
// A local stand-in for archive.org and YouTube, so the tests run offline and can break things on purpose
// (a corrupted file, a source that's down, a server that drops a download halfway).
const http = require('http');
const crypto = require('crypto');

const bytes = (n, seed) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) % 251; return b; };
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');

function iaItem(id, { title, description = '', subject = [], date, publicdate, licenseurl, restricted = false, size = 50000, seed = 1, corrupt = false, privateVideo = false }) {
  const video = bytes(size, seed), meta = Buffer.from(`<metadata><identifier>${id}</identifier></metadata>`);
  const doc = { identifier: id, title, description, subject, date, publicdate, licenseurl, mediatype: 'movies', collection: ['test'] };
  const files = [
    { name: `${id}.mov`, source: 'original', format: 'QuickTime', size: String(size * 4), md5: 'x', sha1: 'y' },
    { name: `${id}.mp4`, source: 'derivative', format: 'h.264', size: String(size), md5: corrupt ? '0'.repeat(32) : md5(video), sha1: corrupt ? null : sha1(video), ...(privateVideo ? { private: 'true' } : {}) },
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

async function startFake({ items = [], videos = [], channelId = 'UC' + 'a'.repeat(22) } = {}) {
  const state = { items: [...items], videos, down: false, dropAfter: null, hits: [] };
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
    m = u.pathname.match(/^\/download\/([^/]+)\/(.+)$/);
    if (m) {
      const it = state.items.find(i => i.doc.identifier === decodeURIComponent(m[1])); const b = it?.blobs[decodeURIComponent(m[2])];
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
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    state, base,
    endpoints: {
      ia: { search: `${base}/advancedsearch.php`, metadata: `${base}/metadata/`, download: `${base}/download/`, details: 'https://archive.org/details/' },
      youtube: { feed: `${base}/feeds/videos.xml?channel_id=`, site: `${base}/` },
    },
    close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }),
  };
}

module.exports = { startFake, iaItem, bytes, md5, sha1, feed };

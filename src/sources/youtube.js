'use strict';
// YouTube channels: track new uploads through the channel's public feed (the newest 15 videos, no API key).
// Catalogue-only by default: the record, link, thumbnail and why it matched. Files are fetched only when the
// watchlist says the organisation has the rights (rightsConfirmed) and yt-dlp is installed; see runner.js.
const ENDPOINTS = { feed: 'https://www.youtube.com/feeds/videos.xml?channel_id=', site: 'https://www.youtube.com/' };
const CHANNEL_ID = /^UC[\w-]{22}$/;

const decode = (s) => String(s ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]).trim() : ''; };
const attr = (xml, name, a) => { const m = xml.match(new RegExp(`<${name}\\s[^>]*${a}="([^"]*)"`)); return m ? decode(m[1]) : ''; };

// Old footage titles often carry the year ("... - December 1973"). Used only for the after/before limits.
function yearFromTitle(title) {
  const ys = String(title).match(/\b(18[5-9]\d|19\d\d|20\d\d)\b/g);
  return ys ? ys[ys.length - 1] : null;
}

function parseFeed(xml) {
  const channel = tag(xml.split('<entry>')[0], 'title');
  return xml.split('<entry>').slice(1).map(e => {
    const id = tag(e, 'yt:videoId');
    const title = tag(e, 'title');
    return {
      source: 'youtube', sourceId: id, title,
      description: tag(e, 'media:description').slice(0, 2000),
      creator: tag(e, 'name') || channel, subjects: [], collections: [channel].filter(Boolean),
      date: yearFromTitle(title), dateFrom: 'title',
      published: tag(e, 'published') || null,
      url: attr(e, 'link', 'href') || `https://www.youtube.com/watch?v=${id}`,
      thumbnail: attr(e, 'media:thumbnail', 'url'),
      rights: '',
    };
  }).filter(v => v.sourceId);
}

// Accepts UC… ids, channel URLs, @handles and handle URLs. Handles need one page read to find the id.
async function resolveChannel(http, input, endpoints = ENDPOINTS) {
  const s = String(input || '').trim();
  if (CHANNEL_ID.test(s)) return s;
  const byUrl = s.match(/\/channel\/(UC[\w-]{22})/); if (byUrl) return byUrl[1];
  const handle = (s.match(/@([\w.-]+)/) || [])[1];
  if (!handle) throw new Error('Give a channel id (UC…), a channel link or an @handle.');
  const res = await http(`${endpoints.site}@${encodeURIComponent(handle)}`, { json: false, timeout: 20000, headers: { 'Accept-Language': 'en' } });
  if (!res.ok) throw new Error(`YouTube has no channel @${handle} (HTTP ${res.status}).`);
  const html = await res.text();
  const id = (html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || html.match(/"externalId":"(UC[\w-]{22})"/) || [])[1];
  if (!id) throw new Error(`Couldn't find the channel id on YouTube's page for @${handle}.`);
  return id;
}

async function discover(http, source, { endpoints = ENDPOINTS } = {}) {
  if (!CHANNEL_ID.test(source.channel || '')) throw new Error('This watchlist needs a YouTube channel id (UC…).');
  const res = await http(`${endpoints.feed}${source.channel}`, { json: false, timeout: 20000 });
  if (!res.ok) throw new Error(`YouTube feed answered HTTP ${res.status}`);
  return parseFeed(await res.text());
}

module.exports = { ENDPOINTS, parseFeed, resolveChannel, discover, yearFromTitle, CHANNEL_ID };

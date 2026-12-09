'use strict';
// Small helpers every source uses to turn what a website sends into plain text and dates.
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const first = (v) => arr(v)[0] ?? '';

const decodeEntities = (s) => String(s ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// HTML to plain text: line breaks kept, tags dropped, entities decoded, at most n characters.
const plain = (html, n = 2000) => decodeEntities(String(html ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);

// Old footage titles often carry the year ("... - December 1973"). Used only for the after/before limits.
function yearFromTitle(title) {
  const ys = String(title).match(/\b(18[5-9]\d|19\d\d|20\d\d)\b/g);
  return ys ? ys[ys.length - 1] : null;
}

// The first YYYY, YYYY-MM or YYYY-MM-DD in a string, or null.
const dateIn = (s) => (String(s ?? '').match(/\b(1[89]\d\d|20\d\d)(-[01]\d(-[0-3]\d)?)?\b/) || [])[0] || null;

// Only http(s) links are kept from a source; anything else (javascript:, data:) becomes empty.
const webUrl = (u) => { const s = String(u ?? '').trim().replace(/^\/\//, 'https://'); return /^https?:\/\//i.test(s) ? s : ''; };

// A file name that's safe on Windows, macOS and Linux.
const fileName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').replace(/^\.+/, '_').replace(/[. ]+$/, '').slice(0, 150) || 'file';

module.exports = { arr, first, plain, decodeEntities, yearFromTitle, dateIn, webUrl, fileName };

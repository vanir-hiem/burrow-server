'use strict';
// Keyword rules: decide whether an item belongs in a watchlist, and say why in words a person can check.
//  - include: any one term is enough. No include terms = everything from the source.
//  - exclude: any one term rules the item out (exclude wins over include).
//  - Terms are case-insensitive whole words. "fair park" is a phrase; "texa*" matches texas, texan...
//  - after / before: a year ("1960") or a date ("1963-11-22") compared with the item's own date.
// Fields searched: title, description, subjects, creator.

function compile(term) {
  const t = String(term ?? '').trim().toLowerCase();
  if (!t) return null;
  const body = t.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('[\\p{L}\\p{N}]*');
  return { term: t, re: new RegExp(`(?:^|[^\\p{L}\\p{N}])${body}(?=$|[^\\p{L}\\p{N}])`, 'iu') };
}

function textOf(item) {
  return [item.title, item.description, ...(item.subjects || []), item.creator].filter(Boolean).join(' \n ');
}

// "1963", "1963-11", "1963-11-22", "1963-11-22T00:00:00Z" -> comparable "1963-11-22" style prefix, or null.
function dateKey(v) {
  const m = String(v ?? '').match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  return m ? [m[1], m[2], m[3]].filter(Boolean).join('-') : null;
}

function inRange(itemDate, after, before) {
  const d = dateKey(itemDate);
  if (!d) return { ok: true, unknown: true };
  // Compare on the shorter precision, so "1963" is inside before: "1963-12-31" and after: "1963".
  const cmp = (a, b) => { const n = Math.min(a.length, b.length); return a.slice(0, n) < b.slice(0, n) ? -1 : a.slice(0, n) > b.slice(0, n) ? 1 : 0; };
  if (after && cmp(d, dateKey(after)) < 0) return { ok: false, why: `dated ${d}, before ${after}` };
  if (before && cmp(d, dateKey(before)) > 0) return { ok: false, why: `dated ${d}, after ${before}` };
  return { ok: true };
}

function match(item, w = {}) {
  const text = textOf(item);
  for (const c of (w.exclude || []).map(compile).filter(Boolean)) {
    if (c.re.test(text)) return { match: false, terms: [], why: `excluded: mentions "${c.term}"` };
  }
  const range = inRange(item.date, w.after, w.before);
  if (!range.ok) return { match: false, terms: [], why: range.why };
  const inc = (w.include || []).map(compile).filter(Boolean);
  const note = range.unknown && (w.after || w.before) ? ' (no date on the item, so the date limits could not be checked)' : '';
  if (!inc.length) return { match: true, terms: [], why: `everything from this source${note}` };
  const terms = inc.filter(c => c.re.test(text)).map(c => c.term);
  if (!terms.length) return { match: false, terms: [], why: 'none of the keywords' };
  return { match: true, terms, why: `mentions ${terms.map(t => `"${t}"`).join(', ')}${note}` };
}

module.exports = { match, compile, dateKey, inRange };

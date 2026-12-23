'use strict';
// Watchlists made and looked after in the dashboard: what a person typed becomes a watchlist, with problems said in
// their words. (The command line has its own way in, bin/burrow-server.js; both end up in settings.json.)
const rules = require('./rules');
const { validate, withDefaults, COPIES } = require('./runner');
const { sourceFor } = require('./sources');
const youtube = require('./sources/youtube');

const text = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const words = (v) => [...new Set(text(v, 1000).split(/[,\n]/).map(s => s.replace(/["“”]/g, '').trim()).filter(Boolean))];
const all = (ctx) => ctx.config.get().watchlists || [];

// where: which kind of place; look: the words, channel, category or address typed for it.
async function source(ctx, where, look) {
  if (!look) throw new Error('Say what to look for first.');
  switch (where) {
    case 'internet-archive': return { type: where, query: look, mediatype: 'movies' };
    case 'loc': return { type: where, query: look };
    case 'commons-category': return { type: 'commons', category: look.replace(/^.*\/wiki\//, '').replace(/^Category:/i, '').replace(/_/g, ' ') };
    case 'commons-search': return { type: 'commons', search: look };
    case 'feed': return { type: where, url: /^https?:\/\//i.test(look) ? look : `https://${look}` };
    case 'youtube': return { type: where, channel: await youtube.resolveChannel(ctx.http, /^[\w.-]+$/.test(look) && !youtube.CHANNEL_ID.test(look) ? `@${look}` : look, ctx.endpoints?.[youtube.KEY]) };
    default: throw new Error('Pick where to look first.');
  }
}

// Never an id used before, even by a removed watchlist: its items and folder keep that name.
function freeId(ctx, name) {
  const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34).replace(/-+$/, '') || 'watchlist';
  const used = new Set([...all(ctx).map(w => w.id), ...Object.keys(ctx.catalog.counts())]);
  let id = base; for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

async function fromForm(ctx, f) {
  for (const [k, label] of [['after', 'From'], ['before', 'To']]) if (text(f[k]) && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(text(f[k]))) throw new Error(`"${label}" needs a year, like 1965.`);
  if (text(f.after) && text(f.before) && text(f.after) > text(f.before)) throw new Error('"From" is later than "To".');
  const look = text(f.look), name = text(f.name, 80) || look.slice(0, 80);
  const w = { id: freeId(ctx, name), name, source: await source(ctx, f.where, look), include: words(f.include), exclude: words(f.exclude) };
  if (text(f.after)) w.after = text(f.after);
  if (text(f.before)) w.before = text(f.before);
  if (COPIES.includes(f.copy)) w.copy = f.copy;
  const p = validate(w); if (p.length) throw new Error(p.join('; '));
  return w;
}

// What it finds now, by keywords and dates only. Rights are read when it runs, so this stays quick and saves nothing.
async function preview(ctx, w) {
  const src = sourceFor(w.source.type), pause = () => new Promise(r => setTimeout(r, ctx.config.get().politeDelayMs));
  const few = w.source.type === 'loc' ? { scanLimit: 10, rows: 25 } : { scanLimit: 100 }; // loc.gov takes about half a second per result
  const items = await src.discover(ctx.http, w.source, { since: null, ...few, pause, endpoints: ctx.endpoints?.[src.KEY] });
  const seen = items.map(i => ({ title: i.title || i.sourceId, url: i.url, date: i.date || null, ...rules.match(i, w) })).map(({ terms, ...i }) => i);
  const yes = seen.filter(i => i.match), no = seen.filter(i => !i.match);
  return { name: w.name, keeps: src.keeps(withDefaults(w)), seen: seen.length, matched: yes.length, items: yes.slice(0, 10), skipped: no.slice(0, 5) };
}

function add(ctx, w) { ctx.config.save({ watchlists: [...all(ctx), w] }); }

// A paused or removed watchlist can't fail any more, so its warning goes too.
function settle(ctx, id) {
  const fails = ctx.store.get('fails', {}); if (!fails[id]) return;
  delete fails[id]; ctx.store.set('fails', fails); ctx.notify.resolve(`source:${id}`, 'no longer watched');
}
function pause(ctx, id, paused) {
  if (!all(ctx).some(w => w.id === id)) return false;
  ctx.config.save({ watchlists: all(ctx).map(w => (w.id === id ? { ...w, enabled: !paused } : w)) }); if (paused) settle(ctx, id);
  return true;
}
// Only stops watching. The catalogue and every file stay.
function remove(ctx, id) {
  if (!all(ctx).some(w => w.id === id)) return false;
  ctx.config.save({ watchlists: all(ctx).filter(w => w.id !== id) }); settle(ctx, id); ctx.catalog.release(id);
  return true;
}

module.exports = { fromForm, preview, add, pause, remove };

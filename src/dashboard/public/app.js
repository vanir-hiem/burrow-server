// Burrow Server dashboard. Every value from a source (titles, descriptions, rights text) is untrusted: it is only
// ever set with textContent or as an attribute through h(), never as HTML, and only https links become links.
'use strict';
const TOKEN = document.querySelector('meta[name="burrow-token"]').content;
const $ = (s) => document.querySelector(s);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'href') { if (/^https:\/\//i.test(v)) { el.href = v; el.target = '_blank'; el.rel = 'noopener noreferrer'; } }
    else if (k === 'src') { if (/^https:\/\//i.test(v)) el.src = v; }
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}
// Only https links are shown at all; anything else (javascript:, data:, http:) is left out, not shown as dead text.
const sourceLink = (url) => (/^https:\/\//i.test(url || '') ? h('a', { href: url }, 'Open at the source ↗') : null);
// The last scheduled fixity check: every stored file re-hashed against the checksum taken when it was stored.
function fixityCard(S) {
  const f = S.fixity, every = S.fixityEveryDays;
  if (!f) return h('div', { class: 'stat' }, h('span', { class: 'n' }, '–'), h('small', {}, every > 0 ? `fixity: first full check within ${every} days` : 'fixity checks are off'));
  const bad = f.changed + f.missing;
  return h('div', { class: `stat ${bad ? 'bad' : ''}` }, h('span', { class: 'n' }, bad ? bad : '✓'),
    h('small', {}, bad ? `files changed or missing (see ${f.report})` : `all ${f.checked} files unchanged`), h('br'),
    h('small', {}, `fixity checked ${ago(Date.parse(f.at))}`));
}
const clear = (el, ...kids) => { el.replaceChildren(...kids.flat().filter(k => k != null && k !== false)); return el; };

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Burrow-Token': TOKEN }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({ ok: false, msg: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(j.msg || `HTTP ${res.status}`);
  return j;
}

let toastTimer = null;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }

// ---------- formatting ----------
const gb = (b) => (b == null ? '?' : b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
function ago(t) {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60e3);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const hrs = Math.round(m / 60); if (hrs < 48) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} days ago`;
}
function until(t) {
  if (!t) return 'on the next check';
  const m = Math.round((t - Date.now()) / 60e3);
  if (m <= 0) return 'now'; if (m < 60) return `in ${m} min`;
  return `in ${Math.round(m / 60)} h`;
}
const LABEL = { stored: 'Stored', queued: 'Queued', catalogued: 'Record only', restricted: 'Restricted', skipped: 'Skipped', failed: 'Failed',
  open: 'Open licence', stated: 'Rights stated', 'not-stated': 'No rights statement', cleared: 'Cleared', withdrawn: 'Withdrawn' };
const badge = (v) => (v ? h('span', { class: `badge b-${v}` }, LABEL[v] || v) : null);
const thumb = (it) => (/^https:\/\//.test(it.thumbnail || '') ? it.thumbnail : it.source === 'internet-archive' ? `https://archive.org/services/img/${encodeURIComponent(it.source_id)}`
  : it.source === 'youtube' ? `https://i.ytimg.com/vi/${encodeURIComponent(it.source_id)}/hqdefault.jpg` : null);
const reviewer = () => $('#reviewer').value.trim();

// ---------- tabs ----------
let tab = 'overview';
function show(name) {
  tab = name;
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of document.querySelectorAll('.tab')) { const on = s.id === `tab-${name}`; s.hidden = !on; s.classList.toggle('on', on); }
  history.replaceState(null, '', `#${name}`);
  refresh();
}
for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => show(b.dataset.tab));

// ---------- overview ----------
let S = null;
function paintSummary() {
  $('#archive-name').textContent = S.name;
  document.title = `Burrow Server · ${S.name}`;
  const setCount = (el, n) => { el.hidden = !n; el.textContent = n; };
  setCount($('#n-review'), S.review); setCount($('#n-failed'), S.failed);
  $('#running').hidden = !S.running; $('#running').textContent = S.running ? `Running ${S.running}` : '';
  const pr = $('#problems'); pr.hidden = !S.problems.length;
  clear(pr, S.problems.map(p => h('div', {}, h('b', {}, p.title), p.message, ` (since ${ago(p.since)})`)));

  const low = S.freeBytes != null && S.freeBytes < S.minFreeGB * 1e9;
  clear($('#stats'),
    h('div', { class: 'stat' }, h('span', { class: 'n' }, gb(S.size.bytes)), h('small', {}, `${S.size.files} files kept, checksummed`)),
    h('div', { class: `stat ${low ? 'warn' : ''}` }, h('span', { class: 'n' }, gb(S.freeBytes)), h('small', {}, low ? `free: downloads paused under ${S.minFreeGB} GB` : 'free on the archive disk')),
    h('div', { class: `stat ${S.review ? 'warn' : ''}` }, h('span', { class: 'n' }, S.review), h('small', {}, 'items need a rights review'), S.review ? h('div', {}, h('button', { class: 'ghost', onclick: () => show('review') }, 'Review now')) : null),
    h('div', { class: `stat ${S.failed ? 'bad' : ''}` }, h('span', { class: 'n' }, S.failed), h('small', {}, 'downloads failed'), S.failed ? h('div', {}, h('button', { class: 'ghost', onclick: () => show('failed') }, 'See them')) : null),
    fixityCard(S));

  clear($('#watchlists'), S.watchlists.length ? S.watchlists.map(w => {
    const c = w.counts, last = w.lastRun;
    return h('article', { class: `wl ${w.enabled ? '' : 'off'}` },
      h('h3', {}, w.name, w.enabled ? null : h('small', {}, 'paused')),
      h('div', { class: 'where' }, w.where),
      h('div', { class: 'chips' }, w.keywords.length ? w.keywords.map(k => h('span', { class: 'chip' }, k)) : h('span', { class: 'chip' }, 'everything'),
        w.exclude.map(k => h('span', { class: 'chip not' }, `not ${k}`)), w.after || w.before ? h('span', { class: 'chip' }, `${w.after || '…'} to ${w.before || '…'}`) : null),
      h('div', { class: 'tally' }, ['stored', 'catalogued', 'queued', 'restricted', 'skipped', 'failed'].filter(k => c[k]).map(k => h('span', {}, h('b', {}, c[k]), ` ${LABEL[k].toLowerCase()}`)),
        !Object.keys(c).length ? h('span', { class: 'muted' }, 'nothing yet') : null),
      h('div', { class: 'foot' },
        h('span', {}, last ? `Last run ${ago(last.finished)}: ${last.new} new, ${last.stored} stored${last.error ? ' (failed)' : ''}` : 'Not run yet', h('br'), `Every ${w.everyHours} h · keeps: ${w.keeps}`, w.enabled ? ` · next ${until(w.nextDue)}` : ''),
        h('button', { class: 'ghost', disabled: S.running === w.id, onclick: (e) => runNow(w.id, e.currentTarget) }, S.running === w.id ? 'Running…' : 'Run now')));
  }) : h('div', { class: 'empty' }, 'No watchlists yet. Add one with burrow-server add-ia, add-youtube, add-loc, add-commons or add-feed.'));

  clear($('#runs'), S.runs.length ? S.runs.map(r => h('tr', {},
    h('td', {}, r.watchlist), h('td', {}, r.finished ? ago(r.finished) : 'running or stopped'),
    ...['seen', 'new', 'matched', 'stored', 'failed'].map(k => h('td', { class: 'num' }, r[k])), h('td', { class: 'why' }, r.error || ''))) : h('tr', {}, h('td', { colspan: 8, class: 'muted' }, 'No runs yet.')));

  const sel = document.querySelector('#filters [name=watchlist]');
  if (sel.options.length !== S.watchlists.length + 1) clear(sel, h('option', { value: '' }, 'All watchlists'), S.watchlists.map(w => h('option', { value: w.id }, w.name)));
}
async function runNow(id, btn) {
  btn.disabled = true;
  try { toast((await api(`/api/watchlists/${encodeURIComponent(id)}/run`, {})).msg); } catch (e) { toast(e.message); btn.disabled = false; }
  setTimeout(refresh, 800);
}

// ---------- review ----------
function reviewCard(it) {
  const note = h('textarea', { placeholder: 'Note (optional): licence found, permission on file, why withdrawn…', maxlength: 500, 'aria-label': 'Note' });
  const err = h('div', { class: 'err', role: 'alert' });
  const decide = async (decision, card) => {
    if (!reviewer()) { err.textContent = 'Put your name or initials in "Reviewing as" first.'; $('#reviewer').focus(); return; }
    for (const b of card.querySelectorAll('button')) b.disabled = true;
    try {
      await api(`/api/items/${encodeURIComponent(it.id)}/review`, { decision, by: reviewer(), note: note.value });
      card.remove(); toast(decision === 'cleared' ? 'Cleared. Recorded with your name.' : 'Withdrawn. It won\'t be downloaded; nothing was deleted.');
      refreshSummary();
      if (!$('#review-list').children.length) loadReview();
    } catch (e) { err.textContent = e.message; for (const b of card.querySelectorAll('button')) b.disabled = false; }
  };
  const card = h('article', { class: 'card' },
    h('img', { class: 'thumb', src: thumb(it), alt: '', loading: 'lazy', onerror: (e) => e.currentTarget.classList.add('broken') }),
    h('div', {},
      h('h3', {}, it.title || it.source_id),
      h('div', { class: 'meta' }, badge(it.status), h('span', {}, it.watchlist), it.date ? h('span', {}, `dated ${it.date}`) : null, sourceLink(it.url), h('button', { class: 'ghost', onclick: () => openItem(it.id) }, 'Details')),
      h('div', {}, h('span', { class: 'muted' }, 'Why kept: '), it.why),
      h('div', { class: 'rights' }, badge(it.rights_status), ' ', it.rights_status === 'not-stated' ? 'The source gives no licence or rights statement.' : 'Read the statement in Details before clearing.'),
      note, err,
      h('div', { class: 'actions' },
        h('button', { onclick: (e) => decide('cleared', e.currentTarget.closest('.card')) }, 'Rights are fine: keep'),
        h('button', { class: 'danger', onclick: (e) => decide('withdrawn', e.currentTarget.closest('.card')) }, 'Withdraw'))));
  return card;
}
async function loadReview() {
  const r = await api('/api/items?review=pending&limit=50');
  clear($('#review-list'), r.rows.length ? r.rows.map(reviewCard) : h('div', { class: 'empty' }, 'Nothing waiting for a rights review.'));
}

// ---------- items ----------
let offset = 0;
async function loadItems() {
  const f = new FormData($('#filters')); const p = new URLSearchParams();
  for (const [k, v] of f) if (v) p.set(k, v);
  p.set('limit', 50); p.set('offset', offset);
  const r = await api(`/api/items?${p}`);
  clear($('#items'), r.rows.length ? r.rows.map(it => h('tr', { tabindex: 0, onclick: () => openItem(it.id), onkeydown: (e) => { if (e.key === 'Enter') openItem(it.id); } },
    h('td', { class: 'title' }, it.title || it.source_id), h('td', {}, it.watchlist), h('td', {}, badge(it.status), ' ', badge(it.review)),
    h('td', {}, badge(it.rights_status)), h('td', { class: 'why' }, it.why), h('td', {}, ago(it.updated_at)))) : h('tr', {}, h('td', { colspan: 6, class: 'muted' }, 'No items match.')));
  clear($('#pager'), `${r.total ? offset + 1 : 0}–${offset + r.rows.length} of ${r.total}`,
    h('button', { class: 'ghost', disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - 50); loadItems(); } }, 'Previous'),
    h('button', { class: 'ghost', disabled: offset + r.rows.length >= r.total, onclick: () => { offset += 50; loadItems(); } }, 'Next'));
}
let filterTimer = null;
$('#filters').addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(() => { offset = 0; loadItems(); }, 250); });
$('#filters').addEventListener('submit', (e) => e.preventDefault());

// ---------- failed ----------
async function loadFailed() {
  const r = await api('/api/items?status=failed&limit=100');
  clear($('#failed-list'), r.rows.length ? r.rows.map(it => h('article', { class: 'card' },
    h('img', { class: 'thumb', src: thumb(it), alt: '', loading: 'lazy', onerror: (e) => e.currentTarget.classList.add('broken') }),
    h('div', {}, h('h3', {}, it.title || it.source_id),
      h('div', { class: 'meta' }, h('span', {}, it.watchlist), h('span', {}, `${it.tries} tries`), sourceLink(it.url)),
      h('div', { class: 'err' }, it.error || ''),
      h('div', { class: 'actions' }, h('button', { onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { toast((await api(`/api/items/${encodeURIComponent(it.id)}/retry`, { by: reviewer() || 'dashboard' })).msg); loadFailed(); refreshSummary(); } catch (x) { toast(x.message); }
      } }, 'Retry'), h('button', { class: 'ghost', onclick: () => openItem(it.id) }, 'Details'))))) : h('div', { class: 'empty' }, 'No failed downloads.'));
}

// ---------- item detail ----------
async function openItem(id) {
  const it = await api(`/api/items/${encodeURIComponent(id)}`);
  const d = $('#detail');
  clear(d,
    h('button', { class: 'ghost close', onclick: closeItem, 'aria-label': 'Close' }, 'Close'),
    h('h2', {}, it.title || it.source_id),
    h('div', { class: 'meta' }, badge(it.status), ' ', badge(it.rights_status), ' ', badge(it.review), ' ', sourceLink(it.url)),
    h('dl', {},
      h('dt', {}, 'Source'), h('dd', {}, `${it.source} · ${it.source_id}`),
      h('dt', {}, 'Watchlist'), h('dd', {}, it.watchlist),
      h('dt', {}, 'Why'), h('dd', {}, it.why || ''),
      h('dt', {}, 'Keywords'), h('dd', {}, it.matched.length ? it.matched.join(', ') : '(none needed)'),
      h('dt', {}, 'Creator'), h('dd', {}, it.creator || '—'),
      h('dt', {}, 'Dated'), h('dd', {}, it.date || 'unknown'),
      h('dt', {}, 'Published'), h('dd', {}, it.published || '—'),
      h('dt', {}, 'Rights'), h('dd', {}, it.rights || 'No statement from the source'),
      it.review ? [h('dt', {}, 'Review'), h('dd', {}, `${LABEL[it.review]} by ${it.review_by}, ${new Date(it.review_at).toLocaleString()}${it.review_note ? `: ${it.review_note}` : ''}`)] : null,
      it.error ? [h('dt', {}, 'Last error'), h('dd', {}, it.error)] : null),
    it.description ? h('div', { class: 'desc' }, it.description) : null,
    h('h2', {}, 'Files'),
    it.files.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Size'), h('th', {}, 'Checks'))),
      h('tbody', {}, it.files.map(f => h('tr', {},
        h('td', {}, h('div', {}, f.name), h('small', {}, f.kind), h('div', {}, h('code', { title: 'SHA-256' }, f.sha256 || ''))),
        h('td', { class: 'num' }, gb(f.size)),
        h('td', {}, f.source_md5 ? h('div', {}, f.source_md5 === f.md5 ? '✓ matches the source\'s MD5' : '✗ MD5 differs') : h('div', { class: 'muted' }, 'no source checksum'),
          h('div', {}, f.verify_ok ? `✓ verified ${ago(f.verified_at)}` : '✗ changed or missing at last check'))))))) : h('p', { class: 'muted' }, it.status === 'catalogued' ? 'Record only: no files kept.' : 'No files kept yet.'),
    h('h2', {}, 'History'),
    h('ol', { class: 'history' }, it.history.map(e => h('li', {}, h('time', {}, new Date(e.t).toLocaleString()), h('b', {}, e.action), e.detail ? ` · ${e.detail}` : ''))));
  d.hidden = false; d.querySelector('.close').focus();
}
function closeItem() { $('#detail').hidden = true; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeItem(); });

// ---------- refresh ----------
async function refreshSummary() { try { S = await api('/api/summary'); paintSummary(); } catch (e) { toast(`Can't reach burrow-server: ${e.message}`); } }
async function refresh() {
  await refreshSummary();
  try { if (tab === 'review') await loadReview(); else if (tab === 'items') await loadItems(); else if (tab === 'failed') await loadFailed(); } catch (e) { toast(e.message); }
}
// Glass look: a choice for this browser only, nothing on the server changes.
function paintLook(on) { document.documentElement.dataset.look = on ? 'glass' : ''; if (!on) delete document.documentElement.dataset.look; $('#look').setAttribute('aria-pressed', String(on)); }
paintLook(localStorage.getItem('burrow.look') === 'glass');
$('#look').addEventListener('click', () => { const on = !document.documentElement.dataset.look; localStorage.setItem('burrow.look', on ? 'glass' : 'classic'); paintLook(on); });
const savedName = localStorage.getItem('burrow.reviewer'); if (savedName) $('#reviewer').value = savedName;
$('#reviewer').addEventListener('change', () => localStorage.setItem('burrow.reviewer', reviewer()));
setInterval(refreshSummary, 15000);
show(['overview', 'review', 'items', 'failed'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');

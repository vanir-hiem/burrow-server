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
  if (!f) return h('div', { class: 'bu-card stat' }, h('span', { class: 'n' }, '–'), h('small', {}, every > 0 ? `fixity: first full check within ${every} days` : 'fixity checks are off'));
  const bad = f.changed + f.missing;
  return h('div', { class: `bu-card stat ${bad ? 'bad' : ''}` }, h('span', { class: 'n' }, bad ? bad : '✓'),
    h('small', {}, bad ? `files changed or missing (see ${f.report})` : `all ${f.checked} files unchanged`), h('br'),
    h('small', {}, `fixity checked ${ago(Date.parse(f.at))}`));
}
const clear = (el, ...kids) => { el.replaceChildren(...kids.flat().filter(k => k != null && k !== false)); return el; };
// The overview is drawn again every 15 seconds. Leaving what hasn't changed in place keeps the focus and the wave outline steady.
const drawn = new WeakMap(); // element -> how it looked when drawn, before the movement touched it
function redraw(el, ...kids) {
  const old = [...el.children], next = kids.flat();
  next.forEach((n, i) => {
    const look = n.cloneNode(true);
    if (old[i] && drawn.get(old[i])?.isEqualNode(look)) return;
    drawn.set(n, look);
    if (old[i]) old[i].replaceWith(n); else el.append(n);
  });
  for (const extra of old.slice(next.length)) extra.remove();
}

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
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== `tab-${name}`;
  history.replaceState(null, '', `#${name}`);
  refresh();
}
for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => show(b.dataset.tab));

// ---------- overview ----------
let S = null;
const KEEPS = { access: 'viewing copy', master: 'original file', both: 'viewing copy and original', none: 'record only' };
function paintSummary() {
  $('#archive-name').textContent = S.name;
  document.title = `Burrow Server · ${S.name}`;
  const setCount = (el, n) => { el.hidden = !n; el.textContent = n; };
  setCount($('#n-review'), S.review); setCount($('#n-failed'), S.failed);
  $('#running').hidden = !S.running; $('#running').textContent = S.running ? `Running ${S.running}` : '';
  const pr = $('#problems'); pr.hidden = !S.problems.length;
  clear(pr, S.problems.map(p => h('div', {}, h('b', {}, p.title), p.message, ` (since ${ago(p.since)})`)));

  const low = S.freeBytes != null && S.freeBytes < S.minFreeGB * 1e9;
  redraw($('#stats'),
    h('div', { class: 'bu-card stat' }, h('span', { class: 'n' }, gb(S.size.bytes)), h('small', {}, `${S.size.files} files kept, checksummed`)),
    h('div', { class: `bu-card stat ${low ? 'warn' : ''}` }, h('span', { class: 'n' }, gb(S.freeBytes)), h('small', {}, low ? `free: downloads paused under ${S.minFreeGB} GB` : 'free on the archive disk')),
    h('div', { class: `bu-card stat ${S.review ? 'warn' : ''}` }, h('span', { class: 'n' }, S.review), h('small', {}, 'items need a rights review'), S.review ? h('div', {}, h('button', { class: 'bu-btn2 s', onclick: () => show('review') }, 'Review now')) : null),
    h('div', { class: `bu-card stat ${S.failed ? 'bad' : ''}` }, h('span', { class: 'n' }, S.failed), h('small', {}, 'downloads failed'), S.failed ? h('div', {}, h('button', { class: 'bu-btn2 s', onclick: () => show('failed') }, 'See them')) : null),
    fixityCard(S));

  redraw($('#watchlists'), S.watchlists.length ? S.watchlists.map(w => {
    const c = w.counts, last = w.lastRun;
    return h('article', { 'data-id': w.id, class: `bu-card wl ${w.enabled ? '' : 'off'}` },
      h('h3', { class: 'bu-title' }, w.name, w.enabled ? null : h('small', {}, 'paused')),
      h('div', { class: 'where' }, w.where),
      h('div', { class: 'chips' }, w.keywords.length ? w.keywords.map(k => h('span', { class: 'chip' }, k)) : h('span', { class: 'chip' }, 'everything'),
        w.exclude.map(k => h('span', { class: 'chip not' }, `not ${k}`)), w.after || w.before ? h('span', { class: 'chip' }, `${w.after || '…'} to ${w.before || '…'}`) : null),
      h('div', { class: 'tally' }, ['stored', 'catalogued', 'queued', 'restricted', 'skipped', 'failed'].filter(k => c[k]).map(k => h('span', {}, h('b', {}, c[k]), ` ${LABEL[k].toLowerCase()}`)),
        !Object.keys(c).length ? h('span', { class: 'muted' }, 'nothing yet') : null),
      h('div', { class: 'foot' },
        h('span', {}, last ? `Last run ${ago(last.finished)}: ${last.new} new, ${last.stored} stored${last.error ? ' (failed)' : ''}` : 'Not run yet', h('br'), `Every ${w.everyHours} h · keeps: ${KEEPS[w.keeps] || w.keeps}`, w.enabled ? ` · next ${until(w.nextDue)}` : ''),
        h('button', { class: 'bu-btn2 s', disabled: S.running === w.id, onclick: (e) => runNow(w.id, e.currentTarget) }, S.running === w.id ? 'Running…' : 'Run now')),
      h('div', { class: 'more' },
        h('button', { class: 'bu-btn2 s', 'aria-label': `${w.enabled ? 'Pause' : 'Resume'} ${w.name}`, onclick: () => change(w.id, 'pause', { paused: w.enabled }) }, w.enabled ? 'Pause' : 'Resume'),
        h('button', { class: 'bu-btn2 s', 'aria-label': `Remove ${w.name}`, onclick: () => askRemove(w) }, 'Remove')));
  }) : h('div', { class: 'bu-row empty' }, 'Nothing is being watched yet. Press “Add a watchlist” to say what to look for.'));

  redraw($('#runs'), S.runs.length ? S.runs.map(r => h('tr', {},
    h('td', {}, r.watchlist), h('td', {}, r.finished ? ago(r.finished) : 'running or stopped'),
    ...['seen', 'new', 'matched', 'stored', 'failed'].map(k => h('td', { class: 'num' }, r[k])), h('td', { class: 'why' }, r.error || ''))) : h('tr', {}, h('td', { colspan: 8, class: 'muted' }, 'No runs yet.')));

  const u = S.update; paintSummary.version = paintSummary.version || u?.version;
  if (u && u.version !== paintSummary.version) location.reload(); // it updated and started again: this page is the old one
  if (u) redraw($('#updates'), h('div', { class: 'bu-card upd' }, h('div', {}, h('b', {}, `Version ${u.version}`), h('br'), h('small', { role: 'status' }, u.msg || 'Looks for a new version once a day.')),
    u.latest ? h('a', { class: 'bu-btn2 s', href: u.page }, 'What’s new') : null,
    u.latest && u.can ? h('button', { class: 'bu-btn s', disabled: u.state === 'installing', onclick: (e) => update('install', e.currentTarget) }, `Update to ${u.latest}`)
      : h('button', { class: 'bu-btn2 s', disabled: u.state === 'checking', onclick: (e) => update('check', e.currentTarget) }, 'Check now')));

  const sel = document.querySelector('#filters [name=watchlist]');
  if (sel.options.length !== S.watchlists.length + 1) clear(sel, h('option', { value: '' }, 'All watchlists'), S.watchlists.map(w => h('option', { value: w.id }, w.name)));
}
async function update(what, btn) {
  btn.disabled = true;
  if (what === 'install') toast('Updating. The dashboard comes back by itself in about a minute.');
  try { const r = await api(`/api/update/${what}`, {}); toast(r.msg || r.update.msg); } catch (e) { toast(e.message); }
  btn.disabled = false; await refreshSummary();
  if (what === 'install') for (let i = 0; i < 20; i++) setTimeout(() => api('/api/summary').then(s => { S = s; paintSummary(); }, () => {}), 2000 * i); // until the new version answers
}
async function runNow(id, btn) {
  btn.disabled = true;
  try { toast((await api(`/api/watchlists/${encodeURIComponent(id)}/run`, {})).msg); } catch (e) { toast(e.message); btn.disabled = false; }
  setTimeout(() => { btn.disabled = false; refresh(); }, 800);
}

// ---------- add, pause and remove a watchlist ----------
const VIDEO = { access: 'The video, in viewing quality', master: 'The original file (can be very big)', both: 'Both', none: 'Only the record and a link' };
const ONE = { access: 'The video', none: 'Only the record and a link' };
// what to type for each place, and what can be kept from it (none: there is no choice)
const PLACES = {
  'internet-archive': { name: 'Internet Archive', ask: 'Search for', eg: 'dallas home movies', help: 'Old films, TV, newsreels and home movies.', copy: VIDEO },
  youtube: { name: 'YouTube channel', ask: 'Channel link or @name', eg: '@smujonesfilm', help: 'New uploads of one channel. Keeps a record and a link, not the video.' },
  loc: { name: 'Library of Congress', ask: 'Search for', eg: 'galveston', help: 'Films and videos from loc.gov.', copy: VIDEO },
  'commons-category': { name: 'Wikimedia Commons: a category', ask: 'Category', eg: 'Videos of Galveston, Texas', help: 'Already sorted by people, so usually the better choice. Use the exact name from Commons.', copy: ONE },
  'commons-search': { name: 'Wikimedia Commons: a search', ask: 'Search for', eg: 'galveston storm', help: 'Every video on Commons that mentions these words.', copy: ONE },
  feed: { name: 'RSS or Atom feed', ask: 'Feed address', eg: 'https://museum.example/films.rss', help: 'New videos from a museum or society. A video is kept only if the feed says its licence is open.', copy: ONE },
};
const F = $('#addform').elements;
let found = false, asked = 0; // found: the form as it stands was tried. asked: only the newest answer counts
const options = (el, list) => clear(el, Object.entries(list).map(([v, name]) => h('option', { value: v }, name)));
function untried() { found = false; asked++; $('#add-err').textContent = ''; clear($('#add-found')); $('#add-go').disabled = false; $('#add-go').textContent = 'Show me what it finds'; }
function place() {
  const p = PLACES[F.where.value];
  $('#where-help').textContent = p.help; $('#look-label').textContent = p.ask; F.look.placeholder = p.eg;
  $('#copy-label').hidden = !p.copy; options(F.copy, p.copy || ONE); untried();
}
options(F.where, Object.fromEntries(Object.entries(PLACES).map(([id, p]) => [id, p.name])));
F.where.addEventListener('change', place);
$('#addform').addEventListener('input', untried);
$('#add').addEventListener('click', () => { $('#addform').reset(); $('#addform details').open = false; place(); $('#contact-label').hidden = S?.contact === 'set'; $('#addpop').showModal(); F.look.focus(); });
$('#add-cancel').addEventListener('click', () => $('#addpop').close());
$('#addpop').addEventListener('close', () => { asked++; });
$('#addform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const go = $('#add-go'), mine = ++asked, body = Object.fromEntries(new FormData(e.currentTarget));
  go.disabled = true; $('#add-err').textContent = ''; if (!found) { go.textContent = 'Looking…'; clear($('#add-found'), h('small', {}, 'This can take up to a minute. Nothing is saved yet.')); }
  try {
    if (found) { const r = await api('/api/watchlists', body); $('#addpop').close(); toast(r.msg); return refreshSummary(); }
    const r = await api('/api/watchlists/preview', body); if (mine !== asked) return;
    found = true; go.textContent = 'Start watching';
    clear($('#add-found'), h('div', { class: `bu-row ${r.matched ? 'bu-ok' : 'bu-warn'}` },
      r.matched ? `${r.matched} of the ${r.seen} it looked at match.` : r.seen ? `None of the ${r.seen} it looked at match. You can change the words, or start anyway and wait for new ones.` : 'It found nothing there. Check the spelling, or start anyway and wait for new ones.'),
      h('ul', { class: 'found' }, r.items.map(i => h('li', {}, /^https:/.test(i.url || '') ? h('a', { href: i.url }, i.title) : i.title, h('small', {}, `${i.date ? `${i.date} · ` : ''}${i.why}`))),
        r.skipped.length ? h('li', { class: 'muted' }, 'Left out, for example:') : null, r.skipped.map(i => h('li', { class: 'muted' }, i.title, h('small', {}, i.why)))),
      h('small', {}, 'It looks again every 6 hours and keeps up to 5 new ones each time. Rights are checked before anything is downloaded.'));
    $('#add-found').scrollIntoView({ block: 'nearest' });
  } catch (x) { if (mine === asked) { $('#add-err').textContent = x.message; if (!found) { go.textContent = 'Show me what it finds'; clear($('#add-found')); } if (/"(From|To)"|From" is/.test(x.message)) $('#addform details').open = true; } }
  if (mine === asked) go.disabled = false;
});
async function change(id, what, body = {}) { try { toast((await api(`/api/watchlists/${encodeURIComponent(id)}/${what}`, body)).msg); } catch (e) { toast(e.message); } refreshSummary(); }
let removing = null;
function askRemove(w) { removing = w.id; $('#removeh').textContent = `Stop watching “${w.name}”?`; $('#removepop').returnValue = ''; $('#removepop').showModal(); }
$('#removepop').addEventListener('close', () => { if ($('#removepop').returnValue === 'yes') change(removing, 'remove'); });

// ---------- review ----------
function reviewCard(it) {
  const note = h('textarea', { class: 'bu-field', placeholder: 'Note (optional): licence found, permission on file, why withdrawn…', maxlength: 500, 'aria-label': 'Note' });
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
  const card = h('article', { class: 'bu-card card' },
    h('img', { class: 'thumb', src: thumb(it), alt: '', loading: 'lazy', onerror: (e) => e.currentTarget.classList.add('broken') }),
    h('div', {},
      h('h3', { class: 'bu-title' }, it.title || it.source_id),
      h('div', { class: 'meta' }, badge(it.status), h('span', {}, it.watchlist), it.date ? h('span', {}, `dated ${it.date}`) : null, sourceLink(it.url), h('button', { class: 'bu-btn2 s', onclick: () => openItem(it.id) }, 'Details')),
      h('div', {}, h('span', { class: 'muted' }, 'Why kept: '), it.why),
      h('div', { class: 'bu-row bu-warn rights' }, badge(it.rights_status), ' ', it.rights_status === 'not-stated' ? 'The source gives no licence or rights statement.' : 'Read the statement in Details before clearing.'),
      note, err,
      h('div', { class: 'actions' },
        h('button', { class: 'bu-btn', onclick: (e) => decide('cleared', e.currentTarget.closest('.card')) }, 'Rights are fine: keep'),
        h('button', { class: 'bu-btn2 danger', onclick: (e) => decide('withdrawn', e.currentTarget.closest('.card')) }, 'Withdraw'))));
  return card;
}
async function loadReview() {
  const r = await api('/api/items?review=pending&limit=50');
  clear($('#review-list'), r.rows.length ? r.rows.map(reviewCard) : h('div', { class: 'bu-row empty' }, 'Nothing waiting for a rights review.'));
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
    h('button', { class: 'bu-btn2 s', disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - 50); loadItems(); } }, 'Previous'),
    h('button', { class: 'bu-btn2 s', disabled: offset + r.rows.length >= r.total, onclick: () => { offset += 50; loadItems(); } }, 'Next'));
}
let filterTimer = null;
$('#filters').addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(() => { offset = 0; loadItems(); }, 250); });
$('#filters').addEventListener('submit', (e) => e.preventDefault());

// ---------- failed ----------
async function loadFailed() {
  const r = await api('/api/items?status=failed&limit=100');
  clear($('#failed-list'), r.rows.length ? r.rows.map(it => h('article', { class: 'bu-card card' },
    h('img', { class: 'thumb', src: thumb(it), alt: '', loading: 'lazy', onerror: (e) => e.currentTarget.classList.add('broken') }),
    h('div', {}, h('h3', { class: 'bu-title' }, it.title || it.source_id),
      h('div', { class: 'meta' }, h('span', {}, it.watchlist), h('span', {}, `${it.tries} tries`), sourceLink(it.url)),
      h('div', { class: 'err' }, it.error || ''),
      h('div', { class: 'actions' }, h('button', { class: 'bu-btn', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { toast((await api(`/api/items/${encodeURIComponent(it.id)}/retry`, { by: reviewer() || 'dashboard' })).msg); loadFailed(); refreshSummary(); } catch (x) { toast(x.message); }
      } }, 'Retry'), h('button', { class: 'bu-btn2 s', onclick: () => openItem(it.id) }, 'Details'))))) : h('div', { class: 'bu-row empty' }, 'No failed downloads.'));
}

// ---------- item detail ----------
async function openItem(id) {
  const it = await api(`/api/items/${encodeURIComponent(id)}`);
  const d = $('#detail');
  clear(d,
    h('button', { class: 'bu-btn2 s close', onclick: closeItem, 'aria-label': 'Close' }, 'Close'),
    h('h2', { class: 'bu-title' }, it.title || it.source_id),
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
    it.description ? h('div', { class: 'bu-row desc' }, it.description) : null,
    h('h2', { class: 'bu-title' }, 'Files'),
    it.files.length ? h('div', { class: 'bu-card tablewrap', 'data-bu-still': true }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Size'), h('th', {}, 'Checks'))),
      h('tbody', {}, it.files.map(f => h('tr', {},
        h('td', {}, h('div', {}, f.name), h('small', {}, f.kind), h('div', {}, h('code', { title: 'SHA-256' }, f.sha256 || ''))),
        h('td', { class: 'num' }, gb(f.size)),
        h('td', {}, f.source_md5 ? h('div', {}, f.source_md5 === f.md5 ? '✓ matches the source\'s MD5' : '✗ MD5 differs') : h('div', { class: 'muted' }, 'no source checksum'),
          h('div', {}, f.verify_ok ? `✓ verified ${ago(f.verified_at)}` : '✗ changed or missing at last check'))))))) : h('p', { class: 'muted' }, it.status === 'catalogued' ? 'Record only: no files kept.' : 'No files kept yet.'),
    h('h2', { class: 'bu-title' }, 'History'),
    h('ol', { class: 'history' }, it.history.map(e => h('li', {}, h('time', {}, new Date(e.t).toLocaleString()), h('b', {}, e.action), e.detail ? ` · ${e.detail}` : ''))));
  d.hidden = false; d.querySelector('.close').focus();
}
function closeItem() { $('#detail').hidden = true; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeItem(); });

// ---------- refresh ----------
async function refreshSummary() { try { S = await api('/api/summary'); paintSummary(); } catch (e) { toast(`Can't reach burrow-server: ${e.message}`); } }
async function refresh() {
  await refreshSummary();
  try { if (tab === 'review') await loadReview(); else if (tab === 'items') await loadItems(); else if (tab === 'failed') await loadFailed(); } catch (e) { toast(e.message); }
}
// ---------- settings: the look ----------
// A choice for this browser only, nothing on the server changes. Before 0.8.0 there was only Glass or not, under burrow.look.
const COLOURS = { '#3ef0ff': 'Cyan', '#ff4fd8': 'Pink', '#ffb347': 'Amber', '#7dff6a': 'Lime', '#000000': 'Black' };
const look = { skin: (localStorage.getItem('burrow.look') || 'glass') === 'glass' ? 'glass' : 'paper', wave: true, ripple: true, magnetic: true, colour: '#3ef0ff' };
try { Object.assign(look, JSON.parse(localStorage.getItem('burrow.ui'))); } catch { /* not readable: the usual look */ }
if (!Object.hasOwn(BurrowUI.SKINS, look.skin)) look.skin = 'glass';
if (!Object.hasOwn(COLOURS, look.colour)) look.colour = '#3ef0ff';
clear($('#skin'), Object.entries(BurrowUI.SKINS).map(([id, name]) => h('option', { value: id }, name)));
clear($('#colours'), Object.entries(COLOURS).map(([c, name]) => {
  const b = h('button', { 'data-c': c, title: name, 'aria-label': name, onclick: () => setLook({ colour: c }) });
  b.style.background = c; return b;
}));
function paintLook() {
  $('#skin').value = BurrowUI.setSkin(look.skin); $('#wave').checked = look.wave; $('#ripple').checked = look.ripple; $('#ripple').disabled = !look.wave; $('#magnetic').checked = look.magnetic;
  document.documentElement.classList.toggle('ink', look.colour === '#000000');
  for (const b of $('#colours').children) b.setAttribute('aria-pressed', String(b.dataset.c === look.colour));
  BurrowUI.start({ wave: look.wave, ripple: look.ripple, magnetic: look.magnetic, colour: look.colour });
}
function setLook(change) { Object.assign(look, change); localStorage.setItem('burrow.ui', JSON.stringify(look)); paintLook(); }
paintLook();
$('#look').addEventListener('click', () => $('#lookpop').showModal());
$('#skin').addEventListener('change', (e) => setLook({ skin: e.target.value }));
for (const k of ['wave', 'ripple', 'magnetic']) $(`#${k}`).addEventListener('change', (e) => setLook({ [k]: e.target.checked }));

const savedName = localStorage.getItem('burrow.reviewer'); if (savedName) $('#reviewer').value = savedName;
$('#reviewer').addEventListener('change', () => localStorage.setItem('burrow.reviewer', reviewer()));
setInterval(refreshSummary, 15000);
show(['overview', 'review', 'items', 'failed'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');

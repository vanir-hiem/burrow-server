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
const sourceLink = (url) => (/^https:\/\//i.test(url || '') ? h('a', { class: 'lnk', href: url }, 'Open at the source') : null);
const mark = (s, words) => h(words ? 'span' : 'i', { class: 'bu-state', 'data-s': s }, words); // ok, warn, bad, off or run
const clear = (el, ...kids) => { el.replaceChildren(...kids.flat().filter(k => k != null && k !== false)); return el; };
// The overview is drawn again every 15 seconds. Leaving what hasn't changed in place keeps the focus.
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

const toast = (msg) => BurrowUI.message(msg);

// ---------- formatting ----------
const gb = (b) => (b == null ? '?' : b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b && b < 5e5 ? 'under 1 MB' : `${Math.round(b / 1e6)} MB`);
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
const STATUS = { stored: 'ok', restricted: 'warn', failed: 'bad' }; // the others are plain facts: a ring
const status = (v) => mark(STATUS[v] || 'off', LABEL[v] || v);
const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const thumb = (it) => (/^https:\/\//.test(it.thumbnail || '') ? it.thumbnail : it.source === 'internet-archive' ? `https://archive.org/services/img/${encodeURIComponent(it.source_id)}`
  : it.source === 'youtube' ? `https://i.ytimg.com/vi/${encodeURIComponent(it.source_id)}/hqdefault.jpg` : null);
const reviewer = () => $('#reviewer').value.trim();

// ---------- tabs ----------
let tab = 'overview';
function show(name) {
  tab = name; closeItem();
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
  $('#problems').hidden = !S.problems.length;
  redraw($('#problems'), S.problems.map(p => h('p', {}, mark(p.key === 'disk' ? 'warn' : 'bad'), h('span', {}, h('b', {}, p.title), ' ', p.message), h('span', { class: 'bu-quiet' }, `since ${ago(p.since)}`))));

  const go = (name, words) => { const a = h('a', { onclick: (e) => { e.preventDefault(); show(name); } }, words); a.href = `#${name}`; return a; };
  redraw($('#say'), h('span', {}, SAY.kept(S.size.files, gb(S.size.bytes)), ' '), h('span', {}, go('review', SAY.review(S.review)), ' and ', go('failed', SAY.failed(S.failed)), '.'));
  const low = S.freeBytes != null && S.freeBytes < S.minFreeGB * 1e9;
  const fixity = SAY.fixity(S.fixity, S.fixityEveryDays, S.fixity && ago(Date.parse(S.fixity.at)));
  redraw($('#disk'), h('span', {}, S.freeBytes == null ? '' : `${gb(S.freeBytes)} free on the archive disk${low ? `: downloads are paused under ${S.minFreeGB} GB` : ''}. `), SAY.damaged(S.fixity) ? mark('bad', fixity) : h('span', {}, fixity));
  $('#review-say').textContent = SAY.reviewPage(S.review); $('#failed-say').textContent = SAY.failedPage(S.failed); $('#items-say').textContent = SAY.items(S.items.total, S.items.stored);

  redraw($('#watchlists'), S.watchlists.length ? S.watchlists.map(w => {
    const c = w.counts, last = w.lastRun, on = S.running === w.id;
    const facts = {
      'Looks in': w.where,
      'Looks for': [w.keywords.join(', ') || 'everything', ...w.exclude.map(k => `not ${k}`), ...(w.after || w.before ? [`${w.after || '…'} to ${w.before || '…'}`] : [])].join(', '),
      'So far': ['stored', 'catalogued', 'queued', 'restricted', 'skipped', 'failed'].filter(k => c[k]).map(k => `${c[k]} ${LABEL[k].toLowerCase()}`).join(', ') || 'nothing yet',
      'Last run': last ? `${ago(last.finished)}: ${last.new} new, ${last.stored} stored${last.error ? ' (failed)' : ''}` : 'Not run yet',
      Runs: `Every ${w.everyHours} h, keeps: ${KEEPS[w.keeps] || w.keeps}${w.enabled ? `, next ${until(w.nextDue)}` : ''}`,
    };
    return h('div', { 'data-id': w.id, class: `bu-row${w.enabled ? '' : ' off'}` }, mark(on ? 'run' : !w.enabled ? 'off' : last?.error ? 'bad' : 'ok'),
      h('div', {}, h('b', {}, w.name, w.enabled ? '' : ', paused'), h('dl', { class: 'facts' }, Object.entries(facts).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))),
      h('div', { class: 'bu-acts' },
        h('button', { class: 'bu-btn2', disabled: on, onclick: (e) => runNow(w.id, e.currentTarget) }, on ? 'Running…' : 'Run now'),
        h('button', { class: 'bu-btn3', 'aria-label': `${w.enabled ? 'Pause' : 'Resume'} ${w.name}`, onclick: () => change(w.id, 'pause', { paused: w.enabled }) }, w.enabled ? 'Pause' : 'Resume'),
        h('button', { class: 'bu-btn3', 'aria-label': `Remove ${w.name}`, onclick: () => askRemove(w) }, 'Remove')));
  }) : h('p', { class: 'bu-quiet none' }, 'Nothing is being watched yet. Press “Add a watchlist” to say what to look for.'));

  $('#runs-box').hidden = !S.runs.length; $('#no-runs').hidden = !!S.runs.length;
  redraw($('#runs'), S.runs.map(r => h('tr', {},
    h('td', {}, r.watchlist), h('td', { class: 'bu-quiet' }, r.finished ? ago(r.finished) : 'running or stopped'),
    ...['seen', 'new', 'matched', 'stored', 'failed'].map(k => h('td', { 'data-num': true }, r[k])), h('td', { class: 'bu-quiet' }, r.error || ''))));

  const u = S.update; paintSummary.version = paintSummary.version || u?.version;
  if (u && u.version !== paintSummary.version) location.reload(); // it updated and started again: this page is the old one
  if (u) redraw($('#updates'), h('div', { class: 'bu-row' }, h('div', {}, h('b', {}, `Version ${u.version}`), h('small', { role: 'status' }, u.msg || 'Looks for a new version once a day.')),
    h('div', { class: 'bu-acts' }, u.latest ? h('a', { class: 'lnk', href: u.page }, 'What’s new') : null,
      u.latest && u.can ? h('button', { class: 'bu-btn2', disabled: u.state === 'installing', onclick: (e) => update('install', e.currentTarget) }, `Update to ${u.latest}`)
        : h('button', { class: 'bu-btn2', disabled: u.state === 'checking', onclick: (e) => update('check', e.currentTarget) }, 'Check now'))));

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
const NOTHING = 'What it finds is listed here. Nothing is saved yet.';
const note = (words) => clear($('#add-found'), h('p', { class: 'bu-quiet' }, words));
const wrong = (msg) => clear($('#add-err'), msg && mark('bad', msg));
function untried() { found = false; asked++; wrong(''); note(NOTHING); $('#add-go').disabled = false; $('#add-go').textContent = 'Show me what it finds'; }
function place() {
  const p = PLACES[F.where.value];
  $('#where-help').textContent = p.help; $('#look-label').textContent = p.ask; F.look.placeholder = p.eg;
  $('#copy-label').hidden = !p.copy; options(F.copy, p.copy || ONE); untried();
}
options(F.where, Object.fromEntries(Object.entries(PLACES).map(([id, p]) => [id, p.name])));
F.where.addEventListener('change', place);
$('#addform').addEventListener('input', untried);
$('#more').addEventListener('click', () => BurrowUI.fold($('#more')));
// the browser can only point at a wrong address once its fold is open
F.contact.addEventListener('invalid', (e) => { if ($('#more').getAttribute('aria-expanded') === 'true') return; e.preventDefault(); BurrowUI.fold($('#more'), true); setTimeout(() => F.contact.reportValidity(), 400); });
$('#add').addEventListener('click', () => { $('#addform').reset(); BurrowUI.fold($('#more'), false); place(); $('#contact-label').hidden = S?.contact === 'set'; $('#addpop').showModal(); F.look.focus(); });
$('#add-cancel').addEventListener('click', () => $('#addpop').close());
$('#addpop').addEventListener('close', () => { asked++; });
$('#addform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const go = $('#add-go'), mine = ++asked, body = Object.fromEntries(new FormData(e.currentTarget));
  go.disabled = true; wrong(''); if (!found) { go.textContent = 'Looking…'; note('This can take up to a minute. Nothing is saved yet.'); }
  try {
    if (found) { const r = await api('/api/watchlists', body); $('#addpop').close(); toast(r.msg); await refreshSummary(); return BurrowUI.enter(entry(r.id)); }
    const r = await api('/api/watchlists/preview', body); if (mine !== asked) return;
    found = true; go.textContent = 'Start watching';
    const list = (items) => items.length ? h('div', { class: 'bu-rows' }, items.map(i => h('div', { class: 'bu-row' }, h('div', {},
      /^https:/.test(i.url || '') ? h('a', { class: 'lnk', href: i.url }, i.title) : i.title, h('small', {}, `${i.date ? `${i.date}, ` : ''}${i.why}`))))) : null;
    clear($('#add-found'), h('p', {}, h('b', {},
      r.matched ? `${r.matched} of the ${r.seen} it looked at match.` : r.seen ? `None of the ${r.seen} it looked at match. You can change the words, or start anyway and wait for new ones.` : 'It found nothing there. Check the spelling, or start anyway and wait for new ones.')),
      list(r.items), r.skipped.length ? h('p', { class: 'bu-quiet' }, 'Left out, for example:') : null, list(r.skipped),
      h('p', { class: 'bu-quiet' }, 'It looks again every 6 hours and keeps up to 5 new ones each time. Rights are checked before anything is downloaded.'));
    $('#add-found').scrollIntoView({ block: 'nearest' });
  } catch (x) { if (mine === asked) { wrong(x.message); if (!found) { go.textContent = 'Show me what it finds'; note(NOTHING); } if (/"(From|To)"|From" is/.test(x.message)) BurrowUI.fold($('#more'), true); } }
  if (mine === asked) { go.disabled = false; if (document.activeElement === document.body) go.focus(); } // it lost the focus while it was off
});
const entry = (id) => $(`#watchlists [data-id="${CSS.escape(id)}"]`);
async function change(id, what, body = {}) {
  try { toast((await api(`/api/watchlists/${encodeURIComponent(id)}/${what}`, body)).msg); if (what === 'remove') await BurrowUI.leave(entry(id)); } catch (e) { toast(e.message); }
  refreshSummary();
}
let removing = null;
function askRemove(w) { removing = w.id; $('#removeh').textContent = `Stop watching “${w.name}”?`; $('#removepop').returnValue = ''; $('#removepop').showModal(); }
$('#removepop').addEventListener('close', () => { if ($('#removepop').returnValue === 'yes') change(removing, 'remove'); });

// ---------- the lists of review and failed: rows that go when they are dealt with ----------
// a row opens its item, but not when it is one of its own buttons, links or fields that was pressed
function opens(row, id) {
  row.tabIndex = 0; row.dataset.id = id;
  row.addEventListener('click', (e) => { if (!e.target.closest('a,button,input,textarea')) openItem(id); });
  row.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === row) openItem(id); });
  return row;
}
const picture = (it) => h('picture', { class: 'thumb' }, h('img', { src: thumb(it), alt: '', loading: 'lazy', onerror: (e) => e.currentTarget.classList.add('broken') }));
const fill = (list) => list.querySelectorAll('.first').forEach((b, i) => { b.className = `${i ? 'bu-btn2' : 'bu-btn'} first`; }); // one filled button on a page: the top row's
async function done(row, msg) {
  if (openId() === row.dataset.id) closeItem();
  toast(msg);
  if (!row.isConnected) return refresh(); // the list was drawn again while the answer was on its way
  refreshSummary();
  const list = row.parentElement; await BurrowUI.leave(row); fill(list);
  if (!list.children.length) refresh(); // there may be more than one page of them
}

// ---------- review ----------
function reviewRow(it) {
  const note = h('textarea', { class: 'bu-field', rows: 1, placeholder: 'Note (optional): licence found, permission on file, why withdrawn…', maxlength: 500, 'aria-label': `Note for ${it.title || it.source_id}` });
  const err = h('div', { role: 'alert' });
  let busy = false; // not disabled: a button that is off loses the focus, and it has to go on to the next row
  const decide = async (decision) => {
    if (busy) return;
    if (!reviewer()) { clear(err, mark('bad', 'Put your name or initials in "Reviewing as" first.')); $('#reviewer').focus(); return; }
    busy = true;
    try {
      await api(`/api/items/${encodeURIComponent(it.id)}/review`, { decision, by: reviewer(), note: note.value });
      done(row, decision === 'cleared' ? 'Cleared. Recorded with your name.' : 'Withdrawn. It won\'t be downloaded; nothing was deleted.');
    } catch (e) { clear(err, mark('bad', e.message)); busy = false; }
  };
  const row = opens(h('div', { class: 'bu-row' }, picture(it),
    h('div', {}, h('b', {}, it.title || it.source_id), h('small', {}, `${LABEL[it.status]}, ${it.watchlist}${it.date ? `, dated ${it.date}` : ''}`),
      h('p', {}, `Why kept: ${it.why}`),
      h('p', {}, mark('warn', `${LABEL[it.rights_status]}. ${it.rights_status === 'not-stated' ? 'The source gives no licence or rights statement.' : 'Read the statement in Details before clearing.'}`)),
      h('p', {}, sourceLink(it.url)), err),
    h('div', { class: 'bu-acts' },
      h('button', { class: 'bu-btn3', onclick: () => openItem(it.id) }, 'Details'),
      h('button', { class: 'bu-btn2', onclick: () => decide('withdrawn') }, 'Withdraw'),
      h('button', { class: 'first', onclick: () => decide('cleared') }, 'Rights are fine: keep')),
    note), it.id);
  return row;
}
async function loadReview() {
  const r = await api('/api/items?review=pending&limit=50');
  clear($('#review-list'), r.rows.map(reviewRow)); fill($('#review-list'));
}

// ---------- items ----------
let offset = 0;
async function loadItems() {
  const f = new FormData($('#filters')); const p = new URLSearchParams();
  for (const [k, v] of f) if (v) p.set(k, v);
  p.set('limit', 50); p.set('offset', offset);
  const r = await api(`/api/items?${p}`);
  clear($('#items'), r.rows.length ? r.rows.map(it => opens(h('tr', {},
    h('td', {}, h('b', {}, it.title || it.source_id)), h('td', {}, it.watchlist), h('td', {}, status(it.status), it.review ? h('small', {}, LABEL[it.review]) : null),
    h('td', {}, LABEL[it.rights_status] || it.rights_status), h('td', { class: 'bu-quiet' }, it.why), h('td', { class: 'bu-quiet' }, ago(it.updated_at))), it.id)) : h('tr', {}, h('td', { colspan: 6, class: 'bu-quiet none' }, 'No items match.')));
  const open = openId(), row = open && $(`#items [data-id="${CSS.escape(open)}"]`); // an open item stays open while its row is still listed
  if (row) BurrowUI.detail($('main'), $('#detail').firstElementChild, row); else if (open) closeItem();
  clear($('#pager'), h('span', { class: 'bu-quiet' }, `${r.total ? offset + 1 : 0}–${offset + r.rows.length} of ${r.total}`),
    h('button', { class: 'bu-btn2', disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - 50); loadItems(); } }, 'Previous'),
    h('button', { class: 'bu-btn2', disabled: offset + r.rows.length >= r.total, onclick: () => { offset += 50; loadItems(); } }, 'Next'));
}
let filterTimer = null;
$('#filters').addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(() => { offset = 0; loadItems(); }, 250); });
$('#filters').addEventListener('submit', (e) => e.preventDefault());

// ---------- failed ----------
function failedRow(it) {
  const row = opens(h('div', { class: 'bu-row' }, picture(it),
    h('div', {}, h('b', {}, it.title || it.source_id), h('small', {}, `${it.watchlist}, ${it.tries} ${it.tries === 1 ? 'try' : 'tries'}`),
      it.error ? h('p', {}, mark('bad', it.error)) : null, h('p', {}, sourceLink(it.url))),
    h('div', { class: 'bu-acts' },
      h('button', { class: 'bu-btn3', onclick: () => openItem(it.id) }, 'Details'),
      h('button', { class: 'first', onclick: async () => {
        if (row.busy) return; row.busy = true;
        try { done(row, (await api(`/api/items/${encodeURIComponent(it.id)}/retry`, { by: reviewer() || 'dashboard' })).msg); } catch (x) { toast(x.message); row.busy = false; }
      } }, 'Retry'))), it.id);
  return row;
}
async function loadFailed() {
  const r = await api('/api/items?status=failed&limit=100');
  clear($('#failed-list'), r.rows.map(failedRow)); fill($('#failed-list'));
}

// ---------- item detail ----------
const openId = () => $('#detail[data-open]')?.firstElementChild.dataset.id;
let wanted = null; // only the item asked for last is shown
async function openItem(id) {
  if (openId() === id) return closeItem();
  wanted = id; let it;
  try { it = await api(`/api/items/${encodeURIComponent(id)}`); } catch (e) { return toast(e.message); }
  if (wanted !== id) return;
  const close = h('button', { class: 'bu-btn3', onclick: closeItem }, 'Close');
  const about = h('div', { class: 'about', 'data-id': id }, close,
    h('h2', { class: 'bu-title' }, it.title || it.source_id),
    h('div', { class: 'states' }, status(it.status), h('small', { class: 'bu-quiet' }, LABEL[it.rights_status]), it.review ? h('small', { class: 'bu-quiet' }, LABEL[it.review]) : null),
    sourceLink(it.url),
    h('dl', {},
      h('dt', {}, 'Source'), h('dd', {}, `${it.source}, ${it.source_id}`),
      h('dt', {}, 'Watchlist'), h('dd', {}, it.watchlist),
      h('dt', {}, 'Why'), h('dd', {}, it.why || ''),
      h('dt', {}, 'Keywords'), h('dd', {}, it.matched.length ? it.matched.join(', ') : '(none needed)'),
      h('dt', {}, 'Creator'), h('dd', {}, it.creator || 'unknown'),
      h('dt', {}, 'Dated'), h('dd', {}, it.date || 'unknown'),
      h('dt', {}, 'Published'), h('dd', {}, it.published?.replace(/T[\d:.]+Z$/, '') || 'unknown'),
      h('dt', {}, 'Rights'), h('dd', {}, it.rights || 'No statement from the source'),
      it.review ? [h('dt', {}, 'Review'), h('dd', {}, `${LABEL[it.review]} by ${it.review_by}, ${when(it.review_at)}${it.review_note ? `: ${it.review_note}` : ''}`)] : null,
      it.error ? [h('dt', {}, 'Last error'), h('dd', {}, it.error)] : null),
    it.description ? h('p', { class: 'desc' }, it.description) : null,
    h('h3', {}, 'Files'),
    it.files.length ? h('div', { class: 'bu-rows' }, it.files.map(f => h('div', { class: 'bu-row' }, h('div', {},
      h('b', {}, f.name), h('small', {}, `${f.kind}, ${gb(f.size)}, SHA-256 ${f.sha256 || 'unknown'}`),
      f.source_md5 ? f.source_md5 === f.md5 ? mark('ok', 'matches the source\'s MD5') : mark('bad', 'MD5 differs from the source') : mark('off', 'no source checksum'),
      f.verify_ok ? mark('ok', `verified ${ago(f.verified_at)}`) : mark('bad', 'changed or missing at last check')))))
      : h('p', { class: 'bu-quiet' }, ['catalogued', 'restricted'].includes(it.status) ? 'Record only: no files kept.' : 'No files kept yet.'),
    h('h3', {}, 'History'),
    h('dl', { class: 'history' }, it.history.flatMap(e => [h('dt', {}, when(e.t)), h('dd', {}, `${e.action}${e.detail ? `, ${e.detail}` : ''}`)])));
  BurrowUI.detail($('main'), about, $(`main > section:not([hidden]) [data-id="${CSS.escape(id)}"]`));
  close.focus({ preventScroll: true }); // the pane is still gliding open: scrolling to it would shift what is in it
}
function closeItem() { wanted = null; BurrowUI.detail($('main'), null); }

// ---------- refresh ----------
async function refreshSummary() { try { S = await api('/api/summary'); paintSummary(); } catch (e) { toast(`Can't reach burrow-server: ${e.message}`); } }
async function refresh() {
  await refreshSummary();
  try { if (tab === 'review') await loadReview(); else if (tab === 'items') await loadItems(); else if (tab === 'failed') await loadFailed(); } catch (e) { toast(e.message); }
}
// ---------- settings: the look ----------
const COLOURS = { '': 'Follow the look', '#ff4fd8': 'Pink', '#ffb347': 'Amber', '#7dff6a': 'Lime', '#c78bff': 'Violet', '#ff7a90': 'Rose' };
const look = savedLook((k) => localStorage.getItem(k));
clear($('#skin'), Object.entries(BurrowUI.SKINS).map(([id, name]) => h('option', { value: id }, name)));
clear($('#colours'), Object.entries(COLOURS).map(([c, name]) => {
  const b = h('button', { 'data-c': c, title: name, 'aria-label': name, onclick: () => setLook({ colour: c }) });
  b.style.background = c; return b;
}));
clear($('#glassBack'), Object.entries(BurrowUI.BACKS).map(([id, name]) => h('button', { 'data-bu-glass': id, title: name, 'aria-label': name, onclick: () => setLook({ glassBack: id }) })));
function paintLook() {
  BurrowUI.setGlass(look.glassBack, look.glassClear); $('#glass').hidden = look.skin !== 'glass'; $('#glassClear').checked = look.glassClear;
  for (const b of $('#glassBack').children) b.setAttribute('aria-pressed', String(b.dataset.buGlass === look.glassBack));
  $('#skin').value = BurrowUI.setSkin(look.skin); $('#calm').checked = look.calm; $('#magnetic').checked = look.magnetic;
  for (const b of $('#colours').children) b.setAttribute('aria-pressed', String(b.dataset.c === look.colour));
  BurrowUI.start({ calm: look.calm, magnetic: look.magnetic, colour: look.colour });
}
function setLook(change) { Object.assign(look, change); localStorage.setItem('burrow.ui', JSON.stringify(look)); paintLook(); }
paintLook();
$('#look').addEventListener('click', () => $('#lookpop').showModal());
$('#skin').addEventListener('change', (e) => setLook({ skin: e.target.value }));
for (const k of ['calm', 'magnetic', 'glassClear']) $(`#${k}`).addEventListener('change', (e) => setLook({ [k]: e.target.checked }));

const savedName = localStorage.getItem('burrow.reviewer'); if (savedName) $('#reviewer').value = savedName;
$('#reviewer').addEventListener('change', () => localStorage.setItem('burrow.reviewer', reviewer()));
setInterval(refreshSummary, 15000);
show(['overview', 'review', 'items', 'failed'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');

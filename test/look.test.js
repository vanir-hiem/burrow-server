'use strict';
// The dashboard's look: the shared package's checker over our own files, what a browser had saved, and the sentences.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const check = require('burrow-ui/check.js');
require('burrow-ui/burrow-ui.js'); // puts BurrowUI on globalThis, as in the page
const { savedLook, SAY } = require('../src/dashboard/public/state.js');

const PUBLIC = path.join(__dirname, '../src/dashboard/public');
const saved = (o) => savedLook((k) => o[k] ?? null);

test('look: our own files use only what burrow-ui has, and nothing from the old look', () => {
  const texts = Object.fromEntries(['style.css', 'app.js', 'state.js', 'index.html'].map((f) => [f, fs.readFileSync(path.join(PUBLIC, f), 'utf8')]));
  assert.deepEqual(check.files(texts, fs.readFileSync(require.resolve('burrow-ui/burrow-ui.css'), 'utf8')), []);
});

test('look: settings saved by 0.11.0 come back unchanged', () => {
  const old = { skin: 'sunrise', wave: true, ripple: false, magnetic: true, colour: '#ff4fd8' };
  assert.deepEqual(saved({ 'burrow.ui': JSON.stringify(old) }), { ...old, calm: false, glassBack: 'aurora', glassClear: false });
  assert.equal(saved({ 'burrow.ui': JSON.stringify({ ...old, skin: 'glass', magnetic: false }), 'burrow.look': 'paper' }).skin, 'glass', 'the newer choice wins');
});

test('look: a fresh browser opens in Burrow with the pull off, an old one keeps Paper or Glass', () => {
  assert.deepEqual(saved({}), { skin: 'burrow', magnetic: false, colour: '', calm: false, glassBack: 'aurora', glassClear: false });
  assert.equal(saved({ 'burrow.look': 'paper' }).skin, 'paper');
  assert.equal(saved({ 'burrow.look': '' }).skin, 'paper', 'Glass switched off in 0.7.0');
  assert.equal(saved({ 'burrow.look': 'glass' }).skin, 'glass');
  assert.equal(saved({ 'burrow.look': 'glass' }).magnetic, true, 'it leaned until now');
});

test('look: what cannot be read, or is not there any more, does not break the page', () => {
  assert.equal(saved({ 'burrow.ui': '{nonsense' }).skin, 'burrow');
  assert.equal(saved({ 'burrow.ui': 'null' }).skin, 'burrow');
  assert.equal(saved({ 'burrow.ui': '{"skin":"toString"}' }).skin, 'burrow');
  assert.equal(saved({ 'burrow.ui': '{"glassBack":"toString"}' }).glassBack, 'aurora'); assert.equal(saved({ 'burrow.ui': '{"glassBack":"tide"}' }).glassBack, 'tide');
  for (const colour of ['#3ef0ff', '#000000', 'red', 7]) assert.equal(saved({ 'burrow.ui': JSON.stringify({ colour }) }).colour, '', `${colour}: the look's own`);
});

test('sentences: none, one and many are proper English', () => {
  assert.deepEqual([SAY.kept(0, '0 MB'), SAY.kept(1, '443 MB'), SAY.kept(10, '443 MB')], ['No files are kept yet, 0 MB in all.', 'One file is kept and checksummed, 443 MB in all.', '10 files are kept and checksummed, 443 MB in all.']);
  assert.deepEqual([0, 1, 3].map(SAY.review), ['No items need a rights review', 'One item needs a rights review', '3 items need a rights review']);
  assert.deepEqual([0, 1, 2].map(SAY.failed), ['no downloads failed', 'one download failed', '2 downloads failed']);
  assert.deepEqual([0, 1, 3].map(SAY.reviewPage), ['Nothing waiting for a rights review.', 'One item needs a rights review.', '3 items need a rights review.']);
  assert.deepEqual([0, 1, 2].map(SAY.failedPage), ['No failed downloads.', 'One download failed.', '2 downloads failed.']);
  assert.deepEqual([[0, 0], [1, 0], [1, 1], [2, 0], [12, 1], [12, 5], [3, 3]].map((a) => SAY.items(...a)), ['No items are on record yet.', 'One item is on record, not stored.', 'One item is on record, and it is stored.',
    '2 items are on record, none of them stored.', '12 items are on record, one of them stored.', '12 items are on record, 5 of them stored.', '3 items are on record, all of them stored.']);
  const fix = (f, every = 30) => SAY.fixity(f, every, '3 h ago');
  assert.equal(fix({ checked: 10, changed: 0, missing: 0 }), 'Fixity: all 10 files unchanged, checked 3 h ago.');
  assert.equal(fix({ checked: 1, changed: 0, missing: 0 }), 'Fixity: the one file is unchanged, checked 3 h ago.');
  assert.equal(fix({ checked: 0, changed: 0, missing: 0 }), 'Fixity: no files to check yet, checked 3 h ago.');
  assert.equal(fix({ checked: 10, changed: 1, missing: 1, report: 'reports/a.txt' }), 'Fixity: 2 files changed or missing (see reports/a.txt), checked 3 h ago.');
  assert.equal(fix({ checked: 10, changed: 0, missing: 1, report: 'reports/a.txt' }), 'Fixity: one file changed or missing (see reports/a.txt), checked 3 h ago.');
  assert.deepEqual([null, { changed: 0, missing: 0 }, { changed: 1, missing: 0 }, { changed: 0, missing: 1 }].map(SAY.damaged), [false, false, true, true], 'what gets a warning mark');
  assert.equal(fix(null), 'Fixity: first full check within 30 days.');
  assert.equal(fix(null, 1), 'Fixity: first full check within one day.');
  assert.equal(fix(null, 0), 'Fixity: checks are off.');
});

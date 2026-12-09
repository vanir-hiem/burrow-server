'use strict';
// Jellyfin (and Kodi, Emby) read a movie.nfo beside a video for its title, description, year and tags. One is
// written into each stored item's folder, so a Movies library pointed at archive/ shows the catalogue's record
// rather than a file name. The NFO is a copy for viewing; catalog.db and item.json stay the record.
const fs = require('fs');
const path = require('path');
const { atomic } = require('burrow-core');

const LABELS = { 'internet-archive': 'Internet Archive', youtube: 'YouTube', loc: 'Library of Congress', commons: 'Wikimedia Commons', feed: 'Feed' };
// XML 1.0 text: escape the five specials and drop characters XML can't hold.
const x = (s) => String(s ?? '').replace(/[^\x09\x0a\x0d\x20-퟿-�]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const el = (name, v) => (v == null || v === '' ? '' : `  <${name}>${x(v)}</${name}>\n`);
// Jellyfin splits a name at / and | (found with a real Jellyfin 10.11: "J. Stuart Blackton and/or Albert E. Smith"
// became two people, "J. Stuart Blackton and" and "or Albert E. Smith"). Keep each credit one name.
const credit = (c) => String(c).replace(/\s+and\/or\s+/gi, ' or ').replace(/\s*[/|]\s*/g, ', ');

function nfo(row) {
  const year = (String(row.date || '').match(/^\d{4}/) || [])[0];
  const full = /^\d{4}-\d{2}-\d{2}$/.test(row.date || '') ? row.date : null;
  const rights = { open: 'Open licence', stated: 'Rights stated by the source', 'not-stated': 'No rights statement', restricted: 'Restricted' }[row.rights_status] || '';
  const review = row.review ? ` Rights review: ${row.review} by ${row.review_by}.` : '';
  const plot = [row.description, `Kept by burrow-server from ${LABELS[row.source] || row.source}: ${row.url}`, `Why: ${row.why || ''}`, `Rights: ${rights}${row.rights ? ` (${row.rights.length > 300 ? `${row.rights.slice(0, 300)}…` : row.rights})` : ''}.${review}`]
    .filter(Boolean).join('\n\n');
  const tags = [...new Set([row.watchlist, ...JSON.parse(row.matched || '[]')])].filter(Boolean);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<movie>\n${el('title', row.title)}${el('plot', plot)}${el('year', year)}${el('premiered', full)}`
    + `${el('studio', LABELS[row.source] || row.source)}${row.creator ? row.creator.split(/;\s*/).slice(0, 5).map(c => el('credits', credit(c))).join('') : ''}`
    + `${tags.map(t => el('tag', t)).join('')}  <uniqueid type="burrow" default="true">${x(row.id)}</uniqueid>\n</movie>\n`;
}

// The folder of a stored item, from its files' paths (relative to archive/).
const folderOf = (root, files) => (files[0] ? path.join(root, path.dirname(files[0].path)) : null);

function writeNfo(root, row, files) {
  const dir = folderOf(root, files);
  if (!dir || !fs.existsSync(dir)) return null;
  const file = path.join(dir, 'movie.nfo');
  atomic.atomicWrite(file, nfo(row));
  // The NFO is rebuilt from the catalogue whenever needed, so no backup copy is kept in the media folder.
  fs.rmSync(`${file}.bak`, { force: true });
  return file;
}

module.exports = { nfo, writeNfo };

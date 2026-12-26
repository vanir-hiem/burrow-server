// What the page works out without being a page: the saved look, and the sentences. The tests run it in Node.
'use strict';
(function (root) {
  // A choice for this browser only, nothing on the server changes. Before 0.8.0 there was only Glass or not, under burrow.look.
  function savedLook(get) {
    const before = get('burrow.look'), old = before !== null;
    const look = { skin: old ? (before === 'glass' ? 'glass' : 'paper') : 'burrow', magnetic: old, colour: '', calm: false, glassBack: 'aurora', glassClear: false };
    try { Object.assign(look, JSON.parse(get('burrow.ui'))); } catch { /* not readable: the usual look */ }
    if (!Object.hasOwn(root.BurrowUI.SKINS, look.skin)) look.skin = 'burrow';
    if (!Object.hasOwn(root.BurrowUI.BACKS, look.glassBack)) look.glassBack = 'aurora'; // what lies behind Glass
    look.colour = root.BurrowUI.readColour(look.colour);
    return look;
  }

  const many = (n, none, one, more) => (n === 0 ? none : n === 1 ? one : `${n} ${more}`);
  const SAY = {
    kept: (n, size) => `${many(n, 'No files are kept yet', 'One file is kept and checksummed', 'files are kept and checksummed')}, ${size} in all.`,
    review: (n) => many(n, 'No items need a rights review', 'One item needs a rights review', 'items need a rights review'),
    failed: (n) => `${many(n, 'no downloads', 'one download', 'downloads')} failed`,
    reviewPage: (n) => (n ? `${SAY.review(n)}.` : 'Nothing waiting for a rights review.'),
    failedPage: (n) => many(n, 'No failed downloads.', 'One download failed.', 'downloads failed.'),
    items: (n, stored) => (!n ? 'No items are on record yet.' : n === 1 ? `One item is on record, ${stored ? 'and it is' : 'not'} stored.`
      : `${n} items are on record, ${{ 0: 'none', 1: 'one', [n]: 'all' }[stored] || stored} of them stored.`),
    damaged: (f) => Boolean(f && f.changed + f.missing), // kept in the archive, so it says so after a restart too, when the problems are empty
    // the last scheduled fixity check: every stored file hashed again, against the checksum taken when it was stored
    fixity(f, everyDays, when) {
      if (!f) return everyDays > 0 ? `Fixity: first full check within ${many(everyDays, '', 'one day', 'days')}.` : 'Fixity: checks are off.';
      const bad = f.changed + f.missing;
      return `Fixity: ${SAY.damaged(f) ? `${many(bad, '', 'one file', 'files')} changed or missing (see ${f.report})` : f.checked > 1 ? `all ${f.checked} files unchanged` : f.checked ? 'the one file is unchanged' : 'no files to check yet'}, checked ${when}.`;
    },
  };
  Object.assign(root, { savedLook, SAY });
  if (typeof module === 'object') module.exports = { savedLook, SAY };
})(globalThis);

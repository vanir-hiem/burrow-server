'use strict';
// The copy made by the Windows installer (installer/installer.nsi): this program sits in <install folder>\app, and
// archive-folder.txt beside it says where the archive is. Everywhere else these are null.
const fs = require('fs');
const path = require('path');

function installed(root = path.join(__dirname, '..')) {
  const home = path.dirname(root);
  try { return { home, archive: fs.readFileSync(path.join(home, 'archive-folder.txt'), 'utf16le').replace(/^\uFEFF/, '').trim() || null }; } catch { return null; }
}
module.exports = { installed };

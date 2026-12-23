'use strict';
// Settings for a new archive. Watchlists are added with `burrow-server add-ia` / `add-youtube` or by editing
// settings.json. Secrets (the ntfy topic) go in the encrypted secrets file, never here.
module.exports = {
  archiveDir: 'archive',           // where files go; relative to the data folder unless absolute
  contact: '',                     // an email or web page, sent in the User-Agent so source sites can reach you
  checkEveryMinutes: 15,           // how often `start` looks for watchlists that are due
  minFreeGB: 20,                   // pause downloads and alert below this much free disk
  maxItemGB: 10,                   // never download a single item bigger than this
  politeDelayMs: 1500,             // pause between calls to a source site
  fixityEveryDays: 30,             // re-check every stored file this often (0 = never); reports go in reports/
  organisation: '',                // your organisation's name, written into BagIt bags (Source-Organization)
  jellyfinNfo: true,               // write movie.nfo beside each stored item, for Jellyfin, Kodi and Emby
  checkForUpdates: true,           // look for a new version of burrow-server once a day (installing is always your choice)
  muted: false,
  quietHours: { enabled: false, start: 23, end: 7, allowOutages: true },
  ntfy: { server: 'https://ntfy.sh', afterMinutes: 30 },
  watchlists: [],
};

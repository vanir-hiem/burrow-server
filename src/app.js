'use strict';
// Opens an archive: its data folder, settings and encrypted secrets (burrow-core), the catalogue, the notifier.
// Data folder: --dir, else BURROW_SERVER_HOME, else the one picked in the Windows installer, else ./archive-data.
const fs = require('fs');
const path = require('path');
const core = require('burrow-core');
const DEFAULTS = require('./defaults');
const { openCatalog } = require('./catalog');
const { userAgent } = require('./runner');
const { installed } = require('./installed');

function dataDir(dir) { return path.resolve(dir || process.env.BURROW_SERVER_HOME || installed()?.archive || 'archive-data'); }

function openArchive(dir, { transports = [], endpoints, fetchImpl, runImpl, retryMs = 2000 } = {}) {
  const d = dataDir(dir);
  fs.mkdirSync(d, { recursive: true });
  // Headless: secrets are AES-256-GCM with a key from BURROW_SECRET_KEY or <data>/secret.key (created, mode 600).
  const config = core.createConfig({ dir: d, defaults: DEFAULTS, cipher: core.keyCipher(core.keyFromEnvOrFile(path.join(d, 'secret.key'))) });
  config.init();
  const store = core.createStore({ dir: d }); store.init();
  const errlog = core.createErrlog({ store, config });
  const web = core.createHttp({ onError: errlog.record }); // the User-Agent is made per request: the contact can change while it runs
  const http = retrying((url, o = {}) => web(url, { ...o, headers: { 'User-Agent': userAgent(config.get()), ...o.headers } }), { baseMs: retryMs });
  const notify = core.createNotifier({
    settings: () => config.get(), store,
    escalateAfterMin: () => config.get().ntfy?.afterMinutes ?? 30,
    transports: [core.ntfyTransport({ topic: () => config.secret('ntfy'), server: () => config.get().ntfy?.server, prefix: 'Archive: ' }), ...transports],
  });
  const catalog = openCatalog(path.join(d, 'catalog.db'));
  return {
    dir: d, config, store, errlog, http, notify, catalog, endpoints,
    fetch: fetchImpl || fetch, run: runImpl || core.run, lock: createLock(),
    close() { store.flush(); notify.stop(); catalog.close(); },
  };
}

// Read requests are tried again when the connection drops, the site is briefly unavailable (502-504) or asks us to
// slow down (429): up to two more
// times, waiting 2 s then 4 s (or the site's Retry-After, at most 30 s). Other HTTP errors (404…) fail at once.
function retrying(http, { tries = 3, baseMs = 2000, sleep = (ms) => new Promise(r => setTimeout(r, ms)) } = {}) {
  return async (url, opts = {}) => {
    for (let i = 1; ; i++) {
      try { return await http(url, opts); } catch (e) {
        const transient = [429, 502, 503, 504].includes(e.status) || (!e.status && e.name !== 'TimeoutError');
        if (!transient || i >= tries) throw e;
        const after = Number(e.headers?.get?.('retry-after'));
        await sleep(Math.min(30000, after > 0 ? after * 1000 : baseMs * 2 ** (i - 1)));
      }
    }
  };
}

// One job at a time per archive, in the order asked. lock.busy names the job running now (or null).
function createLock() {
  let tail = Promise.resolve();
  const lock = (job, label = 'job') => {
    const p = tail.then(() => { lock.busy = label; return job(); }).finally(() => { lock.busy = null; });
    tail = p.catch(() => {});
    return p;
  };
  lock.busy = null;
  return lock;
}

module.exports = { openArchive, dataDir, createLock, retrying };

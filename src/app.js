'use strict';
// Opens an archive: its data folder, settings and encrypted secrets (burrow-core), the catalogue, the notifier.
// Data folder: --dir, else BURROW_SERVER_HOME, else ./archive-data.
const fs = require('fs');
const path = require('path');
const core = require('burrow-core');
const DEFAULTS = require('./defaults');
const { openCatalog } = require('./catalog');
const { userAgent } = require('./runner');

function dataDir(dir) { return path.resolve(dir || process.env.BURROW_SERVER_HOME || 'archive-data'); }

function openArchive(dir, { transports = [], endpoints, fetchImpl, runImpl } = {}) {
  const d = dataDir(dir);
  fs.mkdirSync(d, { recursive: true });
  // Headless: secrets are AES-256-GCM with a key from BURROW_SECRET_KEY or <data>/secret.key (created, mode 600).
  const config = core.createConfig({ dir: d, defaults: DEFAULTS, cipher: core.keyCipher(core.keyFromEnvOrFile(path.join(d, 'secret.key'))) });
  config.init();
  const store = core.createStore({ dir: d }); store.init();
  const errlog = core.createErrlog({ store, config });
  const http = core.createHttp({ onError: errlog.record, userAgent: userAgent(config.get()) });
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

module.exports = { openArchive, dataDir, createLock };

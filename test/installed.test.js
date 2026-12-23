'use strict';
// The copy made by the Windows installer: finding its archive, staying up, and updating with the next installer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const { installed } = require('../src/installed');
const { keep } = require('../src/desktop');
const { createUpdates } = require('../src/update');

function copy(archive = 'D:\\Städte Archiv') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-inst-')), root = path.join(home, 'app');
  fs.mkdirSync(root); fs.writeFileSync(path.join(home, 'archive-folder.txt'), `\uFEFF${archive}`, 'utf16le');
  return { home, root };
}

test('installed: reads the archive folder the installer wrote; any other copy is not an installed one', () => {
  const { home, root } = copy(); assert.deepEqual(installed(root), { home, archive: 'D:\\Städte Archiv' }); assert.equal(installed(), null);
});

test('installed: makes the archive once, runs again after a crash, and stays stopped when stopped on purpose', async () => {
  const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-keep-')), ran = [], codes = [1, 0]; let waits = 0;
  const run = async ([cmd]) => { ran.push(cmd); if (cmd === 'init') { fs.writeFileSync(path.join(archive, 'settings.json'), '{}'); return 0; } return codes.shift(); };
  await keep({ archive, run, isUp: async () => false, pause: async () => { waits++; } });
  assert.deepEqual(ran, ['init', 'start', 'start']); assert.equal(waits, 1);
  await keep({ archive, run, isUp: async () => true }); assert.equal(ran.length, 3, 'never a second one beside a running one');
});

test('installed: update runs the checked installer once, then stops; never while a watchlist runs', async () => {
  const { root, home } = copy(), name = 'Burrow-Server-Setup-9.0.0.exe', body = Buffer.from('installer'), sum = crypto.createHash('sha256').update(body).digest('hex');
  const at = (n) => ({ name: n, size: body.length, browser_download_url: `https://github.com/vanir-hiem/burrow-server/releases/download/v9.0.0/${n}` });
  let good = false, busy = null, quits = 0; const ran = [];
  const up = createUpdates({
    version: '1.0.0', root, busy: () => busy, quit: () => { quits++; }, restart: () => assert.fail('the installer starts it, not this program'),
    fetch: async (u) => (String(u).includes('api.github.com') ? Response.json({ tag_name: 'v9.0.0', assets: [at(name), at(`${name}.sha256`)] }) : new Response(String(u).endsWith('.sha256') ? `${good ? sum : '0'.repeat(64)}  ${name}` : body)),
    spawn: (f, a) => { ran.push([path.basename(f), ...a]); const c = new EventEmitter(); c.unref = () => {}; setImmediate(() => c.emit('spawn')); return c; },
  });
  busy = 'dallas'; assert.match((await up.install()).msg, /dallas/); busy = null;
  assert.match((await up.install()).msg, /checksum/); assert.deepEqual(ran, []); assert.equal(up.view().can, true);
  good = true; assert.ok((await up.install()).ok); await new Promise(r => setTimeout(r, 700));
  assert.deepEqual(ran, [[name, '/S']]); assert.equal(quits, 1);
  assert.ok(fs.existsSync(path.join(home, 'updates', name))); up.tidy(); assert.ok(!fs.existsSync(path.join(home, 'updates')), 'the installer is deleted afterwards');
});

test('start: when the port is taken it says so and exits', async () => {
  const srv = net.createServer().listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-port-')); fs.writeFileSync(path.join(dir, 'settings.json'), '{"checkForUpdates":false}');
  const c = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'burrow-server.js'), '--dir', dir, 'start', '--port', String(srv.address().port)]); let err = ''; c.stderr.on('data', d => { err += d; });
  const code = await new Promise(r => { const t = setTimeout(() => { c.kill(); r('still running'); }, 10e3); c.once('exit', (x) => { clearTimeout(t); r(x); }); });
  srv.close(); assert.equal(code, 1); assert.match(err, /port is in use/);
});

'use strict';
// Starts the installed Windows copy without a window (the shortcuts and the installer run this).
//   open    make sure the server runs, then show the dashboard
//   start   make sure the server runs (at sign-in, and after an update)
//   keep    used by the two above: runs the server, and runs it again a minute after a crash
// The log is server.log in the install folder: the archive's drive may be missing when something goes wrong.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { installed } = require('./installed');

const URL = 'http://127.0.0.1:8420/';
const CLI = path.join(__dirname, '..', 'bin', 'burrow-server.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = async (url = URL) => { try { const j = await (await fetch(`${url}api/health`, { signal: AbortSignal.timeout(2000) })).json(); return !!(j.ok && j.version); } catch { return false; } };

// run(args) → exit code. Stops when the server was stopped on purpose (0), or when another copy is already running.
async function keep({ archive, run, isUp = up, pause = wait }) {
  for (;;) {
    if (await isUp()) return;
    const made = fs.existsSync(path.join(archive, 'settings.json')) || await run(['init']) === 0;
    if (made && await run(['start']) === 0) return;
    await pause(60e3);
  }
}

async function main(cmd) {
  const { home, archive } = installed() || {}; if (!archive) throw new Error('Not an installed copy. Use bin/burrow-server.js.');
  const log = path.join(home, 'server.log');
  if (cmd === 'keep') {
    const run = (args) => new Promise((done) => { const c = spawn(process.execPath, [CLI, '--dir', archive, ...args], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }); c.once('error', () => done(1)); c.once('exit', (code) => done(code ?? 1)); });
    return keep({ archive, run });
  }
  if (!await up()) {
    let size = 0; try { size = fs.statSync(log).size; } catch { /* first start */ }
    const out = fs.openSync(log, size > 5e6 ? 'w' : 'a');
    spawn(process.execPath, [__filename, 'keep'], { cwd: home, detached: true, windowsHide: true, stdio: ['ignore', out, out] }).unref();
    for (let i = 0; i < 60 && !await up(); i++) await wait(500);
  }
  if (cmd === 'open') spawn('explorer.exe', [await up() ? URL : log], { detached: true, stdio: 'ignore' }).unref(); // no answer: show why
}

if (require.main === module) main(process.argv[2]).catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { keep };

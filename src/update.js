'use strict';
// New versions of burrow-server itself. Checking only looks at this project's GitHub releases. Installing runs when a
// person asks: it moves this copy (a git clone) forward to the release's tag, installs the pinned dependencies and
// starts again. If anything fails, the version that was running is put back. The archive's data is never touched.
// A Docker image, or a folder this user can't write to (the systemd service), can't replace itself and says so instead.
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { createUpdater, isWin } = require('burrow-core');

const REPO = 'vanir-hiem/burrow-server';
const HOW = 'This copy can\'t update itself. The README\'s "Updating" section has the command for your setup.';

// Dependencies are public GitHub repos: fetch them over https, and never stop to ask for a password.
const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.https://github.com/.insteadOf', GIT_CONFIG_VALUE_0: 'ssh://git@github.com/' };
const exec = (cmd, args, cwd) => new Promise((resolve) => {
  execFile(cmd, args, { cwd, timeout: 10 * 60e3, windowsHide: true, maxBuffer: 8e6, env: { ...process.env, ...ENV } }, (err, out, stderr) => resolve({ ok: !err, out: String(out).trim(), err: String(stderr || err?.message || '').trim() }));
});
const CI = ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
const npmCi = (cwd) => (isWin ? exec('cmd.exe', ['/d', '/c', 'npm', ...CI], cwd) : exec('npm', CI, cwd));

function createUpdates({ version, root = path.join(__dirname, '..'), url = `https://github.com/${REPO}`, deps = npmCi, busy = () => null, restart = () => {}, onError = () => {}, fetch: get }) {
  const up = createUpdater({ repo: REPO, version, dir: root, onError, ...(get ? { fetch: get } : {}) });
  const git = (...args) => exec('git', args, root);
  const can = fs.existsSync(path.join(root, '.git')) && (() => { try { fs.accessSync(root, fs.constants.W_OK); return true; } catch { return false; } })();
  let step = null, going = null;
  const view = () => { const v = up.view(); return { version, latest: v.latest, state: step ? 'installing' : v.state, msg: step || (v.latest && !can ? `${v.latest} is out. ${HOW}` : v.msg), can, page: v.page }; };

  async function run() {
    if (!can) return { ok: false, msg: HOW };
    if (busy()) return { ok: false, msg: `Wait until ${busy()} finishes, then update.` };
    const { latest, msg } = await up.check(); if (!latest) return { ok: false, msg };
    const stop = (why, detail) => { onError('Update', detail || why); return { ok: false, msg: why }; };
    step = `Getting ${latest}…`;
    await git('checkout', '--', 'package-lock.json'); // npm install rewrites it; that isn't someone's work
    const changed = await git('status', '--porcelain', '--untracked-files=no');
    if (!changed.ok) return stop('Git couldn\'t read this folder, so nothing was changed.', changed.err);
    if (changed.out) return stop('Program files in this folder were changed by hand, so nothing was updated.');
    const was = (await git('rev-parse', 'HEAD')).out, tag = `refs/tags/v${latest}`;
    const got = await git('fetch', '--no-tags', url, `${tag}:${tag}`); if (!got.ok) return stop('The new version couldn\'t be downloaded. Nothing was changed.', got.err);
    const moved = await git('merge', '--ff-only', tag); if (!moved.ok) return stop('This copy has changes of its own, so it can\'t move to the new version. Nothing was changed.', moved.err);
    step = `Installing ${latest}…`;
    const ready = await deps(root);
    if (!ready.ok) {
      await git('reset', '--keep', was); const back = await deps(root);
      return stop(back.ok ? 'The new version\'s parts couldn\'t be downloaded, so the old version was put back.' : 'The update failed, and so did putting the old parts back. Run npm ci in the program folder.', ready.err);
    }
    step = `Starting ${latest}…`; setTimeout(restart, 500); // time for the answer to reach the page
    return { ok: true, msg: `Updated to ${latest}. Starting again…` };
  }
  function install() {
    going = going || run().catch((e) => { onError('Update', e); return { ok: false, msg: 'The update stopped. See Recent problems.' }; }).then((r) => { going = null; if (!r.ok) step = null; return r; });
    return going;
  }
  return { check: () => (going ? view() : up.check().then(view)), install, view };
}

// Runs the same command again with the new files, in this program's place: same log, same service, same exit code.
function runAgain() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit', windowsHide: true });
    process.on('SIGINT', () => {}); // Ctrl+C reaches the child by itself; wait for it to finish
    process.on('SIGTERM', () => child.kill('SIGTERM'));
    child.once('error', () => resolve(1)); child.once('exit', (code) => resolve(code ?? 0));
  });
}

module.exports = { createUpdates, runAgain };

'use strict';
// Updating itself, with real git repositories in temporary folders. Only npm and GitHub's API are stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createUpdates } = require('../src/update');

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' }).toString().trim();
function setup(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-upd-')), origin = path.join(dir, 'origin'), root = path.join(dir, 'app');
  fs.mkdirSync(origin); git(origin, 'init', '-q', '-b', 'main');
  const release = (v) => { fs.writeFileSync(path.join(origin, 'v.txt'), v); fs.writeFileSync(path.join(origin, 'package-lock.json'), `{"v":"${v}"}`); git(origin, 'add', '.'); git(origin, 'commit', '-qm', v); git(origin, 'tag', `v${v}`); };
  release('1.0.0'); git(dir, 'clone', '-q', origin, root); release('1.1.0');
  let restarts = 0; const npm = [];
  const up = createUpdates({ version: '1.0.0', root, url: origin, deps: async () => { npm.push(fs.readFileSync(path.join(root, 'v.txt'), 'utf8')); return { ok: true }; }, restart: () => { restarts++; }, fetch: async () => Response.json({ tag_name: 'v1.1.0', assets: [] }), ...o });
  return { root, up, npm, now: () => fs.readFileSync(path.join(root, 'v.txt'), 'utf8'), restarts: () => new Promise(r => setTimeout(() => r(restarts), 700)) };
}

test('update: moves to the new release, installs its parts once and starts again', async () => {
  const s = setup(); assert.equal((await s.up.check()).latest, '1.1.0');
  fs.writeFileSync(path.join(s.root, 'package-lock.json'), 'npm rewrote this');
  const [a, b] = await Promise.all([s.up.install(), s.up.install()]);
  assert.ok(a.ok, a.msg); assert.equal(a, b); assert.equal(s.now(), '1.1.0'); assert.deepEqual(s.npm, ['1.1.0']); assert.equal(await s.restarts(), 1);
  assert.equal(git(s.root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'still on its branch, so git pull keeps working');
});
test('update: when the new parts can\'t be installed, the old version is put back and keeps running', async () => {
  let n = 0; const s = setup({ deps: async () => ({ ok: ++n > 1, err: 'offline' }) }); const r = await s.up.install();
  assert.equal(r.ok, false); assert.match(r.msg, /put back/); assert.equal(s.now(), '1.0.0'); assert.equal(n, 2); assert.equal(await s.restarts(), 0); assert.notEqual(s.up.view().state, 'installing');
});
test('update: files changed by hand, a busy watchlist or commits of its own leave everything alone', async () => {
  const edited = setup(); fs.writeFileSync(path.join(edited.root, 'v.txt'), 'mine'); assert.match((await edited.up.install()).msg, /by hand/); assert.equal(edited.now(), 'mine');
  const busy = setup({ busy: () => 'dallas' }); assert.match((await busy.up.install()).msg, /dallas/); assert.equal(busy.now(), '1.0.0');
  const own = setup(); fs.writeFileSync(path.join(own.root, 'v.txt'), 'mine'); git(own.root, 'commit', '-qam', 'mine'); assert.match((await own.up.install()).msg, /changes of its own/); assert.equal(own.now(), 'mine');
  assert.deepEqual([edited.npm, busy.npm, own.npm], [[], [], []]);
});
test('update: a copy that isn\'t a git clone says how instead, without its folder\'s name', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-image-')), s = setup({ root }); const v = await s.up.check();
  assert.equal(v.can, false); assert.match(v.msg, /1\.1\.0 is out.*README/); assert.ok(!JSON.stringify(v).includes(path.basename(root))); assert.equal((await s.up.install()).ok, false);
});

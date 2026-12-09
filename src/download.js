'use strict';
// Downloads that survive restarts and prove they arrived intact.
//  - Bytes go to "<file>.part"; a stopped download continues from where it stopped (HTTP Range).
//  - When done, MD5, SHA-1 and SHA-256 are computed from the file on disk in one pass and checked against the
//    checksums the source published. A mismatch never becomes an archive file: the .part is removed.
//  - Only then is the .part renamed to its real name.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

class FixityError extends Error {}

async function hashFile(file) {
  const md5 = crypto.createHash('md5'), sha1 = crypto.createHash('sha1'), sha256 = crypto.createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(file)) { md5.update(chunk); sha1.update(chunk); sha256.update(chunk); size += chunk.length; }
  return { size, md5: md5.digest('hex'), sha1: sha1.digest('hex'), sha256: sha256.digest('hex') };
}

function freeBytes(dir) {
  try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
}

// expected: { size, md5, sha1 } from the source, any of them may be missing.
async function fetchFile({ url, dest, expected = {}, userAgent, maxBytes = Infinity, idleMs = 60000, fetchImpl = fetch }) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  if (expected.size && expected.size > maxBytes) throw new Error(`File is ${(expected.size / 1e9).toFixed(1)} GB, over this archive's limit per item.`);
  let start = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (expected.size && start > expected.size) { fs.rmSync(part); start = 0; }

  if (!(expected.size && start === expected.size)) {
    const ctrl = new AbortController();
    let idle = setTimeout(() => ctrl.abort(new Error(`No data for ${idleMs / 1000} seconds`)), idleMs);
    const res = await fetchImpl(url, { headers: { ...(userAgent ? { 'User-Agent': userAgent } : {}), ...(start ? { Range: `bytes=${start}-` } : {}) }, signal: ctrl.signal, redirect: 'follow' });
    if (res.status === 416 && start) { /* already have every byte */ clearTimeout(idle); } else {
      if (!res.ok) { clearTimeout(idle); throw new Error(`HTTP ${res.status} for ${path.basename(dest)}`); }
      if (start && res.status !== 206) start = 0; // the server ignored Range: begin again
      let got = start;
      const watch = new Transform({
        transform(chunk, _enc, cb) {
          got += chunk.length; clearTimeout(idle); idle = setTimeout(() => ctrl.abort(new Error(`No data for ${idleMs / 1000} seconds`)), idleMs);
          if (got > maxBytes) return cb(new Error('Download grew past this archive\'s limit per item.'));
          cb(null, chunk);
        },
      });
      try { await pipeline(Readable.fromWeb(res.body), watch, fs.createWriteStream(part, { flags: start ? 'a' : 'w' })); } finally { clearTimeout(idle); }
    }
  }

  const h = await hashFile(part);
  const bad = [];
  if (expected.size && h.size !== Number(expected.size)) bad.push(`size ${h.size} ≠ ${expected.size}`);
  if (expected.md5 && h.md5 !== String(expected.md5).toLowerCase()) bad.push('MD5 differs');
  if (expected.sha1 && h.sha1 !== String(expected.sha1).toLowerCase()) bad.push('SHA-1 differs');
  if (bad.length) { fs.rmSync(part, { force: true }); throw new FixityError(`${path.basename(dest)} failed its checksum check (${bad.join(', ')}); removed, will try again.`); }
  fs.renameSync(part, dest);
  return { ...h, checked: [expected.md5 && 'md5', expected.sha1 && 'sha1', expected.size && 'size'].filter(Boolean) };
}

module.exports = { fetchFile, hashFile, freeBytes, FixityError };

'use strict';
// For try-installer.ps1 only: GitHub "has" version 99.0.0, and its installer is the file in TRY_INSTALLER.
const fs = require('fs'), crypto = require('crypto'), web = globalThis.fetch;
const name = 'Burrow-Server-Setup-99.0.0.exe', base = 'https://github.com/vanir-hiem/burrow-server/releases/download/v99.0.0/';
globalThis.fetch = async (u, o) => {
  if (!/github\.com/.test(String(u))) return web(u, o);
  const body = fs.readFileSync(process.env.TRY_INSTALLER);
  if (String(u).includes('api.github.com')) return Response.json({ tag_name: 'v99.0.0', assets: [name, `${name}.sha256`].map(n => ({ name: n, size: body.length, browser_download_url: base + n })) });
  return new Response(String(u).endsWith('.sha256') ? `${crypto.createHash('sha256').update(body).digest('hex')}  ${name}` : body);
};

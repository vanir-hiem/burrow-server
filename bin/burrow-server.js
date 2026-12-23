#!/usr/bin/env node
'use strict';
// burrow-server: a self-running archive of publicly available footage. `burrow-server help` lists the commands.
const fs = require('fs');
const path = require('path');
const { openArchive, dataDir } = require('../src/app');
const { runWatchlist, verifyAll, validate, withDefaults, archiveRoot } = require('../src/runner');
const scheduler = require('../src/scheduler');
const yt = require('../src/sources/youtube');
const { sourceFor } = require('../src/sources');
const { ago } = require('burrow-core');
const { createDashboard } = require('../src/dashboard/server');
const { writeNfo } = require('../src/jellyfin');
const { backup } = require('../src/backup');
const { bagMany, validateBag } = require('../src/bagit');
const { runFixity } = require('../src/fixity');
const { writePilotReport } = require('../src/pilot');
const { createUpdates, runAgain } = require('../src/update');
const { installed } = require('../src/installed');
const VERSION = require('../package.json').version;

const HELP = `burrow-server: archive publicly available footage, automatically.

  burrow-server init [--contact <email or URL>]       make a data folder here (or --dir / BURROW_SERVER_HOME)
  burrow-server add-ia <id> "<search>" [options]       watch an Internet Archive search
  burrow-server add-youtube <id> <@handle|link|UC…>    watch a YouTube channel's new uploads (catalogue only)
  burrow-server add-loc <id> "<search>" [--collection <slug>]   watch Library of Congress films and videos
  burrow-server add-commons <id> --category "<name>" | --search "<words>"   watch Wikimedia Commons videos
  burrow-server add-feed <id> <feed address>           watch any RSS or Atom feed (videos kept only if openly licensed)
      options: --name "<name>"  --include word,"a phrase"  --exclude word  --after 1950  --before 1979
               --copy access|master|both|none  --every <hours>  --max <items per run>
  burrow-server list                                   the watchlists
  burrow-server check <id>                             dry run: what would be kept, and why (writes nothing)
  burrow-server run [id]                               run one watchlist, or all, now
  burrow-server start [--no-dashboard]                 keep running: each watchlist when due, with alerts, and the dashboard
  burrow-server dashboard                              only the dashboard (rights review, items, failures)
      dashboard options: --port 8420  --host 127.0.0.1 (this computer only; give this computer's LAN address to share it)
               --allow-host name:port,…  other names it answers to (needed with --host 0.0.0.0, e.g. in Docker)
  burrow-server status                                 what's in the archive, last runs, problems
  burrow-server verify [--report]                      re-check every stored file against its checksum (--report: write reports/fixity-<date>)
  burrow-server bag <folder> [--watchlist <id>] [--item <source:id>] [--include-unreviewed]
                                                       BagIt bags (one per item) for Archivematica or another preservation system
  burrow-server pilot-report [--since YYYY-MM-DD] [--minutes-per-item <n>]
                                                       what the archive found, kept, refused and checked (reports/pilot-<date>.md)
  burrow-server item <source:id>                       one item: its record, files and history
  burrow-server backup <folder> [--with-key]           copy the catalogue, settings and encrypted secrets (not the footage)
  burrow-server jellyfin                               (re)write movie.nfo beside every stored item, for Jellyfin
  burrow-server update                                 install the newest version of burrow-server (or press Update in the dashboard)
  burrow-server set-secret ntfy <topic>                phone alerts through ntfy (stored encrypted)

  --dir <folder>   the data folder (settings, catalog.db, archive/)`;

function parse(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; opt[k] = v; } else pos.push(a);
  }
  return { cmd: pos[0], args: pos.slice(1), opt };
}
const list = (v) => (v && v !== true ? String(v).match(/"[^"]*"|[^,]+/g).map(s => s.replace(/"/g, '').trim()).filter(Boolean) : undefined);
const fail = (msg) => { console.error(msg); process.exitCode = 1; };

function watchFromOptions(id, source, opt) {
  const w = { id, name: opt.name && opt.name !== true ? opt.name : id, source };
  if (opt.include) w.include = list(opt.include);
  if (opt.exclude) w.exclude = list(opt.exclude);
  if (opt.after) w.after = String(opt.after);
  if (opt.before) w.before = String(opt.before);
  if (opt.copy) w.copy = opt.copy;
  if (opt.every) w.everyHours = Number(opt.every);
  if (opt.max) w.maxPerRun = Number(opt.max);
  if (opt.mediatype) w.source.mediatype = opt.mediatype;
  return w;
}

function addWatch(ctx, w) {
  const p = validate(withDefaults(w));
  if (p.length) return fail(`Not added: ${p.join('; ')}`);
  const all = ctx.config.get().watchlists || [];
  if (all.some(x => x.id === w.id)) return fail(`There is already a watchlist "${w.id}". Pick another id or edit settings.json.`);
  ctx.config.save({ watchlists: [...all, w] });
  console.log(`Added "${w.id}". Try it first with: burrow-server check ${w.id}`);
}

async function main() {
  const { cmd, args, opt } = parse(process.argv.slice(2));
  if (!cmd || cmd === 'help' || opt.help) return console.log(HELP);
  const dir = opt.dir && opt.dir !== true ? opt.dir : undefined;
  if (cmd !== 'init' && !fs.existsSync(path.join(dataDir(dir), 'settings.json'))) return fail(`No archive in ${dataDir(dir)}. Run "burrow-server init" there first, or pass --dir.`);
  const ctx = openArchive(dir, { transports: [(e) => { if (e.kind !== 'say') console.log(`[alert] ${e.kind}: ${e.title}${e.message ? ` - ${e.message}` : ''}`); }] });
  const findW = (id) => (ctx.config.get().watchlists || []).find(w => w.id === id);
  try {
    switch (cmd) {
      case 'init': {
        ctx.config.save(opt.contact && opt.contact !== true ? { contact: opt.contact } : {});
        fs.mkdirSync(archiveRoot(ctx), { recursive: true });
        console.log(`Archive ready in ${ctx.dir}\nFiles will go to ${archiveRoot(ctx)}\nNext: add a watchlist (burrow-server help).`);
        if (!ctx.config.get().contact) console.log('Tip: add --contact <email or URL> so the sites you archive from can reach you.');
        break;
      }
      case 'add-ia': {
        const [id, query] = args; if (!id || !query) return fail('Usage: burrow-server add-ia <id> "<search>"');
        addWatch(ctx, watchFromOptions(id, { type: 'internet-archive', query, mediatype: 'movies' }, opt));
        break;
      }
      case 'add-youtube': {
        const [id, ch] = args; if (!id || !ch) return fail('Usage: burrow-server add-youtube <id> <@handle|link|UC…>');
        const channel = await yt.resolveChannel(ctx.http, ch);
        addWatch(ctx, watchFromOptions(id, { type: 'youtube', channel }, opt));
        break;
      }
      case 'add-loc': {
        const [id, query] = args; const collection = opt.collection && opt.collection !== true ? String(opt.collection) : undefined;
        if (!id || (!query && !collection)) return fail('Usage: burrow-server add-loc <id> "<search>" [--collection <slug>]');
        addWatch(ctx, watchFromOptions(id, { type: 'loc', ...(query ? { query } : {}), ...(collection ? { collection } : {}) }, opt));
        break;
      }
      case 'add-commons': {
        const [id] = args; const category = opt.category && opt.category !== true ? String(opt.category) : undefined, search = opt.search && opt.search !== true ? String(opt.search) : undefined;
        if (!id || !(category || search)) return fail('Usage: burrow-server add-commons <id> --category "Videos of Dallas"  (or --search "<words>")');
        addWatch(ctx, watchFromOptions(id, { type: 'commons', ...(category ? { category } : { search }) }, opt));
        break;
      }
      case 'add-feed': {
        const [id, url] = args; if (!id || !url) return fail('Usage: burrow-server add-feed <id> <feed address>');
        addWatch(ctx, watchFromOptions(id, { type: 'feed', url }, opt));
        break;
      }
      case 'list': {
        const ws = ctx.config.get().watchlists || [];
        if (!ws.length) console.log('No watchlists yet. Add one with add-ia, add-youtube, add-loc, add-commons or add-feed.');
        for (const w0 of ws) {
          const w = withDefaults(w0), last = ctx.catalog.lastRun(w.id);
          console.log(`${w.enabled ? '●' : '○'} ${w.id}  ${w.name}\n    ${sourceFor(w.source.type)?.describe(w.source) || w.source.type}`
            + `\n    keywords: ${w.include.length ? w.include.join(', ') : '(everything)'}${w.exclude.length ? `  not: ${w.exclude.join(', ')}` : ''}${w.after || w.before ? `  dates: ${w.after || '…'} to ${w.before || '…'}` : ''}`
            + `\n    every ${w.everyHours} h, keeps: ${sourceFor(w.source.type)?.keeps(w) || w.copy}; last run: ${last ? `${ago(Date.now() - last.finished)} ago` : 'never'}`);
        }
        break;
      }
      case 'check': {
        const w = findW(args[0]); if (!w) return fail(`No watchlist "${args[0]}". See: burrow-server list`);
        console.log(`Checking ${w.id} (dry run, nothing is saved)…`);
        const r = await runWatchlist(ctx, w, { dryRun: true });
        for (const p of r.preview.filter(x => x.status !== 'skipped')) console.log(`\n${p.status.toUpperCase()}  ${p.title}\n  ${p.url}\n  why: ${p.why}${p.rights ? `\n  rights: ${p.rights}` : ''}${p.files.length ? `\n  files: ${p.files.join(', ')}` : ''}`);
        const skipped = r.preview.filter(x => x.status === 'skipped');
        if (skipped.length) console.log(`\nSkipped ${skipped.length}: ${skipped.slice(0, 5).map(s => `"${s.title}" (${s.why})`).join('; ')}${skipped.length > 5 ? '; …' : ''}`);
        console.log(`\n${r.counts.seen} seen, ${r.counts.new} not yet in the catalogue, ${r.counts.matched} match the keywords.`);
        break;
      }
      case 'run': {
        const ws = args[0] ? [findW(args[0])].filter(Boolean) : (ctx.config.get().watchlists || []).filter(w => w.enabled !== false);
        if (!ws.length) return fail(args[0] ? `No watchlist "${args[0]}".` : 'No watchlists yet.');
        for (const w of ws) {
          console.log(`Running ${w.id}…`);
          const r = await runWatchlist(ctx, w, { log: (l) => console.log(`  ${l}`) });
          console.log(`  ${r.counts.seen} seen, ${r.counts.new} new, ${r.counts.matched} matched, ${r.counts.stored} stored, ${r.counts.failed} failed`);
        }
        scheduler.writeStatus(ctx);
        break;
      }
      case 'start':
      case 'dashboard': {
        const stamp = (l) => console.log(`${new Date().toISOString()}  ${l}`);
        let dash = null, again = false, stop;
        const ended = new Promise(res => { stop = res; });
        const updates = createUpdates({ version: VERSION, busy: () => ctx.lock.busy, restart: () => { again = true; stop(); }, quit: () => stop(), onError: ctx.errlog.record });
        const look = () => { if (ctx.config.get().checkForUpdates !== false) updates.check().catch(() => {}); };
        const daily = setInterval(look, 864e5).unref(); look();
        setTimeout(updates.tidy, 30e3).unref();
        if (cmd === 'dashboard' || !opt['no-dashboard']) {
          const host = opt.host && opt.host !== true ? String(opt.host) : '127.0.0.1';
          const allowHosts = list(opt['allow-host']) || list(process.env.BURROW_ALLOW_HOSTS) || [];
          if (['0.0.0.0', '::', '*'].includes(host) && !allowHosts.length) return fail('Give this computer\'s own address (e.g. 192.168.1.20) rather than 0.0.0.0, so the dashboard knows its name.\nIn a container, keep 0.0.0.0 and list the names people will use: --allow-host localhost:8420 (or BURROW_ALLOW_HOSTS).');
          dash = createDashboard(ctx, { host: host === '*' ? '0.0.0.0' : host, port: opt.port && opt.port !== true ? Number(opt.port) : 8420, allowHosts, log: stamp, updates });
          try { const { url } = await dash.listen(); console.log(`Dashboard: ${url}${host === '127.0.0.1' && !allowHosts.length ? ' (this computer only)' : ` (answers to: ${allowHosts.join(', ') || host})`}`); }
          catch (e) { return fail(e.code === 'EADDRINUSE' ? 'That port is in use (is burrow-server already running?). Try --port 8421.' : e.message); }
        }
        const s = cmd === 'start' ? scheduler.start(ctx, { log: stamp }) : null;
        console.log(cmd === 'start' ? `burrow-server running on ${ctx.dir}. Ctrl+C to stop (downloads resume next time).` : 'Ctrl+C to stop.');
        for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, stop);
        await ended; s?.stop(); clearInterval(daily);
        await dash?.close();
        if (again) { stamp('Starting the new version.'); ctx.close(); process.exit(await runAgain()); }
        console.log('Stopped.');
        break;
      }
      case 'update': {
        const r = await createUpdates({ version: VERSION, onError: ctx.errlog.record }).install();
        if (!r.ok) { if (/newest version/.test(r.msg)) console.log(r.msg); else fail(r.msg); break; }
        console.log(installed() ? r.msg : `${r.msg.split('. ')[0]}. If burrow-server is running, restart it.`);
        break;
      }
      case 'status': {
        const s = scheduler.writeStatus(ctx);
        console.log(`Archive: ${ctx.dir}\n${s.size.files} files, ${(s.size.bytes / 1e9).toFixed(2)} GB stored; ${s.freeGB ?? '?'} GB free`);
        for (const [w, c] of Object.entries(s.counts)) console.log(`  ${w}: ${Object.entries(c).map(([k, n]) => `${n} ${k}`).join(', ')}`);
        if (s.runs.length) console.log('Last runs:'); for (const r of s.runs.slice(0, 5)) console.log(`  ${r.watchlist}  ${r.finished ? `${ago(Date.now() - r.finished)} ago` : 'running/stopped'}: ${r.new} new, ${r.stored} stored, ${r.failed} failed${r.error ? `, error: ${r.error}` : ''}`);
        const errs = ctx.errlog.list().slice(0, 5); if (errs.length) { console.log('Recent problems:'); for (const e of errs) console.log(`  ${e.where}: ${e.msg}${e.count > 1 ? ` (×${e.count})` : ''}`); }
        break;
      }
      case 'verify': {
        if (opt.report) {
          const f = await runFixity(ctx, { log: console.log });
          console.log(`${f.unchanged} unchanged, ${f.changed.length} changed, ${f.missing.length} missing. Report: ${path.join(ctx.dir, 'reports', `fixity-${f.at.slice(0, 10)}.txt`)}`);
          if (f.changed.length || f.missing.length) process.exitCode = 2;
          break;
        }
        console.log('Re-checking every stored file…');
        const r = await verifyAll(ctx, { log: console.log });
        console.log(`${r.ok} unchanged, ${r.bad} changed, ${r.missing} missing.`);
        if (r.bad || r.missing) process.exitCode = 2;
        break;
      }
      case 'item': {
        const it = ctx.catalog.get(args[0]); if (!it) return fail(`No item "${args[0]}" (ids look like internet-archive:<identifier>).`);
        console.log(JSON.stringify({ ...it, matched: JSON.parse(it.matched || '[]'), plan: undefined, files: ctx.catalog.files(it.id), history: ctx.catalog.events(it.id).map(e => ({ at: new Date(e.t).toISOString(), action: e.action, detail: e.detail })) }, null, 2));
        break;
      }
      case 'backup': {
        if (!args[0]) return fail('Usage: burrow-server backup <folder> [--with-key]');
        const r = backup(ctx, args[0], { withKey: !!opt['with-key'] });
        console.log(`Backed up ${r.copied.join(', ')} to ${r.dir}
${r.items} items, ${r.files} files; the copy passed SQLite's integrity check.`);
        if (!opt['with-key']) console.log('The encryption key (secret.key) was left out; keep it somewhere separate.');
        break;
      }
      case 'jellyfin': {
        const root = archiveRoot(ctx); let n = 0;
        for (const id of [...new Set(ctx.catalog.allFiles().map(f => f.item_id))]) if (writeNfo(root, ctx.catalog.get(id), ctx.catalog.files(id))) n++;
        console.log(`Wrote movie.nfo for ${n} stored item${n === 1 ? '' : 's'}. In Jellyfin, add a Movies library at ${root} (in Docker: /media/archive).`);
        break;
      }
      case 'bag': {
        if (!args[0]) return fail('Usage: burrow-server bag <folder> [--watchlist <id>] [--item <source:id>] [--include-unreviewed]');
        const str = (k) => (opt[k] && opt[k] !== true ? String(opt[k]) : undefined);
        const res = await bagMany(ctx, args[0], { watchlist: str('watchlist'), ids: str('item') ? [str('item')] : undefined, includeUnreviewed: !!opt['include-unreviewed'], organisation: str('organisation') });
        for (const r of res) {
          if (r.bag && !r.skipped) { const p = validateBag(r.bag); console.log(`BAGGED   ${r.id}  (${r.files} files${p.length ? `; CHECK FAILED: ${p.join(', ')}` : ', valid'})`); if (p.length) process.exitCode = 2; }
          else if (r.error) { console.log(`FAILED   ${r.id}: ${r.error}`); process.exitCode = 2; }
          else console.log(`skipped  ${r.id}: ${r.skipped}`);
        }
        console.log(`${res.filter(r => r.bag && !r.skipped).length} bag(s) in ${path.resolve(args[0])}. In Archivematica, start a transfer of type "Unzipped bag" from each folder.`);
        break;
      }
      case 'pilot-report': {
        const since = opt.since && opt.since !== true ? Date.parse(String(opt.since)) : undefined;
        if (Number.isNaN(since)) return fail('--since takes a date like 2027-01-15.');
        const mins = opt['minutes-per-item'] && opt['minutes-per-item'] !== true ? Number(opt['minutes-per-item']) : null;
        if (mins != null && !(mins > 0)) return fail('--minutes-per-item takes a number of minutes, like 4.');
        const { text, file } = writePilotReport(ctx, { since, minutesPerItem: mins });
        console.log(`${text}Saved to ${file}`);
        break;
      }
      case 'set-secret': {
        const [name, value] = args; if (name !== 'ntfy' || !value) return fail('Usage: burrow-server set-secret ntfy <topic>');
        ctx.config.setSecrets({ ntfy: value }); console.log('Saved (encrypted).');
        break;
      }
      default: fail(`Unknown command "${cmd}".\n\n${HELP}`);
    }
  } finally { ctx.close(); }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });

'use strict';
// Every source burrow-server can watch. Each module has the same shape:
//   TYPE, KEY (its name in test endpoints), LABEL
//   check(source)   -> problems with a watchlist's source settings, in words ([] = fine)
//   describe(source), keeps(watchlist), thumbnail(sourceId)
//   discover(http, source, { since, scanLimit, pause, endpoints }) -> normalised items, newest first
//   decide(http, watchlist, item, match, endpoints) -> { status, rights, terms, why, plan? }
//   usesCursor: later runs ask only for what's newer; decideFetches: decide() makes a web request
const ia = require('./internet-archive');
const youtube = require('./youtube');
const loc = require('./loc');
const commons = require('./commons');
const feed = require('./feed');

const SOURCES = Object.fromEntries([ia, youtube, loc, commons, feed].map(s => [s.TYPE, s]));
const SOURCE_TYPES = Object.keys(SOURCES);
const sourceFor = (type) => SOURCES[type] || null;

module.exports = { SOURCES, SOURCE_TYPES, sourceFor };

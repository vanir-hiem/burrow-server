'use strict';
// One rule for every source: what does a rights statement let an archive do?
//  open:       a Creative Commons licence or public domain mark. Kept without review.
//  stated:     some other statement. Kept with the file; a person reads it in the rights review.
//  not-stated: nothing at all. Kept only where the source's own rules allow, and flagged for review.
// 'restricted' is decided by each source (archive.org lending, LoC download_restricted), not from the text.
const OPEN = [
  /creativecommons\.org\/(publicdomain|licenses)\//i,
  /\bpublic[\s-]*domain\b/i,
  /\bCC0\b/,
  /\bCC[\s-]BY\b/i,
  /\bPD-[A-Za-z]/,
];
const NOT_OPEN = /\bnot\s+(in\s+the\s+)?public[\s-]*domain\b|\ball rights reserved\b/i;

function classify(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  if (!t) return { status: 'not-stated', text: '' };
  if (!NOT_OPEN.test(t) && OPEN.some(r => r.test(t))) return { status: 'open', text: t };
  return { status: 'stated', text: t };
}

module.exports = { classify };

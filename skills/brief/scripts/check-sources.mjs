#!/usr/bin/env node
/**
 * Opens every public source and looks for the quoted words on the page.
 *
 *   node check-sources.mjs <folder> [--write]
 *
 * --write marks evidence as confirmed when its quote is found. It never marks
 * anything wrong: a page can block scripts or load its text late, so whatever is
 * left over needs a look in a browser.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { plain, readPage } from './page-text.mjs';

const args = process.argv.slice(2);
const file = join(resolve(args.find((a) => !a.startsWith('--')) || '.'), 'brief.json');
const brief = JSON.parse(readFileSync(file, 'utf8'));
if (brief.fictional) { console.log('This is a fictional example, so there are no live sources to open.'); process.exit(0); }

const pages = new Map();
const open = (url) => { if (!pages.has(url)) pages.set(url, readPage(url)); return pages.get(url); };
const todo = (brief.evidence || []).filter((e) => /^https?:/.test(e.source || '') && e.quote);
let found = 0;

for (const e of todo) {
  const page = await open(e.source);
  // "..." in a quote marks words left out, so each piece has to appear, in order.
  let at = 0;
  const hit = page.ok && plain(e.quote).split('...').map((s) => s.trim()).filter(Boolean)
    .every((s) => { const i = page.text.indexOf(s, at); at = i + s.length; return i >= 0; });
  if (hit) { found++; if (e.check !== 'wrong') e.check = 'confirmed'; }
  console.log(`${hit ? 'found    ' : 'LOOK AT  '} ${e.id}  ${e.source}${hit ? '' : `  (${page.ok ? 'words not on the page as fetched' : page.why})`}`);
}
if (args.includes('--write')) writeFileSync(file, JSON.stringify(brief, null, 2) + '\n');
console.log(`\n${found} of ${todo.length} quotes found.${found < todo.length ? ' Open the rest in a browser before relying on them.' : ''}`);

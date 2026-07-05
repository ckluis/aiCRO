#!/usr/bin/env node
/**
 * aiCRO book assembler — deterministic, zero deps.
 *
 *   node build-book.mjs <bookDir> [--shell <path>]
 *
 * Expects in <bookDir>:
 *   meta.json     {subject,title,subtitle,date,version,thesis,accent,preparedFor}
 *   chapters/*.html   chapter fragments (see book-shell.html header for contract)
 * Writes <bookDir>/index.html and prints a JSON manifest to stdout.
 *
 * Responsibilities (so chapter agents never hand-number anything):
 *   1. Stitch fragments in filename order into the shell.
 *   2. Number exhibits globally; fill <span class="exnum"> and patch
 *      <a class="exref" href="#id"> link text to "Exhibit N".
 *   3. Generate the TOC: parts → chapters → h2 sub-links.
 *   4. Validate LOUDLY. Contract violations are hard failures (exit 1) with the
 *      offending fragment named — never silent drops. This tool is the safety
 *      net for the build agents; a fragment that would ship broken must fail
 *      here, where the assembler agent can fix the fragment and re-run:
 *        · fragment contains <html>/<head>/<body> wrapper
 *        · fragment has no (or >1) <section class="chapter"> — attribute order
 *          does NOT matter; missing required attrs are named individually
 *        · any <h2> without an id (it would vanish from the TOC)
 *        · leftover {{TOKEN}} placeholders in a fragment
 *        · duplicate ids (across fragments AND against the shell's own ids)
 *        · exhibit count ≠ exnum-span count (numbering would skew)
 *        · exref pointing at a missing exhibit id
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const bookDir = resolve(args[0] || '.');
const shellIx = args.indexOf('--shell');
const shellPath = shellIx !== -1 ? resolve(args[shellIx + 1])
  : join(dirname(fileURLToPath(import.meta.url)), 'book-shell.html');

const die = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };
const warn = (msg) => console.error('warn: ' + msg);

if (!existsSync(join(bookDir, 'meta.json'))) die(`no meta.json in ${bookDir}`);
const meta = JSON.parse(readFileSync(join(bookDir, 'meta.json'), 'utf8'));
for (const k of ['subject', 'title', 'date', 'version']) if (!meta[k]) die(`meta.json missing "${k}"`);

const chapterDir = join(bookDir, 'chapters');
const files = readdirSync(chapterDir).filter(f => f.endsWith('.html')).sort();
if (!files.length) die(`no chapter fragments in ${chapterDir}`);

/* ---- 0. per-fragment contract validation (attribute-order tolerant) --- */
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'=`]+))/g;
const attrsOf = (tagBody) => {
  const out = {};
  for (const m of tagBody.matchAll(ATTR_RE)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
};

const chapters = [];
const fragments = files.map((f) => {
  const html = readFileSync(join(chapterDir, f), 'utf8').trim();

  if (/<(html|head|body)\b/i.test(html))
    die(`${f}: fragment carries an <html>/<head>/<body> wrapper — fragments are a bare <section class="chapter"> only`);
  const leftover = html.match(/\{\{\w+\}\}/);
  if (leftover) die(`${f}: leftover template token ${leftover[0]} — fill it or remove it`);

  const sections = [...html.matchAll(/<section\b([^>]*)>/gi)]
    .map((m) => attrsOf(m[1]))
    .filter((a) => new RegExp('(^|\\s)chapter(\\s|$)').test(a.class || ''));
  if (sections.length === 0)
    die(`${f}: no <section class="chapter"> found — the chapter would silently vanish from the book`);
  if (sections.length > 1)
    die(`${f}: ${sections.length} chapter sections in one fragment — one file = one chapter`);
  const a = sections[0];
  for (const req of ['id', 'data-title', 'data-part'])
    if (a[req] === undefined || a[req] === '')
      die(`${f}: chapter <section> missing required attribute ${req}`);
  if (a['data-num'] === undefined)
    die(`${f}: chapter <section> missing required attribute data-num (may be "" for appendix)`);

  /* h2 census: every h2 must carry an id or it vanishes from the TOC */
  const subs = [];
  for (const h of html.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi)) {
    const ha = attrsOf(h[1]);
    const text = h[2].replace(/<[^>]+>/g, '').trim();
    if (!ha.id) die(`${f}: <h2> without id ("${text.slice(0, 60)}") — it would be dropped from the TOC`);
    subs.push({ id: ha.id, title: text });
  }
  chapters.push({ id: a.id, num: a['data-num'], title: a['data-title'], part: a['data-part'], subs, file: f });
  return html;
});

let body = fragments.join('\n\n');

/* ---- 1. exhibit numbering ------------------------------------------- */
const exIds = [];
for (const m of body.matchAll(/<figure\b([^>]*)>/gi)) {
  const a = attrsOf(m[1]);
  if (/(^|\s)exhibit(\s|$)/.test(a.class || '')) {
    if (!a.id) die(`an exhibit <figure> has no id — every exhibit needs a unique id`);
    exIds.push(a.id);
  }
}
const exNum = new Map(exIds.map((id, i) => [id, i + 1]));
const dupEx = exIds.filter((id, i) => exIds.indexOf(id) !== i);
if (dupEx.length) die('duplicate exhibit ids: ' + [...new Set(dupEx)].join(', '));

/* fill exnum spans in document order — count mismatch is a hard failure
   (numbering would silently skew between captions and cross-references) */
let exCursor = 0;
body = body.replace(/<span class="exnum">\s*<\/span>/g, () =>
  `<span class="exnum">Exhibit ${++exCursor}</span>`);
if (exCursor !== exIds.length)
  die(`${exIds.length} exhibits but ${exCursor} empty exnum spans — every exhibit figcaption needs exactly one <span class="exnum"></span>`);

/* patch cross-references (function-form replacement: content may contain $) */
body = body.replace(/(<a class="exref" href="#([^"]+)"[^>]*>)([\s\S]*?)(<\/a>)/g,
  (m, open, id, _txt, close) => {
    if (!exNum.has(id)) die(`exref points at missing exhibit #${id}`);
    return open + 'Exhibit ' + exNum.get(id) + close;
  });

/* ---- 2. TOC ----------------------------------------------------------- */
let toc = '', lastPart = '';
for (const ch of chapters) {
  if (ch.part !== lastPart) { toc += `    <div class="part">${ch.part}</div>\n`; lastPart = ch.part; }
  toc += `    <a href="#${ch.id}"><span class="n">${ch.num}</span><span>${ch.title}</span></a>\n`;
  for (const s of ch.subs) toc += `    <a class="sub" href="#${s.id}">${s.title}</a>\n`;
}

/* ---- 3. cross-fragment validation ------------------------------------- */
let html = readFileSync(shellPath, 'utf8');
const bodyIds = [...body.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
/* the shell's contract lives in a header comment full of EXAMPLE ids —
   only ids that survive into the assembled document can collide */
const shellIds = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
const allIds = [...bodyIds, ...shellIds];
const dupIds = allIds.filter((id, i) => allIds.indexOf(id) !== i);
if (dupIds.length) die('duplicate ids (fragments + shell): ' + [...new Set(dupIds)].slice(0, 10).join(', '));
const idSet = new Set(allIds);
for (const m of body.matchAll(/class="term" href="#([^"]+)"/g))
  if (!idSet.has(m[1])) warn(`a.term points at missing glossary anchor #${m[1]} (check-links will fail the assembled book)`);

/* ---- 4. assemble (function-form replacements: body/toc may contain $) -- */
const tokens = {
  TITLE: meta.title, SUBJECT: meta.subject, SUBTITLE: meta.subtitle || '',
  DATE: meta.date, VERSION: meta.version, THESIS: meta.thesis || '',
  ACCENT: meta.accent || '#B3471D', PREPAREDFOR: meta.preparedFor || meta.subject,
};
html = html.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in tokens ? tokens[k] : (warn(`unknown token ${m}`), m)));
html = html.replace('<!-- @TOC -->', () => '\n' + toc.trimEnd());
html = html.replace('<!-- @CHAPTERS -->', () => body);
if (html.includes('@TOC') || html.includes('@CHAPTERS')) die('shell markers not replaced — check shell');

writeFileSync(join(bookDir, 'index.html'), html);
console.log(JSON.stringify({
  file: join(bookDir, 'index.html'),
  bytes: Buffer.byteLength(html),
  chapters: chapters.map(c => `${c.num} ${c.title} (${c.subs.length} sections)`),
  exhibits: exIds.length,
}, null, 2));

#!/usr/bin/env node
/**
 * aiCRO engagement scorecard / comparator — zero deps.
 *
 *   node compare-engagements.mjs <companyDirA> [companyDirB]
 *
 * Computes the deterministic quality metrics for one engagement (or a
 * side-by-side table for two): deliverable inventory, link/contract health,
 * deal-math machine-checkability, evidence-tag density, annotation coverage,
 * blog volume. Everything here is countable — voice/substance judgment stays
 * with the QA panel; this is the floor, measured.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const T = dirname(fileURLToPath(import.meta.url)) + '/../templates';
const dirs = process.argv.slice(2).map((d) => resolve(d));
if (!dirs.length) { console.error('usage: compare-engagements.mjs <dirA> [dirB]'); process.exit(2); }

const walk = (d, out = []) => {
  if (!existsSync(d)) return out;
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) { if (f !== '_work' && f !== '.gstack') walk(p, out); }
    else out.push(p);
  }
  return out;
};
const tool = (script, dir) => {
  try { return JSON.parse(execFileSync('node', [join(T, script), dir], { encoding: 'utf8' })); }
  catch (e) { try { return JSON.parse(e.stdout); } catch { return null; } }
};

function measure(root) {
  const files = walk(root);
  const html = files.filter((f) => f.endsWith('.html'));
  const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
  const cat = (sub) => html.filter((f) => f.includes(sub));
  const read = (f) => readFileSync(f, 'utf8');
  const count = (fs, re) => fs.reduce((n, f) => n + (read(f).match(re) || []).length, 0);
  /* client-visible text only — comments are the sanctioned home for photo guidance */
  const countVisible = (fs, re) => fs.reduce((n, f) => n + (read(f)
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .match(re) || []).length, 0);

  const links = tool('check-links.mjs', root);
  const contract = tool('check-contract.mjs', root);

  const book = html.find((f) => f.endsWith('book/index.html'));
  const bookC = book ? read(book) : '';
  const strips = count(html, /class="dealmath"/g);
  const dataChecks = count(html, /data-check="/g);
  const blog = cat('/blog/').filter((f) => !f.endsWith('blog/index.html'));
  const blogWords = blog.reduce((n, f) => n + read(f).replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length, 0);
  const ann = join(root, 'analysis/website/annotations.json');
  let notes = 0, annPages = 0;
  if (existsSync(ann)) { try { const a = JSON.parse(read(ann)); annPages = a.pages.length; notes = a.pages.reduce((n, p) => n + (p.notes || []).length, 0); } catch { /* skip */ } }

  return {
    'files (html)': html.length,
    'total bytes': bytes,
    'site pages': cat('/website/site/').filter((f) => !f.includes('/shared/')).length,
    'book chapters': (bookC.match(/<section class="chapter"/g) || []).length,
    'book exhibits': (bookC.match(/class="exhibit"/g) || []).length,
    'glossary terms': (bookC.match(/class="gitem"/g) || []).length,
    'gtm decks': cat('/gtm/').length,
    'blog articles': blog.length,
    'blog words (total)': blogWords,
    'preview notes': notes,
    'annotated pages': annPages,
    'links pass / strict': links ? `${links.pass} / ${links.passStrict}` : 'n/a',
    'broken links+anchors': links ? links.brokenLinks.length + links.brokenAnchors.length : 'n/a',
    'render-time fetches': links ? links.renderTimeExternalFetches.length : 'n/a',
    'jargon hits': links ? links.jargon.length : 'n/a',
    'verify-gates (files)': links ? links.verifyGates.length : 'n/a',
    'contract blockers': contract ? (contract.counts?.blockers ?? 0) : 'n/a',
    'contract majors': contract ? (contract.counts?.majors ?? 0) : 'n/a',
    'contract advisories': contract ? (contract.counts?.advisories ?? 0) : 'n/a',
    'dealmath strips': strips,
    'strips machine-checkable': strips ? `${dataChecks}/${strips} (${Math.round(100 * dataChecks / strips)}%)` : '0/0',
    'source tags (.tag)': count(html, /class="tag /g),
    'copy blocks': count(html, /class="copyblock"/g),
    'photo-placeholder hits': countVisible(html, /\[photo|PHOTO —|photo goes here/gi),
  };
}

const rows = dirs.map(measure);
const keys = Object.keys(rows[0]);
const w0 = Math.max(...keys.map((k) => k.length));
console.log(dirs.length === 1
  ? `Scorecard — ${dirs[0]}`
  : `Comparison — A: ${dirs[0]}\n             B: ${dirs[1]}`);
for (const k of keys) {
  const vals = rows.map((r) => String(r[k]));
  console.log('  ' + k.padEnd(w0 + 2) + vals.map((v) => v.padStart(18)).join(''));
}

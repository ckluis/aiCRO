/**
 * Fetch a public page and reduce it to comparable text. No dependencies.
 *
 *   node page-text.mjs <web address>     prints the text of the page
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: '-', mdash: '-', hellip: '...' };

export function plain(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => char(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => char(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-').replace(/\u2026/g, '...')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
const char = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };

export function textOf(html) {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(?:a|abbr|b|em|i|mark|small|span|strong|sub|sup|u)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ');
  return plain(body);
}

const PRIVATE = /^(localhost$|.*\.localhost$|.*\.local$|.*\.internal$|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i;

/** A busy connection drops requests, so a page that could not be reached gets a second try. */
export async function readPage(url) {
  const page = await open(url);
  if (page.ok || !page.lost) return page;
  await new Promise((r) => setTimeout(r, 1500));
  return open(url);
}

async function open(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol) || PRIVATE.test(u.hostname)) return { ok: false, why: 'not a public web address' };
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aiCRO)', accept: 'text/html,*/*' } });
    if (!res.ok) return { ok: false, why: `the site answered ${res.status}` };
    return { ok: true, text: textOf(await res.text()) };
  } catch (e) {
    return { ok: false, lost: true, why: e.name === 'TimeoutError' ? 'timed out' : 'could not be reached' };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const page = await readPage(process.argv[2]);
  console.log(page.ok ? page.text : `Could not read it: ${page.why}`);
  process.exitCode = page.ok ? 0 : 1;
}

#!/usr/bin/env node
/**
 * aiCRO mechanical QA — zero deps.
 *
 *   node check-links.mjs <companyDir>
 *
 * Scans every .html AND every .css under <companyDir> (excluding _work/,
 * .gstack/, and book/chapters/ fragments, which are build inputs validated via
 * the assembled book/index.html):
 *   · every relative href/src/srcset/poster/style-url() resolves to a file
 *   · every #anchor (same-file or cross-file) resolves to an id — ids inside
 *     HTML comments or <script> bodies do NOT count
 *   · render-time external fetches are hard failures: link (non-canonical)/
 *     script/img/iframe/video/audio/source/embed src|href + CSS url(http…).
 *     Outbound <a>/<area> links are listed, not failed (real citations).
 *   · banned operator jargon in client-facing files. Comments and <script>
 *     bodies are stripped first (not client-visible copy). Scoped rules:
 *     "tier" applies only to the mock site + blog. A file may allow a rule for
 *     legitimately quoted evidence with an explicit, reviewable directive:
 *       <!-- lint-allow: <rule-id> — <reason> -->
 *     Allowed hits are reported in allowDirectives, never silently dropped.
 *   · [verify before publishing] gates are counted separately (intentional
 *     content gates for the operator, not defects).
 *
 * Report JSON:
 *   pass       — links + anchors + render-fetches clean (legacy semantics;
 *                this is the process exit code)
 *   passStrict — pass AND zero jargon hits (workflows gate on this)
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';

const root = resolve(process.argv[2] || '.');
const htmlFiles = [], cssFiles = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) {
      /* book/chapters/ holds pre-assembly fragments — their links/anchors only
         resolve in the assembled book/index.html, which IS scanned. Skip them. */
      if (f === 'chapters' && d.split(sep).pop() === 'book') continue;
      if (f !== '_work' && f !== '.gstack') walk(p);
    }
    else if (f.endsWith('.html')) htmlFiles.push(p);
    else if (f.endsWith('.css')) cssFiles.push(p);
  }
})(root);

/* ---- content strippers ------------------------------------------------ */
/* Comments are not client-visible copy; script bodies are code. Both are
   removed before link extraction, id collection, and jargon scanning.
   (Keep the <script> opening tag so a src= attribute is still validated.) */
const stripComments = (c) => c.replace(/<!--[\s\S]*?-->/g, '');
const stripScripts = (c) => c.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2');
const clientVisible = (c) => stripScripts(stripComments(c));

/* ---- generic tag/attribute parser (quote-style tolerant) --------------- */
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'=`]+))/g;
function attrsOf(tagBody) {
  const out = {};
  for (const m of tagBody.matchAll(ATTR_RE)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/* ---- jargon rules ------------------------------------------------------ */
const JARGON = [
  { id: 'ICP', re: /\bICP\b/ },
  { id: 'defund', re: /\bdefund/i },
  { id: 'anti-fit', re: /anti-fit/i },
  { id: 'lorem', re: /lorem ipsum/i },
  { id: 'TODO', re: /\bTODO\b/ },
  { id: 'template-token', re: /\[(SUBJECT|DATE|ACCENT|AUDIENCE)\]/ },
  /* operator segmentation jargon — banned where a buyer reads it */
  { id: 'tier', re: /\btier(s|ed|ing)?\b/i, scope: /(^|\/)(website\/site|blog)\// },
];
const ALLOW_RE = /<!--\s*lint-allow:\s*([a-zA-Z-]+)\b[^>]*-->/g;

/* ---- collect ids per file (client-visible content only) ---------------- */
const ids = new Map(); // file -> Set(ids)
const docs = new Map(); // file -> raw content
for (const f of htmlFiles) {
  const c = readFileSync(f, 'utf8');
  docs.set(f, c);
  ids.set(f, new Set([...clientVisible(c).matchAll(/\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/g)]
    .map((m) => m[1] ?? m[2])));
}

const broken = [], anchors = [], external = [], renderFetch = [];
const jargon = [], allowDirectives = [], verifyGates = [];

/* elements whose external URL is fetched at render time */
const RENDER_TAGS = new Set(['link', 'script', 'img', 'iframe', 'video', 'audio', 'source', 'embed', 'track']);

function checkUrl(url, f, rel, tag, attrs) {
  if (!url || /^(mailto:|tel:|javascript:|data:|about:)/.test(url)) return;
  if (/^https?:\/\//.test(url)) {
    if (tag === 'a' || tag === 'area') { external.push(`${rel} → ${url}`); return; }
    if (tag === 'link' && /\bcanonical\b/i.test(attrs.rel || '')) return; /* SEO metadata, never fetched */
    if (RENDER_TAGS.has(tag)) renderFetch.push(`${rel} → ${url} (<${tag}>)`);
    else external.push(`${rel} → ${url}`);
    return;
  }
  if (url.startsWith('//')) { renderFetch.push(`${rel} → ${url} (protocol-relative <${tag}>)`); return; }
  const [path, hash] = url.split('#');
  let target = f;
  if (path) {
    target = resolve(dirname(f), decodeURIComponent(path));
    if (!existsSync(target)) { broken.push(`${rel} → ${url}`); return; }
  }
  if (hash && docs.has(target) && !ids.get(target).has(decodeURIComponent(hash)))
    anchors.push(`${rel} → ${url} (missing #${hash})`);
}

/* url(...) references inside CSS text (style attrs, <style> blocks, .css files) */
function checkCssUrls(cssText, baseFile, rel) {
  for (const m of cssText.matchAll(/url\(\s*(?:'([^']*)'|"([^"]*)"|([^)'"\s]+))\s*\)/g)) {
    const url = m[1] ?? m[2] ?? m[3];
    if (!url || /^(data:|#)/.test(url)) continue;
    if (/^https?:\/\/|^\/\//.test(url)) { renderFetch.push(`${rel} → ${url} (css url())`); continue; }
    const target = resolve(dirname(baseFile), decodeURIComponent(url.split('#')[0].split('?')[0]));
    if (!existsSync(target)) broken.push(`${rel} → ${url} (css url())`);
  }
}

for (const f of htmlFiles) {
  const raw = docs.get(f);
  const rel = relative(root, f).split(sep).join('/');
  const cScan = clientVisible(raw);

  /* per-file allow directives (read from raw comments, reported not hidden) */
  const allowed = new Set();
  for (const m of raw.matchAll(ALLOW_RE)) {
    allowed.add(m[1]);
    allowDirectives.push(`${rel}: lint-allow ${m[1]}`);
  }

  /* every tag with URL-bearing attributes */
  for (const m of cScan.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g)) {
    const tag = m[1].toLowerCase(), attrs = attrsOf(m[2]);
    if (attrs.href !== undefined) checkUrl(attrs.href, f, rel, tag, attrs);
    if (attrs.src !== undefined) checkUrl(attrs.src, f, rel, tag, attrs);
    if (attrs.poster !== undefined) checkUrl(attrs.poster, f, rel, tag, attrs);
    if (attrs.srcset !== undefined)
      for (const cand of attrs.srcset.split(','))
        checkUrl(cand.trim().split(/\s+/)[0], f, rel, tag, attrs);
    if (attrs.style) checkCssUrls(attrs.style, f, rel);
  }
  /* <style> blocks (script-strip leaves them intact) */
  for (const m of cScan.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))
    checkCssUrls(m[1], f, rel);

  /* jargon over client-visible text only, honoring scope + allow directives */
  for (const rule of JARGON) {
    if (rule.scope && !rule.scope.test(rel)) continue;
    const hits = cScan.match(new RegExp(rule.re.source, rule.re.flags + 'g')) || [];
    if (!hits.length) continue;
    if (allowed.has(rule.id)) { allowDirectives.push(`${rel}: "${hits[0]}" ×${hits.length} allowed (${rule.id})`); continue; }
    jargon.push(`${rel}: "${hits[0]}" ×${hits.length} (rule: ${rule.id})`);
  }
  const verifies = (cScan.match(/verify before publishing/gi) || []).length;
  if (verifies) verifyGates.push(`${rel}: ${verifies} gate(s)`);
}

/* shipped stylesheets: relative asset refs + render-time fetches */
for (const f of cssFiles) {
  const rel = relative(root, f).split(sep).join('/');
  checkCssUrls(stripComments(readFileSync(f, 'utf8')), f, rel);
}

const pass = broken.length === 0 && anchors.length === 0 && renderFetch.length === 0;
const report = {
  root, files: htmlFiles.length, cssFiles: cssFiles.length,
  brokenLinks: broken, brokenAnchors: anchors,
  renderTimeExternalFetches: renderFetch,
  externalLinks: external.slice(0, 80),
  externalLinkCount: external.length,
  jargon, allowDirectives, verifyGates,
  /* legacy combined field (older prompts/reports referenced it) */
  jargonAndFlags: [...jargon, ...verifyGates.map((v) => `${v} — [verify before publishing], intentional? list for operator`)],
  pass,
  passStrict: pass && jargon.length === 0,
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.pass ? 0 : 1);

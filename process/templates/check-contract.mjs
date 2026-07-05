#!/usr/bin/env node
/**
 * aiCRO engagement-contract linter — zero deps.
 *
 *   node check-contract.mjs <companyDir> [--stage build|qa] [--require]
 *
 * Enforces the per-engagement contract (`_work/contract.json`) DETERMINISTICALLY
 * — the binding gate stops being prompt memory. Schema + authoring guide:
 * process/templates/contract-schema.md. No contract file → pass with a note
 * (backward compatible) unless --require.
 *
 * Stations:
 *   · GATE — contract.gate.rules[], two deterministic rule types:
 *       forbid         {pattern, allow?, scope, severity, why}
 *                      pattern must not match; a match ALSO matching `allow` is
 *                      permitted (e.g. forbid /patent(ed|s| portfolio)/ allow
 *                      "patent-pending").
 *       requireContext {term, context, window, scope, severity, why}
 *                      every match of `term` must have `context` within
 *                      `window` chars — FAIL-CLOSED: a bare mention violates.
 *                      (e.g. a certification name may appear only in
 *                      honest-status framing.)
 *     Gate rules accept NO in-file allow directives — only the contract's own
 *     `allow` regex. Amend the contract (it is data), never the scanner.
 *   · NAMING — contract.naming.ndaGated[] names are blockers inside
 *     naming.publicScopes (default: the mock site + blog — content a client
 *     pastes onto the public web).
 *   · JARGON — contract.jargon.banned[] (engagement-specific additions to the
 *     universal list in check-links.mjs). <!-- lint-allow: --> directives work
 *     here (quoted evidence), and are always reported.
 *   · DEALMATH — every `.dealmath` strip:
 *       with data-check="a*b*c=d": the arithmetic is re-multiplied (0.5%
 *       tolerance for rounding) and the stated total must appear in the strip's
 *       visible text. Violations are blockers — wrong client-facing math.
 *       without data-check: best-effort text parse; unparseable strips are
 *       listed as advisories (add data-check — build agents must emit it).
 *   · CONSISTENCY (advisory) — every contract ICP name appears somewhere in
 *     analysis/; counts vs depth budget where declared.
 *
 * HTML is scanned client-visible only (comments + <script> bodies stripped);
 * markdown artifacts (_work/artifacts/*.md) are scanned raw at --stage build.
 *
 * Report JSON: {pass, violations[], advisories[], ...}; exit 1 if any
 * BLOCKER-severity violation.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const argv = process.argv.slice(2);
const root = resolve(argv[0] || '.');
const stage = argv.includes('--stage') ? argv[argv.indexOf('--stage') + 1] : 'qa';
const required = argv.includes('--require');

const out = (report, exit) => { console.log(JSON.stringify(report, null, 2)); process.exit(exit); };

const contractPath = join(root, '_work', 'contract.json');
if (!existsSync(contractPath)) {
  if (required) out({ root, contract: null, pass: false, violations: [{ rule: 'contract-missing', severity: 'blocker', file: '_work/contract.json', excerpt: 'no contract file', why: '--require set' }], advisories: [] }, 1);
  out({ root, contract: null, pass: true, note: 'no _work/contract.json — nothing to enforce (author one; see contract-schema.md)', violations: [], advisories: [] }, 0);
}
let contract;
try { contract = JSON.parse(readFileSync(contractPath, 'utf8')); }
catch (e) { out({ root, contract: contractPath, pass: false, violations: [{ rule: 'contract-invalid', severity: 'blocker', file: '_work/contract.json', excerpt: e.message, why: 'contract must parse' }], advisories: [] }, 1); }

/* ---- file walk --------------------------------------------------------- */
const files = []; // {abs, rel, kind: html|md}
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) {
      if (f === '.gstack') continue;
      if (f === '_work') continue; /* artifacts added explicitly below */
      if (f === 'chapters' && d.split(sep).pop() === 'book') continue; /* fragments — assembled book is scanned */
      walk(p);
    } else if (f.endsWith('.html')) files.push({ abs: p, rel: relative(root, p).split(sep).join('/'), kind: 'html' });
  }
})(root);
if (stage === 'build') {
  const art = join(root, '_work', 'artifacts');
  if (existsSync(art))
    for (const f of readdirSync(art))
      if (f.endsWith('.md')) files.push({ abs: join(art, f), rel: `_work/artifacts/${f}`, kind: 'md' });
}

/* ---- helpers ------------------------------------------------------------ */
const stripComments = (c) => c.replace(/<!--[\s\S]*?-->/g, '');
const stripScripts = (c) => c.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2');
const visible = (f, raw) => (f.kind === 'html' ? stripScripts(stripComments(raw)) : raw);
const globRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\u0001/g, '.*') + '$');
const inScope = (rel, scopes) => (scopes || ['**']).some((g) => globRe(g).test(rel));
const excerptAt = (text, i, len = 90) => text.slice(Math.max(0, i - 20), i + len).replace(/\s+/g, ' ').trim();

const violations = [], advisories = [];
const V = (rule, severity, rel, excerpt, why) => violations.push({ rule, severity, file: rel, excerpt, why });

const docs = files.map((f) => ({ ...f, raw: readFileSync(f.abs, 'utf8') }));
for (const d of docs) d.text = visible(d, d.raw);

/* ---- GATE --------------------------------------------------------------- */
/* attributedTo (optional, either rule type): the claim only counts as the
   SUBJECT's when this regex matches inside the SAME SENTENCE as the term —
   an article may honestly say a competitor is certified; the gate bans the
   subject claiming it. Sentence scoping keeps "rival X is cleared … where
   we're headed" from false-firing on the neighboring "we". */
const sentenceAround = (text, i, endI) => {
  const start = Math.max(0, i - 240);
  const win = text.slice(start, Math.min(text.length, endI + 240));
  const pos = i - start;
  /* sentence punctuation OR block-element boundaries end a "sentence";
     inline tags (<em>, <a>…) stay inside it */
  const BREAKS = ['. ', '! ', '? ', '</li', '<li', '</p', '<p', '</h', '<h', '</td', '<td', '</figcaption'];
  const before = win.slice(0, pos), after = win.slice(pos);
  let b = -1;
  for (const t of BREAKS) b = Math.max(b, before.lastIndexOf(t));
  let e = after.length;
  for (const t of BREAKS) { const j = after.indexOf(t, endI - i); if (j !== -1 && j < e) e = j; }
  return win.slice(b + 1, pos + e);
};
for (const rule of contract.gate?.rules || []) {
  const attributed = rule.attributedTo ? new RegExp(rule.attributedTo, 'i') : null;
  for (const d of docs) {
    if (!inScope(d.rel, rule.scope)) continue;
    if (rule.type === 'forbid') {
      const re = new RegExp(rule.pattern, (rule.flags || 'i') + 'g');
      const allow = rule.allow ? new RegExp(rule.allow, 'i') : null;
      for (const m of d.text.matchAll(re)) {
        if (attributed && !attributed.test(sentenceAround(d.text, m.index, m.index + m[0].length))) continue;
        const around = d.text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80);
        if (allow && allow.test(around)) continue;
        V(rule.id, rule.severity || 'blocker', d.rel, excerptAt(d.text, m.index), rule.why || '');
      }
    } else if (rule.type === 'requireContext') {
      const re = new RegExp(rule.term, (rule.flags || 'i') + 'g');
      const ctx = new RegExp(rule.context, 'i');
      const w = rule.window || 160;
      for (const m of d.text.matchAll(re)) {
        if (attributed && !attributed.test(sentenceAround(d.text, m.index, m.index + m[0].length))) continue;
        const around = d.text.slice(Math.max(0, m.index - w), m.index + m[0].length + w);
        if (!ctx.test(around))
          V(rule.id, rule.severity || 'blocker', d.rel, excerptAt(d.text, m.index),
            (rule.why || '') + ' (no qualifying context within ' + w + ' chars — fail-closed)');
      }
    } else {
      advisories.push({ rule: rule.id, file: '_work/contract.json', note: `unknown rule type "${rule.type}"` });
    }
  }
}

/* ---- NAMING (NDA-gated names in public scopes) -------------------------- */
const publicScopes = contract.naming?.publicScopes || ['analysis/website/site/**', 'analysis/blog/**'];
for (const name of contract.naming?.ndaGated || []) {
  const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
  for (const d of docs) {
    if (!inScope(d.rel, publicScopes)) continue;
    /* RAW scan: an NDA-gated name in a public file's source — even inside an
       HTML comment — ships to the public web when the client pastes the page */
    for (const m of d.raw.matchAll(re))
      V('nda-gated-name', 'blocker', d.rel, excerptAt(d.raw, m.index), `"${name}" is NDA-gated — never in public-web content (comments included: source is paste-able)`);
  }
}
for (const name of contract.naming?.requireCitation || []) {
  const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
  for (const d of docs)
    if (re.test(d.text) && !/https?:\/\//.test(d.text))
      advisories.push({ rule: 'citation-needed', file: d.rel, note: `"${name}" named with no URL anywhere in the file` });
}

/* ---- engagement JARGON (honors lint-allow directives, reported) --------- */
const ALLOW_RE = /<!--\s*lint-allow:\s*([a-zA-Z-]+)\b[^>]*-->/g;
for (const pat of contract.jargon?.banned || []) {
  const re = new RegExp(pat, 'gi');
  const ruleId = 'jargon:' + pat.replace(/\\b/g, '').replace(/[^a-zA-Z-]/g, '');
  for (const d of docs) {
    if (!inScope(d.rel, contract.jargon?.scope)) continue;
    const allowed = new Set([...d.raw.matchAll(ALLOW_RE)].map((m) => m[1]));
    for (const m of d.text.matchAll(re)) {
      if (allowed.has(ruleId.split(':')[1]) || allowed.has(m[0])) {
        advisories.push({ rule: ruleId, file: d.rel, note: `"${m[0]}" allowed by in-file directive — operator should confirm` });
        continue;
      }
      V(ruleId, 'major', d.rel, excerptAt(d.text, m.index), 'engagement-banned term');
    }
  }
}

/* ---- DEALMATH ------------------------------------------------------------ */
const num = (s) => parseFloat(String(s).replace(/[,$\s]/g, ''));
for (const d of docs.filter((x) => x.kind === 'html')) {
  for (const m of d.raw.matchAll(/<(div|p|span)\b([^>]*class="[^"]*\bdealmath\b[^"]*"[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const attrs = m[2], inner = m[3];
    const textOnly = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const dc = attrs.match(/data-check\s*=\s*"([^"]+)"/);
    if (dc) {
      const eq = dc[1].match(/^([\d.,*\s%]+)=([\d.,]+)$/);
      if (!eq) { V('dealmath', 'blocker', d.rel, dc[1], 'data-check must be "a*b[*c]=total"'); continue; }
      const factors = eq[1].split('*').map((t) => t.includes('%') ? num(t) / 100 : num(t));
      const product = factors.reduce((a, b) => a * b, 1);
      const total = num(eq[2]);
      if (!(Math.abs(product - total) <= Math.max(1, total * 0.005)))
        V('dealmath', 'blocker', d.rel, `${dc[1]} → computes ${Math.round(product * 100) / 100}`, 'stated total does not re-multiply');
      else if (!textOnly.replace(/[,]/g, '').includes(String(eq[2]).replace(/[,]/g, '')))
        advisories.push({ rule: 'dealmath-text', file: d.rel, note: `data-check total ${eq[2]} not visible in strip text — keep them in sync` });
    } else {
      /* legacy strip — best-effort: "$A × B ... ≈ $C" with no extra factors */
      const t = textOnly.replace(/,/g, '');
      const simple = t.match(/^~?\$?([\d.]+)(?:\/\w+)?\s*[×x]\s*~?([\d.]+)\b[^×x≈=]*[≈=]\s*~?\$?([\d.]+)/);
      if (simple) {
        const [, a, b, c] = simple.map(num);
        if (!(Math.abs(a * b - c) <= Math.max(1, c * 0.01)))
          V('dealmath', 'major', d.rel, textOnly.slice(0, 100), `parsed ${a}×${b}=${a * b}, stated ${c} — re-check or add data-check`);
      } else {
        advisories.push({ rule: 'dealmath-unparseable', file: d.rel, note: textOnly.slice(0, 90) + ' — add data-check="a*b=total"' });
      }
    }
  }
}

/* ---- CONSISTENCY (advisory) ---------------------------------------------- */
for (const icp of contract.icps || []) {
  const hit = docs.some((d) => d.rel.startsWith('analysis/') && d.text.includes(icp.name));
  if (!hit) advisories.push({ rule: 'icp-missing', file: 'analysis/', note: `contract ICP "${icp.name}" not found in any deliverable` });
}
if (contract.depth?.postsPerIcp && existsSync(join(root, 'analysis', 'blog'))) {
  for (const icp of contract.icps || []) {
    const dir = join(root, 'analysis', 'blog', icp.slug);
    const n = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.html')).length : 0;
    if (n && n < contract.depth.postsPerIcp)
      advisories.push({ rule: 'depth-blog', file: `analysis/blog/${icp.slug}`, note: `${n}/${contract.depth.postsPerIcp} posts` });
  }
}

const blockers = violations.filter((v) => v.severity === 'blocker');
/* natural exit (exitCode, not process.exit) so a large report always flushes */
console.log(JSON.stringify({
  root, stage, contract: relative(root, contractPath),
  files: files.length,
  violations, advisories,
  counts: { blockers: blockers.length, majors: violations.length - blockers.length, advisories: advisories.length },
  pass: violations.length === 0,
}, null, 2));
process.exitCode = blockers.length ? 1 : 0;

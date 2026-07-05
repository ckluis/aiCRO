#!/usr/bin/env node
/**
 * aiCRO deterministic-tool regression suite — zero deps.
 *
 *   node process/templates/tests/run.mjs
 *
 * The pipeline's weaker executing models lean entirely on check-links.mjs,
 * build-book.mjs, build-preview.mjs, and check-contract.mjs being RIGHT and
 * LOUD. Every case here is a real failure mode found by the 2026-07 audit
 * (ADR-001): silent tolerance, false positives, $-metacharacter corruption,
 * exit codes that lied. Run after any change to the templates. Exit 1 on any
 * failed assertion.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const T = dirname(dirname(fileURLToPath(import.meta.url))); // templates/
const base = mkdtempSync(join(tmpdir(), 'aicro-tests-'));
let passed = 0, failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.error(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};
const run = (script, ...args) => {
  const r = spawnSync(process.execPath, [join(T, script), ...args], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))); } catch { /* not json */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
};
const fx = (name, files) => {
  const d = join(base, name);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(d, dirname(rel)), { recursive: true });
    writeFileSync(join(d, rel), content);
  }
  return d;
};

/* ================= check-links ================= */
console.log('check-links.mjs');
{
  const d = fx('cl-quotes', {
    'a.html': `<html><body>
      <a href='missing-sq.html'>x</a>
      <a href=missing-uq.html>x</a>
      <a href="missing-dq.html">x</a>
      <img srcset="missing-1x.png 1x, missing-2x.png 2x" alt="">
      <video poster="missing-poster.png"></video>
      <div style="background:url('missing-bg.png')"></div>
      </body></html>`,
  });
  const { json } = run('check-links.mjs', d);
  const b = json.brokenLinks.join(' ');
  ok('single-quoted broken link caught', b.includes('missing-sq.html'));
  ok('unquoted broken link caught', b.includes('missing-uq.html'));
  ok('double-quoted broken link caught', b.includes('missing-dq.html'));
  ok('srcset candidates caught', b.includes('missing-1x.png') && b.includes('missing-2x.png'));
  ok('poster caught', b.includes('missing-poster.png'));
  ok('inline-style url() caught', b.includes('missing-bg.png'));
}
{
  const d = fx('cl-comments', {
    'a.html': `<html><body>
      <!-- <a href="ghost.html">commented link</a> -->
      <!-- <div id="phantom"></div> -->
      <a href="#phantom">anchor into a comment-only id</a>
      <script>var s = '<a href="js-string.html">' + x;</script>
      </body></html>`,
  });
  const { json } = run('check-links.mjs', d);
  ok('commented-out link NOT a false positive', json.brokenLinks.length === 0, JSON.stringify(json.brokenLinks));
  ok('comment-only id does NOT satisfy an anchor', json.brokenAnchors.some(a => a.includes('#phantom')));
}
{
  const d = fx('cl-fetch', {
    'a.html': `<html><head><link rel="canonical" href="https://x.com/a"></head><body>
      <iframe src="https://evil.example/embed"></iframe>
      <video src="https://cdn.example/v.mp4"></video>
      <a href="https://cite.example/source">a real citation</a>
      </body></html>`,
    'shared/b.css': `.x { background-image: url(https://cdn.example/bg.png); } .y { background: url(missing-asset.png); }`,
  });
  const { json } = run('check-links.mjs', d);
  const rf = json.renderTimeExternalFetches.join(' ');
  ok('iframe external = render fetch', rf.includes('evil.example'));
  ok('video external = render fetch', rf.includes('cdn.example/v.mp4'));
  ok('css url(http) = render fetch', rf.includes('cdn.example/bg.png'));
  ok('css url(relative missing) = broken link', json.brokenLinks.some(b => b.includes('missing-asset.png')));
  ok('canonical link NOT a fetch', !rf.includes('x.com/a'));
  ok('outbound <a> citation NOT a fetch', !rf.includes('cite.example') && json.externalLinkCount === 1);
}
{
  const d = fx('cl-jargon', {
    'website/site/index.html': `<html><body><p>Choose a tier that fits.</p></body></html>`,
    'analysis/book/index.html': `<html><body><p>Tier language is fine in the book scope-wise; but ICP is not.</p></body></html>`,
    'blog/post.html': `<html><body><!-- lint-allow: lorem — quoting the live site's defect -->
      <p>The old page still reads "lorem ipsum" today.</p></body></html>`,
  });
  const { json } = run('check-links.mjs', d);
  const j = json.jargon.join(' ');
  ok('"tier" flagged in mock-site scope', j.includes('website/site/index.html'));
  ok('"tier" NOT flagged outside site/blog scope', !j.includes('Tier language'));
  ok('"ICP" flagged everywhere', j.includes('rule: ICP'));
  ok('lint-allow directive suppresses + reports', !j.includes('lorem') && json.allowDirectives.length >= 2);
  ok('passStrict false with jargon, pass true', json.pass === true && json.passStrict === false);
}

/* ================= build-book ================= */
console.log('build-book.mjs');
const META = '{"subject":"X","title":"T","date":"d","version":"v1"}';
const CH = (id, num, title, extra = '', attrOrder = null) => {
  const attrs = attrOrder || `class="chapter" id="${id}" data-num="${num}" data-title="${title}" data-part="P1"`;
  return `<section ${attrs}>\n<h2 id="${id}-a">${title} section</h2>${extra}\n</section>`;
};
{
  const d = fx('bb-order', {
    'meta.json': META,
    'chapters/ch-01.html': CH('ch-01', '1', 'Normal'),
    'chapters/ch-02.html': CH('ch-02', '2', 'Reordered', '',
      `data-num="2" class="chapter" id="ch-02" data-title="Reordered" data-part="P1"`),
  });
  const { code, json } = run('build-book.mjs', d);
  ok('reordered attributes still parsed', code === 0 && json && json.chapters.length === 2, JSON.stringify(json?.chapters));
}
{
  const d = fx('bb-drop', {
    'meta.json': META,
    'chapters/ch-01.html': CH('ch-01', '1', 'Good'),
    'chapters/ch-02.html': `<section class="section" id="ch-02"><h2 id="x">Not a chapter</h2></section>`,
  });
  const { code, err } = run('build-book.mjs', d);
  ok('non-conforming fragment DIES loudly (was: silent TOC drop)', code === 1 && err.includes('ch-02.html'));
}
{
  const d = fx('bb-h2', {
    'meta.json': META,
    'chapters/ch-01.html': `<section class="chapter" id="ch-01" data-num="1" data-title="T" data-part="P1"><h2>no id</h2></section>`,
  });
  const { code, err } = run('build-book.mjs', d);
  ok('h2 without id DIES (was: silent TOC omission)', code === 1 && err.includes('no id'));
}
{
  const d = fx('bb-dollar', {
    'meta.json': META,
    'chapters/ch-01.html': CH('ch-01', '1', 'Money', `\n<p>costs run $$ to $$$ per job; regex text $& and $\` survive</p>`),
  });
  const { code } = run('build-book.mjs', d);
  const out = readFileSync(join(d, 'index.html'), 'utf8');
  ok('$$ / $& / $` survive assembly verbatim', code === 0 && out.includes('costs run $$ to $$$ per job') && out.includes('$& and $`'));
}
{
  const d = fx('bb-token', {
    'meta.json': META,
    'chapters/ch-01.html': CH('ch-01', '1', 'Tok', `\n<p>Deposit due {{DATE}}.</p>`),
  });
  const { code, err } = run('build-book.mjs', d);
  ok('leftover {{TOKEN}} in a fragment DIES', code === 1 && err.includes('{{DATE}}'));
}
{
  const d = fx('bb-exnum', {
    'meta.json': META,
    'chapters/ch-01.html': CH('ch-01', '1', 'Ex', `
<figure class="exhibit" id="ex-one"><figcaption><span class="exnum"></span>One</figcaption></figure>
<figure class="exhibit" id="ex-two"><figcaption>MISSING EXNUM SPAN</figcaption></figure>`),
  });
  const { code, err } = run('build-book.mjs', d);
  ok('exhibit/exnum count mismatch DIES (was: warn + skewed numbering)', code === 1 && /2 exhibits but 1/.test(err));
}
{
  const d = fx('bb-shell-collide', {
    'meta.json': META,
    'chapters/ch-01.html': CH('ch-01', '1', 'Collide', `\n<div id="cover">clashes with the shell's cover-slab id</div>`),
  });
  const { code, err } = run('build-book.mjs', d);
  ok('fragment id colliding with shell id DIES', code === 1 && err.includes('duplicate ids'), err.slice(0, 120));
}

/* ================= build-preview ================= */
console.log('build-preview.mjs');
const SITE = (note) => `<html><head><link href="shared/brand.css" rel='stylesheet'></head>
<body><section data-note='${note}'>x</section><p>tiers: $$ and $$$</p></body></html>`;
{
  const d = fx('bp-ok', {
    'site/index.html': SITE('hero'),
    'site/shared/brand.css': 'body{color:#111}',
    'annotations.json': JSON.stringify({ subject: 'X', domain: 'x.com', pages: [
      { id: 'home', file: 'index.html', title: 'Home', notes: [{ section: 'hero', what: 'w', why: 'y' }] }] }),
  });
  const { code, json } = run('build-preview.mjs', d);
  const html = readFileSync(join(d, 'preview.html'), 'utf8');
  ok('href-first + single-quote stylesheet link inlined', code === 0 && html.includes('color:#111') && !/\<link href="shared/.test(html));
  ok('clean run exits 0 with problems=0', code === 0 && json.problems === 0);
  ok('$$ in page content survives into payload', html.includes('tiers: $$ and $$$'));
}
{
  const d = fx('bp-orphan', {
    'site/index.html': SITE('hero') ,
    'site/shared/brand.css': 'body{}',
    'annotations.json': JSON.stringify({ subject: 'X', domain: 'x.com', pages: [
      { id: 'home', file: 'index.html', title: 'Home', notes: [{ section: 'hero', what: 'w', why: 'y' }, { section: 'ghost', what: 'w', why: 'y' }] }] }),
  });
  const { code, err } = run('build-preview.mjs', d);
  ok('annotation problems exit 1 (was: exit 0)', code === 1 && err.includes('ghost'), `code=${code}`);
  ok('preview still written for inspection', existsSync(join(d, 'preview.html')));
}

/* ================= check-contract (P2 — skipped until present) ========= */
if (existsSync(join(T, 'check-contract.mjs'))) {
  console.log('check-contract.mjs');
  const contract = JSON.stringify({
    version: 1,
    engagement: { slug: 'fx', subject: 'Fixture Co', domain: 'fx.example', date: '2026-07-02' },
    modes: { sensitive: true, costTier: 'standard', sizeTier: 'S' },
    gate: { rules: [
      { id: 'no-clearance-claim', type: 'requireContext', term: '\\bCertifiedSecure\\b',
        context: 'designed (for|toward)|path to|committed to|not (yet )?certified', window: 120,
        scope: ['analysis/**', 'open-me.html'], severity: 'blocker', why: 'not certified' },
      { id: 'patent-pending-only', type: 'forbid', pattern: '\\bpatent(ed\\b|s\\b| portfolio)',
        allow: 'patent-pending', scope: ['analysis/**'], severity: 'blocker', why: 'one filing, pending' },
    ] },
    jargon: { banned: [], scope: ['analysis/**'] },
    icps: [{ slug: 'main', name: 'Main Group', rank: 1, primary: true, gtmDepth: 'full',
             dealMath: { deal: [100, 200], perYear: [10, 10], marginPct: [50, 50], annual: [500, 1000] } }],
    depth: {}, naming: { ndaGated: ['SecretCorp'], publicScopes: ['analysis/website/site/**', 'analysis/blog/**'] },
  });
  const d = fx('cc-gate', {
    '_work/contract.json': contract,
    'analysis/book/index.html': `<html><body>
      <p>We are CertifiedSecure and ship today.</p>
      <p>Our platform is patented across a patent portfolio.</p>
      <div class="dealmath" data-check="150*10*0.5=750">$150 × 10/yr × 50% ≈ $750/yr</div>
      <div class="dealmath" data-check="150*10*0.5=999">$150 × 10/yr × 50% ≈ $999/yr</div>
      </body></html>`,
    'analysis/website/site/index.html': `<html><body><p>Trusted by SecretCorp.</p>
      <p>We are designed toward CertifiedSecure and are not yet certified.</p></body></html>`,
  });
  const { code, json } = run('check-contract.mjs', d);
  const ids = (json?.violations || []).map(v => v.rule);
  ok('bare clearance-style claim = blocker', ids.includes('no-clearance-claim'));
  ok('honest-status framing near context allowed', !(json?.violations || []).some(v => v.rule === 'no-clearance-claim' && v.file.includes('website')));
  ok('"patented"/"portfolio" forbidden, patent-pending allowed', ids.includes('patent-pending-only'));
  ok('NDA-gated name in public scope = blocker', ids.includes('nda-gated-name'));
  ok('bad data-check strip caught', ids.includes('dealmath'), JSON.stringify(json?.violations?.filter(v => v.rule === 'dealmath')));
  ok('good data-check strip clean', (json?.violations || []).filter(v => v.rule === 'dealmath').length === 1);
  ok('blockers exit 1', code === 1);
} else {
  console.log('check-contract.mjs — not present yet (P2), skipped');
}

/* ================= summary ================= */
rmSync(base, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

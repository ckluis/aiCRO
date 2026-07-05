// aiCRO phase 02b — blogs. Run via Workflow({scriptPath, args}) AFTER 02-build.
// args: { root, slug, date, subject, domain, accent,
//         icps: [{slug,name,rank,primary,gtmDepth,annualValue}],  ← from 01-strategy result
//         postsPerIcp?: number,   ← override (default: full ICP→5, light→3)
//         author?: string,        ← byline; default "<subject> Team" if no verified person
//         costTier?: 'economy'|'standard'|'premium',  ← tier routing (omit = session tier)
//         concurrency?: number }  ← default 1 (one agent at a time; session-limit safe)
// Produces a publish-ready content library under companies/<slug>/analysis/blog/.
//
// HARDENED (ADR-001): the engagement contract's gate is injected into every
// prompt; the PLANNER MUST emit a per-post `framing` field (the content-safety
// discipline that recovered a policy-blocked article in the live dual-use run —
// now a schema requirement, not frontier-model heroics); a failed writer is
// retried ONCE with its framing re-asserted; the link/contract gate at the end
// is computed in code from the tools' own JSON.
export const meta = {
  name: 'aicro-02b-blogs',
  description: 'aiCRO blogs: expand each customer group\'s content concepts into full, publishable articles + a content hub — framed, gated, post-checked',
  phases: [
    { title: 'Foundation', detail: 'contract load, copy site brand + blog layer, list site pages' },
    { title: 'Plan', detail: 'per-group blog plan with REQUIRED per-post framing' },
    { title: 'Write', detail: 'one agent per article, reframe-on-retry, post-conditions' },
    { title: 'Assemble', detail: 'content hub, cover card, code-computed link/contract gate' },
  ],
}

const ARGS = (typeof args === "string" ? JSON.parse(args) : (args || {}))
const { root, slug, date, subject, domain, accent = '#B3471D', icps,
        postsPerIcp, author, concurrency = 1, costTier } = ARGS
if (!root || !slug || !date || !subject || !domain || !icps?.length) {
  throw new Error('args {root, slug, date, subject, domain, icps[]} required')
}
const C = `${root}/companies/${slug}`
const AN = `${C}/analysis`
const BLOG = `${AN}/blog`
const SITE = `${AN}/website/site`
const A = `${C}/_work/artifacts`
const T = `${root}/process/templates`

/* ================= hardening kit ================= */
const TIERS = {
  runner: { economy: ['haiku', 'low'], standard: ['haiku', 'low'], premium: ['haiku', 'low'] },
  fix: { economy: ['haiku', 'low'], standard: ['sonnet', 'low'], premium: ['sonnet', 'medium'] },
  write: { economy: ['sonnet', 'medium'], standard: ['sonnet', 'medium'], premium: ['opus', 'high'] },
  reason: { economy: ['sonnet', 'high'], standard: ['opus', 'high'], premium: ['opus', 'high'] },
  judge: { economy: ['sonnet', 'high'], standard: ['opus', 'high'], premium: ['opus', 'high'] },
}
const m = (cls) => costTier && TIERS[cls]?.[costTier]
  ? { model: TIERS[cls][costTier][0], effort: TIERS[cls][costTier][1] } : {}
const RUN = {
  type: 'object',
  properties: { stdout: { type: 'string', description: 'the full stdout, verbatim — no summary, no fixes' } },
  required: ['stdout'],
}
async function runTool(cmd, label) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await agent(`Run this EXACT command and return its complete stdout verbatim in "stdout".
Do not summarize, do not fix anything, do not run anything else. If stdout is
empty, re-run with 2>&1 and return that.\n\n${cmd}`, { label, schema: RUN, ...m('runner') })
    const s = r?.stdout ?? ''
    const a = s.indexOf('{'), b = s.lastIndexOf('}')
    if (a !== -1 && b > a) { try { return JSON.parse(s.slice(a, b + 1)) } catch { /* retry */ } }
  }
  return null
}
async function verifyFiles(paths, minBytes, label) {
  const cmd = `for f in ${paths.map((p) => `"${p}"`).join(' ')}; do if [ -f "$f" ]; then wc -c "$f"; else echo "0 MISSING:$f"; fi; done`
  const r = await agent(`Run this EXACT shell command and return its complete output verbatim in "stdout" (one line per file, no commentary):\n\n${cmd}`,
    { label, schema: RUN, ...m('runner') })
  const lines = (r?.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean)
  const bad = []
  for (const p of paths) {
    const line = lines.find((l) => l.endsWith(p) || l.includes(`MISSING:${p}`))
    const bytes = line ? parseInt(line, 10) : NaN
    if (!line || Number.isNaN(bytes) || line.includes('MISSING:')) bad.push({ file: p, problem: 'missing' })
    else if (bytes < minBytes) bad.push({ file: p, problem: `only ${bytes} bytes (< ${minBytes})` })
  }
  return bad
}
const ledger = []
async function runChunked(jobs, tag) {
  const out = []
  const step = Math.max(1, Number(concurrency) || 1)
  for (let i = 0; i < jobs.length; i += step) {
    const part = await parallel(jobs.slice(i, i + step).map((j) => () => j.thunk()))
    for (let k = 0; k < part.length; k++) {
      const job = jobs[i + k]
      if (part[k] === null && job.reframe) {
        log(`${tag}: ${job.name} failed — one retry with framing re-asserted`)
        part[k] = await job.thunk(job.reframe)
        if (part[k] === null) ledger.push({ batch: tag, job: job.name })
      } else if (part[k] === null) {
        ledger.push({ batch: tag, job: job.name })
      }
      out.push(part[k])
    }
    log(`${tag}: ${out.filter(Boolean).length}/${jobs.length} done`)
  }
  const lost = out.filter((x) => x === null).length
  if (lost >= 3 && lost > jobs.length * 0.2)
    throw new Error(`${tag}: ${lost}/${jobs.length} failed after retry — resume with resumeFromRunId (ledger: ${JSON.stringify(ledger)})`)
  return out
}
const J = (name, fn, reframe) => ({ name, reframe, thunk: (prefix = '') => fn(prefix) })

/* ================= schemas ================= */
const CONTRACT_LOAD = {
  type: 'object',
  properties: {
    exists: { type: 'boolean' },
    contractJson: { type: 'string', description: 'the COMPLETE file content, verbatim' },
  },
  required: ['exists'],
}
const FOUND = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    sitePages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'e.g. "for-defense.html"' },
          title: { type: 'string', description: 'nav/tab label' },
          path: { type: 'string', description: 'pretty URL path, e.g. "/for-defense"' },
        },
        required: ['file', 'title'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['ok', 'sitePages'],
}
const PLAN = {
  type: 'object',
  properties: {
    icp: { type: 'string' }, group: { type: 'string' },
    posts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'kebab-case, url-safe, <=6 words' },
          title: { type: 'string' },
          dek: { type: 'string', description: 'one-sentence standfirst' },
          metaDescription: { type: 'string', description: '<=155 chars' },
          stage: { type: 'string', enum: ['Awareness', 'Consideration', 'Decision'] },
          targetQuery: { type: 'string' },
          angle: { type: 'string' },
          outline: { type: 'array', items: { type: 'string' }, description: '5-8 H2 beats' },
          framing: { type: 'string', description: 'REQUIRED content-safety + register contract for the WRITER: the buyer\'s civilian/professional job this post serves, the register to write in, which claims are gated (cite the contract rules that apply), and what the post must NOT touch. 3-6 sentences. This is what keeps a legitimate post from reading as (or being) policy-adjacent in a sensitive engagement.' },
          internalLinkFile: { type: 'string', description: 'one rebuilt-site page filename to convert toward' },
          internalLinkLabel: { type: 'string' },
          excerpt: { type: 'string', description: '1-2 sentence card excerpt for the hub' },
          readMin: { type: 'number' },
        },
        required: ['slug', 'title', 'dek', 'metaDescription', 'stage', 'outline', 'framing', 'internalLinkFile', 'excerpt'],
      },
    },
  },
  required: ['icp', 'group', 'posts'],
}
const WRITE = {
  type: 'object',
  properties: {
    file: { type: 'string' }, title: { type: 'string' }, slug: { type: 'string' },
    summary: { type: 'string' }, wordcount: { type: 'number' },
    flags: { type: 'array', items: { type: 'string' } },
  },
  required: ['file', 'title', 'slug', 'wordcount'],
}
const OUT = {
  type: 'object',
  properties: {
    file: { type: 'string' }, summary: { type: 'string' },
    pass: { type: 'boolean' },
    findings: { type: 'array', items: { type: 'string' } },
  },
  required: ['file', 'summary'],
}

/* ================= Foundation ================= */
phase('Foundation')
const contractLoad = await agent(`Read the file ${C}/_work/contract.json.
If it does not exist, return {exists:false}. If it exists, return
{exists:true, contractJson:"<the complete file content, verbatim>"}.
Do not edit, reformat, or comment on it.`, { label: 'blog:contract-load', schema: CONTRACT_LOAD, ...m('runner') })
let contract = null, gateBlock = '', reframeHints = {}
if (contractLoad?.exists && contractLoad.contractJson) {
  try { contract = JSON.parse(contractLoad.contractJson) } catch { log('WARNING: contract.json did not parse — blogs run ungated') }
}
if (contract) {
  gateBlock = `\nBINDING GATE (machine-enforced by check-contract.mjs — a violation FAILS this phase):
${(contract.gate?.rules || []).map((r) => `- [${r.id}] ${r.why}`).join('\n')}
${contract.naming?.ndaGated?.length ? `- NDA-gated names — NEVER in blog output, comments included: ${contract.naming.ndaGated.join(', ')}` : ''}
${contract.modes?.sensitive ? `- SENSITIVE ENGAGEMENT. Register: ${contract.contentSafety?.framingRegister || 'conservative, claims-verified'}` : ''}\n`
  reframeHints = contract.contentSafety?.reframeHints || {}
  log(`contract loaded: ${(contract.gate?.rules || []).length} gate rules`)
} else {
  log('no engagement contract — blogs run ungated (author _work/contract.json)')
}

const PREAMBLE = `You are a content build agent in the aiCRO pipeline (${subject}, ${date}).
The blog is a PUBLISHABLE content library — the client can paste these articles onto
their real site as-is. It must match the rebuilt site exactly: it reuses the site's
own brand.css plus a reading layer (blog.css). MANDATORY first reads: ${T}/blog.css
(know the article classes cold) and the files named in your task.
HARD RULES: system fonts only, zero network requests at render (canonical + JSON-LD
schema.org are metadata, not fetches; source citations are real outbound <a> links +
a Sources list — that is how a real blog cites, and they are fine); no operator jargon
in anything a reader sees (write "customer group" not ICP; never "defund"/"anti-fit"/
"tier"/"lorem"/"TODO"); no leftover [BRACKET] tokens; every visual a finished element
(a gradient .figure with an inline SVG — never an empty box or a "[photo]" caption);
author avatars are initials monograms, never a face. Evidence discipline: every
factual claim traceable to the fact base or the GTM kit and cited in Sources; NEVER
disclose patent-pending specifics, controlled/ITAR-sensitive technical detail, or
unverified [verify before publishing] claims.${gateBlock}
Write the file, return ONLY the manifest.`

const byline = author || contract?.naming?.byline || `${subject} Team`

const [found] = await runChunked([
  J('foundation', () => agent(`${PREAMBLE}
Task: stand up the blog deliverable scaffolding.
1. mkdir -p ${BLOG}/shared and one directory per customer group:
   ${icps.map(i => `${BLOG}/${i.slug}`).join('  ')}
2. Match the rebuilt site's brand — copy its stylesheet:
   cp ${SITE}/shared/brand.css ${BLOG}/shared/brand.css
   If ${SITE}/shared/brand.css does NOT exist, STOP and return ok:false with a
   summary saying 02-build must run first.
3. Copy the blog reading layer:  cp ${T}/blog.css ${BLOG}/shared/blog.css
4. Read ${SITE}/index.html and list every published page in ${SITE}/*.html.
   Return sitePages:[{file, title (its nav label), path (its canonical/nav path)}].
Return {ok, sitePages, summary}.`, { label: 'blog:foundation', schema: FOUND, ...m('runner') })),
], 'foundation')
if (!found?.ok || !found.sitePages?.length) {
  throw new Error('blog foundation failed (is 02-build done? does brand.css exist?): ' + (found?.summary || 'no result'))
}
const sitePages = found.sitePages
const pageMenu = sitePages.map(p => `${p.file} ("${p.title}")`).join(', ')
log(`foundation ready · ${sitePages.length} site pages available for internal links`)

/* ================= Plan ================= */
phase('Plan')
const planJobs = icps.map(icp => {
  const n = postsPerIcp || (icp.gtmDepth === 'light' ? 3 : 5)
  return J(`plan:${icp.slug}`, () => agent(`You are a content strategist (aiCRO ${slug}, ${subject}).
Plan the blog set for the customer group "${icp.name}" (priority rank ${icp.rank}${icp.primary ? ', the PRIMARY group' : ''}).
MANDATORY reads: ${A}/09-gtm-${icp.slug}.md (its Blog/content concepts section AND
the marketing angles, messaging matrix, and audience definition), ${A}/04-positioning.md
(thesis, hero, moat, the owner's voice), ${C}/_work/fact-base.md (the real,
citable evidence + the [verify before publishing] register — never invent proof)${contract ? `,
and ${C}/_work/contract.json (the machine-enforced claims gate)` : ''}.
Produce a publish-ready plan of ${n} posts for THIS group, in priority order. Start
from the §6 concepts already in the GTM kit; if there are fewer than ${Math.min(3, n)},
add buyer-journey-balanced posts that advance the kit's angles. Spread across
Awareness / Consideration / Decision (don't make them all one stage).
Per post: slug (kebab, url-safe), title (a real headline a buyer clicks — specific,
outcome- or question-led, not "What is X" unless that IS the query), dek (one-sentence
standfirst), metaDescription (<=155 chars), stage, targetQuery, angle (the named
angle/force it advances), outline (5-8 H2 beats — detailed enough that a writer needs
no further research; mark where a cited number is required),
framing (REQUIRED — the writer's content-safety + register contract: name the buyer's
civilian/professional job this post serves${reframeHints[icp.slug] ? `; for this group: ${reframeHints[icp.slug]}` : ''};
the register; which contract gate rules bite on this topic and how the post stays
inside them; what the post must NOT touch. A post whose framing is honest agronomy/
procurement-explainer/buyer-education reads as exactly that — write the framing so a
careful writer cannot drift into policy-adjacent or gate-violating territory),
internalLinkFile (the ONE most relevant rebuilt-site page to convert toward — MUST be
one of: ${pageMenu}), internalLinkLabel, excerpt (1-2 sentences for the hub card),
readMin (estimate).
Return {icp:"${icp.slug}", group:"${icp.name}", posts:[...]}.`,
    { label: `blog-plan:${icp.slug}`, phase: 'Plan', schema: PLAN, ...m('reason') }))
})
const plans = (await runChunked(planJobs, 'plan')).filter(Boolean)
if (!plans.length) throw new Error('all blog planners failed')
const totalPlanned = plans.reduce((n, p) => n + (p.posts?.length || 0), 0)
log(`planned ${totalPlanned} posts across ${plans.length} groups`)

/* ================= Write ================= */
phase('Write')
const writeJobs = []
const expectedArticles = []
for (const plan of plans) {
  const icp = icps.find(i => i.slug === plan.icp) || { slug: plan.icp, name: plan.group }
  const siblings = plan.posts.map(p => `${p.slug}.html → "${p.title}"`).join('; ')
  for (const post of plan.posts) {
    const stageClass = (post.stage || 'Awareness').toLowerCase()
    const linkFile = sitePages.find(s => s.file === post.internalLinkFile)?.file || 'index.html'
    expectedArticles.push(`${BLOG}/${icp.slug}/${post.slug}.html`)
    const reframe = `\nRETRY NOTE — the previous attempt did not complete. Re-read the FRAMING below
and hold to it strictly: this is a legitimate, civilian, buyer-education piece.
Write only within the framing's register and scope.\n`
    writeJobs.push(J(`write:${icp.slug}/${post.slug}`, (retryNote) => agent(`${PREAMBLE}${retryNote}
Task: write the FULL, publishable article ${BLOG}/${icp.slug}/${post.slug}.html for
${subject}'s "${plan.group}" audience. Finished, sendable content — 900-1,500 words in
the OWNER'S voice (study the voice in ${A}/04-positioning.md and the existing-content
notes in ${C}/_work/fact-base.md).
FRAMING (your content-safety + register contract — hold to it):
${post.framing}
READ FIRST (in order): ${T}/blog.css (the article classes you must use), then
${SITE}/index.html — REUSE its <nav> and <footer> markup, but FIX every relative path:
this page sits two levels below the site root, so a site link "${linkFile}" becomes
"../../website/site/${linkFile}", the brand logo → "../../website/site/index.html".
Then read ${A}/09-gtm-${icp.slug}.md and ${C}/_work/fact-base.md for substance + citable evidence.

PAGE CONTRACT:
- <head>: charset, viewport, <title>${post.title} — ${subject}</title>,
  <meta name="description" content="${(post.metaDescription || '').replace(/"/g, "'")}">,
  <link rel="canonical" href="https://${domain}/blog/${icp.slug}/${post.slug}">,
  and ONE <script type="application/ld+json"> with an Article (headline, description,
  author Organization "${subject}", publisher "${subject}", datePublished "${date}")
  + a BreadcrumbList (Home / Blog / "${plan.group}" / this post).
- Stylesheets, in this order and nothing else:
  <link rel="stylesheet" href="../shared/brand.css">
  <link rel="stylesheet" href="../shared/blog.css">
- Body: the site <nav> (paths fixed) → <main class="blog-main"> → <article class="article">:
    · .crumbs breadcrumb: Home (../../website/site/index.html) › Blog (../index.html) › ${plan.group}
    · .article-head: .article-eyebrow (a <span class="grp">${plan.group}</span> +
      <span class="stage-tag ${stageClass}">${post.stage}</span>), <h1>${post.title}</h1>,
      <p class="dek">${(post.dek || '').replace(/"/g, "'")}</p>,
      .article-meta (<span class="by">${byline}</span> · ${date} · ${post.readMin || 6} min read)
    · a .keytakeaways box high up (an h2 "Key takeaways" + 3-5 bullets)
    · .prose reading column: expand the outline below into H2 sections of real prose;
      include at least one <blockquote class="pullquote"> and a mid-article
      <div class="cta-inline"> (a short headline + line + a .btn.btn-accent linking to
      "../../website/site/${linkFile}")
    · a natural in-body link to "../../website/site/${linkFile}" as "${post.internalLinkLabel || 'see how it works'}"
    · .article-foot: an .author-card (initials-monogram .avatar — NEVER a face — + ${byline} + a one-line bio)
    · a .sources section: numbered, real outbound <a> links to ONLY the benchmarks/
      sources this post actually cites and that exist in the fact base / GTM kit
    · a .related block: link the sibling posts in this set (relative, same folder):
      ${siblings || '(none)'} — render each as ./<slug>.html, omit this post itself
  → reuse the site <footer> (paths fixed).
OUTLINE TO EXPAND (each becomes an H2 section):
${(post.outline || []).map((b, i) => `  ${i + 1}. ${b}`).join('\n')}
Stage: ${post.stage} · target query: "${post.targetQuery || ''}" · angle: ${post.angle || ''}.
Return {file, title:"${post.title.replace(/"/g, "'")}", slug:"${post.slug}", summary, wordcount, flags}.`,
      { label: `blog:${icp.slug}/${post.slug}`, phase: 'Write', schema: WRITE, ...m('write') }), reframe))
  }
}
const written = (await runChunked(writeJobs, 'write')).filter(Boolean)
log(`wrote ${written.length}/${writeJobs.length} articles`)

// P3 post-conditions: every planned article exists and clears the size bar —
// a manifest without a file (the live-run failure) is caught HERE, in code.
const artBad = await verifyFiles(expectedArticles, 3000, 'verify:articles')
if (artBad.length) log(`article post-condition failures: ${JSON.stringify(artBad)}`)
if (artBad.length >= 3 && artBad.length > expectedArticles.length * 0.2)
  throw new Error(`article post-conditions failed: ${JSON.stringify(artBad)} — resume`)

// build the grouped manifest the hub renders (verbatim) — only verified files
const okFiles = new Set(expectedArticles.filter((p) => !artBad.some((b) => b.file === p)))
const groups = plans.map(plan => ({
  icp: plan.icp, group: plan.group,
  posts: plan.posts
    .filter(p => okFiles.has(`${BLOG}/${plan.icp}/${p.slug}.html`))
    .map(p => {
      const w = written.find(x => x.slug === p.slug && x.file?.includes(`/${plan.icp}/`))
      return {
        slug: p.slug, title: p.title, excerpt: p.excerpt, stage: p.stage,
        readMin: w?.wordcount ? Math.max(3, Math.round(w.wordcount / 220)) : (p.readMin || 6),
        href: `${plan.icp}/${p.slug}.html`,
      }
    }),
})).filter(g => g.posts.length)

/* ================= Assemble ================= */
phase('Assemble')
const [indexBuild, coverPatch] = await runChunked([
  J('hub', () => agent(`${PREAMBLE}
Task: write the content hub ${BLOG}/index.html (it lives at blog/index.html — ONE level
below the site root pages). READ FIRST: ${T}/blog.css, then ${SITE}/index.html — reuse
its <nav>/<footer> markup but FIX paths: site links become "../website/site/<file>",
the brand logo → "../website/site/index.html".
Build: the site <nav> → a .blog-hero (<p class="eyebrow">, an <h1>, one buyer-facing
intro paragraph about what this resource library covers) → a .blog-filters chip row
(All + one chip per stage: Awareness, Consideration, Decision) with a TINY inline
<script> that toggles .post-card visibility by a data-stage attribute (progressive —
all cards visible with no JS) → one <section class="group-block"> per customer group,
each a .group-head (h2 group name, a .count "<n> articles", a one-line .blurb) and a
.post-grid of .post-card links. Each .post-card is an <a href="<group>/<post>.html">
with data-stage="<stage>", containing a .cap bar, an <h3> title, a <p class="ex">
excerpt, and a .meta row (<span class="stage-tag <stage-lower>">Stage</span> + a
<span class="read">N min read</span>) → a .cta-band close → the site <footer> (paths fixed).
Real <head>: title "Insights & field notes — ${subject}", a meta description,
<link rel="canonical" href="https://${domain}/blog">, JSON-LD (Blog + ItemList).
Stylesheets: <link rel="stylesheet" href="shared/brand.css"><link rel="stylesheet" href="shared/blog.css">.
RENDER EXACTLY THESE GROUPS/POSTS (do not invent or drop any):
${JSON.stringify(groups)}
Return {file, summary}.`, { label: 'blog:index', phase: 'Assemble', schema: OUT, ...m('write') })),

  J('cover-patch', () => agent(`You are the cover patch agent (aiCRO ${slug}). The blog deliverable now
exists at ${C}/analysis/blog/index.html — ${okFiles.size} ready-to-publish articles
across ${groups.length} customer groups. Make the cover honest about it.
Read ${C}/open-me.html, find the deliverable card grid (the .cards/.card grid linking
the book / plan / website / GTM decks). Add ONE card in the SAME markup/classes as its
siblings, titled "The content engine" (or similar), linking to analysis/blog/index.html,
described as "${okFiles.size} ready-to-publish articles — a set for each customer
group, expanding the go-to-market plan into finished posts." Do not alter the other
cards. If a deliverable-count line elsewhere on the page needs updating to include the
blog, update it. If a content-engine card already exists, update its count instead.
Preserve the design vocabulary exactly. Return {file, summary}.`,
    { label: 'blog:cover-patch', phase: 'Assemble', schema: OUT, ...m('fix') })),
], 'assemble')

// P3: the gate is computed in code from the tools' own JSON — an agent cannot
// wave it through by omitting "pass".
const links = await runTool(`node ${T}/check-links.mjs ${C}`, 'gate:check-links')
const contractReport = contract ? await runTool(`node ${T}/check-contract.mjs ${C}`, 'gate:check-contract') : { pass: true, skipped: true, violations: [] }
const blogProblems = [
  ...((links?.brokenLinks) || []).filter((x) => x.includes('blog/')).map((x) => `broken link: ${x}`),
  ...((links?.brokenAnchors) || []).filter((x) => x.includes('blog/')).map((x) => `broken anchor: ${x}`),
  ...((links?.renderTimeExternalFetches) || []).filter((x) => x.includes('blog/')).map((x) => `render-time fetch: ${x}`),
  ...((links?.jargon) || []).filter((x) => x.includes('blog/')).map((x) => `jargon: ${x}`),
  ...((contractReport?.violations) || []).filter((v) => v.file.includes('blog/')).map((v) => `[${v.severity}] ${v.rule}: ${v.file} — ${v.excerpt}`),
]
if (blogProblems.length) {
  log(`blog gate: ${blogProblems.length} deterministic issue(s) — one fix round`)
  await agent(`You are a blog fix agent (aiCRO ${slug}). Apply these DETERMINISTIC findings
to the offending files under ${BLOG} (relative-path map: posts at
blog/<group>/<post>.html link site pages via ../../website/site/<file>, siblings via
./<slug>.html, the hub via ../index.html; the hub blog/index.html links site pages via
../website/site/<file>). Edit in place, smallest correct change, keep the
blog.css/brand.css class vocabulary.${gateBlock}
Findings:
${blogProblems.map((f, i) => `${i + 1}. ${f}`).join('\n')}
Return {file, summary}.`, { label: 'blog:fix', schema: OUT, ...m('fix') })
}
const links2 = blogProblems.length ? await runTool(`node ${T}/check-links.mjs ${C}`, 'gate:recheck-links') : links
const contract2 = blogProblems.length && contract ? await runTool(`node ${T}/check-contract.mjs ${C}`, 'gate:recheck-contract') : contractReport
const blogClean = !!(links2 && (links2.brokenLinks || []).filter((x) => x.includes('blog/')).length === 0
  && (links2.jargon || []).filter((x) => x.includes('blog/')).length === 0
  && ((contract2?.violations) || []).filter((v) => v.severity === 'blocker' && v.file.includes('blog/')).length === 0)
if (!blogClean) throw new Error('BLOG GATE FAILED after fix round — inspect check-links/check-contract output and resume')
log('blog gate clean')

// write the machine-readable blog QA evidence deterministically
const blogQa = JSON.stringify({ ranAt: date, articles: okFiles.size, planned: expectedArticles.length,
  failures: ledger, linksPassStrict: links2?.passStrict, contractPass: contract2?.pass ?? 'no contract' }, null, 1)
await agent(`Create the file ${C}/_work/qa/blog-mechanical.json (mkdir -p ${C}/_work/qa first) with EXACTLY
this content via a quoted heredoc, then run wc -c on it and return that output in "stdout":
AICRO_JSON_START
${blogQa}
AICRO_JSON_END`, { label: 'blog:qa-record', schema: RUN, ...m('runner') })

return {
  hub: indexBuild?.file,
  articles: [...okFiles],
  postCount: okFiles.size,
  plannedCount: expectedArticles.length,
  groups: groups.map(g => ({ group: g.group, posts: g.posts.length })),
  coverPatched: coverPatch?.summary,
  gate: { blogClean, linksPassStrict: links2?.passStrict, contractPass: contract2?.pass ?? 'no contract' },
  failures: ledger,
  flags: written.flatMap(w => w.flags || []),
  next: 'Run 03-qa.js (its panel now covers analysis/blog/ too)',
}

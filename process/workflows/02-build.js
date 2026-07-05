// aiCRO phase 02 — build. Run via Workflow({scriptPath, args}) AFTER the ICP gate.
// args: { root, slug, date, subject, domain, url, accent,
//         icps: [{slug,name,rank,primary,gtmDepth,annualValue}],   ← from 01-strategy result
//         chapters?: [{id,num,title,part,source,brief}],           ← override default book plan
//         costTier?: 'economy'|'standard'|'premium',               ← tier routing (omit = session tier)
//         concurrency?: number }                                   ← default 1 (session-limit safe)
// Produces: companies/<slug>/{open-me.html, analysis/**} + _work/qa/build-manifest.json
//
// HARDENED (ADR-001): the engagement contract (_work/contract.json) is loaded at
// Foundation and its gate block is injected into EVERY content prompt; every
// fan-out batch is followed by a deterministic file post-condition check; the
// assemblers' and linters' JSON — not agent summaries — gates the phases; the
// contract linter runs before this workflow returns.
export const meta = {
  name: 'aicro-02-build',
  description: 'aiCRO build: book chapters, plan, site pages + annotated preview, GTM decks, cover — fan-out + deterministic assembly, contract-gated',
  phases: [
    { title: 'Foundation', detail: 'contract load, shared assets, book meta, site brand system' },
    { title: 'Generate', detail: 'chapters + site pages + plan + GTM decks (chunked, retried, post-checked)' },
    { title: 'Assemble', detail: 'glossary, deterministic book/preview assembly, cover, manifest' },
    { title: 'Gate', detail: 'contract linter + link checker rule the build, in code' },
  ],
}

const ARGS = (typeof args === "string" ? JSON.parse(args) : (args || {}))
const { root, slug, date, subject, domain, url, accent = '#B3471D', icps, chapters, concurrency = 1, costTier } = ARGS
if (!root || !slug || !date || !subject || !domain || !icps?.length) {
  throw new Error('args {root, slug, date, subject, domain, icps[]} required')
}
const C = `${root}/companies/${slug}`
const AN = `${C}/analysis`
const A = `${C}/_work/artifacts`
const T = `${root}/process/templates`

/* ================= hardening kit (shared shape across workflows) ========= */
// P4 tier routing: role class → {model, effort} per costTier. No costTier arg
// → empty opts → session tier (today's behavior, unchanged).
const TIERS = {
  runner: { economy: ['haiku', 'low'], standard: ['haiku', 'low'], premium: ['haiku', 'low'] },
  fix: { economy: ['haiku', 'low'], standard: ['sonnet', 'low'], premium: ['sonnet', 'medium'] },
  write: { economy: ['sonnet', 'medium'], standard: ['sonnet', 'medium'], premium: ['opus', 'high'] },
  reason: { economy: ['sonnet', 'high'], standard: ['opus', 'high'], premium: ['opus', 'high'] },
  judge: { economy: ['sonnet', 'high'], standard: ['opus', 'high'], premium: ['opus', 'high'] },
}
const m = (cls) => costTier && TIERS[cls]?.[costTier]
  ? { model: TIERS[cls][costTier][0], effort: TIERS[cls][costTier][1] } : {}

// P3 runner pattern: a minimal mechanical agent runs a command and returns
// stdout VERBATIM; all parsing/gating happens here in code. Haiku-safe.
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
    log(`${label}: unparseable tool output (attempt ${attempt + 1})`)
  }
  return null
}
// P3 post-condition ledger: the workflow knows every file it asked for —
// verify existence + minimum size deterministically after each batch.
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
// P6 resilience: chunked fan-out with one retry per failed job and a failure
// ledger. Throws only on a proportional loss (>20% AND ≥3), never silently.
const ledger = []
async function runChunked(jobs, tag, { retryPrefix = '' } = {}) {
  const out = []
  const step = Math.max(1, Number(concurrency) || 1)
  for (let i = 0; i < jobs.length; i += step) {
    const part = await parallel(jobs.slice(i, i + step).map((j) => () => j.thunk()))
    for (let k = 0; k < part.length; k++) {
      const job = jobs[i + k]
      if (part[k] === null) {
        log(`${tag}: ${job.name} failed — one retry${retryPrefix ? ' (reframed)' : ''}`)
        const again = await job.thunk(retryPrefix)
        if (again === null) ledger.push({ batch: tag, job: job.name })
        part[k] = again
      }
      out.push(part[k])
    }
    log(`${tag}: ${out.filter(Boolean).length}/${jobs.length} done`)
  }
  const lost = out.filter((x) => x === null).length
  if (lost >= 3 && lost > jobs.length * 0.2)
    throw new Error(`${tag}: ${lost}/${jobs.length} jobs failed after retry — resume with resumeFromRunId (ledger: ${JSON.stringify(ledger)})`)
  return out
}
const J = (name, fn) => ({ name, thunk: (prefix = '') => fn(prefix) })
// wc -c counts UTF-8 bytes; JS .length counts UTF-16 units — measure correctly
const utf8len = (s) => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.codePointAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; if (c > 0xFFFF) i++ } return n }

/* ================= schemas ================= */
const OUT = {
  type: 'object',
  properties: {
    file: { type: 'string' },
    title: { type: 'string' },
    summary: { type: 'string', description: '1-2 sentences' },
    flags: { type: 'array', items: { type: 'string' } },
  },
  required: ['file', 'title', 'summary'],
}
const CONTRACT_LOAD = {
  type: 'object',
  properties: {
    exists: { type: 'boolean' },
    contractJson: { type: 'string', description: 'the COMPLETE file content, verbatim' },
  },
  required: ['exists'],
}
const PAGELIST = {
  type: 'object',
  properties: {
    brandCss: { type: 'string' },
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' }, file: { type: 'string' },
          title: { type: 'string', description: 'short tab label' },
          path: { type: 'string', description: 'pretty URL path, e.g. /for-architects' },
          briefRef: { type: 'string', description: 'heading in 10-website-briefs.md' },
        },
        required: ['id', 'file', 'title', 'path'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['brandCss', 'pages', 'summary'],
}
const PAGEOUT = {
  type: 'object',
  properties: {
    file: { type: 'string' }, title: { type: 'string' }, summary: { type: 'string' },
    intro: {
      type: 'object',
      properties: { audience: { type: 'string' }, job: { type: 'string' } },
      required: ['audience', 'job'],
    },
    notes: {
      type: 'array',
      description: 'guidance-sidebar notes, one per data-note section, in page order',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string', description: 'matches a data-note id on the page' },
          label: { type: 'string', description: '2-4 word section name, e.g. "Hero", "Trust bar", "Pricing"' },
          principle: { type: 'string', description: 'the named persuasion/CRO principle in <=6 words, Title Case, e.g. "Anchoring", "Risk reversal", "Social proof"' },
          what: { type: 'string', description: 'the move in one crisp sentence' },
          why: { type: 'string', description: 'the persuasion/CRO reasoning, named, owner-readable' },
          before: { type: 'string', description: 'what the OLD/current site did wrong at this spot (one sentence, from the diagnosis); omit only for pure CTA sections' },
          bookRef: { type: 'string', description: 'just the chapter anchor, e.g. "ch-04" — the builder resolves the path' },
          bookLabel: { type: 'string', description: 'e.g. "Ch. 4 · The roadmap and your real week"' },
        },
        required: ['section', 'label', 'principle', 'what', 'why'],
      },
    },
    flags: { type: 'array', items: { type: 'string' } },
  },
  required: ['file', 'title', 'intro', 'notes'],
}

// Default book plan (S/M tier). `source` = artifact each chapter renders.
const CH = chapters || [
  { id: 'ch-00', num: '0', title: 'Read this first', part: 'Before you begin', source: 'ALL summaries', brief: 'Executive summary: the one-number diagnosis, the thesis, what changed since any prior advice, the 20-minute path, how the book argues (read in order; exhibits carry the proof). Pull from every artifact; keep to ~2 screens.' },
  { id: 'ch-01', num: '1', title: 'Where you are', part: 'Part I · Diagnosis', source: '01-diagnosis.md', brief: 'The CRO audit as a credibility story: defect log exhibit with severities and verbatim evidence, the Today/Week/Quarter triage, what each defect costs in buyer trust.' },
  { id: 'ch-02', num: '2', title: 'What you can prove', part: 'Part I · Diagnosis', source: '02-capabilities.md', brief: 'The capabilities matrix exhibit, maker/taker calls, the amplify/retire list, the honest gap between claimed and proven.' },
  { id: 'ch-03', num: '3', title: 'The market around you', part: 'Part II · Strategy', source: '03-competitors.md', brief: 'Tiered competitor exhibits with verdicts, the one closest threat, copy/avoid lists, what the aspirational analogs prove is possible.' },
  { id: 'ch-04', num: '4', title: 'The position only you can take', part: 'Part II · Strategy', source: '04-positioning.md', brief: 'Analogs, the 2x2 map as an inline SVG exhibit, the thesis, the honest moat, hero + service-promise candidates verbatim in copyblocks.' },
  { id: 'ch-05', num: '5', title: 'Customers worth choosing', part: 'Part III · Customers', source: '05-icps.md', brief: 'Each customer group: envelope, deal-math strip (arithmetic must check), JTBD quote, Four Forces, objections, anti-personas. The ranking and the explicit not-pursuing decision, in client-safe language.' },
  { id: 'ch-06', num: '6', title: 'Named doors to knock on', part: 'Part III · Customers', source: '06-targets.md', brief: 'Target tables per customer group with fit reasons and citations, the disqualified list, the single easiest first yes.' },
  { id: 'ch-07', num: '7', title: 'The relationship engine', part: 'Part IV · Execution', source: '07-engine.md', brief: 'State machine exhibit, failure modes, the relationship rubric, the keystone habit, the $0 tracker.' },
  { id: 'ch-08', num: '8', title: 'Going to market', part: 'Part IV · Execution', source: '09-gtm-*.md (all)', brief: 'One section per customer group: the angle, the channel plan, what the GTM deck contains — and a link card to each deck (../gtm/<slug>.html). This chapter orients; the decks execute.' },
  { id: 'ch-09', num: '9', title: 'The roadmap and your real week', part: 'Part IV · Execution', source: '08-roadmap.md', brief: 'Phases with gates, the capacity budget exhibit, Deferred-on-purpose, the 30-day binary check. Link tasks to the plan document (../plan/index.html).' },
  { id: 'ch-10', num: 'A', title: 'Appendix: evidence & benchmarks', part: 'Appendix', source: 'every artifact', brief: 'Every benchmark cited in the book with source + date; the verify-before-publishing register; the open questions; what was deliberately excluded (frameworks skipped, with one-line reasons).' },
  { id: 'ch-11', num: 'G', title: 'Glossary', part: 'Appendix', source: 'chapters/', brief: 'SPECIAL: written after the other chapters. Grep chapter fragments for a.term hrefs (#g-…) and cover every term used plus the standard set; each entry a .gitem with id="g-<slug>", Term / Plain (one breath) / working definition. Add the searchable .gsearch input.' },
]

/* ================= Foundation ================= */
phase('Foundation')

// P3: load the engagement contract — its gate rules become prompt law for
// every agent below, and its ICP set validates the hand-pasted args.
const contractLoad = await agent(`Read the file ${C}/_work/contract.json.
If it does not exist, return {exists:false}. If it exists, return
{exists:true, contractJson:"<the complete file content, verbatim>"}.
Do not edit, reformat, or comment on it.`, { label: 'build:contract-load', schema: CONTRACT_LOAD, ...m('runner') })

let contract = null, gateBlock = ''
if (contractLoad?.exists && contractLoad.contractJson) {
  try { contract = JSON.parse(contractLoad.contractJson) } catch { log('WARNING: contract.json did not parse — proceeding ungated; fix the file') }
}
if (contract) {
  const rules = contract.gate?.rules || []
  gateBlock = `\nBINDING GATE (machine-enforced by check-contract.mjs — a violation FAILS the build):
${rules.map((r) => `- [${r.id}] ${r.why}`).join('\n')}
${contract.naming?.ndaGated?.length ? `- NDA-gated names — NEVER in site/blog output, comments included: ${contract.naming.ndaGated.join(', ')}` : ''}
${contract.modes?.sensitive ? `- SENSITIVE ENGAGEMENT. Register: ${contract.contentSafety?.framingRegister || 'conservative, claims-verified'}` : ''}
Every .dealmath strip you write MUST carry data-check="deal*peryr[*margin]=total" and the arithmetic must re-multiply.\n`
  // args.icps must agree with the operator-confirmed contract
  const cSlugs = (contract.icps || []).map((i) => i.slug).sort().join(',')
  const aSlugs = icps.map((i) => i.slug).sort().join(',')
  if (cSlugs && cSlugs !== aSlugs)
    throw new Error(`icps args do not match _work/contract.json (${aSlugs} vs ${cSlugs}) — the contract is the operator-confirmed set; fix one of them`)
  log(`contract loaded: ${rules.length} gate rules · icps verified`)
} else {
  log('no engagement contract — build runs ungated (author _work/contract.json; see templates/contract-schema.md)')
}

const DESIGN_PREAMBLE = `You are a build agent in the aiCRO pipeline (${subject}, ${date}).
MANDATORY first reads (in order): ${root}/process/DESIGN.md, ${T}/aicro.css
(know the component vocabulary cold), and your shell/contract named below.
Engagement accent: ${accent}. Subject: ${subject}. Date: ${date}.
HARD RULES: no operator jargon in client-facing HTML (say "customer group",
"not pursuing", "not a fit" instead of ICP/defund/anti-fit); every number keeps
its source tag as a .tag span; verbatim copy goes in .copyblock; no CDN, no
webfonts, no external requests; sentence case; 68ch measure.${gateBlock}
Write the file, return ONLY the manifest.`

const [setup, siteFoundation] = await runChunked([
  J('foundation', () => agent(`${DESIGN_PREAMBLE}
Task: foundation for the deliverables.
1. Copy ${T}/aicro.css and ${T}/app.js into ${AN}/shared/ (mkdir -p first).
2. mkdir -p ${AN}/book/chapters ${AN}/plan ${AN}/website/site/shared ${AN}/gtm.
3. Read ${A}/04-positioning.md and write ${AN}/book/meta.json:
   {subject:"${subject}", title:<book title you craft — confident, specific,
   not cute>, subtitle:<one line>, date:"${date}", version:"v1.0",
   thesis:<the one-sentence positioning thesis>, accent:"${accent}",
   preparedFor:"${subject}"}.
Return manifest {file: meta.json path, title: the book title you chose}.`,
    { label: 'build:foundation', schema: OUT, ...m('write') })),
  J('site-foundation', () => agent(`${DESIGN_PREAMBLE}
Task: the proposed-website design system — RESKIN the premium starter, do NOT
invent a stylesheet (inventing from scratch is what made past mock sites look
like cramped wireframes). READ FIRST: ${T}/site-PATTERNS.md (the quality floor +
hard rules), ${T}/site-brand.css (the starter), ${A}/10-website-briefs.md (brand
direction) and ${A}/04-positioning.md.
1. Copy ${T}/site-brand.css to ${AN}/website/site/shared/brand.css, then edit
   ONLY its :root token block to the subject's brand — set the --brand-50..800
   hue ramp and --accent (+ --accent-soft/--accent-ink) to the company's
   palette per the brand direction, and optionally warm/cool --paper/--cream and
   adjust --radius. Leave every component rule below :root intact. (cp then edit.)
2. Copy ${T}/site-PATTERNS.md to ${AN}/website/site/shared/PATTERNS.md verbatim
   (it is the page agents' contract — no per-engagement edits needed).
3. Return the page list from the briefs as {brandCss, pages:[{id,file,title,path,briefRef}]}.
   Order pages as the nav should read; homepage first, file "index.html".`,
    { label: 'build:site-foundation', schema: PAGELIST, ...m('write') })),
], 'foundation')
if (!setup || !siteFoundation?.pages?.length) throw new Error('foundation failed')
const pages = siteFoundation.pages
log(`foundation: "${setup.title}" · ${pages.length} site pages planned`)

const chapterMap = CH.map(c => `${c.id} = Ch ${c.num} "${c.title}"`).join('; ')

/* ================= Generate ================= */
phase('Generate')
const contentChapters = CH.filter(c => c.id !== 'ch-11')
const gen = await runChunked([
  ...contentChapters.map(c => J(`chapter:${c.id}`, (retryNote) => agent(`${DESIGN_PREAMBLE}${retryNote}
Task: write book chapter fragment ${AN}/book/chapters/${c.id}.html.
Contract: read the header comment of ${T}/book-shell.html and follow it exactly
(one <section class="chapter" id="${c.id}" data-num="${c.num}" data-title="${c.title}"
data-part="${c.part}">; every h2 gets an id prefixed "${c.id}-"; every exhibit a
unique id and an empty exnum span; reference exhibits in prose via a.exref;
NO <html>/<head> wrapper — fragment only; assembler numbers everything and
FAILS LOUDLY on any contract violation, so follow it to the letter).
Source artifact(s): ${A}/${c.source}. Chapter mission: ${c.brief}
Open with .chnum, .kicker, h1, then ONE .brief card (what this chapter
establishes + the decision it supports). Link first-use terms of art:
<a class="term" href="#g-<slug>">term</a>. Other chapters for cross-refs: ${chapterMap}.
Aim for substance over length; every claim traceable to the artifact.`,
    { label: `build:${c.id}`, phase: 'Generate', schema: OUT, ...m('write') }))),

  ...pages.map(p => J(`page:${p.id}`, (retryNote) => agent(`${DESIGN_PREAMBLE}${retryNote}
Task: write proposed-website page ${AN}/website/site/${p.file} ("${p.title}").
This page must be PUBLISHABLE AS-IS by the client: real copy from the briefs
(no lorem, no [brackets] except documented merge fields), real SEO head (title,
meta description, canonical https://${domain}${p.path}, JSON-LD per PATTERNS.md),
relative links to the other site pages only (${pages.map(x => x.file).join(', ')}),
stylesheet link: shared/brand.css. READ FIRST: ${AN}/website/site/shared/PATTERNS.md
(the quality floor + component vocabulary), ${AN}/website/site/shared/brand.css,
then your brief: section "${p.briefRef || p.title}" in ${A}/10-website-briefs.md.
${p.file === 'index.html'
  ? `THIS IS THE HOME PAGE — the exemplar every other page will match. Set the bar:
a real hero (left copy + a .feature-card showpiece mock on the right, never a bare
image slot), a .trustbar, services/.cards, .steps how-it-works, a .price/tier row
if relevant, a .band-brand proof moment, .quoteblock testimonials, a .cta-band
close, and a footer. Reskin-grade polish, premium and uncramped.`
  : `Match the ALREADY-BUILT home page exactly — first read ${AN}/website/site/index.html
and reuse its nav and footer VERBATIM and its component vocabulary; do not drift to
a plainer style.`}
NO EMPTY PLACEHOLDERS AND NO PHOTO-PLACEHOLDERS: every visual is a finished,
intentional element — a <div class="visual"> gradient panel WITH a finished
abstract/geometric/branded inline SVG inside it (stands on its own as design),
an .ico tile with an inline SVG, a .feature-card mock, or a real CSS data viz.
NEVER an empty box, and NEVER a literal-subject line sketch captioned "PHOTO — x"
/ "photo goes here" (that reads as a missing photo — the broken-mockup look). If
the client should later drop a real photo somewhere, put that note in the section's
guided-preview note or an HTML comment, never as visible page text. System fonts
only, zero network requests.
Every major section gets data-note="<kebab-id>" (unique within the page).
Return the manifest INCLUDING intro {audience, job} and one note per data-note
section. Each note is a CONSULTING TEARDOWN entry rendered beside the live page
with a numbered pin, so make it substantial: {section, label (2-4 word section
name), principle (the named persuasion/CRO principle in <=6 words, Title Case —
"Anchoring", "Risk reversal", "Social proof", "Message match"), what (the move in
one crisp sentence), why (the reasoning, owner-readable), before (what the
CURRENT/old site does wrong at this spot, from the diagnosis — one sentence; omit
only for pure CTA sections), bookRef (just the chapter anchor like "ch-04"),
bookLabel ("Ch. N · <title>")}. Book anchors: ${chapterMap}.`,
    { label: `build:site-${p.id}`, phase: 'Generate', schema: PAGEOUT, ...m('write') }))),

  J('plan', (retryNote) => agent(`${DESIGN_PREAMBLE}${retryNote}
Task: write ${AN}/plan/index.html — The Plan. Copy the structure of
${T}/plan-shell.html exactly (read its header contract), filled from
${A}/08-roadmap.md (also read ${A}/01-diagnosis.md for click-paths).
Phases sequential with gates; every task owner/min/day; capacity meter honest;
Deferred visible; 30-day checkpoint with the real date; checkboxes persistent;
rationale links into ../book/index.html#ch-09 etc. (${chapterMap}).`,
    { label: 'build:plan', phase: 'Generate', schema: OUT, ...m('write') })),

  ...icps.map(icp => J(`gtm:${icp.slug}`, (retryNote) => agent(`${DESIGN_PREAMBLE}${retryNote}
Task: write GTM deck ${AN}/gtm/${icp.slug}.html for "${icp.name}"
(rank ${icp.rank}${icp.primary ? ' · PRIMARY' : ''}, depth ${icp.gtmDepth}).
Source: ${A}/09-gtm-${icp.slug}.md. Contract: ${T}/gtm-shell.html header — fixed
slide order s01..s12, every paste-ready asset a .copyblock with a cb-label,
dots nav wired, deal math re-checked (every .dealmath strip carries
data-check="deal*peryr[*margin]=total"), audience-safe language throughout
(this deck may be shown to staff or an agency).`,
    { label: `build:gtm-${icp.slug}`, phase: 'Generate', schema: OUT, ...m('write') }))),
], 'generate')

// P3: deterministic post-conditions — the expected file list is known a priori.
const expectedGen = [
  ...contentChapters.map((c) => `${AN}/book/chapters/${c.id}.html`),
  ...pages.map((p) => `${AN}/website/site/${p.file}`),
  `${AN}/plan/index.html`,
  ...icps.map((i) => `${AN}/gtm/${i.slug}.html`),
]
const genBad = await verifyFiles(expectedGen, 2000, 'verify:generate')
if (genBad.length) {
  log(`post-condition failures: ${JSON.stringify(genBad)}`)
  const heal = await runChunked(genBad.map((b) => J(`heal:${b.file.split('/').pop()}`, () => agent(`${DESIGN_PREAMBLE}
A build agent claimed to write ${b.file} but the file is ${b.problem}. Recreate it
properly per the instructions its batch used (read the sibling files in its
directory for the established pattern, and the corresponding artifact in ${A}/).
Return the manifest.`, { label: `heal:${b.file.split('/').pop()}`, schema: OUT, ...m('write') }))), 'heal')
  const stillBad = await verifyFiles(genBad.map((b) => b.file), 2000, 'verify:heal')
  if (stillBad.length) throw new Error(`files missing after heal round: ${JSON.stringify(stillBad)}`)
}

const pageResults = gen.slice(contentChapters.length, contentChapters.length + pages.length).filter(Boolean)

/* ================= Assemble ================= */
phase('Assemble')
const gloss = CH.find(c => c.id === 'ch-11')
const glossary = await agent(`${DESIGN_PREAMBLE}
Task: write ${AN}/book/chapters/ch-11.html — the glossary chapter
(id ch-11, data-num "${gloss.num}", data-title "${gloss.title}", data-part "${gloss.part}").
${gloss.brief} Read every fragment in ${AN}/book/chapters/ to collect a.term hrefs;
every referenced anchor MUST exist here. Same fragment contract as other chapters.`,
  { label: 'build:glossary', schema: OUT, ...m('write') })

const annotations = {
  subject, domain, date, accent,
  pages: pages.map(p => {
    const r = pageResults.find(x => x.file?.endsWith('/' + p.file))
    return { id: p.id, file: p.file, title: p.title, path: p.path,
             intro: r?.intro ?? null, notes: r?.notes ?? [] }
  }),
}
const annJson = JSON.stringify(annotations, null, 1)

// P3: annotations.json is written by a runner from exact content and verified
// by exact byte length — transcription drift is caught in code.
const annWrite = await agent(`Create the file ${AN}/website/annotations.json with EXACTLY the content
between the AICRO_JSON markers — byte for byte, no reformatting, no fixes
(use a quoted heredoc: cat > ${AN}/website/annotations.json << 'AICRO_EOF' … AICRO_EOF).
Then run: wc -c ${AN}/website/annotations.json — and return that output verbatim in "stdout".
AICRO_JSON_START
${annJson}
AICRO_JSON_END`, { label: 'assemble:annotations', schema: RUN, ...m('runner') })
{
  const bytes = parseInt(annWrite?.stdout ?? '', 10)
  const want = utf8len(annJson) + 1 /* trailing newline from heredoc */
  if (Number.isNaN(bytes) || Math.abs(bytes - want) > 2)
    throw new Error(`annotations.json transcription check failed (${bytes} bytes vs ~${want} expected) — resume`)
}

const [bookBuild, previewBuild] = await runChunked([
  J('assemble-book', () => agent(`You are the book assembler (aiCRO ${slug}).
Run: node ${T}/build-book.mjs ${AN}/book
The assembler FAILS LOUDLY on any fragment contract violation (silent drops are
a thing of the past). If it fails, fix the offending FRAGMENT (never index.html)
per the contract in ${T}/book-shell.html and re-run until clean (max 4 attempts).
Return manifest {file: ${AN}/book/index.html, title: book title, summary:
chapters/exhibits counts + any fragments you had to repair}.`,
    { label: 'assemble:book', schema: OUT, ...m('fix') })),
  J('assemble-preview', () => agent(`You are the preview assembler (aiCRO ${slug}).
${AN}/website/annotations.json already exists (written deterministically — do
NOT rewrite it wholesale).
1. Run: node ${T}/build-preview.mjs ${AN}/website
2. It EXITS 1 if any note/section mismatch remains. Reconcile by editing the
   page file's data-note attributes or the specific annotations.json entry
   (whichever is wrong) and re-run until it exits 0 (max 4 attempts). Never
   delete a page section to silence a warning — fix the note instead.
Return manifest {file: ${AN}/website/preview.html, summary: pages + notes counts}.`,
    { label: 'assemble:preview', schema: OUT, ...m('fix') })),
], 'assemble')

// P3: trust the tools, not the assemblers — re-run both from code and gate.
const bookReport = await runTool(`node ${T}/build-book.mjs ${AN}/book`, 'verify:book')
if (!bookReport?.file || !bookReport?.chapters?.length)
  throw new Error('build-book.mjs did not produce a clean manifest — read its FAIL output and fix fragments, then resume')
const previewReport = await runTool(`node ${T}/build-preview.mjs ${AN}/website`, 'verify:preview')
if (!previewReport || previewReport.problems !== 0)
  throw new Error(`build-preview.mjs reports problems=${previewReport?.problems ?? 'unknown'} — annotations and pages disagree; resume after the preview assembler's fixes`)

const manifestAll = {
  engagement: { slug, subject, domain, date, accent, sizeTier: ARGS.sizeTier, costTier: costTier || 'session' },
  book: bookBuild, preview: previewBuild, glossary,
  chapters: gen.slice(0, contentChapters.length).filter(Boolean),
  sitePages: pageResults.map(r => ({ file: r.file, title: r.title, notes: r.notes?.length ?? 0 })),
  plan: gen[contentChapters.length + pages.length],
  gtm: gen.slice(contentChapters.length + pages.length + 1).filter(Boolean),
  failures: ledger,
  flags: gen.filter(Boolean).flatMap(r => r.flags || []),
}

const cover = await agent(`${DESIGN_PREAMBLE}
Task: write ${C}/open-me.html — the cover document, from the contract in
${T}/open-me-shell.html (note: it links analysis/shared/aicro.css — correct from
the engagement root). Read ${A}/08-roadmap.md (the one-number diagnosis + the
20-minute path) and ${A}/04-positioning.md (the title line).
The build manifest (real counts for the cards): ${JSON.stringify({
  book: bookReport?.chapters?.length + ' chapters, ' + bookReport?.exhibits + ' exhibits',
  pages: manifestAll.sitePages.length,
  notes: manifestAll.sitePages.reduce((n, p) => n + p.notes, 0),
  gtm: icps.map(i => ({ slug: i.slug, name: i.name, rank: i.rank, primary: i.primary })),
})}
One GTM card per deck (analysis/gtm/<slug>.html). Honest time costs everywhere.`,
  { label: 'assemble:cover', schema: OUT, ...m('write') })

const maniJson = JSON.stringify(manifestAll, null, 1)
const maniWrite = await agent(`Create the file ${C}/_work/qa/build-manifest.json (mkdir -p ${C}/_work/qa first)
with EXACTLY the content between the markers — byte for byte, via a quoted
heredoc. Then run: wc -c ${C}/_work/qa/build-manifest.json — return that output
verbatim in "stdout".
AICRO_JSON_START
${maniJson}
AICRO_JSON_END`, { label: 'assemble:manifest', schema: RUN, ...m('runner') })
{
  const bytes = parseInt(maniWrite?.stdout ?? '', 10)
  if (Number.isNaN(bytes) || Math.abs(bytes - (utf8len(maniJson) + 1)) > 2)
    throw new Error('build-manifest.json transcription check failed — resume')
}

/* ================= Gate (P3: code rules, not agents) ================= */
phase('Gate')
const coverBad = await verifyFiles([`${C}/open-me.html`], 2000, 'verify:cover')
if (coverBad.length) throw new Error('open-me.html missing/thin after cover agent')

const links = await runTool(`node ${T}/check-links.mjs ${C}`, 'gate:check-links')
const contractReport = contract ? await runTool(`node ${T}/check-contract.mjs ${C}`, 'gate:check-contract') : { pass: true, violations: [], skipped: true }
let gateFixApplied = false
if (links && contractReport && (!links.passStrict || !contractReport.pass)) {
  const problems = [
    ...(links.brokenLinks || []).map((x) => `broken link: ${x}`),
    ...(links.brokenAnchors || []).map((x) => `broken anchor: ${x}`),
    ...(links.renderTimeExternalFetches || []).map((x) => `render-time external fetch: ${x}`),
    ...(links.jargon || []).map((x) => `banned jargon: ${x}`),
    ...(contractReport.violations || []).map((v) => `[${v.severity}] ${v.rule} in ${v.file}: ${v.excerpt} (${v.why})`),
  ]
  log(`gate: ${problems.length} deterministic finding(s) — one fix round`)
  await agent(`You are the build gate fix agent (aiCRO ${slug}). Fix these DETERMINISTIC
findings in the files under ${C} — edit in place, smallest correct change,
preserve the design vocabulary. If a finding is in book/index.html or
website/preview.html, fix the SOURCE (chapter fragment / site page /
annotations.json) and re-run the assembler (node ${T}/build-book.mjs ${AN}/book /
node ${T}/build-preview.mjs ${AN}/website).
${gateBlock}
Findings:
${problems.map((p, i) => `${i + 1}. ${p}`).join('\n')}
Return {file: "${C}", title: "gate fixes", summary: what you changed}.`,
    { label: 'gate:fix', schema: OUT, ...m('fix') })
  gateFixApplied = true
}
const links2 = gateFixApplied ? await runTool(`node ${T}/check-links.mjs ${C}`, 'gate:recheck-links') : links
const contract2 = gateFixApplied && contract ? await runTool(`node ${T}/check-contract.mjs ${C}`, 'gate:recheck-contract') : contractReport
const gateClean = !!(links2?.passStrict && (contract2?.pass !== false))
if (!gateClean)
  throw new Error(`BUILD GATE FAILED after fix round — links passStrict=${links2?.passStrict}, contract pass=${contract2?.pass}. ` +
    `Blockers: ${JSON.stringify((contract2?.violations || []).filter(v => v.severity === 'blocker').slice(0, 5))} ${JSON.stringify((links2?.brokenLinks || []).slice(0, 5))}`)
log('gate clean: links passStrict + contract pass')

return {
  cover: cover?.file,
  book: bookReport?.file, preview: previewReport?.file,
  plan: manifestAll.plan?.file,
  gtm: manifestAll.gtm.map(g => g.file),
  manifest: `${C}/_work/qa/build-manifest.json`,
  gate: { linksPassStrict: links2?.passStrict, contractPass: contract2?.pass ?? 'no contract' },
  failures: ledger,
  flags: manifestAll.flags,
  next: 'Run 03-qa.js',
}

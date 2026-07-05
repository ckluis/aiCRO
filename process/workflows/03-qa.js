// aiCRO phase 03 — QA. Run via Workflow({scriptPath, args}) after 02-build.
// args: { root, slug, date, costTier?, concurrency? }
// Produces: _work/qa/{mechanical.json, panel-*.md, arithmetic.md, visual.md, verdict.md}
//
// HARDENED (ADR-001): the verdict is COMPUTED IN CODE from the stations'
// findings + the deterministic tools' own JSON (check-links, check-contract) —
// the judge agent writes the prose register but cannot change the ruling.
// Dead stations are counted (a lost station forces REWORK, never silence).
// After the fix round every affected station class RE-VERIFIES: mechanical
// re-runs deterministically, visual majors are RE-RENDERED in a browser,
// arithmetic re-runs the contract linter, panel majors are re-read by a judge.
export const meta = {
  name: 'aicro-03-qa',
  description: 'aiCRO QA: mechanical + visual + arithmetic + 4-voice panel, one fix round, re-verified, verdict computed in code',
  phases: [
    { title: 'Inspect', detail: 'deterministic tools in code + stations in parallel' },
    { title: 'Fix', detail: 'apply named fixes, one round' },
    { title: 'Reverify', detail: 'per-class re-verification (render, tools, judge)' },
    { title: 'Verdict', detail: 'ruling computed in code; judge writes the register' },
  ],
}

const ARGS = (typeof args === "string" ? JSON.parse(args) : (args || {}))
const { root, slug, date, concurrency = 1, costTier } = ARGS
if (!root || !slug) throw new Error('args {root, slug} required')
const C = `${root}/companies/${slug}`
const T = `${root}/process/templates`
const Q = `${C}/_work/qa`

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
async function runChunked(jobs, tag) {
  const out = []
  const step = Math.max(1, Number(concurrency) || 1)
  for (let i = 0; i < jobs.length; i += step) {
    const part = await parallel(jobs.slice(i, i + step))
    out.push(...part)
    log(`${tag}: ${out.filter(Boolean).length}/${jobs.length} done`)
  }
  return out
}

/* ================= schemas ================= */
const FINDINGS = {
  type: 'object',
  properties: {
    file: { type: 'string', description: 'report file you wrote' },
    pass: { type: 'boolean' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          file: { type: 'string', description: 'ABSOLUTE path of the offending file' },
          where: { type: 'string' },
          what: { type: 'string' }, fix: { type: 'string' },
        },
        required: ['severity', 'file', 'what', 'fix'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['file', 'pass', 'findings', 'summary'],
}
const OUT = {
  type: 'object',
  properties: { file: { type: 'string' }, summary: { type: 'string' } },
  required: ['file', 'summary'],
}
const RECHECK = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          what: { type: 'string', description: 'the finding being re-checked, quoted' },
          fixed: { type: 'boolean' },
          evidence: { type: 'string' },
        },
        required: ['what', 'fixed', 'evidence'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['results', 'summary'],
}

const PANEL = [
  { voice: 'Dunford', lens: 'positioning sharpness', focus: `${C}/analysis/book/index.html (ch 3-5) and ${C}/analysis/website/site/index.html`, standard: 'Could ONLY this company say this? Does every page answer "why you, why not the obvious alternative"? Is the category framing the one that makes them the obvious winner? Flag any claim a competitor could paste onto their own site unchanged.' },
  { voice: 'Christensen', lens: 'would the customer actually switch', focus: `${C}/analysis/book/index.html (ch 5-6) and every deck in ${C}/analysis/gtm/`, standard: 'Does each customer group have a real struggling moment, a named alternative they fire, and switching anxieties addressed? Is any segment a consultant invention rather than an observed job? Flag plans that require the customer to care more than they demonstrably do.' },
  { voice: 'Cialdini', lens: 'persuasion mechanics', focus: `${C}/analysis/website/preview.html annotations + ${C}/analysis/website/site/*.html + email sequences in the GTM decks`, standard: 'Is proof placed where decisions happen? Are commitment asks sized to the relationship stage? Any claimed-not-shown authority? Any reciprocity/social-proof opportunity missed on the pages? Flag manipulative patterns too — they cost trust.' },
  { voice: 'Handley', lens: 'is the copy human and sendable', focus: `every .copyblock in ${C}/analysis/gtm/*.html and ${C}/analysis/blog/ if present and ${C}/analysis/plan/index.html`, standard: 'Would a real person send this email aloud without wincing? Does every asset sound like the owner, not a marketing robot? Ruthlessly flag filler phrases, fake urgency, and anything that reads as AI-generated.' },
]

/* ================= Inspect ================= */
phase('Inspect')

// P3: the deterministic layer runs FIRST, in code — its JSON is ground truth.
const links0 = await runTool(`node ${T}/check-links.mjs ${C}`, 'tool:check-links')
const contract0 = await runTool(`node ${T}/check-contract.mjs ${C}`, 'tool:check-contract')
if (!links0) throw new Error('check-links.mjs produced no parseable report — fix the tool run before QA')
log(`tools: links passStrict=${links0.passStrict} · contract=${contract0 ? (contract0.pass ? 'pass' : `${contract0.counts?.blockers} blockers`) : 'no contract'}`)

// upstream flags no longer die in chat: pull strategy audit flags if present
const upstream = await agent(`Run this exact command and return stdout verbatim (empty output is fine):
cat ${C}/_work/qa/strategy-audit.md 2>/dev/null | head -80; echo "---"; cat ${C}/_work/qa/strategy-audit-elevation.md 2>/dev/null | head -40`,
  { label: 'tool:upstream-flags', schema: RUN, ...m('runner') })

const stationJobs = [
  () => agent(`You are the mechanical QA station (aiCRO ${slug}).
The deterministic reports have ALREADY been run by the workflow; your job is the
checks that need eyes, plus writing the evidence file:
1. Verify every file in ${C}/_work/qa/build-manifest.json exists and is >2KB
   (except annotations.json/meta.json) — ls each.
2. Grep ${C}/analysis ${C}/open-me.html for leftover template tokens
   ("{{", "[SUBJECT]", "[DATE]", "[ACCENT]", "@TOC", "@CHAPTERS").
3. Check @media print exists in aicro.css-based docs and brand.css.
Write ${Q}/mechanical.json (the full evidence). Every failure is a finding with
an exact fix and the ABSOLUTE file path. pass=true only if NOTHING failed.`,
    { label: 'qa:mechanical', schema: FINDINGS, ...m('runner') }),

  () => agent(`You are the VISUAL QA station (aiCRO ${slug}) — you render the work in a
real browser and fail anything that looks like a broken or cheap mockup. Use the
gstack /browse skill (headless). The rebuilt mock site is the flagship deliverable
and must look like a real premium small-business website.
Open and screenshot, at 1440px AND 390px:
  - every page in ${C}/analysis/website/site/*.html (the rebuilt site)
  - ${C}/analysis/website/preview.html (the guided preview — confirm pins render
    on the page and the cards show principle/what/why/"On the old site:"/book link)
  - ${C}/open-me.html and one of ${C}/analysis/gtm/*.html (sanity)
FAIL (finding) any of these — the exact defects that have made mock sites look broken:
  · an EMPTY visual / placeholder box / "[photo]" caption (must be a gradient+SVG
    or a real mock — never empty) — severity major;
  · a hero that renders cramped (headline wrapping one-word-per-line, columns
    collapsed/overlapping) — major;
  · generic/cheap styling that doesn't look like a real premium site (flat, no
    depth, default-browser look, mismatched pages) — major;
  · horizontal overflow or broken layout at 390px — major;
  · any console error, any external network request — major.
For each finding set "file" to the exact offending page's ABSOLUTE path and give
a concrete fix. Write ${Q}/visual.md with the screenshot paths + verdict.
pass=true only if every page looks like a real premium site at both widths with
zero console/network errors.`,
    { label: 'qa:visual', schema: FINDINGS, ...m('judge') }),

  () => agent(`You are the arithmetic auditor (aiCRO ${slug}).
The contract linter has already machine-checked every data-check'd .dealmath
strip. Your job is what a parser can't reach:
Re-multiply EVERY derived number in ${C}/analysis (book ch 5, plan capacity
meter, every GTM deck s01 deal-math, open-me stats) that lacks a data-check:
deal × frequency × margin ranges, capacity sums, percentages. Cross-check the
same number appearing in multiple documents (book vs deck vs cover) — they must
agree. Verify every number carries a .tag and the tag type is honest. Where a
strip lacks data-check, your fix should ADD it. Write ${Q}/arithmetic.md showing
your work. findings = every mismatch with the exact corrected value and the
ABSOLUTE file path.`,
    { label: 'qa:arithmetic', schema: FINDINGS, ...m('judge') }),

  ...PANEL.map(p => () => agent(`You are the ${p.voice} review station (lens: ${p.lens}) for aiCRO ${slug}.
Your standard: ${p.standard}
Read: ${p.focus}. Also skim ${C}/open-me.html for framing.
${contract0 && !contract0.skipped ? `The engagement has a machine-enforced claims gate — read ${C}/_work/contract.json
first; any fix you propose must respect its rules (a fix that introduces a
forbidden claim will fail the build).` : ''}
This is a real review, not theater: cite the file (ABSOLUTE path) and the exact
passage for every finding, and write the fix yourself (the replacement copy,
not advice). Findings only where the standard genuinely fails — a clean pass is
a valid outcome. Write ${Q}/panel-${p.voice.toLowerCase()}.md.`,
    { label: `qa:panel-${p.voice.toLowerCase()}`, schema: FINDINGS, ...m('judge') })),
]
const stationNames = ['mechanical', 'visual', 'arithmetic', ...PANEL.map((p) => 'panel-' + p.voice.toLowerCase())]
const stationResults = await runChunked(stationJobs, 'inspect')
const deadStations = stationNames.filter((_, i) => !stationResults[i])
if (deadStations.length) log(`DEAD STATIONS (forces REWORK): ${deadStations.join(', ')}`)

const stations = stationResults.filter(Boolean)
// deterministic findings join the pool with the same shape
const toolFindings = [
  ...(links0.brokenLinks || []).map((x) => ({ severity: 'blocker', file: `${C}/${x.split(' → ')[0]}`, what: `broken link: ${x}`, fix: 'repair the href/src or the missing file', source: 'check-links' })),
  ...(links0.brokenAnchors || []).map((x) => ({ severity: 'major', file: `${C}/${x.split(' → ')[0]}`, what: `broken anchor: ${x}`, fix: 'point at an existing id or add the anchor', source: 'check-links' })),
  ...(links0.renderTimeExternalFetches || []).map((x) => ({ severity: 'blocker', file: `${C}/${x.split(' → ')[0]}`, what: `render-time external fetch: ${x}`, fix: 'inline the asset or remove the reference (zero-network rule)', source: 'check-links' })),
  ...(links0.jargon || []).map((x) => ({ severity: 'major', file: `${C}/${x.split(':')[0]}`, what: `banned jargon: ${x}`, fix: 'replace with client-safe wording (see check-links.mjs rules)', source: 'check-links' })),
  ...((contract0?.violations) || []).map((v) => ({ severity: v.severity === 'blocker' ? 'blocker' : 'major', file: `${C}/${v.file}`, what: `[${v.rule}] ${v.excerpt}`, fix: v.why + ' — reword to satisfy the contract rule', source: 'check-contract' })),
]
const stationFindings = stations.flatMap((s, i) => (s.findings || []).map((f) => ({ ...f, source: stationNames[stationResults.indexOf(s)] || 'station' })))
const allFindings = [...toolFindings, ...stationFindings]
const sev = (s) => allFindings.filter((f) => f.severity === s)
log(`inspection: ${sev('blocker').length} blockers, ${sev('major').length} majors, ${allFindings.length} total (${toolFindings.length} deterministic)`)

/* ================= Fix ================= */
phase('Fix')
let fixed = []
const toFix = [...sev('blocker'), ...sev('major')]
if (toFix.length) {
  const byFile = {}
  for (const f of toFix) (byFile[f.file] = byFile[f.file] || []).push(f)
  fixed = await runChunked(Object.entries(byFile).map(([file, fs]) => () => agent(`You are a fix agent (aiCRO ${slug}). Apply these QA findings to ${file} —
edit in place, smallest correct change, preserve the design-system vocabulary
(read ${root}/process/DESIGN.md if unsure). The engagement's claims gate is
machine-enforced — never introduce a certification/award/naming claim to
"strengthen" copy (read ${C}/_work/contract.json if it exists).
If the file is book/index.html or website/preview.html, fix the SOURCE (chapter
fragment / site page + annotations.json) and re-run the assembler:
  node ${T}/build-book.mjs ${C}/analysis/book
  node ${T}/build-preview.mjs ${C}/analysis/website
Findings:
${fs.map((f, i) => `${i + 1}. [${f.severity}] ${f.where || ''} — ${f.what}\n   FIX: ${f.fix}`).join('\n')}
Return {summary: what you changed, file}.`,
    { label: `fix:${file.split('/').slice(-2).join('/')}`, schema: OUT, ...m('fix') })), 'fix')
  log(`fixes applied to ${fixed.filter(Boolean).length}/${Object.keys(byFile).length} files`)
} else {
  log('nothing to fix — clean inspection')
}

/* ================= Reverify (P3: the trust gap, closed) ================= */
phase('Reverify')
// 1. deterministic classes re-run in code — always
const links1 = await runTool(`node ${T}/check-links.mjs ${C}`, 'reverify:links')
const contract1 = await runTool(`node ${T}/check-contract.mjs ${C}`, 'reverify:contract')
const toolsClean = !!(links1?.passStrict && (contract1 ? contract1.pass !== false : true))

// 2. visual majors: RE-RENDER the fixed pages (never source-grep a visual fix)
const visualFixed = toFix.filter((f) => f.source === 'visual')
let visualRecheck = null
if (visualFixed.length) {
  visualRecheck = await agent(`You are the visual RE-VERIFICATION station (aiCRO ${slug}). These visual
findings were just fixed in source. Re-render each page in a real browser
(gstack /browse, 1440px AND 390px where the finding was width-specific) and
confirm each finding no longer reproduces VISUALLY — a source grep does not count.
${visualFixed.map((f, i) => `${i + 1}. ${f.file} — ${f.what}`).join('\n')}
Return results[] with fixed=true/false and screenshot-path evidence per finding.`,
    { label: 'reverify:visual', schema: RECHECK, ...m('judge') })
}
// 3. panel/arithmetic majors: judge re-reads the exact findings
const proseFixed = toFix.filter((f) => ['panel-dunford', 'panel-christensen', 'panel-cialdini', 'panel-handley', 'arithmetic', 'mechanical'].includes(f.source))
let proseRecheck = null
if (proseFixed.length) {
  proseRecheck = await agent(`You are the fix RE-VERIFICATION judge (aiCRO ${slug}). For each finding below,
read the CURRENT file and verify the specific defect is genuinely gone (not
merely reworded into the same problem). Cite the exact current passage as evidence.
${proseFixed.map((f, i) => `${i + 1}. [${f.source}] ${f.file} — ${f.what}\n   applied fix: ${f.fix}`).join('\n')}
Return results[] with fixed=true/false + evidence per finding.`,
    { label: 'reverify:prose', schema: RECHECK, ...m('judge') })
}
const unfixed = [
  ...((visualRecheck?.results) || []).filter((r) => !r.fixed),
  ...((proseRecheck?.results) || []).filter((r) => !r.fixed),
]

/* ================= Verdict (computed in code, prose by the judge) ======== */
phase('Verdict')
const minors = sev('minor')
let ruling
if (deadStations.length) ruling = 'REWORK'
else if (!toolsClean) ruling = 'REWORK'
else if (toFix.length && (visualFixed.length && !visualRecheck)) ruling = 'REWORK'
else if (unfixed.length) ruling = 'REWORK'
else if (minors.length) ruling = 'SHIP-WITH-CAVEATS'
else ruling = 'SHIP'
const rulingWhy = deadStations.length ? `station(s) never reported: ${deadStations.join(', ')}`
  : !toolsClean ? `deterministic tools failed after fixes (links passStrict=${links1?.passStrict}, contract pass=${contract1?.pass})`
  : unfixed.length ? `${unfixed.length} fix(es) did not verify: ${unfixed.map((u) => u.what).join(' · ').slice(0, 300)}`
  : minors.length ? `${minors.length} minor finding(s) remain as the caveat register`
  : 'all stations clean, all fixes verified, tools green'
log(`RULING (computed): ${ruling} — ${rulingWhy}`)

const verdictDoc = await agent(`You are the QA judge (aiCRO ${slug}, ${date}).
THE RULING IS ALREADY COMPUTED BY THE WORKFLOW — you write the register, you do
NOT change the ruling.
RULING: ${ruling}
REASON: ${rulingWhy}
Inputs to summarize: reports in ${Q}/ (mechanical.json, arithmetic.md, visual.md,
panel-*.md), the deterministic reports (links passStrict=${links1?.passStrict},
jargon=${JSON.stringify(links1?.jargon || [])}, contract=${contract1 ? JSON.stringify(contract1.counts) : 'none'}),
fix summaries: ${JSON.stringify(fixed.filter(Boolean).map(f => f.summary))},
re-verification: ${JSON.stringify({ visual: visualRecheck?.summary, prose: proseRecheck?.summary, unfixed: unfixed.map((u) => u.what) })},
upstream strategy flags (head): ${(upstream?.stdout || '').slice(0, 800)}
Write ${Q}/verdict.md: the ruling verbatim as given, the caveat register (every
open minor: ${JSON.stringify(minors.map((f) => ({ file: f.file, what: f.what })).slice(0, 30))}),
the [verify before publishing] register (${JSON.stringify(links1?.verifyGates || [])}),
and the operator's pre-send checklist. A scoreboard table must use THESE counts
verbatim: ${JSON.stringify({ blockers: sev('blocker').length, majors: sev('major').length, minors: minors.length, fixedFiles: fixed.filter(Boolean).length, unverifiedFixes: unfixed.length })}.
Return {file, summary}.`,
  { label: 'qa:verdict', schema: OUT, ...m('write') })

return {
  verdict: ruling,
  verdictWhy: rulingWhy,
  verdictFile: verdictDoc?.file,
  computed: true,
  tools: { linksPassStrict: links1?.passStrict, contractPass: contract1?.pass ?? 'no contract' },
  stations: stations.map(s => s.summary),
  deadStations,
  findings: { blockers: sev('blocker').length, majors: sev('major').length, minors: minors.length, deterministic: toolFindings.length },
  fixesApplied: fixed.filter(Boolean).length,
  fixesUnverified: unfixed.length,
}

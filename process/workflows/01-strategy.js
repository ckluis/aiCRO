// aiCRO phase 01 — strategy. Run via Workflow({scriptPath, args}).
// args: { root, slug, date, sizeTier, priorWork? }
//   priorWork: optional path to an earlier engagement's artifacts to refresh
//              (agents treat it as prior hypothesis, never as evidence).
// Produces: companies/<slug>/_work/artifacts/01..10-*.md
// GATE after this phase: operator reads 05-icps.md and confirms the ICP set
// and the defunding decision before running 02-build.
export const meta = {
  name: 'aicro-01-strategy',
  description: 'aiCRO strategy: diagnosis, capabilities, competitors, positioning, ICPs, targets, engine, roadmap, GTM kits, website briefs',
  phases: [
    { title: 'Ground', detail: 'diagnosis + capabilities + competitors (parallel)' },
    { title: 'Position', detail: 'positioning, then ICPs with derived deal math' },
    { title: 'Execute', detail: 'targets + engine, then roadmap + GTM kits + website briefs' },
    { title: 'Audit', detail: 'arithmetic + consistency check over all artifacts' },
  ],
}

const { root, slug, date, sizeTier = 'S', priorWork, costTier } = (typeof args === "string" ? JSON.parse(args) : (args || {}))
if (!root || !slug || !date) throw new Error('args {root, slug, date} required')
const W = `${root}/companies/${slug}/_work`
const A = `${W}/artifacts`
const T = `${root}/process/templates`

// P4 tier routing (ADR-001): omit costTier → session tier, unchanged behavior
const TIERS = {
  runner: { economy: ['haiku', 'low'], standard: ['haiku', 'low'], premium: ['haiku', 'low'] },
  reason: { economy: ['sonnet', 'high'], standard: ['opus', 'high'], premium: ['opus', 'high'] },
  judge: { economy: ['sonnet', 'high'], standard: ['opus', 'high'], premium: ['opus', 'high'] },
}
const m = (cls) => costTier && TIERS[cls]?.[costTier]
  ? { model: TIERS[cls][costTier][0], effort: TIERS[cls][costTier][1] } : {}
const RUN = {
  type: 'object',
  properties: { stdout: { type: 'string', description: 'the full stdout, verbatim' } },
  required: ['stdout'],
}

const OUT = {
  type: 'object',
  properties: {
    file: { type: 'string' },
    summary: { type: 'string', description: '2-4 sentences: the conclusions, not the process' },
    flags: { type: 'array', items: { type: 'string' }, description: 'open questions, verify-gates, contradictions noticed' },
  },
  required: ['file', 'summary'],
}
const ICPOUT = {
  type: 'object',
  properties: {
    file: { type: 'string' },
    summary: { type: 'string' },
    flags: { type: 'array', items: { type: 'string' } },
    icps: {
      type: 'array',
      description: 'the ICP set, ranked',
      items: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'kebab-case, e.g. architects' },
          name: { type: 'string' },
          rank: { type: 'number' },
          primary: { type: 'boolean' },
          annualValue: { type: 'string', description: 'derived $ range with tag' },
          gtmDepth: { type: 'string', enum: ['full', 'light'], description: 'per PIPELINE.md §5 depth budget' },
        },
        required: ['slug', 'name', 'rank', 'primary', 'gtmDepth'],
      },
    },
  },
  required: ['file', 'summary', 'icps'],
}

const COMMON = `You are a strategy consultant inside the aiCRO pipeline (engagement ${slug}, ${date}, sizeTier ${sizeTier}).
MANDATORY first reads: ${root}/process/PIPELINE.md (§2 evidence discipline, §3 your
artifact's method row, §5 depth budgets, §6 framework rubric) and ${W}/fact-base.md.
${priorWork ? `PRIOR ENGAGEMENT: ${priorWork} contains an earlier version of this work.
Read the artifacts relevant to yours. Treat conclusions as hypotheses to confirm,
correct, or discard against current evidence — named defects in the prior version
must NOT survive into yours.` : ''}
CUSTOMER BRIEF: if ${root}/companies/${slug}/brief.json exists, read it first. Its
decision.pick is the Primary, and only that group gets gtmDepth "full". Its
decision.notChasing groups get no hours. If results.json is beside it, those
results outrank every estimate. Do not re-rank the groups without new evidence;
if you find some, raise it as a flag for the operator instead.
Voice: bug-tracker candor, named entities, verbatim evidence, zero filler.
Write markdown dense enough that a build agent can render your artifact without
asking questions. Return ONLY the manifest — your file is the product.`

phase('Ground')
const ground = await parallel([
  () => agent(`${COMMON}
Artifact: ${A}/01-diagnosis.md (PIPELINE §3 row 01 — CRO 7-point audit).
Also read ${W}/live-site-audit.md and ${W}/raw/ if present for verbatim evidence.
Every defect: severity P0/P1/P2, verbatim evidence, why it matters, minutes-to-fix,
exact CMS click-path. Triage table: Today / This Week / This Quarter.`,
    { label: 'strategy:diagnosis', schema: OUT, ...m('reason') }),
  () => agent(`${COMMON}
Artifact: ${A}/02-capabilities.md (PIPELINE §3 row 02 — Claimed/Shown/Proven/
Best-of-best/12-month-ceiling matrix, each row marked price-MAKER or price-TAKER,
with the amplify/retire calls).`,
    { label: 'strategy:capabilities', schema: OUT, ...m('reason') }),
  () => agent(`${COMMON}
Artifact: ${A}/03-competitors.md (PIPELINE §3 row 03 — tiered verdicts, copy/avoid
lists, realism + hallucination gates). Resolve any closest-rival ambiguity
explicitly: name ONE closest threat and say why, so every later artifact agrees.`,
    { label: 'strategy:competitors', schema: OUT, ...m('reason') }),
])
if (ground.filter(Boolean).length < 3) throw new Error('a grounding artifact failed — rerun before continuing')
log('grounded: ' + ground.map(g => g.summary.split('.')[0]).join(' · '))

phase('Position')
const positioning = await agent(`${COMMON}
Artifact: ${A}/04-positioning.md (PIPELINE §3 row 04). Read ${A}/01..03 first.
Deliver: named analogs, 2x2 map coordinates (now + target), one-sentence thesis,
the honest moat, 3 verbatim hero candidates, service-promise candidates,
per-audience pedigree rules.`,
  { label: 'strategy:positioning', schema: OUT, ...m('reason') })

const icpwork = await agent(`${COMMON}
Artifact: ${A}/05-icps.md (PIPELINE §3 row 05). Read ${A}/02 and ${A}/04 first.
3-5 ICPs per the ${sizeTier} depth budget. Per ICP: envelope with DERIVED annual $
(show the arithmetic — it will be re-multiplied by an auditor), JTBD quote,
Four Forces, top-3 objections with answers, anti-personas, buying triad.
Rank falls out of the math. Exactly one Primary. End with the explicit
defunding decision and the gtmDepth call per ICP (full/light).`,
  { label: 'strategy:icps', schema: ICPOUT, ...m('reason') })
if (!icpwork?.icps?.length) throw new Error('ICP synthesis failed')
const icps = icpwork.icps
log(`ICPs: ${icps.map(i => `${i.rank}.${i.slug}${i.primary ? '*' : ''}`).join(' ')}`)

phase('Execute')
const exec1 = await parallel([
  () => agent(`${COMMON}
Artifact: ${A}/06-targets.md (PIPELINE §3 row 06). Read ${A}/05 and any raw
competitor/footprint files. Named accounts per ICP with fit confidence + citation;
disqualified list with reasons; name the single easiest first yes.`,
    { label: 'strategy:targets', schema: OUT, ...m('reason') }),
  () => agent(`${COMMON}
Artifact: ${A}/07-engine.md (PIPELINE §3 row 07). Read ${A}/05. State machine sized
to the business, failure modes per transition, relationship rubric, cadence with
the keystone habit named, $0 tracker spec.`,
    { label: 'strategy:engine', schema: OUT, ...m('reason') }),
])
if (exec1.filter(Boolean).length < 2) throw new Error('targets/engine failed — rerun')

const gtmJobs = icps.map(icp => () => agent(`${COMMON}
Artifact: ${A}/09-gtm-${icp.slug}.md — the full GTM source kit for "${icp.name}"
(rank ${icp.rank}${icp.primary ? ', PRIMARY' : ''}, depth: ${icp.gtmDepth}).
Read ${A}/04, ${A}/05, ${A}/06, ${A}/07 first. Follow PIPELINE.md §4 EXACTLY —
all 10 sections${icp.gtmDepth === 'light' ? ' in light form: definition + angles + one sequence + channel Skip-lines; say on line one why this segment gets the light kit' : ''}. Every asset verbatim and sendable. Hours-cost the calendar
against the capacity reality in fact-base/07-engine.`,
  { label: `strategy:gtm-${icp.slug}`, schema: OUT, ...m('reason') }))

const exec2 = await parallel([
  () => agent(`${COMMON}
Artifact: ${A}/08-roadmap.md (PIPELINE §3 row 08). Read ${A}/01, ${A}/05, ${A}/07.
Phase -1 access gate, Phase 0 live-defects-only, phased moves with owner/min/day,
capacity budget summed vs real hours with overflow in Deferred, the
"if you only do one thing" call, 3-number Day-0 baseline, 30-day binary
checkpoint with a real date relative to ${date}.`,
    { label: 'strategy:roadmap', schema: OUT, ...m('reason') }),
  ...gtmJobs,
  () => agent(`${COMMON}
Artifact: ${A}/10-website-briefs.md (PIPELINE §3 row 10). Read ${A}/01, ${A}/04,
${A}/05, ${A}/06. For EVERY page of the proposed rebuilt site (respect the
${sizeTier} page budget, PIPELINE §5): page goal, audience, full section list with
verbatim copy blocks (heroes, CTAs, proof placement), and PER-SECTION rationale —
what the section does, why (name the persuasion/CRO principle), and which book
chapter carries the argument. The rationale becomes the preview sidebar verbatim,
so write it to a business owner, not to a consultant. Include brand direction
(palette, type feel, photography rules) for the site stylesheet, and the page
list with file names, nav order, and URL paths.`,
    { label: 'strategy:website-briefs', schema: OUT, ...m('reason') }),
])
// every artifact here is a build-phase input — a silent loss becomes a missing
// deliverable downstream, so gate the batch like exec1
const exec2Lost = exec2.filter((r) => !r).length
if (exec2Lost) throw new Error(`${exec2Lost} of ${exec2.length} roadmap/GTM/briefs artifacts failed — resume before the ICP gate`)

phase('Audit')
const audit = await agent(`You are the arithmetic-and-consistency auditor (aiCRO ${slug}).
Read EVERY file in ${A}/. Check: (1) every deal-math strip re-multiplies correctly,
including ranges; (2) capacity budget sums; (3) cross-artifact consistency —
same closest rival, same ICP ranks/names everywhere, same hero/promise wording,
same dates; (4) every number has a source tag; (5) every named entity has a
citation. FIX small mechanical errors directly in the files (note each fix);
list anything structural you did not fix. Write ${W}/qa/strategy-audit.md and
return the manifest with flags = unfixed issues.`,
  { label: 'strategy:audit', schema: OUT, ...m('judge') })

// P3 (ADR-001): draft the machine-checkable engagement contract for the
// operator to confirm/edit at the ICP gate — the binding gate becomes data.
const contractDraft = await agent(`You are the contract drafter (aiCRO ${slug}). If ${W}/contract.json already
exists, read it, reconcile it with ${A}/05-icps.md (icps/dealMath/depth), keep
every existing gate rule, and rewrite it updated. Otherwise author it fresh.
READ FIRST: ${root}/process/templates/contract-schema.md (the schema + authoring
guidance — follow it exactly), ${W}/fact-base.md (especially any sensitivity
flags / gate decisions sections), ${A}/05-icps.md (the confirmed set + envelope
strips) and ${A}/04-positioning.md.
Write ${W}/contract.json: engagement block, modes (sensitive if the domain is
defense/medical/regulated/dual-use; sizeTier ${sizeTier}), gate.rules[] for every
forbidden/gated claim the fact base establishes (forbid / requireContext with
attributedTo per the schema guidance), icps[] with dealMath envelopes taken from
the 05 strips, depth, naming (ndaGated, requireCitation, byline), contentSafety
(framingRegister + per-group reframeHints for any sensitive group).
Then run: node ${T}/check-contract.mjs ${root}/companies/${slug} --stage build
and include its counts in your summary (violations in artifacts are FINDINGS for
the operator, not necessarily errors — the artifacts may legitimately discuss
what the site must not claim; tune scopes per the schema guidance).
Return {file: the contract path, summary, flags: open questions for the operator}.`,
  { label: 'strategy:contract-draft', schema: OUT, ...m('reason') })

// flags no longer die in chat: persist them where 03-qa reads
const flagsAll = [...ground, positioning, icpwork, ...exec1, ...exec2].filter(Boolean).flatMap(r => r.flags || [])
const flagsJson = JSON.stringify({ date, auditFlags: audit?.flags ?? [], phaseFlags: flagsAll,
  contractDraft: contractDraft?.summary ?? null }, null, 1)
await agent(`Create the file ${W}/qa/strategy-flags.json (mkdir -p ${W}/qa first) with EXACTLY
this content via a quoted heredoc (cat > file << 'EOF' … EOF), then run
wc -c on it and return that output verbatim in "stdout":
AICRO_JSON_START
${flagsJson}
AICRO_JSON_END`, { label: 'strategy:flags-record', schema: RUN, ...m('runner') })

return {
  artifacts: [...ground, positioning, icpwork, ...exec1, ...exec2].filter(Boolean).map(r => r.file),
  icps,
  sizeTier,
  auditSummary: audit?.summary,
  auditFlags: audit?.flags ?? [],
  contract: contractDraft?.file,
  contractFlags: contractDraft?.flags ?? [],
  flags: flagsAll,
  gate: `OPERATOR GATE: (1) read ${A}/05-icps.md — confirm ICP set, the Primary, the defunding decision; (2) review/edit ${W}/contract.json — the machine-enforced gate for every later phase. Then run 02-build.js with the icps array from this result.`,
}

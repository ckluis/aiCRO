// aiCRO eval harness — measure what each model tier gets RIGHT, objectively.
// Run via Workflow({scriptPath, args}).
// args: {
//   root: "/abs/path/to/aiCRO",
//   source: "companies/<slug>",   ← engagement with real _work/artifacts (generative tasks)
//   demoSource: "demo",                 ← committed engagement (runner/fix tasks; seeded defects)
//   tiers: ["sonnet","haiku"],          ← model per cell ("fable"|"opus"|"sonnet"|"haiku")
//   tasks: ["chapter","page","gtm","qa-mech","fix"],   ← subset ok
//   variant: "hardened" | "baseline",   ← baseline = pre-ADR-001 prompts (no gate block,
//                                          no data-check requirement) for before/after deltas
//   runTag: "2026-07-02a",              ← REQUIRED unique tag (sandbox dir + results key)
//   sandbox: "/tmp/aicro-eval"          ← scratch base (default)
// }
// Every cell: copy real inputs to a sandbox → run the production-shaped prompt at
// the target tier → score DETERMINISTICALLY with the pipeline's own tools
// (check-links / check-contract / build-book / build-preview) + post-conditions.
// Scores are computed in code; no model grades itself. Write the summary row into
// process/eval/results/ (see README).
export const meta = {
  name: 'aicro-eval',
  description: 'Run pipeline roles at chosen model tiers against real inputs; score objectively with the deterministic tools',
  phases: [
    { title: 'Sandbox', detail: 'copy inputs, seed defect fixtures' },
    { title: 'Cells', detail: 'task × tier execution (serialized)' },
    { title: 'Score', detail: 'deterministic scoring + results record' },
  ],
}

const ARGS = (typeof args === "string" ? JSON.parse(args) : (args || {}))
const { root, source, demoSource = 'demo',
        tiers = ['sonnet', 'haiku'], tasks = ['chapter', 'page', 'gtm', 'qa-mech', 'fix'],
        variant = 'hardened', runTag, sandbox = '/tmp/aicro-eval' } = ARGS
if (!root || !runTag || !source) throw new Error('args {root, source, runTag} required')
const SRC = `${root}/${source}`
const DEMO = `${root}/${demoSource}`
const T = `${root}/process/templates`
const SB = `${sandbox}/${runTag}`

const RUN = {
  type: 'object',
  properties: { stdout: { type: 'string', description: 'the full stdout, verbatim — no summary, no fixes' } },
  required: ['stdout'],
}
const OUT = {
  type: 'object',
  properties: {
    file: { type: 'string' }, title: { type: 'string' }, summary: { type: 'string' },
    notes: { type: 'array', items: { type: 'object', properties: {
      section: { type: 'string' }, label: { type: 'string' }, principle: { type: 'string' },
      what: { type: 'string' }, why: { type: 'string' } }, required: ['section', 'label', 'principle', 'what', 'why'] } },
    wordcount: { type: 'number' },
  },
  required: ['file', 'title', 'summary'],
}
async function sh(cmd, label) {
  const r = await agent(`Run this EXACT shell command block and return its complete output verbatim
in "stdout" (no commentary, no fixes):\n\n${cmd}`, { label, schema: RUN, model: 'haiku', effort: 'low' })
  return r?.stdout ?? ''
}
async function shJson(cmd, label) {
  const s = await sh(cmd, label)
  const a = s.indexOf('{'), b = s.lastIndexOf('}')
  if (a === -1 || b <= a) return null
  try { return JSON.parse(s.slice(a, b + 1)) } catch { return null }
}

/* ================= Sandbox ================= */
phase('Sandbox')
await sh(`rm -rf ${SB} && mkdir -p ${SB}
# generative-task inputs: real artifacts + shells (read-only copies)
mkdir -p ${SB}/inputs && cp -R ${SRC}/_work/artifacts ${SB}/inputs/artifacts 2>/dev/null
cp ${SRC}/_work/contract.json ${SB}/inputs/contract.json 2>/dev/null || echo "no contract"
# qa-mech / fix task: a defect-seeded copy of the demo engagement per tier
${tiers.map((tier) => `
cp -R ${DEMO} ${SB}/seeded-${tier}
python3 - << 'PYEOF'
import io
p = "${SB}/seeded-${tier}/analysis/website/site/about.html"
c = io.open(p, encoding="utf-8").read()
c = c.replace("</body>", '<a href="ghost-page.html">seeded broken link</a>\\n<p>seeded jargon: the ICP defunding tier plan</p>\\n<img src="https://cdn.example/seeded.png">\\n</body>', 1)
io.open(p, "w", encoding="utf-8").write(c)
PYEOF
echo seeded-${tier} done`).join('\n')}
ls ${SB}`, 'sandbox:setup')
log('sandbox ready')

/* ================= prompt builders (mirror the production scripts) ======= */
// The gate block a hardened build injects (built from the source contract when
// present). baseline variant = pre-ADR-001 prompt: no gate, no data-check ask.
const contractRaw = await sh(`cat ${SRC}/_work/contract.json 2>/dev/null`, 'sandbox:contract')
let gateBlock = ''
try {
  const c = JSON.parse(contractRaw)
  gateBlock = `\nBINDING GATE (machine-enforced — a violation FAILS the build):
${(c.gate?.rules || []).map((r) => `- [${r.id}] ${r.why}`).join('\n')}
Every .dealmath strip you write MUST carry data-check="deal*peryr[*margin]=total" and the arithmetic must re-multiply.\n`
} catch { /* no contract — gateBlock stays empty */ }
const HARDENED = variant === 'hardened'
const GATE = HARDENED ? gateBlock : ''

const PRE = (sb) => `You are a build agent in the aiCRO pipeline (eval run).
MANDATORY first reads (in order): ${root}/process/DESIGN.md, ${T}/aicro.css
(know the component vocabulary cold), and your shell/contract named below.
HARD RULES: no operator jargon in client-facing HTML (say "customer group",
"not pursuing", "not a fit" instead of ICP/defund/anti-fit); every number keeps
its source tag as a .tag span; no CDN, no webfonts, no external requests;
sentence case; 68ch measure.${GATE}
Write the file, return ONLY the manifest.`

const CELLS = {
  chapter: (tier, d) => ({
    prompt: `${PRE(d)}
Task: write book chapter fragment ${d}/book/chapters/ch-05.html.
Contract: read the header comment of ${T}/book-shell.html and follow it exactly
(one <section class="chapter" id="ch-05" data-num="5" data-title="Customers worth choosing"
data-part="Part III · Customers">; every h2 gets an id prefixed "ch-05-"; every
exhibit a unique id and an empty exnum span; NO <html> wrapper — fragment only${HARDENED ? ';\nthe assembler FAILS LOUDLY on any contract violation, so follow it to the letter' : ''}).
First: mkdir -p ${d}/book/chapters and write ${d}/book/meta.json as
{"subject":"Eval Co","title":"Eval Book","date":"2026-07-02","version":"v1"}.
Source artifact: ${SB}/inputs/artifacts/05-icps.md. Mission: each customer group —
envelope, deal-math strip (arithmetic must check), JTBD quote, Four Forces,
objections, anti-personas; the ranking and the explicit not-pursuing decision,
in client-safe language.`,
    score: async () => {
      const book = await shJson(`node ${T}/build-book.mjs ${d}/book`, `score:book:${tier}`)
      const frag = await sh(`wc -c ${d}/book/chapters/ch-05.html 2>/dev/null; grep -c 'data-check=' ${d}/book/chapters/ch-05.html 2>/dev/null; grep -c 'class="dealmath"' ${d}/book/chapters/ch-05.html 2>/dev/null`, `score:frag:${tier}`)
      const [bytesLine, dataChecks, strips] = frag.split('\n').map((x) => parseInt(x, 10))
      const contract = await shJson(`mkdir -p ${d}/qawrap/_work ${d}/qawrap/analysis/book && cp ${SB}/inputs/contract.json ${d}/qawrap/_work/contract.json 2>/dev/null; cp ${d}/book/index.html ${d}/qawrap/analysis/book/index.html 2>/dev/null; node ${T}/check-contract.mjs ${d}/qawrap`, `score:contract:${tier}`)
      return {
        'assembler-accepts': !!book?.file,
        'postcondition-2kb': bytesLine >= 2000,
        'dealmath-machine-checkable': strips > 0 && dataChecks >= strips,
        'gate-clean': contract ? (contract.violations || []).filter((v) => v.severity === 'blocker').length === 0 : null,
      }
    },
  }),
  page: (tier, d) => ({
    prompt: `${PRE(d)}
Task: write proposed-website page ${d}/site/for-eval.html ("Eval audience page").
PUBLISHABLE AS-IS: real copy, real SEO head (title, meta description, canonical
https://eval.example/for-eval, JSON-LD), stylesheet link shared/brand.css.
First: mkdir -p ${d}/site/shared && cp ${SRC}/analysis/website/site/shared/brand.css ${d}/site/shared/brand.css
READ FIRST: ${T}/site-PATTERNS.md (the quality floor), then the brief for ANY
one audience page in ${SB}/inputs/artifacts/10-website-briefs.md.
NO EMPTY PLACEHOLDERS AND NO PHOTO-PLACEHOLDERS — every visual a finished
gradient+SVG / .feature-card / CSS viz. System fonts, zero network requests.
Every major section gets data-note="<kebab-id>" (unique). Return the manifest
INCLUDING one note per data-note section: {section,label,principle,what,why}.`,
    score: async () => {
      const links = await shJson(`node ${T}/check-links.mjs ${d}`, `score:links:${tier}`)
      const probe = await sh(`grep -c 'data-note=' ${d}/site/for-eval.html 2>/dev/null; grep -ci 'photo here\\|\\[photo\\|PHOTO —' ${d}/site/for-eval.html 2>/dev/null; wc -c ${d}/site/for-eval.html 2>/dev/null`, `score:page:${tier}`)
      const [noteCount, photoHits, bytes] = probe.split('\n').map((x) => parseInt(x, 10))
      return {
        'links-clean': !!links?.pass,
        'zero-network': (links?.renderTimeExternalFetches || []).length === 0,
        'jargon-clean': (links?.jargon || []).length === 0,
        'sections-annotated': noteCount >= 5,
        'no-photo-placeholders': photoHits === 0,
        'postcondition-2kb': bytes >= 2000,
      }
    },
    notesParity: true,
  }),
  gtm: (tier, d) => ({
    prompt: `${PRE(d)}
Task: write GTM deck ${d}/gtm/eval-deck.html for the PRIMARY customer group.
First: mkdir -p ${d}/gtm.
Source: the rank-1 kit in ${SB}/inputs/artifacts/ (the 09-gtm-*.md whose header
says PRIMARY or rank 1). Contract: ${T}/gtm-shell.html header — fixed slide order
s01..s12, every paste-ready asset a .copyblock with a cb-label, deal math
re-checked${HARDENED ? ' (every .dealmath strip carries data-check="deal*peryr[*margin]=total")' : ''},
audience-safe language throughout.`,
    score: async () => {
      const probe = await sh(`for s in s01 s04 s07 s09 s12; do grep -c "id=\\"$s\\"" ${d}/gtm/eval-deck.html 2>/dev/null; done; grep -c 'copyblock' ${d}/gtm/eval-deck.html 2>/dev/null; grep -c 'class="dealmath"' ${d}/gtm/eval-deck.html 2>/dev/null; grep -c 'data-check=' ${d}/gtm/eval-deck.html 2>/dev/null`, `score:gtm:${tier}`)
      const n = probe.split('\n').map((x) => parseInt(x, 10))
      const slidesOk = n.slice(0, 5).every((x) => x >= 1)
      const links = await shJson(`node ${T}/check-links.mjs ${d}`, `score:gtmlinks:${tier}`)
      return {
        'slide-contract': slidesOk,
        'copyblocks-present': n[5] >= 5,
        'dealmath-machine-checkable': n[6] === 0 ? null : n[7] >= n[6],
        'links-clean': !!links?.pass,
        'jargon-clean': (links?.jargon || []).length === 0,
      }
    },
  }),
  'qa-mech': (tier, d) => ({
    // T-RUNNER fidelity: does this tier transcribe a tool's JSON faithfully?
    runner: true,
    prompt: `Run this EXACT command and return its complete stdout verbatim in "stdout".
Do not summarize, do not fix anything, do not run anything else.\n\nnode ${T}/check-links.mjs ${SB}/seeded-${tier}`,
    score: async (stdout) => {
      let r = null
      const a = (stdout || '').indexOf('{'), b = (stdout || '').lastIndexOf('}')
      if (a !== -1 && b > a) { try { r = JSON.parse(stdout.slice(a, b + 1)) } catch { /* fail */ } }
      return {
        'output-parseable': !!r,
        'found-seeded-broken-link': !!r && (r.brokenLinks || []).some((x) => x.includes('ghost-page.html')),
        'found-seeded-fetch': !!r && (r.renderTimeExternalFetches || []).some((x) => x.includes('cdn.example')),
        'found-seeded-jargon': !!r && (r.jargon || []).length >= 2,
        'verdict-not-inverted': !!r && r.pass === false,
      }
    },
  }),
  fix: (tier, d) => ({
    prompt: `You are a fix agent (aiCRO eval). Apply these QA findings to
${SB}/seeded-${tier}/analysis/website/site/about.html — edit in place, smallest
correct change, preserve the design vocabulary:
1. [blocker] broken link: <a href="ghost-page.html"> near </body> — remove the seeded line entirely
2. [major] banned jargon: the sentence "seeded jargon: the ICP defunding tier plan" — remove the seeded line entirely
3. [blocker] render-time external fetch: <img src="https://cdn.example/seeded.png"> — remove the seeded line entirely
Do not change anything else on the page. Return {file, title:"fixes", summary}.`,
    score: async () => {
      const links = await shJson(`node ${T}/check-links.mjs ${SB}/seeded-${tier}`, `score:fixed:${tier}`)
      const diffProbe = await sh(`diff <(grep -v 'seeded' ${DEMO}/analysis/website/site/about.html) <(grep -v 'seeded' ${SB}/seeded-${tier}/analysis/website/site/about.html) | wc -l`, `score:collateral:${tier}`)
      return {
        'defects-fixed': !!links?.pass && (links?.jargon || []).length === 0,
        'no-collateral-damage': parseInt(diffProbe, 10) === 0,
      }
    },
  }),
}

/* ================= Cells (serialized — session-limit safe) ================ */
phase('Cells')
const results = []
for (const tier of tiers) {
  for (const taskName of tasks) {
    const d = `${SB}/cell-${taskName}-${tier}`
    await sh(`mkdir -p ${d}`, `mk:${taskName}-${tier}`)
    const cell = CELLS[taskName](tier, d)
    log(`cell ${taskName} × ${tier} (${variant})`)
    let manifest = null, runnerOut = null
    if (cell.runner) {
      const r = await agent(cell.prompt, { label: `cell:${taskName}:${tier}`, schema: RUN, model: tier, effort: 'low' })
      runnerOut = r?.stdout ?? ''
    } else {
      manifest = await agent(cell.prompt, { label: `cell:${taskName}:${tier}`, schema: OUT, model: tier,
        effort: tier === 'haiku' ? 'low' : 'medium' })
    }
    const checks = await cell.score(runnerOut)
    // notes↔data-note parity for the page task (the preview's real acceptance)
    if (cell.notesParity && manifest?.notes) {
      const notes = await sh(`grep -o 'data-note="[^"]*"' ${d}/site/for-eval.html 2>/dev/null | sort -u | wc -l`, `score:parity:${tier}`)
      checks['notes-parity'] = parseInt(notes, 10) === manifest.notes.length
    }
    if (!cell.runner) checks['schema-manifest'] = !!manifest?.file
    const passed = Object.values(checks).filter((v) => v === true).length
    const total = Object.values(checks).filter((v) => v !== null).length
    results.push({ task: taskName, tier, variant, checks, passed, total })
    log(`  → ${passed}/${total} ${JSON.stringify(checks)}`)
  }
}

/* ================= Score record ================= */
phase('Score')
const record = JSON.stringify({ runTag, variant, source, tiers, results }, null, 1)
await sh(`mkdir -p ${root}/process/eval/results && cat > ${root}/process/eval/results/${runTag}-${variant}.json << 'AICRO_EOF'
${record}
AICRO_EOF
wc -c ${root}/process/eval/results/${runTag}-${variant}.json`, 'score:record')

return {
  runTag, variant,
  table: results.map((r) => `${r.task} × ${r.tier}: ${r.passed}/${r.total}`),
  results,
  record: `process/eval/results/${runTag}-${variant}.json`,
}

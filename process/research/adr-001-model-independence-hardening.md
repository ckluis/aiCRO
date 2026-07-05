# ADR-001 — Model-independence hardening: move correctness from model judgment to tooling

**Status:** accepted & implemented (P1–P6 shipped 2026-07-02; eval baselines in
`process/eval/results/`) · **Date:** 2026-07-02
**Companion:** `audit-2026-07-findings-register.md` (local-only, full evidence; cites
live engagements and is gitignored — this ADR is the committed, client-clean record).

---

## 1. Context

aiCRO was authored and so far executed by a frontier model. Real engagements will be
run by lower-tier models (Opus/Sonnet for reasoning, Haiku for mechanical roles), and
the authoring model will not be available. Today the pipeline's correctness rests on
the executing model being smart, honest, and careful in exactly the places where a
weaker model drifts: claim discipline, deal math, evidence tagging, QA verdicts, and
transcription of structured data. A live dual-use engagement surfaced this concretely:
a prompt-only "binding gate" of forbidden claims, a policy-blocked article in a
sensitive domain, a structured manifest returned without its required field, a QA fix
round that never re-verified the visual finding it fixed, and a link checker with a
false positive that lower tiers would have trusted blindly.

**The goal:** a Sonnet-executed engagement lands within a small, measured delta of a
frontier-model run, and Haiku can safely own mechanical roles — with zero functionality
removed.

## 2. Method

A 7-dimension audit fan-out (gate, schemas, QA-trust, tool correctness, arithmetic,
resilience/content-safety, tier readiness; 144 agents) produced **68 findings
(20 critical / 41 major / 7 minor)**. Verification was adversarial and layered:
7 findings verified by paired LLM skeptics (code-truth + materiality) before a session
usage limit stranded the remaining verifier fan-out; every load-bearing stranded
finding was then verified **deterministically** — fixture tests against the three
build/check tools, greps against the three reference engagements, and direct code
reads of all seven workflow scripts. One finding was partially refuted and softened.
The stranding itself is live evidence for the resilience findings (failure-cause
conflation, no retry) — the audit reproduced ground-truth failure #6 while measuring it.

## 3. Diagnosis — six load-bearing leaks

**L1 · Deterministic signals never bind.** `check-links.mjs`, `build-book.mjs`, and
`build-preview.mjs` are deterministic and produce exit codes — but no workflow ever
invokes them from code. Every run is inside an agent prompt; every pass/fail the
orchestrator sees is a model-transcribed boolean. `build-preview` exits 0 even with
annotation problems; `check-links`' `pass` field ignores its own jargon findings, and
both committed and local reference engagements carry live banned-string hits under
`pass: true`. A weak mechanical agent can skip the tool, run it in the wrong directory,
or transcribe the wrong verdict — the workflow cannot tell. *(Verified: paired skeptics
+ fixtures.)*

**L2 · The engagement gate is prompt memory.** The per-engagement binding gate
(forbidden claims, naming rules, register) exists only as prompt text in two one-off
scripts and prose in the fact base. The main build workflow's chapter/page/GTM agents
and the entire QA workflow carry **no gate at all**; QA fix agents can *introduce*
violations after the last gate-carrying phase. A grep confirmed an NDA-gated name
shipped in public paste-as-is deliverables of the live engagement. Corollary
(privacy): because gates are hardcoded in scripts instead of per-engagement data,
client-confidential text sat in untracked files inside a committed directory — closed
in this change by gitignoring the two scripts; structurally closed by M1. *(Verified:
code reads + greps.)*

**L3 · No post-conditions.** No workflow ever stats a file an agent claims to have
written. Existence/size checks are prompt instructions ("verify >2KB") — the same
model class trusted twice. Several schemas require only `summary`, so fix/verdict/
recovery agents can succeed while producing nothing (this fired in the live run).
Exact-JSON artifacts (`annotations.json`, the build manifest) are agent-retyped with
no disk-vs-orchestrator diff. Failure gates are inconsistent (one fan-out has none) and
the `>2 failures` threshold makes partial loss invisible below it. *(Verified: paired
skeptics + code reads.)*

**L4 · The tools are weak-model-hostile.** Exactly where lower tiers lean hardest,
the tools tolerate silently or fail misleadingly (all fixture-verified):
- `check-links`: blind to single-quoted/unquoted URLs, `srcset`, media/iframe embeds,
  CSS `url()`; scans HTML comments (false positives) and accepts comment-only anchors
  (false negatives); the "tier" jargon ban documented in README/PIPELINE is
  unimplemented; jargon never affects `pass`.
- `build-book`: the chapter regex is attribute-order-exact — a reordered attribute
  silently drops the chapter from the TOC while its body ships (exit 0); exhibit-number
  skew is warn-only; `String.replace` metacharacters corrupt money text (`$$`→`$`) and
  `$&` kills assembly with a misleading "check shell" error.
- `build-preview`: stylesheet inlining requires `rel` before `href` (else silently not
  inlined); exits 0 with annotation problems, so the prompt loop "re-run until
  problems = 0" has no teeth.

**L5 · Arithmetic and evidence discipline are unenforced.** The "permanent arithmetic
station" is one LLM doing mental math with a scope list that misses whole strip
populations. The committed public demo contains a deal-math strip whose stated product
is wrong (a retention factor added without recomputing). The strategy auditor found a
real cross-document contradiction in the live engagement, wrote "Not fixed" into a
report — and the flag died there; upstream flags never reach QA. Deal-math grammar has
drifted into three dialects, most strips unparseable by any single parser. Source-tag
presence ("or the number is cut") has zero mechanical enforcement. *(Verified:
fixtures + greps + code reads.)*

**L6 · One tier, no routing, failure-cause blindness.** No `agent()` call passes
model/effort anywhere (~30 roles all at session tier). `agent()` nulls conflate policy
refusal, session death, and skip, so the right response (reframe vs retry vs resume)
can't be automated — the live dual-use article block was recovered by a hand-authored
script whose framing text is exactly the reusable discipline the pipeline lacks. No
retry, no backoff, no per-agent timeout. QA verdicts are a prompt rubric even though
the workflow already computes the counts; a reference verdict's own scoreboard
miscounts its stations (2 majors tallied as 1) — tallies nothing validates.

## 4. Decision — six mechanisms

**M1 · Machine-checkable engagement contract.** Every engagement gets
`_work/contract.json`: gate rules (`forbid` and fail-closed `requireContext` regex
rules with per-rule scope), extended jargon list, the operator-confirmed ICP set with
deal-math envelopes, depth budget, naming rules (citation-required, NDA-gated),
byline, and mode flags (`sensitive`, `costTier`). A new zero-dep
`templates/check-contract.mjs` enforces it over `analysis/` + `open-me.html` (and
artifacts at build time): gate scan, jargon scan, **deal-math re-multiplication** (new
`data-check="a*b*c=d"` attribute on `.dealmath` strips, best-effort text parse for
legacy), ICP-consistency and depth-count checks, tag-presence advisory. Its `pass`
accounts for everything it measures. The gate moves from prompt memory to data —
which also keeps client-confidential rules out of committed scripts permanently.

**M2 · Exit codes bind; verdicts are computed.** The Workflow sandbox has no
filesystem, so deterministic checks run through a minimal **tool-runner** role
(Haiku-safe contract: "run this command, return stdout verbatim" with a strict
schema); all parsing, thresholding, and verdict logic moves into workflow **code**.
`03-qa`'s SHIP / SHIP-WITH-CAVEATS / REWORK is computed from station findings +
linter/link-checker JSON; the judge agent writes the prose register, not the ruling.
Assemblers' exit codes and `problems` counts become hard gates.

**M3 · Post-condition ledger.** Workflow code always knows the expected file list
before a fan-out (it builds the prompts). After each batch, a runner stats every
expected path (`bytes`, `sha256` where the orchestrator holds the exact content) and
code compares — existence, minimum size, shape probes, hash equality for transcribed
JSON. Under-delivery becomes a named, actionable failure instead of a silent hole.
Schemas tighten in the same pass: `pass`/`findings`/`file` required wherever code
branches on them.

**M4 · Tool hardening + fixture regression suite.** Fix every fixture-verified defect
in L4; strip comments before scanning; add `srcset`/media/CSS-`url()` coverage;
attribute-order-tolerant chapter parsing with **loud** failure on any dropped chapter;
replacement-function escaping for `$`; `--strict` exit-1-on-problems for
build-preview; implement the documented "tier" ban with scoped allowlists. The
fixtures from this audit become `process/templates/tests/` — a committed regression
suite (`node tests/run.mjs`) so the tools weaker models lean on stay right.

**M5 · Tier-aware orchestration.** Five role classes; per-class routing by a
`costTier` arg, composing with the existing `sizeTier` depth budget:

| Class | examples | economy | standard | premium |
|---|---|---|---|---|
| T-RUNNER (run tools, stat, transcribe) | tool-runner, manifest write | haiku | haiku | haiku |
| T-FIX (apply named, located fixes) | link/jargon/data-check fixes | haiku | sonnet | sonnet |
| T-WRITE (render artifact via contract) | chapters, pages, decks, articles | sonnet | sonnet | opus |
| T-REASON (strategy judgment) | diagnosis, positioning, ICP math, briefs | sonnet | opus | strongest |
| T-JUDGE (adversarial review) | panel, auditors, director passes | sonnet | opus | strongest |

Effort routed with model (low for RUNNER/FIX, high for REASON/JUDGE). Fallback chain
documented (strongest→opus→sonnet; haiku→sonnet). A **director pass** (T-JUDGE at the
strongest available tier) reviews a sample at each phase boundary on `standard`+.
Routing lives as a `TIERS` block in each script (scripts are self-contained) with the
policy documented once in PIPELINE.md; the eval harness keeps the copies honest.

**M6 · Failure taxonomy + content-safety discipline.** `runChunked` gains a failure
ledger and one automatic retry; retries for *content* roles use a **reframe variant**:
the blog planner must now emit a per-post `framing` field (the buyer's civilian
job-to-be-done, the claims register, what the post must NOT touch) which the writer
prompt embeds — the reusable form of what the live recovery script proved works. A
policy-style null on a sensitive-domain write triggers reframe-then-retry instead of
dying. Thresholds become proportional (fail a batch on >20% and ≥3 losses), and every
batch reports its losses into the manifest so partial delivery is visible downstream.
Sensitive mode (`contract.modes.sensitive`) auto-tightens the gate ruleset and applies
the framing discipline to all content roles.

## 5. Phased plan (each independently shippable)

Regression guard for every phase: `demo/` and the local reference engagement still
pass `check-links` + `check-contract` + assembler builds; nothing removed.

| Phase | Ships | Acceptance test |
|---|---|---|
| **P1 Tool truth** (M4) | Hardened check-links/build-book/build-preview + `templates/tests/` fixture suite | Fixture suite green; seeded defect fixtures (single-quote link, reordered chapter, `$$` text, orphan note) all caught loudly; goldens pass; demo's latent defects (bad strip, jargon) fixed |
| **P2 Contract + linter** (M1) | `contract-schema.md`, `check-contract.mjs`, golden `contract.json` for demo + local reference; PIPELINE §2a | Seeded forbidden-claim/jargon/bad-math fixtures fail with named rules; both goldens pass clean; demo strip re-multiplies |
| **P3 Binding wiring** (M2+M3) | Gate/contract injection into 01/02/02b prompts (foundation agent loads contract, returns gate block); runner+ledger post-conditions in 02/02b/03; `03-qa` verdict computed in code; tightened schemas | Simulated lying agent (manifest without file) → named failure; simulated lenient judge cannot flip a REWORK; blog with seeded gate violation fails 02b mechanically |
| **P4 Tier routing** (M5) | `TIERS` blocks + `costTier` arg in all scripts; director pass; PIPELINE §10 policy | Scripts run unchanged with no arg (default standard ≡ today); economy run on demo completes with all deterministic gates green |
| **P5 Eval harness** (G) | `process/eval/` runner + rubrics + results format; baseline across tiers on demo | Produces per-tier scorecards on objective rubrics; before/after prompts (via git) show the delta; results committed |
| **P6 Resilience + modes** (M6) | Failure ledger, retry/reframe, proportional thresholds, `framing` field, sensitive mode | Forced-failure fixture run shows retry then ledger entry, no silent loss; sensitive-mode plan emits framing per post |

Definition of done for this session: P1–P5 implemented and proven (P2≈mandate-A,
P4≈mandate-B, P5≈mandate-G — P1/P3 are their load-bearing prerequisites), P6 as time
allows.

## 6. Eval protocol (P5)

Cells = (task × tier), task ∈ {chapter, site page, GTM deck, blog article, mechanical
QA}, tier ∈ {strongest, opus, sonnet, haiku}, run on `demo/` (fictional → committable
results). Each cell executes the real production prompt into a sandbox, then scores
**objectively**: schema-valid manifest, post-conditions met, links clean, gate clean,
jargon clean, arithmetic clean (data-check), assembler acceptance, exhibit discipline.
A strongest-tier judge adds a non-gating qualitative score. The hardening claim is
proven when lower-tier cells pass the objective rubrics they failed at baseline, and
the residual delta is confined to the qualitative score.

## 7. Invariants preserved

Token-efficiency contract (paths in, manifests out, disk as the bus) — unchanged; the
runner/ledger pattern adds one cheap agent per batch, no content in context.
Zero-dependency, offline, `file://`-safe output — unchanged (validators are dev-side).
The human ICP gate — strengthened: the confirmed set becomes `contract.json`, which
build phases read instead of trusting hand-pasted args. Evidence discipline —
unchanged in meaning, now partially machine-checked. All existing deliverables and
depth budgets — unchanged.

## 8. Risks

- **Regex gates over-block** → every rule carries `allow` escapes + per-rule scope;
  linter failures name the rule and the fix; the operator can amend the contract (it
  is data, not code).
- **Runner transcription of tool output** → outputs are JSON with checksums where
  exactness matters; code validates shape; a mangled transcript fails loudly.
- **Tier routing degrades quality silently** → the eval harness is the instrument;
  routing defaults preserve today's behavior until measured.
- **Golden engagements drift** → P1 fixes their latent defects once; from then on the
  fixture suite + goldens are CI-style guards run at the end of every phase.

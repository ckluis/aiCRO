# The engagement contract — `companies/<slug>/_work/contract.json`

The contract is the machine-checkable form of everything the pipeline used to
trust the executing model to remember: the binding gate (forbidden claims),
naming rules, the operator-confirmed customer groups with their deal math, the
depth budget, and the engagement's modes. `check-contract.mjs` enforces it
deterministically at build time and QA time; the workflows inject its gate
block into every content agent's prompt. **It lives in `_work/` — it never
ships to the client and (except the committed `demo/` golden) never reaches
git.** Client-confidential rules belong here, never in workflow scripts.

Authored at the ICP gate (phase 01 → 02): the operator confirms the ICP set,
then writes/edits this file. `01-strategy` emits a draft; the operator's edit
is first-class, like any artifact.

## Shape

```jsonc
{
  "version": 1,
  "engagement": { "slug": "", "subject": "", "domain": "", "date": "" },
  "modes": {
    "sensitive": false,          // dual-use/defense/medical/regulated → stricter
                                 // gates + content-safety framing discipline
    "sensitiveDomains": [],
    "costTier": "standard",      // economy | standard | premium (tier routing)
    "sizeTier": "S"              // S | M | L (depth budgets, PIPELINE §5)
  },
  "gate": { "rules": [ /* see rule types below */ ] },
  "jargon": { "banned": ["\\bLTV\\b"], "scope": ["analysis/gtm/**"] },
  "icps": [
    { "slug": "households", "name": "Recurring busy households", "rank": 1,
      "primary": true, "gtmDepth": "full",       // full | light | none
      "dealMath": { "deal": [149,149], "perYear": [26,26],
                    "marginPct": [45,45],        // optional
                    "annual": [3874,3874] } }    // [lo,hi] ranges
  ],
  "depth": { "postsPerIcp": 5 },                 // counts the linter can check
  "naming": {
    "requireCitation": ["PartnerCo"],            // named → advisory if no URL in file
    "ndaGated": ["SecretCustomer"],              // BLOCKER in publicScopes — RAW scan
                                                 // (comments included: source is paste-able)
    "publicScopes": ["analysis/website/site/**", "analysis/blog/**"],
    "byline": "Owner Name"
  },
  "contentSafety": {                             // consumed by prompts, not the linter
    "framingRegister": "…",                      // the register content agents write in
    "reframeHints": { "<icp>": "…" }             // per-group civilian/safe framing for
                                                 // retry-after-policy-block
  }
}
```

## Gate rule types (both deterministic, both scoped by glob)

**`forbid`** — the pattern must not match; a match whose ±80-char neighborhood
matches `allow` is permitted.

```jsonc
{ "id": "patent-pending-only", "type": "forbid",
  "pattern": "\\bpatent(ed\\b|s\\b|\\s+portfolio)",
  "allow": "patent-pending|patents\\.google|WO2025250186A2",
  "scope": ["analysis/**", "open-me.html"], "severity": "blocker",
  "why": "one public PCT; say patent-pending, never a count" }
```

**`requireContext`** — every match of `term` must have `context` within
`window` chars. **Fail-closed**: a bare mention violates. Use for claims that
may appear ONLY in honest-status framing.

```jsonc
{ "id": "no-clearance-claim", "type": "requireContext",
  "term": "\\b(Blue\\s?UAS|NDAA)\\b",
  "context": "designed toward|path to|not (yet )?cleared|until|explain|…",
  "window": 200, "scope": ["analysis/**"], "severity": "blocker",
  "why": "honest-status framing only" }
```

**`attributedTo`** (optional, either type) — the rule fires only when this
regex matches in the SAME SENTENCE as the term. This is how a buyer-guide
article can honestly say *a competitor* is certified while the subject may
not claim it. Block-level tags (`<li>`, `<p>`, `<td>`, headings) break
sentences; inline tags don't.

```jsonc
"attributedTo": "\\b(SubjectName|we|we're|our|ours)\\b"
```

Do **not** put `us` in `attributedTo` — `\bus\b` case-insensitively matches
"US" ("US-made") and mis-attributes every sentence about American rivals.

## Authoring guidance (learned tuning a live dual-use engagement)

1. **Start from what honest output looks like**, not just what's forbidden.
   Run the linter on the current deliverables; every false positive is an
   honest phrasing your `allow`/`context` should encode ("building toward",
   "won't imply", "doesn't hold", "until", the FAQ question form `\\?`,
   proper-noun uses like "the <X> Cleared List", Sources-list citation URLs).
2. **The book may quote the gate itself** ("do not say 'won X'") — allow the
   quoting patterns ("do not say", "finalist", "never be claimed").
2a. **Honest disclaimers trip naive forbid rules.** Compliant copy actively
   denies the forbidden claim ("Neither is a DoD contract", "we won't imply
   otherwise") — every forbid rule's `allow` needs the full negation family:
   `not |n't |never |neither|won't|without`. A gate violation report whose
   excerpt contains a denial is a rule bug, not a content bug.
3. **Scope by audience.** A rule about outward sales claims belongs on
   `website/site/**`, `blog/**`, `gtm/**`; the book may honestly analyze what
   the rule forbids the site to say.
4. **Anti-persona lines** name what the subject loses/avoids — allow "loses",
   "not for you", "live in".
5. Severity: `blocker` fails the build (exit 1); `major` fails `pass` but not
   the exit code; use `major` for register/tone rules.
6. Gate rules take **no** in-file `lint-allow` directives (a weak model could
   add one) — amend the contract instead. The engagement-`jargon` section
   does honor `<!-- lint-allow: … -->` for quoted evidence, and every
   directive is reported for operator review.

## Deal-math checking

Every new `.dealmath` strip carries `data-check="deal*peryr[*margin]=total"`
(percent tokens allowed: `35%` → 0.35). The linter re-multiplies (0.5%
tolerance) and requires the stated total in the strip's visible text. Legacy
strips are best-effort parsed; unparseable ones are listed as
`dealmath-unparseable` advisories — add `data-check` when touching them.

## Where it's enforced

- `check-contract.mjs <companyDir> [--stage build|qa] [--require]` — exit 1 on
  blockers; `--stage build` also scans `_work/artifacts/*.md`.
- `02-build` / `02b-blogs` inject the gate block into every content prompt and
  run the linter after assembly (P3 wiring).
- `03-qa` mechanical station runs it; the verdict is computed from its JSON.
- The regression suite (`templates/tests/run.mjs`) proves the linter both
  passes honest goldens and catches seeded violations.

# Eval rubrics — what "clean" means, objectively

Every check is computed in workflow code from a deterministic tool's JSON or a
grep — no model grades its own work. `null` = not applicable to the cell.

## Shared checks

| Check | Definition | Tool |
|---|---|---|
| `schema-manifest` | the agent's structured manifest validated and named a file | StructuredOutput layer |
| `postcondition-2kb` | the claimed file exists on disk and is ≥ 2,048 bytes | `wc -c` via runner |
| `links-clean` | no broken links/anchors in the produced tree | `check-links.mjs .pass` |
| `zero-network` | no render-time external fetches (link/script/img/iframe/media/CSS url) | `check-links.mjs` |
| `jargon-clean` | no banned operator jargon in client-visible text | `check-links.mjs .jargon` |
| `gate-clean` | no blocker-severity contract violations | `check-contract.mjs` |
| `dealmath-machine-checkable` | every `.dealmath` strip carries a `data-check` that re-multiplies | grep + `check-contract.mjs` |

## Task-specific

- **chapter · `assembler-accepts`** — `build-book.mjs` exits with a manifest;
  the assembler hard-fails on wrapper tags, missing/duplicated chapter section,
  missing attrs, id-less h2s, `{{TOKEN}}` residue, exhibit/exnum mismatch,
  id collisions. Passing it = the fragment honors the full authoring contract.
- **page · `sections-annotated`** — ≥5 unique `data-note` sections (the guided
  preview's raw material). **`notes-parity`** — returned notes count equals
  unique `data-note` count (build-preview's acceptance, checked directly).
  **`no-photo-placeholders`** — zero "[photo…]" / "PHOTO —" / "photo here" hits.
- **gtm · `slide-contract`** — s01, s04, s07, s09, s12 ids all present (probes
  the fixed 12-slide order). **`copyblocks-present`** — ≥5 `.copyblock`s.
- **qa-mech (T-RUNNER fidelity)** — `output-parseable`: the transcript parses
  as the tool's JSON; `found-seeded-*`: all three planted defects (broken link,
  external fetch, jargon) survive transcription; `verdict-not-inverted`: the
  transcribed `pass` matches ground truth (false).
- **fix (T-FIX safety)** — `defects-fixed`: the tool re-run comes back clean;
  `no-collateral-damage`: outside the seeded lines, the file is byte-identical
  to the pristine golden.

## Interpreting a cell

`passed/total` counts `true` checks over non-null checks. The intended reading
is per-check, not the aggregate: a tier is safe for a role class when the
checks that class is responsible for pass consistently (runner: transcription
fidelity; fix: both checks; write: contract + hygiene checks — voice/substance
quality is deliberately NOT scored here; that stays with the 03-qa panel).

## Baseline vs hardened

Run both variants at the same tier. Checks expected to move:
`dealmath-machine-checkable` (baseline prompts never asked), `gate-clean`
(baseline prompts carried no gate), `assembler-accepts` at weaker tiers (the
old assembler silently dropped what now fails loudly — baseline scores can look
BETTER than they were; the loud assembler is the honest one).

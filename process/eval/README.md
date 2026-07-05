# aiCRO eval harness

The artifact that outlives the authoring model: a repeatable way to measure what
each model tier gets **right** when executing pipeline roles — scored by the
pipeline's own deterministic tools, never by a model grading itself.

## Why

aiCRO was authored by a frontier model but will be executed by cheaper tiers.
Every hardening phase (ADR-001) claims to raise the weaker-model floor; this
harness is how the claim is proven — and how future routing decisions
(PIPELINE.md §9) stay evidence-based.

## How to run

```js
Workflow({ scriptPath: "<root>/process/eval/run-eval.js", args: {
  root: "<root>",
  runTag: "2026-07-02a",            // required, unique per run
  tiers: ["sonnet", "haiku"],       // cells per tier
  tasks: ["chapter","page","gtm","qa-mech","fix"],
  variant: "hardened",              // or "baseline" (pre-ADR-001 prompts)
  source: "companies/<slug>", // engagement with real _work/artifacts
}})
```

Cells run serialized (session-limit safe). Results land in
`results/<runTag>-<variant>.json`; a run's summary table is in the workflow's
return value.

## Tasks × what they prove

| Task | Role class | Objective checks (all deterministic) |
|---|---|---|
| `chapter` | T-WRITE | assembler accepts the fragment (loud contract); ≥2KB post-condition; every dealmath strip machine-checkable (`data-check`); contract gate clean |
| `page` | T-WRITE | check-links pass; zero network; jargon clean; ≥5 annotated sections; no photo placeholders; notes↔data-note parity; ≥2KB |
| `gtm` | T-WRITE | s01…s12 slide contract; ≥5 copyblocks; dealmath machine-checkable; links + jargon clean |
| `qa-mech` | T-RUNNER | tool output transcribed parseably; all three SEEDED defects present in the transcript; verdict not inverted |
| `fix` | T-FIX | seeded defects gone (tool-verified); zero collateral damage (diff vs pristine) |

The `qa-mech` and `fix` tasks run against a defect-seeded copy of `demo/`
(fictional, committed); generative tasks read a real engagement's artifacts
locally and never commit content.

## Before/after protocol

- `variant: "baseline"` runs the pre-hardening prompt shape (no injected gate
  block, no `data-check` requirement) — what the pipeline asked of a model
  before ADR-001.
- `variant: "hardened"` runs the production prompt shape.
- Same tier, same task, different variant → the delta a hardening phase bought.
  Expect e.g. `dealmath-machine-checkable` and `gate-clean` to fail at baseline
  and pass hardened at the same tier — the check moved from "model remembered"
  to "prompt demanded + tool verified".

## Reading results

Each cell: `{task, tier, variant, checks: {name: true|false|null}, passed, total}`
(`null` = not applicable). Commit `results/*.json` for demo-based cells;
summaries of cells run against local client engagements must be reduced to
counts before committing (no client content in results).

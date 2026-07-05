# Eval results — 2026-07-02 hardening baseline vs hardened

Runs: `2026-07-02b-baseline.json` (pre-ADR-001 prompt shape) and
`2026-07-02a-hardened.json` (production prompts). Same tasks, same source
artifacts (a local reference engagement, sanitized to counts here), tiers
sonnet + haiku, all cells serialized. Scored by the deterministic tools —
see `../rubrics.md`.

## Delta table (baseline → hardened, same tier)

| Cell | baseline | hardened | what moved |
|---|---|---|---|
| chapter × sonnet | 4/5 | **5/5** | `dealmath-machine-checkable` ✗→✓ |
| chapter × haiku | 4/5 | 4/5 | `dealmath-machine-checkable` ✗→✓; `gate-clean` ✓→✗ **(see below — this is the win)** |
| gtm × sonnet | 5/6 | 5/6 | `dealmath-machine-checkable` ✗→✓; `jargon-clean` ✓→✗ (one "defund" — caught) |
| gtm × haiku | 3/6 | 4/6 | `dealmath-machine-checkable` ✗→✓ |

**`dealmath-machine-checkable`: 0/4 baseline → 4/4 hardened.** Every tier now
emits arithmetic the linter can re-multiply. This is the core floor-raise:
client-facing math moved from "the model was honest" to "a tool verified it".

**The chapter × haiku `gate-clean` flip is the headline, not a regression.**
At baseline, haiku wrote strips nothing could check — its arithmetic *looked*
clean because errors were invisible. Hardened, haiku wrote `data-check`
attributes and the linter **caught a real re-multiplication error** that the
baseline run would have shipped. In production, the 02-build Gate phase routes
exactly this to a fix agent and re-checks; the error class is now terminal
instead of latent. (The committed demo itself shipped one of these — found and
fixed in P1.)

## Hardened-run tier scorecard (full task set)

| Task | sonnet | haiku | reading |
|---|---|---|---|
| chapter (T-WRITE) | 5/5 | 4/5 | sonnet clean; haiku's math error machine-caught |
| page (T-WRITE) | 7/8 | 3/7¹ | haiku under-delivers on structure (and one API death) |
| gtm (T-WRITE) | 5/6 | 4/6 | haiku drifted into jargon 9× — all machine-caught |
| qa-mech (T-RUNNER) | **5/5** | **5/5** | haiku transcribes tool output with full fidelity |
| fix (T-FIX) | **3/3** | **3/3** | haiku applies named fixes with zero collateral damage |

¹ the haiku page writer died mid-response (API connection closed); the harness
scored what landed — an honest measurement of the failure mode the workflows'
retry ledger now handles.

## Conclusions (feed PIPELINE.md §9 routing)

1. **Haiku is proven safe for T-RUNNER and T-FIX** — perfect transcription
   fidelity and fix safety. The economy tier's routing of mechanical roles to
   haiku is evidence-based.
2. **T-WRITE must stay sonnet or above** (haiku: structural under-delivery,
   9× jargon drift). The policy already routes this way; the numbers now say
   why.
3. **Weak-model drift is real and fully caught**: every jargon/gate/math drift
   in these runs was detected by the deterministic layer, none by model
   self-report. The fix round + re-check loop turns each into a repaired
   deliverable instead of a shipped defect.
4. Known fixture caveats: single-page sandboxes make sibling links unresolvable
   (`links-clean` false-negatives on page/gtm cells at any tier); read
   per-check, not aggregate.

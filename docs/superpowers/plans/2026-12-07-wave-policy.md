# Wave (percentage of training max) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `wave` progression policy (O12, issues #70 and #153): each session's sets are percentages of a per-exercise training max, the weeks of a wave come in turn, and the training max rises one increment per wave when the last set of the closing week makes its reps.

**Architecture:** A new branch in `progression.js` `policyPrescription`, built like `undulating`: the position in the wave is stamped on the session target (`target.waveAt = { week, tm, base }`, apart from the `target.wave` settings), so the next session reads it back and nothing is stored on the routine that sync could desynchronise. Per-set weights travel as `rowWeights` next to the existing `rowReps`; `applyPrescription` writes them, `readSession` already grades `rowReps`.

**Tech Stack:** React 19 + Vite, plain JS, vitest; api plain node (`node --test`).

**Spec:** `docs/architecture/OPENGYM_EVOLUTION_SPEC.md` (O12), `docs/roadmap/OPENGYM_FEATURE_INTEGRATION_ROADMAP.md` (Phase 3, D4).

## Global Constraints

- Named "Wave (percentage of training max)" in the app; "5/3/1" may appear only in help text (D4).
- No new dependency. No em dashes in user-facing text. Every new `t()` string in all 25 packs.
- Absent by default: no routine changes unless the user picks `wave`. Older clients keep `tm` and `wave` through `api/sync-stamps.js` `keepKeys` (generic, nothing to add).
- The policy list exists three times: `frontend/src/lib/progression.js`, `api/coach/core/validate.js`, `api/coach/core/payload.js` (+ `api/coach/prompts/common.md`, regenerated into `prompts.js`).
- Training logic gets its unit test in `frontend/src/lib`.

## Decisions

- Default weeks: `[65,75,85]×[5,5,5]`, `[70,80,90]×[3,3,3]`, `[75,85,95]×[5,3,1]`; optional deload week `[40,50,60]×[5,5,5]` when `cfg.wave.deload` is true. A custom `cfg.wave.weeks` (1 to 6 weeks, 1 to 10 sets each, pct 30 to 110, reps 1 to 30, equal lengths) is honoured; anything malformed falls back to the default.
- Training max: `cfg.tm` when set; else 90% of the recent estimated max (`recentEstimatedMax`), snapped. Nothing logged and no `cfg.tm`: the baseline `first` session, no stamp.
- A changed `cfg.tm` (not equal to the last stamp's `base`) restarts at week 1 from it.
- Rising: when a new wave starts (week wraps to 1), the most recent session stamped with the last work week and the current TM decides: its last set at or over its reps adds one increment (`kind: 'up'`), otherwise the TM holds.
- The sets of a session are the week's sets (planEntry builds that many rows, as the deload week does).
- `withRpeCap` leaves `wave` alone (percentages decide); `withLayoff` caps every row at the layoff weight.
- Assisted machines: not offered (`LOADED_ONLY`) and the branch returns null.
- The wave owns its sets: back-off, intensifiers (rest-pause, drop sets) and the weight-edit cascade are off under it. Every set is at least the bar (or the nearest owned weight).
- The stamp is matched on `base`, so routines holding the lift at different training maxes run their own waves. The closing set raises the TM only when it made its reps at the prescribed load or more.

## Review Focus

- A per-side lift: reps double into `rowReps`, as triple progression does.
- Owned dumbbells or a machine stack: each set lands on the nearest owned weight.
- A deload week of your own or a programme replacing the plan: no stamp, the wave continues where it was.
- Weeks with a deload: the TM decision reads the last work week, not the deload week.
- An exercise in several routines: the stamp is read from the exercise's whole history (as undulating).

---

### Task 1: The policy (`progression.js`)

**Files:** Modify `frontend/src/lib/progression.js`, `frontend/src/lib/session-start.js`. Test: `frontend/src/lib/progression.wave.test.js`.

**Produces:** `WAVE_WEEKS`, `WAVE_DELOAD`, `waveWeeksOf(cfg) -> [{ pct:number[], reps:number[] }]`, prescription `{ policy:'wave', kind, waveAt:{week,tm,base}, weight, rowWeights, rowReps, sets, why }`.

- [ ] Tests: first session without history is `first`; `cfg.tm: 100` week 1 gives `rowWeights [65,75,85]`, `rowReps [5,5,5]`; stamped week 1 gives week 2; week 3 hit wraps to week 1 at tm+inc `up`; miss holds; deload week inserted; changed `cfg.tm` restarts; no `cfg.tm` derives 90% of estimated max; applyPrescription writes per-row weights; readSession grades `rowReps`; withRpeCap leaves it; layoff caps rows.
- [ ] Implement, run `npx vitest run src/lib/progression.wave.test.js`, then the whole suite.

### Task 2: Coach and api mirrors

- [ ] Add `wave` to both POLICIES lists and the prompt line; accept `tm` (number, 0 to MAX_WEIGHT) on an exercise in `validate.js`. `node scripts/build-coach-assets.mjs`, `cd api && npm test`.

### Task 3: Settings UI and strings

- [ ] `sheets.jsx`: `wave` in `LOADED_ONLY`; under Wave, a training max input and a deload-week toggle, and the weeks shown as a line; skip `maxRpe` for `wave`. Strings in all 25 packs; `check-locales`, `check-source-strings --strict`.

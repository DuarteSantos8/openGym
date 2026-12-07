# Layoff reduction (O2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An exercise can start lighter after a break, scaled by the days since it was last lifted.

**Architecture:** A pure helper (`lib/layoff.js`) answers "how much lighter after N days". `nextPrescription` keeps the policy's own answer and, when `cfg.layoff` is on and the gap is long enough, replaces its weight with the last lifted weight scaled and snapped to the load grid. Nothing is stored; the day comes from the last logged session.

**Tech Stack:** Plain JS, Vitest, React 19 (one sheet row).

**Spec:** [docs/architecture/OPENGYM_EVOLUTION_SPEC.md](../../architecture/OPENGYM_EVOLUTION_SPEC.md), "O2. Weight reduction after a layoff". Roadmap decision D3: off by default.

## Global Constraints

- No new dependency. Logic in `frontend/src/lib/` with a test beside it.
- `cfg.layoff` absent means today's output, byte for byte; `{ gapDays: n }` means on. Gap 5 to 60, default 10.
- Factor: up to gap 1.0; gap to 2×gap 0.95; 2× to 4× 0.90; over 4× 0.80.
- Never below the empty bar (`barFloor`) or the lightest owned dumbbell (`ownedDeload`).
- Every new `t()` string goes into all 25 locale packs; no em dashes.
- `plan-share.js` and `mcp/src/tools.js` learn the new key.

## Review Focus

1. A policy that already deloads lighter than the layoff weight: the deload must stand (test: greyskull miss).
2. A raise earned before the break must not be applied on top of the reduction (kind `up` becomes `hold`).
3. Bodyweight, timed and assistance work: untouched (test: bodyweight; assisted is skipped in code).
4. The date of "today": the workout in progress (`S.active.d`), else the local date; session-start passes it explicitly.
5. Small weights where 95% snaps back to the same plate: no change and no message.

---

### Task 1: `lib/layoff.js`

**Files:** Create `frontend/src/lib/layoff.js`, `frontend/src/lib/layoff.test.js`

**Interfaces (produces):** `layoffGapOf(cfg) -> number|null`, `layoffFactor(days, gapDays) -> 1|0.95|0.9|0.8`, `daysBetween(fromISO, toISO) -> number|null`, `localToday() -> 'YYYY-MM-DD'`, constants `LAYOFF_GAP_DEFAULT/MIN/MAX` (10/5/60).

- [x] Tests: factor at 0, 10, 11, 20, 21, 40, 41 days for a gap of 10; gap clamped; absent or non-object option is null; day count across month ends and DST.
- [x] Run, see them fail; implement; run, see them pass.

### Task 2: `nextPrescription` applies it

**Files:** Modify `frontend/src/lib/progression.js`, `frontend/src/lib/session-start.js`; tests in `layoff.test.js`.

**Interfaces:** `nextPrescription(S, cfg, routine, { today } = {})`. Adds `layoff: { days, factor }` to the result and the reason `['{0} days since you last did this, so {1}% of last time: {2} {3}.', days, pct, weight, unit]`.

- [x] Tests: absent option equals the old output; inside the gap unchanged; 21 days on 100 kg gives 90 kg and `hold`; 62.5 × 0.95 snaps to 60; a lighter deload stands; 22.5 kg at 80% floors at the 20 kg bar; owned dumbbells 20 → 16; bodyweight unchanged; `S.active.d` used as today.
- [x] Implement as a wrapper (`withLayoff`) around the existing body (renamed `policyPrescription`); session-start passes `today`.

### Task 3: readers and the sheet

**Files:** `frontend/src/lib/plan-share.js` (+test), `mcp/src/tools.js` (+test), `frontend/src/sheets.jsx` (+`sheets.config-typing.test.jsx`), `frontend/src/views/Workout.jsx`, all `frontend/src/locales/*.js`.

- [x] plan-share writes `layoff` only when on, gap clamped; round-trip test.
- [x] MCP: `get_routine` exposes `layoff_gap_days`; `preview_session` exposes `prescription.layoff`; test with a 56-day gap.
- [x] Sheet: a "Lighter after a break" switch under the progression fields (reps, a rule, loaded work), then a "Days away before it starts lighter" stepper; saved only when on. Tests: off saves nothing, on saves the typed gap, switching off drops it.
- [x] Workout guidance line shows the down arrow for a layoff.
- [x] Strings in every pack; `check-locales`, `check-source-strings --strict`, full frontend suite, mcp suite, build and Safari 15.5 bundle check.

## Not in scope

- The Coach payload (`api/coach/core/payload.js`) does not list `layoff`, as it does not list `deloadFactor` today.
- Assistance machines (their load runs the other way) and timed holds.

# RPE ceiling on progression (O1, #120) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A planned increase waits while the last session had a work set rated above the exercise's RPE cap.

**Architecture:** `readSession` records the hardest rated work set (`topRpe`, via `effort.js` `rirOf`). `nextPrescription` wraps the policy result with `withRpeCap`: when `cfg.maxRpe` is set, the last session's `topRpe` is above it, and the policy planned more than last time, the result becomes last session's target with the reason. It never deloads and never changes what counts as a stall.

**Tech Stack:** Plain JS, Vitest, React 19 (one sheet row).

**Spec:** [docs/architecture/OPENGYM_EVOLUTION_SPEC.md](../../architecture/OPENGYM_EVOLUTION_SPEC.md), "O1. RPE ceiling on progression (#120)". Roadmap decision D3: off by default.

## Global Constraints

- `cfg.maxRpe` stored as RPE, 7 to 9.5 in half steps; absent or out of range means no cap (10 could never block, so it is not offered).
- Unrated sets never block. A failure set with no rating reads as RPE 10 (`rirOf`). A typed rating wins.
- Only holds; misses and deloads stay the policy's; `stallCount` is untouched (no double penalty).
- Clean-room: GymMane (GPL) only as a description of the behaviour.
- New strings in all 25 packs; no em dashes. `plan-share.js` and `mcp/src/tools.js` learn the key.

## Review Focus

1. A plan restart (#275: plan edited, borrowed session) must not be held to the old target: the cap skips when `planRestarts` says so.
2. "More than last time" for each policy: weight (assisted: less help), reps, per-set aims, sets, seconds, shorter rest, next rung.
3. Profiles that log RIR: the reason and the editor speak RIR (RIR 1 is RPE 9).
4. Warm-ups and sets past the plan are not the session's effort.
5. Undulating training varies its reps by design: left alone.

---

### Task 1: effort on the session read

**Files:** `frontend/src/lib/progression.js` (`readSession`), tests in `progression.rpe-cap.test.js`; `failure-sets.test.js` now asserts `topRpe: 10` next to the unchanged read.

- [x] Tests: RPE and RIR mixed give the hardest as RPE; failure with no rating is 10; unrated sessions have no `topRpe` key; warm-ups and extra sets ignored.
- [x] Implement: `topRpe` only when a work set was rated.

### Task 2: the cap

**Interfaces (produces):** `maxRpeOf(cfg) -> number|null`, `MAX_RPE_MIN = 7`, `MAX_RPE_MAX = 9.5`; result fields `rpeCap: { rpe, cap }` and reason `['Last time a set was RPE {0}, above your cap of {1}. Same target again.', rpe, cap]` (RIR profiles: `['Last time a set was RIR {0}, under your limit of {1}. Same target again.', rir, 10 - cap]`).

- [x] Tests: no cap identical; linear, greyskull, double (reps and weight), steady, triple (aims and sets), density (rest), ladder (no next rung), bodyweight reps, timed seconds; at the cap passes; unrated passes; RIR profile; a miss untouched.
- [x] Implement `withRpeCap` and `planRestarts` (shared with the policy's own restart check).

### Task 3: readers and the sheet

- [x] plan-share writes `maxRpe` only when valid; MCP `get_routine.max_rpe`, `preview_session.prescription.rpe_cap` (test).
- [x] Sheet: "Hold progress after a hard session" switch and a "Highest RPE" stepper, or "Fewest reps in reserve" on RIR profiles; saved in half steps (tests).
- [x] Strings, locale and source-string checks, full suites, build and Safari 15.5 check.

## Not in scope

- The Coach payload does not list `maxRpe` (as with `deloadFactor`).

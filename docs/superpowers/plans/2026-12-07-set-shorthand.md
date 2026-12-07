# Typed set shorthand (O3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Logging a past workout, an exercise's sets can be typed as `100x5x3` instead of edited row by row.

**Architecture:** `lib/set-shorthand.js` is pure: `parseShorthand(text, opts)` reads the text or returns `null` (nothing is guessed), `applyShorthand(entry, sets, opts)` writes the typed sets into an entry the way the editor's own rows look. A small field under a reps exercise in a backfilled session (`active.backfill`, the "Log a past workout" flow) calls both.

**Tech Stack:** Plain JS, Vitest, React 19.

**Spec:** [OPENGYM_EVOLUTION_SPEC.md](../../architecture/OPENGYM_EVOLUTION_SPEC.md), "O3. Typed set shorthand".

## Global Constraints

- Formats: `W x R`, `W x R x S`, with `x`, `×` or `*` and any spaces; an optional `kg`/`lb`/`lbs` after the weight converts to the profile's unit. A bodyweight exercise also takes a bare `R`, and added load as `+W x R [x S]`; a plain `A x B` there is ambiguous (sets or load) and returns `null`.
- A decimal point or a decimal comma, in every language, as the app's number fields read them (`number-input.js`: a phone's keypad follows the device region, not the app language). Non-Latin digits are read as Latin.
- Limits: weight 0 to 2000, reps 1 to 999 (whole), sets 1 to 20. Outside them: `null`.
- Typed sets are done. They replace the exercise's work rows not yet done (the plan's untouched rows); done rows and warm-ups stay. Typing again appends.
- Per-side exercises: the reps typed are per side (`20x10` is 10 a side), stored as side sets like the editor's.
- Clean-room: GymLoga (AGPL) not followed; the format is common.
- New strings in all 25 packs; no em dashes.

## Review Focus

1. `100,5x5` is 100.5 × 5, the way the weight field would read `100,5`; `1,000x5` (a comma before three digits, which may group thousands) returns `null`, not 1 kg.
2. `225lb x 5` in a kg profile logs 102.1 kg.
3. A bodyweight `10x3` is rejected rather than guessed.
4. Done rows already logged are never overwritten.
5. Live sessions are unchanged (the field shows only while logging a past workout).

---

### Task 1: parser and writer

**Files:** `frontend/src/lib/set-shorthand.js`, `set-shorthand.test.js`.

**Interfaces (produces):** `parseShorthand(text, { unit, decimal = '.', bodyweight = false }) -> [{ w, r }] | null`; `applyShorthand(entry, sets, { perSide = false }) -> entry` (new object).

- [ ] Tests for every format, unit and decimal case above, the limits, bodyweight, and the writer's replace-then-append rule, warm-ups kept, per-side rows.
- [ ] Implement; commit.

### Task 2: the field

**Files:** `frontend/src/views/Workout.jsx`; test in `views/Workout.shorthand.test.jsx`; strings in `locales/*`.

- [ ] Test: in a backfilled session a reps exercise shows the field; `100x5x3` + Enter gives three done rows of 100 × 5; bad text shows the hint and keeps the text; a live session has no field.
- [ ] Implement; locale and source-string checks; commit.

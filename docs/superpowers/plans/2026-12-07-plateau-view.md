# Plateau view (O13) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One place that lists every lift stuck for three sessions or more, with a way to ask the Coach about it.

**Architecture:** `lib/plateaus.js` `plateausOf(S, { minStalls = 3 })` walks the routines' exercises, reads each one's sessions with `progression.js` `sessionsFor` and counts misses with `stallCount` under its own policy (`policyFor`). Nothing is stored. `components/PlateausCard.jsx` shows the list on the Stats screen, hidden when empty; a row opens the exercise's history, and when the Coach is available a button opens it with a starter about that lift.

**Tech Stack:** Plain JS, Vitest, React 19.

**Spec:** [OPENGYM_EVOLUTION_SPEC.md](../../architecture/OPENGYM_EVOLUTION_SPEC.md), "O13. Plateau view".

## Global Constraints

- Read-only. Reps exercises with a progression policy only (off, pyramids and timed work have no stall).
- Per routine, as progression is; one row per exercise and routine, or per exercise when "Last time means any workout" reads the whole history.
- New strings in all 25 packs; no em dashes.

## Review Focus

1. A lift whose last session was a hit is not listed, however many misses came before.
2. Excluded sessions (rehab, `noProg`) do not count.
3. The same exercise in two routines is listed once per routine, not twice for one history.
4. A deleted exercise or a routine with no sessions is skipped without error.
5. Without the Coach the rows still show, with no Coach button.

---

### Task 1: the list

**Files:** `frontend/src/lib/plateaus.js`, `plateaus.test.js`.

**Interfaces (produces):** `plateausOf(S, { minStalls = 3 }) -> [{ id, rid, routine, weight, stalls, policy, since }]`, most stalls first.

- [ ] Tests for each Review Focus line and the threshold.
- [ ] Implement; commit.

### Task 2: the card

**Files:** `frontend/src/components/PlateausCard.jsx`, `views/Stats.jsx`, a test beside the card, strings in `locales/*`.

- [ ] Test: hidden with no plateau; a row per plateau with weight and count; Coach button only when the Coach is available, opening `/coach` with the starter.
- [ ] Implement; locale and source-string checks; commit.

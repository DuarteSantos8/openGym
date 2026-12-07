# Hard sets for weekly muscle targets (O5, #771) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A profile can count only hard sets against its weekly sets-per-muscle ranges.

**Architecture:** A predicate, `effort.js` `countsAsHardSet`, is passed through the existing `pick` parameter of `muscles.js` `loadOfWorkouts` by `muscle-targets.js` `weeklyMuscleSets` (Home line, ranges sheet) and by the Stats weekly view, when the profile setting `hardSetsOnly` is true. The muscle shares (primary 1, supporting 0.4, catalogue weights) apply on top, unchanged.

**Tech Stack:** Plain JS, Vitest, React 19.

**Spec:** [docs/architecture/OPENGYM_EVOLUTION_SPEC.md](../../architecture/OPENGYM_EVOLUTION_SPEC.md), "O5. Hard-set predicate for weekly muscle targets (#771 remainder)".

## Global Constraints

- Off unless `S.hardSetsOnly === true`; off gives exactly today's numbers (tested).
- A set counts when rated at RIR 3 or fewer (`HARD_RIR`, RPE 7 or more); when unrated and a failure set (via `rirOf`) or a rest-pause set; or when unrated with 15 reps or fewer (`HARD_REPS_UNRATED`). Timed unrated sets count. A typed rating always wins.
- Clean-room: Ironvellum (GPL) only as a description of the rule.
- Strings in all 25 packs; no em dashes.

## Review Focus

1. Sync: the spec asked for a new stamp in `sync-merge.js` and `api/sync-stamps.js`. Both stamp top-level keys generically (`stampEdits`), so no code is needed; a test pins `edited.hardSetsOnly`. Switching off writes `false` rather than deleting the key, so the server's keep-unknown rule cannot bring an old `true` back.
2. The existing Stats "Hard / All" button (rolling windows, rated sets only, not saved) is unchanged; the saved setting governs the weekly view against the ranges. The two are worded differently on purpose ("by hard sets" vs "Week of {0}, hard sets").
3. A profile that rates nothing still sees its training (the unrated rule).
4. Warm-ups stay out, as before (`loadOfWorkouts`).
5. MCP `muscle_balance` and the Coach still count every set (not changed here).

---

### Task 1: the predicate and the weekly count

**Files:** `frontend/src/lib/effort.js`, `frontend/src/lib/muscle-targets.js`, test `frontend/src/lib/muscle-targets.hard.test.js`.

**Interfaces (produces):** `countsAsHardSet(set) -> boolean`, `HARD_REPS_UNRATED = 15`, `hardSetsOnly(S) -> boolean`.

- [x] Tests: each rule (RIR/RPE edges, failure with and without a rating, rest-pause, unrated 15/16 reps, timed); weekly count off identical, on 3 of 5 with triceps at 0.4 × 3; only `true` turns it on; `stampEdits` stamps the key.
- [x] Implement.

### Task 2: the screens

**Files:** `frontend/src/components/WeeklySets.jsx` (+test), `frontend/src/views/Stats.jsx` (+`Stats.redesign.test.jsx`), all locale packs.

- [x] Ranges sheet: a "Count only hard sets" switch with the rule in its subtitle (test: on writes `true`, off writes `false`).
- [x] Stats weekly view: counts with the predicate when on, labels the week "Week of {0}, hard sets" (test: 8 sets with 3 easy ones read 5 / 10–20).
- [x] Locale and source-string checks, frontend, api and mcp suites, catalogue, coach-asset and API-doc checks, build and Safari 15.5 check.

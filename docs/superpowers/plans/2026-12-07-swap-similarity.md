# Graded swap similarity (O4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Suggested substitutes outside the reviewed families are the exercises that share the most of the same muscles, not the first three in list order.

**Architecture:** `muscleOverlap(a, b)` in `similar-exercises.js` is a weighted Jaccard score over `muscles.js` `muscleWeightsOf`. `exercise-substitutes.js` `relatedSubstitutes` sorts each of its pools by it (stable), so the reviewed families (`suggestedSubstitutes`) still lead and ties keep the caller's equipment and favourites order. The same-muscle list itself keeps its documented order (same kit first).

**Tech Stack:** Plain JS, Vitest.

**Spec:** [OPENGYM_EVOLUTION_SPEC.md](../../architecture/OPENGYM_EVOLUTION_SPEC.md), "O4. Graded swap similarity".

## Global Constraints

- No state, no setting, no new strings. Written fresh (no code ported, so no notice).
- Two callers: the swap picker (`sheets.jsx`) and planned backups (`backup-suggestions.js`); both keep their own pre-ordering as the tie-break.

## Review Focus

1. Identical weights (most catalogue pairs with the same target and secondaries) tie, so the caller's order still decides.
2. An exercise with no muscle data scores 0 against everything and is never ranked above one that shares muscles.
3. Custom exercises with their own `muscleWeights`.
4. A pool of thousands (the related fallback): scores computed once per call, not in the comparator.

---

### Task 1: the score and the ranking

**Files:** `frontend/src/lib/similar-exercises.js`, `frontend/src/lib/exercise-substitutes.js`; tests `similar-exercises.test.js`, `exercise-substitutes.test.js`.

**Interfaces (produces):** `muscleOverlap(a, b) -> number` in [0, 1]; `byOverlap(list, ex) -> list` (new array, stable, descending).

- [ ] Tests: symmetric; 1 for the same exercise; 0 for disjoint muscles and for an exercise without data; a closer pair scores above a looser one; `relatedSubstitutes` puts the higher-overlap candidate first; families still first in `backupSuggestions`; ties keep input order.
- [ ] Implement; run the frontend suite; commit.

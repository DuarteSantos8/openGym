# The exclusion contract

What the switch "Leave out of statistics" does, and — just as importantly — what it does not do.
Written 2026-12-11 after the owner confirmed that the existing, test-pinned behaviour is the
intended one. This document records that behaviour so it cannot drift silently.

## 1. Three perspectives, one switch

The app reads the same log from three angles, and the exclusion treats them differently.

| Perspective | Question it answers | Effect of the exclusion |
|---|---|---|
| **Training reality** | What did this person actually do? | **Kept.** The sets stay in the log. |
| **Performance statistics** | What qualifies for records, rankings and eligible statistical calculations? | **Removed.** |
| **Training intelligence** | What workload, recovery, muscle coverage and future training does this imply? | **Kept.** |

An exercise left out of statistics therefore does not disappear from the person's history, and does
not disappear from what a trainer or an assistant over MCP can see. It stops counting as a record or as
eligible statistics.

## 2. Performance statistics — what the switch removes

Every reader below was checked on 2026-12-11 and is pinned by a test.

| Surface | Where |
|---|---|
| Live trophies, record hints and session ranks | `frontend/src/lib/set-records.js` (`recordBaseline` returns an empty baseline, `sessionRank` returns null) |
| The records a saved workout carries | `frontend/src/lib/stats-exclude.js` (`statsPrs`) |
| Every counted total and chart | `statsS` through `lib/counted-log.js`, and the readers that take it: `report.js`, `recap.js`, `wrapped.js`, `month-story.js`, `plateaus.js`, `strength-level.js`, `period-goals.js`, `challenges.js`, `anniversaries.js`, `fav-lifts.js`, `muscle-targets.js` |
| The Stats, Structural balance and Tools screens | `views/Stats.jsx`, `views/StructuralBalance.jsx`, `views/Tools.jsx`, `components/AnatomyViewer.jsx` |
| What a trainer sees as a record, a key lift or a weekly volume | `api/trainers/projections.js` (`prsOf`, `stats`, key lifts) |
| Webhook records | `api/integrations/events.js` (`recordsOf`) |
| MCP records and counted totals | `mcp/src/tools.js` (`statsPrs`, `prTable(statsS(S))`, muscle balance over `statsS(S)`), `mcp/src/assistant-tools.js` (`sets_done`) |

## 3. Training reality and training intelligence — what the switch keeps

These keep the excluded exercise's sets, deliberately, and each is pinned by a test:

| Surface | Where |
|---|---|
| History, the workout's own page and the exercise's own history (its rep records and its hold, carry and cardio records, each labelled "Left out of statistics") | `views/History.jsx`, `sheets.jsx` |
| A trainer's per-session volume and set count, and the session's entries | `api/trainers/projections.js` (`cleanWorkout`) |
| Recovery and fatigue | `frontend/src/lib/stats-exclude.js` header, `mcp/src/assistant-tools.js` |

## 4. How it interacts with the other eligibility policies

The exclusion is one of several rules that decide what a reader counts. They compose, and the
"left out" numbers describe only this one.

| Policy | Where | Interaction |
|---|---|---|
| Entries kept out of progression (`noProg`) | `frontend/src/lib/history.js` (`entryExcluded`), `frontend/src/lib/counted-log.js` | The counted log drops these whatever the exclusion says. `excludedTotals` does not count them, so the "Left out of statistics" line is this exclusion's own contribution, not the whole gap between History and Stats. |
| Mobility and cool-down blocks | `isRecoveryBlockEntry` | Same: dropped by the counted log on their own account, and not counted by `excludedTotals`. |
| Warm-ups | `frontend/src/lib/workout-model.js` (`isWarmupRow`), `frontend/src/lib/history.js` (`countsWarmups`, `setsDone`) | Two different counts exist on purpose: `lifetimeTotals` and `excludedTotals.sets` count work sets only, while a History row prints `setsDone`, which counts every completed set. `excludedTotals.setsAll` follows the row, and the per-row note uses it, so the note reconciles with the row it sits under. Volume follows the profile's "Count warm-ups in volume" setting. |
| Body weight in bodyweight lifts | `frontend/src/lib/bw-load.js` (`countsBodyweight`) | Volume follows the profile's setting in both the counted total and the excluded total, so the two stay comparable. |

## 5. What the screen promises

- **The switch's subtitle** reads: "Its sets stay in History and still move your weights. Records,
  rankings and statistics skip them; trainers still see the work." That is the whole
  contract in one sentence, and it is translated in all 25 locale packs.
- **The label on the exercise's own records** reads "Left out of statistics", beside the records
  themselves.
- **The Stats line** under the lifetime totals reads "Left out of statistics · N sets · volume",
  using the work-set count that the tile above it uses. The same line beside a Recent workouts row
  uses that row's own counting rule.

## 6. What must not change without a decision

- No surface in section 2 may start seeing an excluded exercise.
- No surface in section 3 may start hiding one: that would change what trainers and assistants see,
  and it is a product decision, not an implementation detail.
- `excludedTotals` must keep returning both `sets` and `setsAll`, and each line must use the count
  of the surface it sits on.
- Nothing here writes to stored data: the log, `w.prs` and every stored value are untouched.

Pinned by `frontend/src/lib/stats-exclude.policy.test.js`, `frontend/src/sheets.excluded-records.test.jsx`,
`frontend/e2e/stats-excluded.e2e.mjs`, `api/test/stats-exclude.test.js` and `api/test/trainer-ops.test.js`.
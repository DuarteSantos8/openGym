---
title: On-device OpenStrap secondary vitals from Apple Health - Plan
type: feat
date: 2026-12-31
product_contract_source: ce-plan-bootstrap
---

# On-device OpenStrap secondary vitals from Apple Health - Plan

## Goal Capsule

- Objective: A user wearing an Apple Watch (primary) and a WHOOP 5.0 read by OpenStrap (secondary) can see a seven-day, source-separated comparison of sleep, resting heart rate, HRV and steps in openGym.
- Means: Read Apple Health per source on the phone and store OpenStrap values beside, never inside, the Apple Watch series (KTD1, KTD3, KTD4).
- Authority: This plan; settled decisions below are user-approved or user-directed.
- Stop conditions: If HealthKit source attribution cannot be obtained per sample, stop and report; do not fall back to merged series for the comparison.
- Execution profile: standard feature work in the openGym repository; no backend migration; openNutrition unchanged.
- Finisher: implementation agent; iPhone build and Health permissions are user setup.

## Product Contract

### Summary
openGym already reads Apple Health vitals but merges every source into one series. OpenStrap writes WHOOP-derived sleep, resting heart rate, HRV, active/basal energy, steps and workouts to Apple Health. This plan tags each HealthKit sample with its source, keeps Apple Watch as the only primary series, stores OpenStrap as a separate secondary series on the phone, and adds a seven-day comparison card in Stats.

### Problem Frame
`AppleHealthPlugin.readVitals` queries by date only; `vitals.js` unions sleep across sources and averages HRV and takes last RHR across all sources. A WHOOP-via-OpenStrap reading therefore contaminates the Apple Watch number. Users cannot compare the two devices for a week without double counting.

### Requirements
- R1. Apple Watch remains the primary vitals source for the Daily form card, `vitalsSummary`, check-in sleep, and form insights.
- R2. OpenStrap values are stored separately per local day and never merged into the primary series.
- R3. A seven-day comparison card in Stats shows sleep, resting heart rate, HRV, and steps for Apple Watch and OpenStrap side by side, with missing values shown as unavailable.
- R4. Steps are never summed across sources; each source's daily total is its own.
- R5. OpenStrap-origin workouts in Apple Health are not imported as openGym activities, avoiding duplicate workout rows beside Apple Watch workouts.
- R6. Vitals stay phone-local in `opengym-health.json`; no server route, `/api/data` payload, or openNutrition integration changes.
- R7. Installations without split-source native support keep existing merged behavior.

### Scope Boundaries
- In: iOS native HealthKit read, JS split model, sync wiring, Stats comparison card, tests, user-facing iPhone setup note.
- Out: Android Health Connect source split, respiratory rate, recovery/strain/stress (not written to HealthKit), CSV import, backend storage, openNutrition changes, live HealthKit background delivery.
- Considered and not built: server-side ingestion from OpenStrap CSV. Not needed for a phone-local weekly comparison; revisit if cross-device history is requested.

### Success Criteria
- With both sources present, primary daily values equal the Apple Watch-only values and secondary values equal the OpenStrap-only values for each day.
- The comparison card renders seven days and hides when no secondary data exists.
- Existing frontend tests, typecheck, and build pass.

## Planning Contract

### Key Technical Decisions
- KTD1. Phone-local Apple Health route; no backend migration. (session-settled: user-approved — chosen over a small backend migration: OpenStrap is on-device and HealthKit already tags sources.)
- KTD2. Apple Watch stays primary; OpenStrap is secondary. (session-settled: user-directed — chosen over a merged series: comparison requires separate streams.)
- KTD3. Attribute every HealthKit sample to its bundle identifier and classify source roles from source metadata (`productType` watch prefix, name/bundle match for OpenStrap); do not rely on one hardcoded OpenStrap bundle id because builds vary.
- KTD4. Store split vitals in `opengym-health.json`: existing `days` becomes Apple Watch-only; add `secondary.days`, source metadata, and `splitFrom`. Days before `splitFrom` are not presented as Apple Watch.
- KTD5. Native per-source daily steps via HealthKit statistics per source; JS never sums sources.
- KTD6. Comparison card is read-only and derived from the phone-local file; openNutrition sees no change.

### Assumptions
- OpenStrap's Apple Health source name contains "OpenStrap" (display name) and its writes come from an iPhone product type.
- Apple Watch samples report a product type starting with "Watch"; samples from other apps are ignored for primary and secondary.

### Sequencing
U1 native read -> U2 split model -> U3 sync wiring -> U4 compare UI.

## Implementation Units

### U1. Native per-source vitals read
- Goal: HealthKit returns vitals tagged by source and per-source steps.
- Requirements: R1, R2, R4, R5.
- Dependencies: none.
- Files: `frontend/ios/App/App/AppleHealthPlugin.swift`.
- Approach: Add `readVitalsBySource` alongside existing `readVitals`; reuse date predicates but include `sourceRevision.source.bundleIdentifier` and collect source metadata (`name`, `productType`). Compute daily steps per source with a statistics query scoped to each source. Add `originName` to `readWorkouts` rows. Keep existing `readVitals` contract intact.
- Patterns to follow: existing `samples`, `points`, `dailySteps`, `readWorkouts` in the same file.
- Test scenarios: native Swift tests do not exist in the repo; behavior is verified through the JS contract tests in U2/U3 plus a Swift syntax check when a toolchain exists.
- Verification: Swift file parses; method returns the documented shape.

### U2. Split vitals model and week comparison
- Goal: Pure functions classify sources, build primary and secondary series, and return a seven-day comparison.
- Requirements: R1, R2, R3, R4, R7.
- Dependencies: U1 contract.
- Files: `frontend/src/lib/vitals.js`, `frontend/src/lib/vitals.test.js`.
- Approach: Keep `mergeVitals` for fallback. Add `classifySource`, `mergeVitalsBySource`, and `compareVitalsWeek`. Primary `days` uses only watch-classified data. Secondary stores strap-classified data under `secondary.days` with source labels. Union sleep, last RHR, mean HRV and daily steps are computed within each role only. `splitFrom` records the first split read's `from` date. `compareVitalsWeek(store, today, 7)` returns day rows and per-source means for sleep, rhr, hrv, steps.
- Patterns to follow: `unionOf`, `perDay`, `mergeVitals`, `vitalsSummary` in `vitals.js`.
- Test scenarios:
  - Watch and strap readings on the same day stay in separate series.
  - Sleep stretches from both sources are not unioned together.
  - RHR/HRV/steps from an iPhone or other app are ignored by both roles.
  - OpenStrap source is identified by name even with a custom bundle id.
  - Apple Watch source is identified by `productType` prefix.
  - Days before `splitFrom` are excluded from both comparison sides.
  - Missing secondary yields an empty secondary series and no comparison rows.
  - Retention deletes old days in both series past 120 days.
  - `vitalsSummary` reads primary watch-only days.
  - Seven-day comparison returns exactly seven local dates, newest last, null for absent metrics.
- Verification: vitals tests pass.

### U3. Wire the split read into health sync
- Goal: Sync uses native per-source read when available and filters OpenStrap workouts.
- Requirements: R2, R5, R6, R7.
- Dependencies: U1, U2.
- Files: `frontend/src/lib/health-sync.js`, `frontend/src/lib/health-sync.read.test.js`, `frontend/src/lib/health-sync.test.js`.
- Approach: In the vitals block, call `readVitalsBySource` when the plugin exposes it; otherwise keep `readVitals` + `mergeVitals`. Store via `mergeVitalsBySource` for split reads. Before `mergeHealthActivities`, drop records whose `originName` matches OpenStrap. Keep first-read window and file-only persistence unchanged.
- Patterns to follow: existing `p.HC.readVitals`, `mergeVitals`, `apply` usage.
- Test scenarios:
  - Split-capable plugin returns both roles and file stores secondary separately.
  - Old plugin falls back to merged read and no secondary.
  - OpenStrap-origin workouts are skipped; Apple Watch workouts still import.
  - Second identical read changes nothing.
  - No server call is made by vitals.
- Verification: health-sync tests pass.

### U4. Seven-day comparison card
- Goal: Stats shows Apple Watch versus OpenStrap for the last seven days.
- Requirements: R3, R6.
- Dependencies: U2, U3.
- Files: `frontend/src/components/VitalsCompareCard.jsx`, `frontend/src/components/VitalsCompareCard.test.jsx`, `frontend/src/views/Stats.jsx`, `frontend/src/index.css`.
- Approach: Card loads phone-local health file, renders only when primary and secondary days exist. Table columns are the seven days plus an average; metric rows are grouped under Apple Watch and OpenStrap. Use existing `t()` strings, `CardHead`, card CSS tokens. Place after `DailyFormCard` under the health module. Add English strings only; other languages fall back.
- Patterns to follow: `DailyFormCard.jsx` health loading (`loadHealth`, `onHealthChange`, `healthCaps`), `CardHead`, existing `.card` layout.
- Test scenarios:
  - Renders seven days with both sources.
  - Shows unavailable for missing metrics.
  - Hidden when no secondary data.
  - Hidden on desktop or when vitals switch off.
  - Labels HRV as SDNN.
- Verification: component tests pass; Stats build passes.

## Verification Contract
- `cd frontend && npx vitest run src/lib/vitals.test.js src/lib/health-sync.read.test.js src/lib/health-sync.test.js src/components/VitalsCompareCard.test.jsx`
- `cd frontend && npm test`
- `cd frontend && npm run typecheck`
- `cd frontend && npm run build`
- Swift parse check if `swiftc` supports it; no iOS simulator on this Linux host.

## Definition of Done
- All units land with tests; no dead code from abandoned attempts.
- Primary series unchanged when only Apple Watch is present.
- Comparison card works only with phone-local split data.
- Plan file and user setup steps included in the PR.

## Appendix
### iPhone setup (user)
1. Build and install the updated openGym iOS app (new native HealthKit read).
2. In OpenStrap, enable Apple Health sync and allow writes for sleep, resting heart rate, HRV, steps.
3. In openGym, keep Apple Health vitals on and allow read access.
4. Wear both devices for seven nights; open OpenStrap and openGym daily so reads/writes land.
5. Open Stats to view the comparison card.

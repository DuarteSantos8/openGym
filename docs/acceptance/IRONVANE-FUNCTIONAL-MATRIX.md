# IronVane functional matrix

**What this is.** Every IronVane capability, grouped by capability group, with its status, the
test files that are its evidence, and the gate or owner action that keeps it from being
`VERIFIED_LOCAL`. **The JSON is authoritative:**
[ironvane-capabilities.json](ironvane-capabilities.json). This file is a readable view of it.
Where they disagree, the JSON wins and this file must be regenerated.

**Snapshot.** The tables below reflect the manifest on 2026-12-14 (the original grouping was
generated on 2026-12-13; nutrition evidence was updated for the audit remediation),
`docs/acceptance/ironvane-capabilities.json`, after the integrated verification run. They list 77
capabilities: 60 `VERIFIED_LOCAL`, 2 `IMPLEMENTED_UNVERIFIED`, 9 `PARTIAL`, 4 `BLOCKED_EXTERNAL`,
1 `DISABLED_BY_POLICY` and 1 `NOT_APPLICABLE`.

**How the rows are built.** One row per group and status. "Capability ids" lists every
capability in that group with that status. "Evidence" is the union of their `tests` fields.
"Gate or owner action" is each capability's `gate` field; an empty gate on a capability that is
not `VERIFIED_LOCAL` is shown as "Gate empty; see manifest `notes`". A `VERIFIED_LOCAL` row lists
only the capabilities that have a gate, each with its id (a caveat that does not stop it being
verified), and shows None when no capability in the row has one.

**Status meanings.** `VERIFIED_LOCAL`: covering tests pass locally. `IMPLEMENTED_UNVERIFIED`:
code exists, but the tests that cover it do not prove it yet: a part of it has no test of its
own, or a covering test cannot pass on the machine that ran them. `PARTIAL`: some advertised
behaviour is missing or not accepted. `BLOCKED_EXTERNAL`: needs an outside account, key or
service. `DISABLED_BY_POLICY`: off by an owner decision. `NOT_APPLICABLE`: removed by an ADR.

Related: [IRONVANE-FRONTEND-HANDOFF.md](../next/IRONVANE-FRONTEND-HANDOFF.md) section 11 explains
how a redesign must show each status.

## Summary

Generated from 77 capabilities.

| Status | Count |
|---|---|
| VERIFIED_LOCAL | 60 |
| IMPLEMENTED_UNVERIFIED | 2 |
| PARTIAL | 9 |
| BLOCKED_EXTERNAL | 4 |
| DISABLED_BY_POLICY | 1 |
| NOT_APPLICABLE | 1 |

## By group

### accessibility (1)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| accessibility | `accessibility.audit` | PARTIAL | `frontend/src/a11y-contrast-transparency.test.js`<br>`frontend/src/tap-targets.test.js`<br>`frontend/src/lib/focus-trap.test.js` | VoiceOver, TalkBack, 200 percent text and keyboard through the 3D map are manual people tasks. |

### account (12)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| account | `account.admin`, `account.device-link`, `account.guest`, `account.oidc`, `account.passkeys`, `account.password`, `account.session`, `account.trainers` | VERIFIED_LOCAL | `api/test/server-admin-state.test.js`<br>`api/test/server-admin-delete.test.js`<br>`api/test/server-first-user-admin.test.js`<br>`api/test/device-link.test.js`<br>`frontend/src/lib/guest.test.js`<br>`frontend/src/lib/sync-merge.test.js`<br>`api/test/server-oidc.test.js`<br>`api/test/oidc-jwt.test.js`<br>`api/test/server-passkeys.test.js`<br>`api/test/passkeys-store.test.js`<br>`api/test/password.test.js`<br>`api/test/server-password.test.js`<br>`api/test/server-token-refresh.test.js`<br>`api/test/server-account-delete.test.js`<br>`api/test/server-trainers.test.js`<br>`api/test/server-trainer-dashboard.test.js`<br>`api/test/trainer-ops.test.js` | `account.oidc`: Owner must configure the provider (issuer, client id and secret). |
| account | `account.invites`, `account.recovery` | IMPLEMENTED_UNVERIFIED | `api/test/openapi-routes.test.js`<br>`api/test/server-recovery.test.js` | `account.invites`: Gate empty; see manifest `notes`.<br>`account.recovery`: Gate empty; see manifest `notes`. |
| account | `account.cloud` | BLOCKED_EXTERNAL | `api/test/supabase-jwt.test.js`<br>`frontend/e2e/cloud/account.e2e.mjs` | Hosted Supabase project and a VITE_EDITION=cloud build. |
| account | `account.billing` | DISABLED_BY_POLICY | `api/test/cloud-functions.test.js` | ADR 0011: functions exist but no paid tier is offered. |

### activity (7)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| activity | `activity.history`, `activity.inbox`, `activity.vitals` | VERIFIED_LOCAL | `frontend/src/lib/activities.test.js`<br>`frontend/src/lib/activity-laps.test.js`<br>`api/test/inbox.test.js`<br>`api/test/server-inbox.test.js`<br>`frontend/src/lib/activity-inbox.test.js`<br>`frontend/src/lib/vitals.test.js` | `activity.inbox`: Not tried against a real FitoTrack or other posting app. |
| activity | `activity.fit-strength`, `activity.gear`, `activity.imports` | PARTIAL | `frontend/src/lib/import-fit.test.js`<br>`frontend/src/lib/import-apps.test.js`<br>`frontend/src/lib/fit-export.test.js`<br>`frontend/src/lib/gear.test.js`<br>`mcp/test/gear.test.js`<br>`frontend/src/lib/fit-decode.test.js`<br>`frontend/src/lib/track-files.test.js`<br>`frontend/src/lib/apple-health.test.js`<br>`frontend/src/lib/health-connect.test.js`<br>`frontend/src/lib/gadgetbridge.test.js`<br>`frontend/src/lib/health-csv.test.js` | `activity.fit-strength`: Real-file acceptance for Garmin FIT sets and Flex graphs.csv is still owed.<br>`activity.gear`: Gate empty; see manifest `notes`.<br>`activity.imports`: Real-file acceptance for Health Connect and Gadgetbridge is still owed. |
| activity | `activity.live` | NOT_APPLICABLE | None listed | ADR 0016: one universal web app; Bluetooth stays out per owner decision. |

### body (4)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| body | `body.focus`, `body.measurements`, `body.photos`, `body.weight` | VERIFIED_LOCAL | `frontend/src/lib/body-focus.test.js`<br>`frontend/src/lib/measurements.test.js`<br>`frontend/src/lib/day-photos.test.js`<br>`frontend/src/lib/bodyweight.test.js`<br>`frontend/src/lib/weigh-ins.test.js` | None |

### coach (6)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| coach | `coach.consent`, `coach.help`, `coach.meal-draft` | VERIFIED_LOCAL | `frontend/src/lib/coach.test.js`<br>`frontend/src/lib/coach-consent.test.js`<br>`api/test/coach-limits.test.js`<br>`api/test/coach-help.test.js`<br>`frontend/src/lib/app-help.test.js`<br>`api/test/coach-meal.test.js`<br>`frontend/src/lib/coach-meal.test.js`<br>`frontend/src/components/CoachActions.test.jsx` | `coach.meal-draft`: A real provider is BLOCKED_EXTERNAL: the Coach needs a provider account and key wired by the server owner (see coach.ask). VERIFIED_LOCAL covers the local mock and fixture path only. |
| coach | `coach.ask`, `coach.plan`, `coach.providers` | BLOCKED_EXTERNAL | `api/test/coach-ask.test.js`<br>`api/test/ask-actions.test.js`<br>`api/test/coach-evals.test.js`<br>`frontend/src/components/CoachActions.test.jsx`<br>`api/test/jobs.test.js`<br>`api/test/coach-draft.test.js`<br>`api/test/review-window.test.js`<br>`api/test/payload.test.js`<br>`api/test/adapters.test.js`<br>`api/test/local-discovery.test.js`<br>`api/test/provider-contract.test.js`<br>`api/test/chatgpt-plan.test.js` | `coach.ask`: Needs a provider account and key wired by the server owner.<br>`coach.plan`: Needs a provider account and key wired by the server owner.<br>`coach.providers`: Needs a provider account and key, or a model server on the home network. |

### data (2)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| data | `data.backup`, `data.imports` | VERIFIED_LOCAL | `frontend/src/lib/state-json.test.js`<br>`frontend/src/lib/export-csv.test.js`<br>`frontend/src/lib/webdav.test.js`<br>`frontend/src/lib/import-csv.test.js`<br>`frontend/src/lib/import-apps.test.js`<br>`frontend/src/lib/import-hevy.test.js` | None |

### exercises (3)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| exercises | `exercises.catalogue`, `exercises.custom` | VERIFIED_LOCAL | `frontend/src/lib/exercises.test.js`<br>`frontend/src/lib/typo-check.test.js`<br>`frontend/src/lib/media-ingest.test.js`<br>`frontend/src/lib/exif-date.test.js`<br>`api/test/media-refs.test.js` | None |
| exercises | `exercises.guides` | PARTIAL | `frontend/src/lib/exercise-guide.test.js` | All 56 guides are drafts until a named reviewer reads them (ADR 0012). |

### i18n (1)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| i18n | `i18n.packs` | VERIFIED_LOCAL | `frontend/src/lib/i18n-core.test.js`<br>`frontend/src/lib/i18n-plural.test.js`<br>`frontend/src/lib/bidi.test.js` | `i18n.packs`: Native-speaker review of machine-translated strings is a people task. |

### integrations (3)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| integrations | `integrations.assistants`, `integrations.tokens`, `integrations.webhooks` | VERIFIED_LOCAL | `api/test/oauth.test.js`<br>`api/test/server-oauth.test.js`<br>`frontend/src/lib/connect-resume.test.js`<br>`api/test/tokens.test.js`<br>`api/test/server-tokens.test.js`<br>`api/test/calendar.test.js`<br>`api/test/server-calendar.test.js`<br>`api/test/strava.test.js`<br>`api/test/server-strava.test.js`<br>`frontend/src/lib/integrations.test.js` | `integrations.webhooks`: Strava needs the owner client id and secret. |

### learning (3)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| learning | `learning.modules`, `learning.onboarding` | VERIFIED_LOCAL | `frontend/src/lib/modules.test.js`<br>`frontend/src/lib/tour.test.js`<br>`frontend/src/lib/experience.test.js`<br>`frontend/src/lib/wins.test.js` | None |
| learning | `learning.learn` | PARTIAL | `frontend/src/lib/ladders.test.js`<br>`frontend/src/lib/learn-sessions.test.js` | Learn content waits for named review (ADR 0012). |

### mcp (1)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| mcp | `mcp.tools` | VERIFIED_LOCAL | `mcp/test/tools.test.js`<br>`mcp/test/write-tools.test.js`<br>`mcp/test/assistant-tools.test.js`<br>`mcp/test/plan-tools.test.js`<br>`mcp/test/http.e2e.test.js` | None |

### notifications (2)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| notifications | `notifications.feedback`, `notifications.push` | VERIFIED_LOCAL | `frontend/src/lib/feedback.test.js`<br>`frontend/src/lib/sound.test.js`<br>`api/test/push-messages.test.js`<br>`api/test/server-push-status.test.js`<br>`api/test/nudge.test.js`<br>`api/test/server-nudge.test.js`<br>`api/test/checkin-reminder.test.js`<br>`api/test/server-reminder.test.js` | None |

### nutrition (6)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| nutrition | `nutrition.import`, `nutrition.lookup`, `nutrition.sister`, `nutrition.targets` | VERIFIED_LOCAL | `frontend/src/lib/nutrition/ont-import.test.js`<br>`frontend/src/lib/nutrition/food-source.test.js`<br>`frontend/src/components/nutrition/FoodLookup.test.jsx`<br>`frontend/src/views/Addons.test.jsx`<br>`api/test/food-lookup.test.js`<br>`api/test/server-addon-food.test.js`<br>`frontend/src/components/NutriTraceCard.test.jsx`<br>`frontend/src/lib/nutrition/provider-entry.test.js`<br>`api/test/nutritrace.test.js`<br>`frontend/src/lib/nutrition/targets.test.js` | `nutrition.sister`: Not checked end to end against a real openNutrition or NutriTrace server. |
| nutrition | `nutrition.diary`, `nutrition.hydration` | PARTIAL | `frontend/src/lib/nutrition/diary.test.js`<br>`frontend/src/lib/nutrition/entry.test.js`<br>`frontend/src/views/Nutrition.test.jsx`<br>`frontend/src/views/Nutrition.meal-totals.test.jsx`<br>`frontend/src/lib/nutrition-diary.test.js`<br>`frontend/src/components/FoodDiary.test.jsx`<br>`frontend/src/components/nutrition/EntrySheet.reused.test.jsx`<br>`frontend/src/lib/nutrition/read-model.test.js`<br>`frontend/src/views/Nutrition.legacy.test.jsx`<br>`api/test/coach-nutrition-context.test.js`<br>`frontend/src/lib/nutrition/hydration.test.js`<br>`frontend/src/store/useStore.hydration.test.jsx` | `nutrition.diary`: Gate empty; see manifest `notes`.<br>`nutrition.hydration`: Gate empty; see manifest `notes`. |

### planning (6)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| planning | `planning.generator`, `planning.library`, `planning.programmes`, `planning.progression`, `planning.routines`, `planning.share` | VERIFIED_LOCAL | `api/test/plan-generator.test.js`<br>`api/test/routine-library.test.js`<br>`api/test/server-library.test.js`<br>`api/test/library-unit.test.js`<br>`api/test/library-focus.test.js`<br>`frontend/src/lib/programmes.test.js`<br>`frontend/src/lib/progression.test.js`<br>`frontend/src/lib/rule-preview.test.js`<br>`frontend/src/lib/planner.test.js`<br>`frontend/src/lib/rotation.test.js`<br>`frontend/src/lib/plan-share.test.js`<br>`frontend/src/lib/routine-link.test.js` | None |

### quality (1)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| quality | `quality.gates` | VERIFIED_LOCAL | `api/test/openapi-routes.test.js`<br>`api/test/endpoint-inventory.test.js`<br>`frontend/scripts/check-bundle-syntax.test.mjs` | None |

### recovery (2)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| recovery | `recovery.checkin`, `recovery.map` | VERIFIED_LOCAL | `frontend/src/lib/daily-form.test.js`<br>`frontend/src/lib/vital-targets.test.js`<br>`frontend/src/lib/recovery.test.js`<br>`frontend/src/lib/recovery-view.test.js` | None |

### security (1)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| security | `security.controls` | VERIFIED_LOCAL | `api/test/rate-limit.test.js`<br>`api/test/server-cors.test.js`<br>`api/test/server-csrf-bearer.test.js`<br>`api/test/no-secrets.test.js`<br>`api/test/permissions.test.js` | None |

### selfhost (1)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| selfhost | `selfhost.deploy` | VERIFIED_LOCAL | `api/test/render-blueprint.test.js`<br>`api/test/k8s-web-port.test.js`<br>`api/test/ci-paths.test.js` | None |

### stats (4)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| stats | `stats.goals`, `stats.motivation`, `stats.overview`, `stats.strength` | VERIFIED_LOCAL | `frontend/src/lib/ex-goals.test.js`<br>`frontend/src/lib/period-goals.test.js`<br>`frontend/src/lib/fav-lifts.test.js`<br>`frontend/src/lib/wrapped.test.js`<br>`frontend/src/lib/challenges.test.js`<br>`frontend/src/lib/streak.test.js`<br>`frontend/src/lib/consistency-grade.test.js`<br>`frontend/src/lib/onerm.test.js`<br>`frontend/src/lib/set-records.test.js`<br>`frontend/src/lib/plateaus.test.js`<br>`frontend/src/lib/time-of-day.test.js`<br>`frontend/src/lib/strength-level.test.js`<br>`frontend/src/lib/relative-strength.test.js`<br>`frontend/src/lib/calculators.test.js` | None |

### sync (2)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| sync | `sync.data`, `sync.offline` | VERIFIED_LOCAL | `frontend/src/lib/sync-merge.test.js`<br>`api/test/sync-stamps.test.js`<br>`api/test/server-data-rev.test.js`<br>`frontend/src/lib/queue.test.js`<br>`frontend/src/lib/media-sync.test.js` | None |

### workout (9)

| Group | Capability ids | Status | Evidence (test files) | Gate or owner action |
|---|---|---|---|---|
| workout | `workout.checkin`, `workout.circuits`, `workout.history`, `workout.journal`, `workout.plates`, `workout.rest-timer`, `workout.session`, `workout.sets` | VERIFIED_LOCAL | `frontend/src/lib/nfc-tags.test.js`<br>`frontend/src/views/CheckIn.test.jsx`<br>`frontend/src/lib/circuit.test.js`<br>`frontend/src/lib/supersetFlow.test.js`<br>`frontend/src/lib/backfill.test.js`<br>`frontend/src/lib/session-edit.test.js`<br>`frontend/src/lib/session-repeat.test.js`<br>`frontend/src/lib/log-text.test.js`<br>`frontend/src/lib/journal.test.js`<br>`frontend/src/lib/plates.test.js`<br>`frontend/src/lib/gym-inventory.test.js`<br>`frontend/src/components/RestTimer.dock.test.jsx`<br>`frontend/src/components/RestTimer.ready.test.jsx`<br>`frontend/src/lib/workout-model.test.js`<br>`frontend/src/lib/session-start.test.js`<br>`frontend/src/views/Workout.test.jsx`<br>`frontend/src/lib/set-shorthand.test.js`<br>`frontend/src/lib/effort.test.js`<br>`frontend/src/lib/per-set.test.js`<br>`frontend/src/lib/tempo.test.js` | None |
| workout | `workout.pose` | PARTIAL | `frontend/src/lib/pose-core.test.js`<br>`frontend/src/components/MovementLab.test.jsx` | A second movement waits for clips; not checked on real phones. |

## Coverage reported by the manifest

- Routes without a capability: `/settings`, `/settings/:page`
- API operations without a capability: none
- MCP tools without a capability: none

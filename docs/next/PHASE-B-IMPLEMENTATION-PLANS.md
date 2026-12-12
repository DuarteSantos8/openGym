# Phase B implementation plans

Plans for the Phase B items still open: **B08, B09, B10, B12, B13, B14 and B15**. B07 and B11 are
done and merged (`ee115371`); their contract is in `docs/EXCLUSION-CONTRACT.md`.

**Planning is not implementation authorisation.** Every item below is owner-blocked on the question
in `docs/next/OWNER-DECISION-PACKET.md`. Nothing here may be started until that answer exists.

Each plan states: repository evidence, affected files, data contracts, migration requirements,
implementation dependencies, edge cases, regression tests, acceptance criteria and rollback.

## Priority

The owner's ordering is: data-loss prevention and synchronisation integrity first, then
routine-sharing completeness, then deterministic programme advancement, then backward
compatibility, then architectural consistency, then user experience.

| Rank | Item | Why here |
|---|---|---|
| — | Cross-tab replacement lineage (A-1, A-2) | The real data-integrity priority; designed separately in `docs/next/DESIGN-REPLACEMENT-LINEAGE.md` |
| 1 | **B09** routine variants in files, links and print | Routine-sharing completeness; the only item that can silently discard user data today |
| 2 | **B10** programme weeks by sessions | Deterministic programme advancement |
| 3 | **B08** gear lifespan in hours | Additive and backward compatible; small |
| 4 | **B12** all-activity goal scope | Additive and opt-in; small |
| 5 | **B13** activity titles from the file | User experience; untrusted input |
| 6 | **B14a–d** dead code and test-only exports | Architectural consistency; no behaviour change |
| 7 | **B14e** legacy watch files | Data retention; deletion is irreversible without a backup |
| 8 | **B14f** legacy bearer sessions | Security; a breaking change for old paired phones |
| 9 | **B15** | No agent-executable work; stays closed |

---

## B09 — Shared routine variants A–D

**Question:** carry variants B–D in plan files, links (or the file fallback) and print with a
versioned additive format, never silently discarded?

- **Repository evidence** — `frontend/src/lib/routine-variants.js:5-7,28` stores up to four variants;
  `buildPlanBundle` (`frontend/src/lib/plan-share.js:295-324`) writes `ex` only and never
  `r.variants`; `mergePlan` (`:470-500`) rebuilds routines with `ex` only and would drop a
  `variants` key; `routineLinkBundle` (`frontend/src/lib/routine-link.js:104-121`) builds a bundle of
  one routine, with `LINK_FMT=1`, `MAX_LINK=2000`, `MAX_PAYLOAD=16000`, `MAX_JSON=256KB` and a
  `tooLong → file` fallback (`:171-186`); print iterates `r.ex` (`plan-share.js:629-743,789,792`);
  the Coach validator rebuilds `ex` per slot (`api/coach/core/validate.js:622`); MCP routine tools
  carry no `variants` key.
- **Affected files** — `frontend/src/lib/plan-share.js` (bundle, parse, `mergePlan`, print),
  `frontend/src/lib/routine-link.js`, `api/coach/core/validate.js`, and the routine surfaces that
  import variants.
- **Data contract** — a versioned additive key (for example `variants_fmt`, mirroring
  `programme_fmt` at `plan-share.js:40-42`) carrying `variants: [{ name, ex }]`, each `ex` cleaned by
  the same `cleanEx` and unit-converted like variant A.
- **Migration** — none for stored data: variants are already stored. Only the writers and
  `mergePlan` / `readRoutineBundle` change.
- **Dependencies** — the wording of the "variants not carried" warning (an owner copy decision); the
  link-size guarantee must stay the `tooLong → file` path.
- **Edge cases** — a link that overflows `MAX_LINK` must fall back to a file that still carries the
  variants; an old reader opening a new file must get exactly today's A; an importer that cannot
  represent B–D must refuse with a message naming them, or import A and say so — never drop them
  silently.
- **Regression tests** — `plan-share.variants.test.js` (bundle carries B–D; a simulated old reader
  gets A identical to today; never-silent-drop pinned), `routine-link.variants.test.js` (small fits,
  large falls back with variants intact), `plan-share.print-variants.test.js` (one section per
  variant), `api/test/coach-validate-variants.test.js` (validator preserves or explicitly drops,
  pinned).
- **Acceptance criteria** — a shared file, link or printout round-trips all four variants; an old
  app opens the same file and imports A unchanged; no path discards B–D without saying so.
- **Rollback** — the key is additive, so removing the writer changes nothing for readers; revert the
  writer commits. Stored routines are untouched either way.

---

## B10 — Programme weeks counted by sessions

**Question:** should a sessions-counted week require each planned session (repeats cover only their
own slots), with legacy programmes keeping any-N unless migrated?

- **Repository evidence** — two advance modes (`frontend/src/lib/programmes.js:152-153`): `calendar`
  (default) and `sessions`; `sessionsPerWeek` (`:159-163`) counts every routine of every weekday;
  `sessionsSince` (`:246-256`) counts each finished workout once per programme routine in it, repeats
  included, deletions stepping the week back; week maths in `programmeStatus` (`:266-300`);
  `repeatWeek` (`:398-410`), pause/resume (`:352-373`), `setProgrammeAdvance` (`:417-434`); the Coach
  reads a hand copy (`api/coach/core/programme-week.js:1-7`) held by a parity test
  (`frontend/src/lib/programme-week-parity.test.js`). Progression is already session-based
  (`frontend/src/lib/progression.js:406`).
- **Affected files** — `frontend/src/lib/programmes.js`, `api/coach/core/programme-week.js` (both
  sides together), `frontend/src/views/Programmes.jsx` (the week line).
- **Data contract** — a per-programme setting or format marker (for example
  `advance: 'sessions-each'`), read only by new code, so old apps keep any-N.
- **Migration** — offered, never forced: a migration recomputes the mark under the new rule. Legacy
  programmes keep any-N until the person opts in.
- **Dependencies** — copy review for the new week line; the Coach parity copy must change in the
  same commit as the frontend, or not at all.
- **Edge cases** — merged A+B sessions count one each; deleted workouts step the week back; routines
  removed from the programme shrink `of`; skipped sessions wait; substitutions count when the logged
  routine is the scheduled one; rescheduled workouts count by scheduled-routine match.
- **Regression tests** — `programmes.each-session.test.js` (A,A,B with A,A,A stays; A,A,B advances;
  skips, substitutions, reschedules pinned), `programmes.legacy-any-n.test.js` (old programmes keep
  any-N; opt-in migrates the mark explicitly), `programme-week-parity.each.test.js` (Coach copy
  agrees), `views/Programmes.sessions-copy.test.jsx` (the line names what is missing, not a bare
  count).
- **Acceptance criteria** — a sessions week ends only when every scheduled routine has been done its
  scheduled number of times; a running programme keeps its week across a mode change; the Coach and
  the app agree.
- **Rollback** — the setting is per programme; clearing it restores any-N with no data migration.

---

## B08 — Gear lifespan in hours

**Question:** add an optional gear lifespan in hours beside the km life, with old apps ignoring it?

- **Repository evidence** — gear is stored as `startKm`, `lifeKm`, `from`, `sport`, `retired`
  (`frontend/src/lib/gear.js:6-7`); `readGear` (`:52-68`) drops unknown fields; `gearTotals`
  (`frontend/src/lib/gear-totals.js:24-44`) already sums km **and** minutes (`{ km, min, n }`);
  `gearLine` (`frontend/src/components/Gear.jsx:26-28`) shows a distance line only; `gear` is a
  stamped map on both sides (`frontend/src/lib/sync-merge.js:101`, `api/sync-stamps.js:235,248`);
  CSV carries gear by name and the importer ignores it (`frontend/src/lib/export-csv.js:99-104`);
  MCP `list_gear` reports `time_min` but only `expected_life_km` (`mcp/src/tools.js:821-838`).
- **Affected files** — `frontend/src/lib/gear.js`, `frontend/src/components/Gear.jsx`,
  `frontend/src/lib/sync-merge.js` (entry-by-entry merge already covers it), `mcp/src/tools.js`.
- **Data contract** — optional `startMin` / `lifeMin` beside the km fields; MCP gains
  `starting_min` / `expected_life_min` and **never** renames `expected_life_km`.
- **Migration** — none. Additive optional fields; old readers drop them.
- **Dependencies** — the field-name decision (minutes or hours).
- **Edge cases** — a gear with only an hours life, only a km life, or both; an old device merging an
  entry that carries the new fields.
- **Regression tests** — `gear.hours.test.js` (round trip; old readers drop; totals unchanged),
  `Gear.hours.test.jsx` (line shows hours, both or neither), `sync-merge.gear-hours.test.js`
  (entry-by-entry merge), `mcp/test/list-gear-hours.test.js` (new keys present, old keys identical).
- **Acceptance criteria** — an hours life is shown and synced; every existing km total, CSV shape and
  MCP key is byte-identical.
- **Rollback** — remove the fields; existing entries keep their km values.

---

## B12 — Imported runs and monthly goals

**Question:** keep strength and activity goals distinct, adding an explicit opt-in all-activity
target?

- **Repository evidence** — `periodTotals` (`frontend/src/lib/period-goals.js:127-160`) counts
  workouts for a plain goal and puts activities only in the per-activity cardio map; `goalDone`
  (`:163-169`) returns `T.workouts` without a kind; `cardioWeekTotals`
  (`frontend/src/lib/cardio-goals.js:91-122`) counts both; activities never enter `S.workouts`
  (`frontend/src/lib/activities.js:1-3`); duplicates are prevented by content-fingerprint ids
  (`mergeImportedActivities`, `:429-441`) and by `overlapsWorkout` (`:270-276`).
- **Affected files** — `frontend/src/lib/period-goals.js`, `frontend/src/components/PeriodGoals.jsx`.
- **Data contract** — a new goal flag (for example `scope: 'all-activity'`) read only by new code.
- **Migration** — none; existing goals keep their meaning exactly.
- **Dependencies** — none beyond the decision.
- **Edge cases** — a health import overlapping a logged workout must not double-credit; yoga, climb
  and other sports count nowhere today and must stay that way unless the flag says otherwise.
- **Regression tests** — `period-goals.scope.test.js`, `activities.overlap.test.js` (already true;
  pinned), `components/PeriodGoals.scope.test.jsx` (the opt-in reads unambiguously; no silent
  recount of old goals).
- **Acceptance criteria** — no existing goal changes its number; the opt-in shows one combined number
  and says so.
- **Rollback** — drop the flag; old goals are unaffected because they never carried it.

---

## B13 — Uploaded activity titles

**Question:** prefer a valid embedded GPX/TCX activity name as the proposed title, treated as
untrusted text?

- **Repository evidence** — inbox files are named by kind only (`frontend/src/lib/activity-inbox.js:27-34`)
  and every reader takes the title from the file name (`frontend/src/lib/track-files.js:122-138`,
  `frontend/src/lib/fit-health.js:205-216`, `frontend/src/lib/addon-activity.js:103-119`), so a
  stripped extension leaves nothing; GPX reads `<name>` only to guess the sport
  (`track-files.js:76` via `:40-44`); ids are content fingerprints, never titles
  (`addon-activity.js:61-66`, `track-files.js:130`, `fit-health.js:117`); titles clamp to 80
  characters (`activities.js:82-89`, `TITLE_MAX` at `:53`).
- **Affected files** — `frontend/src/lib/track-files.js`, `frontend/src/lib/fit-health.js`,
  `frontend/src/lib/activity-inbox.js`, `frontend/src/lib/addon-activity.js`.
- **Data contract** — a title is per-entry display text; the id is unchanged.
- **Migration** — none; only newly imported sessions gain titles.
- **Dependencies** — none beyond the decision.
- **Edge cases** — absent or invalid embedded name falls back to the file name, then the localized
  sport label; a title the person edited is never overwritten; hostile text must render inert.
- **Regression tests** — `track-files.embedded-title.test.js`, `fit-health.title.test.js`,
  `activity-inbox.title.test.js` (id unchanged; edited title never overwritten),
  `components/ActivitySheet.title-escape.test.jsx`.
- **Acceptance criteria** — an embedded name becomes the title; nothing else about the activity
  changes; no duplicate is created by a new title source.
- **Rollback** — revert the readers; stored titles stay as they are.

---

## B14 — Dead code and legacy data

Six independent items. Each is its own change with its own rollback.

### B14a — `finishWorkoutNow`

- **Evidence** — defined `frontend/src/sheets.jsx:5406`; imported by four test files
  (`sheets.backfill.test.jsx`, `sheets.finish-keep-routine.test.jsx`, `sheets.finish-share.test.jsx`,
  `sheets.runwalk-level.test.jsx`) and two mocks; no application caller.
- **Affected files** — `frontend/src/sheets.jsx` and those six test files.
- **Data contract** — none. **Migration** — none.
- **Dependencies** — the four test files must drive the sheet instead.
- **Edge cases** — a test that relies on the export bypassing the sheet's own guards.
- **Regression tests** — the converted files must pass unchanged in behaviour.
- **Acceptance** — no export removed that an application path used. **Rollback** — re-add the alias.

### B14b — `lib/anim-quality.js` and `make-pack-manifests.mjs`

- **Evidence** — no application import; the only importer was `scripts/media/make-pack-manifests.mjs`
  plus its own tests.
- **Affected files** — the module and its tests, removed together; the release script keeps the pack
  rule it needs and stays.
- **Data contract** — none; no stored data. **Migration** — none.
- **Dependencies** — the owner must confirm store packs are gone for good.
- **Edge cases** — release tooling that still invokes the script: its output must not change.
- **Regression tests** — the release scripts that must keep working.
- **Acceptance** — no release step references the removed script. **Rollback** — restore the module and
  the script's import.
- **Done** — 2026-12-11 on `mimo/b14b-animation-pack-cleanup`: `lib/anim-quality.js`,
  `anim-quality.test.js`, `anim-data-safety.test.js` and `fixtures/anim-safety-state.json` are gone;
  `make-pack-manifests.mjs` holds the pack rule itself and writes the same manifests as before.

### B14c — The "Ended by itself" label

- **Evidence** — read at `frontend/src/sheets.jsx:5473-5481`; no code sets `autoEnded` any more, but
  old workouts that carry it still display it; the strings exist in all 25 packs
  (`frontend/src/locales/de.js:5321-5322`). The packet's default is **NO**: removing it hides history
  facts on legacy records.
- **Affected files** — `frontend/src/sheets.jsx` and every locale pack.
- **Data contract** — none; the stored flag stays. **Migration** — none.
- **Edge cases** — locale sync churn across 25 packs.
- **Regression tests** — a legacy workout still shows its label while the option stands.
- **Acceptance** — no history fact is hidden. **Rollback** — restore the strings and the branch.

### B14d — Test-only exports

- **Evidence** — the pattern is verified; the "119 across 80 files" count is ledger-carried and was
  not re-run. They exist to reduce merge friction with upstream.
- **Affected files** — per file, per export.
- **Data contract** — none. **Migration** — none.
- **Dependencies** — a per-export reference check; some may be imported by downstream tooling.
- **Edge cases** — removing one that a downstream tool imports.
- **Regression tests** — the suites that used the export must pass without it.
- **Acceptance** — no bulk removal without a per-file rule. **Rollback** — per file.

### B14e — Legacy `watch-<uid>.json` files and `db.watchLinks`

- **Evidence** — `watchFile` at `api/server.js:270`; deleted with the account (`:1568`);
  `db.watchLinks` filtered only on account delete (`:1563`); counted by
  `api/scripts/data-manifest.mjs:52`; nothing reads them.
- **Affected files** — a one-shot cleanup script and its manifest diff.
- **Data contract** — these are user data on servers. **Migration** — a backup before any purge.
- **Dependencies** — a server backup and a manifest diff; the owner's PURGE or LEAVE answer.
- **Edge cases** — deleting a file a later restore expects.
- **Regression tests** — `api/test/data-manifest.test.js` updated for the post-purge manifest.
- **Acceptance** — nothing reads the files afterwards, and the backup is verified restorable.
- **Rollback** — restore from backup; deletion is otherwise irreversible.

### B14f — Legacy bearer sessions

- **Evidence** — still accepted and renewed (`api/server.js:797-799`, `:2635`, `:1733`), paired-phone
  checks (`:2851`), CSRF shortcut (`:899-916`); documented in `api/openapi.yaml:20,56-71,562-579`;
  no route issues new ones.
- **Affected files** — `api/server.js`, `api/openapi.yaml`.
- **Data contract** — sessions are stateless HMAC; no stored data changes.
- **Migration** — none; removing support signs old paired phones out.
- **Dependencies** — an announced end date or an immediate removal with notice.
- **Edge cases** — a device that cannot re-pair.
- **Regression tests** — `server-token-refresh.test.js`, `server-csrf-bearer.test.js` updated to the
  chosen behaviour.
- **Acceptance** — no new bearer session can be created; the documented end state matches the code.
- **Rollback** — restore the bearer branches; no data migration either way.

---

## B15 — Earlier decisions that stay closed

- **Evidence** — all 56 exercise guides are `review: 'draft'`; R11 waits on D19; ADR 0012 requires a
  named human reviewer and forbids injury content without EP15's reviewer; ADR 0009 governs media
  licensing; ADR 0011 governs payments (price to be confirmed by the owner, no paid tier offered);
  the Supabase project is unnamed in the repository; rehab is blocked until a licensed PT reviewer
  is named in writing.
- **Plan** — none. There is no agent-executable change here. No reviewer identity, legal approval,
  payment setting or owner consent may be invented or assumed; any future change arrives as its own
  owner-approved decision with its own packet.

---

## What every plan assumes

- Backward compatibility: an old app must keep working against new data, and new data must never
  require a migration to be read.
- Stored data is never rewritten by a plan; additive optional fields and opt-in settings only.
- No plan may weaken, skip or loosen an existing assertion.
- Every item is its own branch, its own pull request and its own rollback.
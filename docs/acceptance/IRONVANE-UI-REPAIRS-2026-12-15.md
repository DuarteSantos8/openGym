# IronVane UI repair acceptance

## Source and scope

The repair branch starts at `bae13fe3b193a4c4592aaa9e50c06170e4df9536` on the fork's main branch.
The local application revision tested was `db5800dbf93a4c05ade86089d0603d73060ea0d5` with frontend tree
`e996da44f14a261f282beaeb46af68fb1b773559`. The [published source](https://github.com/sorensadrgit-art/openGym/commit/e7354764ed3a51d604feafd2261f68a168a94057)
has the same Git tree as the local application revision. The GitHub connector
created new commit IDs when publishing the local changes. The final documentation
update preserves the tested frontend tree.
The API and MCP trees are unchanged. No new dependency, schema, cloud integration,
analytics call or persisted setting was added.

## What changed

- **History.** A blank or malformed name falls back to the existing localized
  Freestyle text. The native picker, comparison and result identify the selected
  record by its original ID and show the reviewed label. Exercise details help
  distinguish same-day sessions. Empty history disables the Replace choice.
  A changed account or a missing or edited record stops a multi-session write.
- **Sets.** The set card stacks fields with visible headings when space runs out.
  Set numbers, Done and typed values retain their existing behavior. Reflow keeps
  the same focused input. A viewport fallback covers engines without container
  queries. Drop and rest-pause rows reserve space for both buttons.
- **Home.** The active-session tag and photo trigger use darker ink in the light
  theme. A static ring marks Resume. The tab bar unmounts during a workout, so a
  mount animation would replay with every return.
- **Starting a session.** The next start sheet retires only the current starter
  confirmation. Its polite status stays mounted for the original lifetime. Equipment
  changes move into the sheet. A newer action toast retains its own handler and timer.

## Regression checks

A separate read-only review identified stale same-ID edits, indistinguishable sets,
and partially clipped effort and drop controls. Focused tests reproduced those cases
before the corrective changes. Edge checks also caught the set menu intercepting taps
in both reading directions. Enlarged text exposed a clipped decimal in a drop set.

The new coverage lives in [history decisions](../../frontend/src/sheets.backfill-decisions.test.jsx),
[starter plans](../../frontend/src/sheets.starter.test.jsx),
[replacement journeys](../../frontend/e2e/log-text-reconcile.e2e.mjs),
[active-session accessibility](../../frontend/e2e/active-session-accessibility.e2e.mjs)
and [first workout](../../frontend/e2e/first-workout-journey.e2e.mjs).

## Local checks

Windows with LF checkout, Node 26.15.0 and Git sh available to subprocesses.
All test data was synthetic. The standalone commands below were run independently
of the shell gate. The Playwright harness used private loopback ports for the API,
web preview and both Cloud previews. It retained the repository test projects,
assertions, timeouts and external-request checks.

| Working directory | Command or check | Exit | Observation |
|---|---|---:|---|
| frontend | `npx vitest run --maxWorkers=8` on pristine main | 0 | 12,114 tests |
| frontend | `npx vitest run --maxWorkers=8` on repaired source | 0 | 12,121 tests across 1,037 files |
| frontend | `npm run build` | 0 | Production bundle built with existing split and chunk warnings |
| frontend | `npx vitest run scripts/check-bundle-syntax.test.mjs --maxWorkers=8` | 0 | 8 tests |
| frontend | `node scripts/check-bundle-budget.mjs dist` | 0 | Gzip first load of 827.9 kB script and 60.1 kB styles |
| frontend | `npm run test:fatigue-probe` | 0 | Monotonic and history-edit probes passed |
| frontend | Focused new Playwright regressions | 0 | 18 tests across phone Chromium, Pixel Chromium and iPhone WebKit |
| frontend | `npm run test:e2e` with isolated config and two workers | 1 | 598 passed, 3 skipped, 1 failed. WebKit timed out waiting for Home in [Find my plan](../../frontend/e2e/find-my-plan.e2e.mjs#L59). All 39 cases in a11y.e2e passed. |
| frontend | `npx playwright test --project=iphone-webkit --repeat-each=3 find-my-plan` with isolated config | 0 | All 9 passed, including three repeats of the timed-out journey. |
| mcp | `npm test` | 0 | 230 tests on isolated repeat after two concurrent-run timeouts |
| mcp | `npm run check:node-loadable` | 0 | Import graph loaded |
| root | `bash scripts/web-acceptance.sh` | 1 | Stopped at API tests with 1,669 passed and 13 failed. The later stages in this invocation did not run. |

All 13 failing API test locations also failed in the 14-failure LF baseline on
Windows. The API tree is identical to the baseline. A prior gate attempt had
15 failures. The two additional cases outside the baseline passed in a separate
12-test run. The cause of each Windows failure remains unconfirmed.

An earlier four-worker browser run had nine failures. Running the suite with
two workers left one timeout. The isolated repeat could not reproduce it.
Keep the full run marked failed. No timeout or assertion was relaxed.

The fork merged [#292](https://github.com/sorensadrgit-art/openGym/pull/292)
after the application checks started. Its changes to gear totals and release
documentation are outside the source tested here. Use the draft's checks against
current main to evaluate the combined revision.

## Visual checks

A local Chromium harness rendered synthetic guests at 320, 390, 430, 768, 1024,
1440 and 1920 px. It covered both themes and English, German and Arabic. It blocked
external traffic and used blank placeholders for catalogue media. The 126 captures
cover Home and the workout at all widths, replacement review at 320 px, and quick
check-in at the three phone widths under both motion preferences.

- All 126 expected per-frame labels matched DOM text. Local OCR recovered 98.
  OCR was supporting evidence. Geometry and interaction checks determined clipping
  and target behavior. Some existing import translations still fall back to English.
- The audited 320 px rep buttons increased from 18 × 44 to 40 × 44 CSS px. The
  seeded set rows passed the targeted axe target-size check at 320 px. Tests sampled
  the center and both edges in English and Arabic, and kept an unfinished decimal
  focused through resize. A separate sweep covered 24 enlarged-text layouts with
  filled effort, drops and per-side sets.
- Light Resume measured 5.18 to 1. The lime photo action measured 6.04 to 1.
  Both actions passed scoped axe contrast checks for all nine light accents.
- No visible starter toast overlapped the skip action during the sampled check-in
  frames. Each of 36 combinations started without recording weight. The fixture
  explicitly enables the optional check-in.

## Follow-up on the updated branch

After the draft opened, the branch incorporated #292 at
[3fbef2235](https://github.com/sorensadrgit-art/openGym/commit/3fbef2235bc8893e4e1980836940bb04f0652ef6).
On that revision the build, budget, eight syntax cases and all 12,125 frontend
tests passed. A targeted run selected 105 default-edition cases and two Cloud
cases. The two Cloud tests timed out because the targeted harness omitted their
preview servers. With both local Cloud previews enabled, all 107 passed.

[GitHub's WebKit run](https://github.com/sorensadrgit-art/openGym/actions/runs/49710471489/job/153129900581)
flagged one unintercepted catalogue request in the new check-in test. The fixture
had saved only the weigh-in preference. Existing profiles without a media size
use the legacy full-size player. New guests get a thumbnail.

The follow-up adds a thumbnail assertion that failed with the incomplete profile,
sets the fresh guest's thumbnail preference and waits for the intercepted image
to decode after the immediate overlap and skip checks. The original media
assertions, timeouts and application code are unchanged. The corrected case
passed once on WebKit and then four times on each of the three phone projects
with `--repeat-each=4`. Check the latest [PR runs](https://github.com/sorensadrgit-art/openGym/pull/293/checks)
before clearing the release hold.

## Windows API and WebKit follow-up

[Application revision a831bee1c](https://github.com/sorensadrgit-art/openGym/commit/a831bee1c2f150d9342de7d807a2b90c7a94e14b)
has the same Git tree as local revision `c3799f4438da5a15c01acd823bc8e099df503e20`.
This follow-up addresses the Windows failures above and the later WebKit runs
on [PR #293](https://github.com/sorensadrgit-art/openGym/pull/293). The earlier results
remain here for comparison.

### Windows API

The initial reproduction on `f7d97ee67` failed 13 of 90 selected tests. The same
checks now exercise the following behavior.

- The two Dockerfile tests compare container paths using forward slashes and still
  walk the actual dependency graph.
- POSIX jobs inspect the saved permissions. Windows tests record the creation mode
  and subsequent changes through a real rename, check the file type and verify
  actual read/write access. They make no claim about Windows ACL isolation.
- For write failure tests, an unprivileged POSIX process still receives a
  read-only directory. Windows and root use an empty directory in the way of the
  exact probe or temporary file. The server performs a real write and fails.
- POSIX sends a real SIGTERM. Windows delivers the event to the same handler over
  a test-only child channel. The drain, restart, response and recovery assertions
  still run. This does not test a Windows service manager.

A later full run caught transient Windows EPERM failures replacing Coach settings,
a job record and the integration outbox. The save path now retries only the rename
on Windows EPERM. Four short pauses add at most 30 ms of requested wait. This is a
synchronous fallback. A persistent error still reaches the caller and the old
revision remains in place. Regression tests cover transient and persistent
errors, an unrelated error and the POSIX path.

The web gate also reached its npm step and found that Windows could not start
the command wrapper. The launcher now passes a fixed command to the Windows
interpreter. Both reports, the failure policy and the exit checks are unchanged.

### WebKit

Event traces on synthetic guests showed the browser returning from a closed
glossary sheet after navigation had already switched to Home. They also showed
an edited Library query reverting before the Filters button was pressed.

- A plan action waits for the pending history traversal before switching to Home
  or opening a weekday confirmation. A cancelled action or a departure from that
  page drops the pending navigation.
- The Library treats its initial query as already applied. A later directory
  request still gets a new identity.
- The responsive journey observes the sheet history entry opening and the
  return event before navigating to another route. It retains the dialog,
  visibility, geometry and hit-target checks.

### Reproduction and evidence

Run `bash scripts/web-acceptance.sh` from the repository root with LF files,
Node 26 and Git Bash on Windows. When the default ports are in use, run
`E2E_PORT_OFFSET=24000 E2E_TEXT_ONLY=1 bash scripts/web-acceptance.sh`.
This starts the API on 27000, the client on 28173 and Cloud previews on 28174
and 28176. It preserves the isolated data directory, browser projects and checks.
The test run used synthetic data, the repository timeouts and no automatic test
retries. Check the follow-up PR description for the local
gate result and the [branch runs](https://github.com/sorensadrgit-art/openGym/actions?query=branch%3Afix%2Fironvane-windows-webkit)
for the independent GitHub jobs. These repairs build on the #293 UI work.

## Release decision

Review the results for the current head before release. No production access, billing changes, real account data, physical
phone checks or hosted acceptance were part of this run. WebKit emulation and the
syntax guard do not establish behavior on a physical Safari 15.5 device.

If a regression requires rollback, revert the affected frontend commits together
with their dependent follow-ups and rerun the relevant checks. There is no
migration or stored label to reverse. Preserve all workout records.

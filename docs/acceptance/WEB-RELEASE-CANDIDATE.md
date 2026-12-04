# Web release candidate (draft QA record)

The release scope is one universal browser app, including the Cloud edition; native distribution, billing and promotion are separate. See the [web scope inventory](WEB-SCOPE-INVENTORY.md) and [cutover procedure](../deployment/CUTOVER.md). This draft makes no release decision.

| Gate | Evidence and boundary |
|---|---|
| Prior exact local regression | `e5e955448064`: 19/19 core commands exited 0; browser build and guards exited 0; 232 E2E passed, three configured skips, zero failures. Includes both Cloud browser engines with synthetic identity. |
| Prior exact PR CI | GitHub CLI authentication was restored; PR #183 Actions run `47342276201` passed `tests-ok` at `ca5e35595`. This is not the local integration head. |
| Local integration | Draft base: `923393aaa`. Full API passed 1,438/1,438 at `e04d56269`; all non-browser gate steps passed at `8a10576d2`, but browsers finished 303 passed, 8 failed, 3 skipped. IV-W10 fixes cover the eight failures; full-matrix verification remains in progress. See [integration evidence](APP_ACCEPTANCE_FINAL.md#integration-regression-interim) for the separate run records. |
| Local web script | IV-W1 added `scripts/web-acceptance.sh`: staged E2E assets, the complete default web project matrix, core loadability, fatigue probe, dependency audit, and the stricter local bundle budget. CI-only layout and image jobs are listed separately. |
| User journeys and layout | IV-W4's media-safe focused matrix passed 45/45, including both Cloud projects and an opt-in Firefox smoke. It covered guest/AI-off first workout, synthetic Cloud sign-in/restore and responsive checks; not real-device or hosted verification. IV-W8 (lazy-view state and secondary-features E2E) and IV-W11 (seasonal asset failure fallback) are merged after independent approval (`EXECUTION-LEDGER.md`, ops records). |
| Hosted exact candidate | BLOCKED: owner must provision the isolated QA target and execute the cases in `HOSTED-QA-OWNER-STEPS.md` (ops records). No production promotion from this record. |
| Final regression | PENDING (orchestrator) |

The [device matrix](DEVICE_COMPATIBILITY.md) identifies emulations, skips and manual checks. The [release blockers](RELEASE_BLOCKERS.md) track the pending hosted work, observed production drift and credential revocation separately.

**Final verdict:** PENDING (orchestrator)

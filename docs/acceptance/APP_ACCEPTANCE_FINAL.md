# IronVane application acceptance (draft)

**Scope:** backend and functional web acceptance before redesign. This is a draft handoff, not a release decision. Local and CI evidence below does not certify the hosted candidate or authorize deployment.

## Revisions and publication

| Revision | Evidence | Boundary |
|---|---|---|
| `890d63066` | Recorded fork `main` baseline | Not the integrated candidate. |
| `69e69baf9` | Recovered source. Earlier frontend run: 11,347 passed, two SetVideo timing failures; earlier browser shard 1: 62 passed, one German starter-card failure. | Superseded by the exact remediation rerun below. |
| `e5e955448064` | Exact recovered/remediated local regression completed. Core: 19/19 commands exited 0, including 1,409 API tests, 159 MCP tests, and 11,349 frontend tests in 1,003 files. Web build and guards passed. | Disposable Linux sandbox; dependency installs permitted network access, application tests used isolated loopback. Not hosted or a current integration result. |
| `ca5e35595` | GitHub CLI authentication restored. Draft PR #183, Actions run `47342276201`, passed `tests-ok` at this head (including API, MCP, frontend, layout and all four E2E shards; Node-RED and routines skipped by path filter). | Execution-ledger evidence for the PR head at that run only; this is not CI for the later local integration tree. |
| Local integration through `923393aaa` | Includes IV-W8 at `8a10576d2` (lazy views keep their state; secondary-features E2E) and IV-W11 at `923393aaa` (the app stays up if seasonal assets fail to load). Independent reviews: **APPROVE** (`EXECUTION-LEDGER.md`, ops records). | The interim runs below belong to their named revisions, not to this draft base. |

## Exact remediation browser run (`e5e955448064`)

`npm --prefix frontend run test:e2e -- --shard=N/4 --workers=1`; all four shards exited 0. Sources: ops records, `core-e5e955448064/summary.json`, `browser-e5e955448064/summary.json`, and underlying logs.

| Shard | Scheduled | Passed | Configured skips | Failed |
|---|---:|---:|---:|---:|
| 1/4 | 63 | 63 | 0 | 0 |
| 2/4 | 60 | 58 | 2 | 0 |
| 3/4 | 60 | 59 | 1 | 0 |
| 4/4 | 52 | 52 | 0 | 0 |
| Total | 235 | 232 | 3 | 0 |

No unrun cases in those shards. Default projects: Chromium, Pixel Chromium, iPhone WebKit, Cloud Chromium and Cloud iPhone WebKit. The [device matrix](DEVICE_COMPATIBILITY.md) describes the skips and platform boundaries. The starter-card fixture now starts after onboarding; the separate first-run tests remain. The earlier SetVideo test fix waits for each import's completion notice. Portable YAML quoting fixed the OIDC link example without changing the endpoint.

## Integration regression (interim)

| Gate | Recorded evidence |
|---|---|
| Full API after documentation-reference fixes | 1,438/1,438 passed at `e04d56269`; exit 0, zero failures or skips (`INT/api-full-e04d56269.log`). |
| Integration gate: non-browser steps | All passed at `8a10576d2`: API 1,438/1,438, MCP 162/162, frontend Vitest 1,006 files and 11,368 tests, web build, bundle budget, catalogue, licence, dependency audit and generated-docs checks (`INT/web-acceptance-8a10576d2.log`). |
| Integration gate: browsers | At `8a10576d2`: 303 passed, 8 failed, 3 skipped; exit 1 (`INT/web-acceptance-8a10576d2.log`). All eight original failures passed after the IV-W10 fixes; IV-W10 is still in progress pending full-matrix verification (`IV-W10.md`). |
| Final regression | PENDING (orchestrator) |

## Evidence and outstanding scope

- [Feature-to-test matrix](FEATURE_TEST_MATRIX.md#worker-evidence) records the worker runs and fixes. [API coverage](API_COVERAGE.md) and the [frontend contract](FRONTEND_INTEGRATION_CONTRACT.md) distinguish equivalent route inventories from exercised behavior.
- [Security audit](SECURITY_AUDIT.md) retains the development-only advisories, open credential revocation and public production drift. [Release blockers](RELEASE_BLOCKERS.md) lists the remaining gates for `BACKEND_AND_FUNCTIONAL_WEB_ACCEPTED`.
- Non-blocking follow-ups: test-only reload steps around the `Modals.jsx` `history.go` race, and no feedback in the Settings Advent row when its theme cannot load offline (`EXECUTION-LEDGER.md`, `IV-W12a.md`, ops records).
- Hosted QA has not run. The owner must create the isolated environment defined in `HOSTED-QA-OWNER-STEPS.md` (ops records); a healthy deployed endpoint does not show that this candidate is deployed or accepted. No real-device rotation, native runtime, or real email/OIDC provider flow is certified.

**Final verdict:** PENDING (orchestrator)

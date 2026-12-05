# Ironvane final web publication candidates - 2026-12-05

**Verdict: READY FOR DRAFT REVIEW.** Both complete local web gates exited 0. Hosted and production acceptance remain open. The [execution receipt](evidence/2026-12-05-publication.json) contains exact revisions, times, log fingerprints, configured skips and every completed step.

## Two review scopes

| Candidate | Publication branch | PR base | Scope |
|---|---|---|---|
| Backend and functional acceptance | next/ironvane-web-acceptance-final | main | Durable sync acknowledgement, bounded API draining/request handling, public Cloud configuration checks, stable lazy-view identity, seasonal-load failure handling, and API/MCP/browser acceptance. |
| Frontend UX | next/ironvane-web-ux-final | next/ironvane-web-acceptance-final | Library/Progress shortcuts, workout-picker reachability, useful empty states, Home nutrition and beginner guidance, locale updates, and regressions. |

The frontend PR is stacked on the acceptance branch so its review shows the frontend delta. The integration includes current main 40fe0df64d3437b83c696439a1b874d6dbca6258 and its Windows workflow.

## Completed local gate

| Check | Backend / acceptance | Frontend UX |
|---|---:|---:|
| API tests | 1,438 passed | 1,438 passed |
| MCP tests | 162 passed | 162 passed |
| Frontend assertions | 11,371 passed | 11,407 passed |
| Frontend test files | 1,007 passed | 1,014 passed |
| Browser tests | 314 passed | 341 passed |
| Configured browser skips | 3 | 3 |
| Final failures / retries | 0 / 0 | 0 / 0 |
| Complete gate exit | 0 | 0 |

Execution used Linux, Node v26.13.1, npm 11.20.0, and at most five Vitest workers in the existing isolated runner. Playwright used one worker and zero retries. All five default projects ran: self-hosted Chromium, Pixel Chromium, iPhone WebKit, Cloud Chromium and Cloud iPhone WebKit. These are browser emulations, not physical devices. Media-safe acceptance fixtures intercept catalogue assets. Screenshot, video and trace capture were disabled across these runs for text-only evidence.

Both gates also completed plain-Node API/Coach/MCP loadability, the fatigue property probe, web build, Safari 15.5 syntax checks within the unit suite, season-clock and bundle-size guards, locale synchronization, catalogue validation/generated files/media-license checks, generated Coach assets/API documentation, and a network-enabled dependency audit. Source-string checks are report-only. Native-only jobs and separate CI layout/container-image jobs are outside this local script.

## Tested source and publication history

| Candidate | Commit actually executed | Rewritten public source commit | Identical tree |
|---|---|---|---|
| Backend / acceptance | 2476f794b591c98ae84dadbd518941ea6ca9cfa6 | 784d4b02816f2a36347da3ee64a51329fab9f60e | c71f99428eae291afbaf482252e281d3ec18d207 |
| Frontend UX | b9006bdece8b79bc4dabd27b173c7da0ebf3566a | a9d80d2faa2e7bf543559bfa13bb5576c126e9fd | 72db108dd77c8e4a860eed15ae478ec162fb1746 |

The public source commits retain the tested trees after message cleanup; their new hashes were not separately executed. Later publication-head changes are documentation only and are verified against these source commits before pushing.

Nine outgoing commit messages contained ten server-path references. Their path prefix is replaced with the portable label retained-acceptance-logs/. Every rewritten commit preserves its tree, identity metadata and ordered merge-parent relationships. Only the two publication refs move, using expected-head checks and private backups. Original work branches are retained.

## Failures resolved before publication

1. The original integration attempt at 9463facb27f17980c1dc920f1863e28f31934d93 passed 1,438 API, 162 MCP and 11,371 frontend assertions but exited 1 on a Vitest console-RPC teardown error attributed to search-count. Its real seasonal/guide imports were still resolving after synchronous cleanup. The focused fixture now drains imports inside asynchronous React act before unmounting.
2. The integration rerun at 3aa9e5578bb3acaa06cc2ce9543a48e8025a5513 again passed all 11,371 assertions but exposed the same late import completion in card-dismiss. Shared test setup now drains dynamic imports at the final file boundary, after test-specific cleanup and before worker teardown. Vitest's captured real timers make this compatible with fake-timer fixtures. Eight focused files and 83 tests passed on each candidate. Existing within-test warnings remain reported; no errors, themes, assertions or timers were suppressed.
3. The original frontend attempt at 22a5e3f98e656a162434c7b48385e71cfb40759e passed 11,406 assertions and failed one Lithuanian plural-shape check. The existing count-neutral unknown-entry label now supplies one, few, many and other while preserving wording and placeholders. Thirty focused locale/nutrition tests passed and 25 packs with 6,482 keys stayed synchronized.

The failed attempts stopped before build/browser acceptance and are not counted as passes. They are superseded by the complete successful runs above.

## Dependency audit

| Package dir | Shipped: critical / high / moderate / low | Dev only: critical / high / moderate / low |
|---|---|---|
| frontend | 0 / 0 / 0 / 0 | 0 / 1 / 2 / 0 |
| api | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| mcp | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |

- frontend: **glob** moderate (dev), fix available: Glob : `ignore` patterns lack the braceExpandMax limit applied to `pattern` (https://github.com/advisories/GHSA-qxr8-q827-836c); Glob: Absolute `ignore` pattern silently bypassed when `root`/`cwd` path contains braces (https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)
- frontend: **minimatch** moderate (dev), fix available: minimatch has potential denial of service via globparts amplification (https://github.com/advisories/GHSA-g3hv-75wg-m249); minimatch: minimatch.escape() output matches more or less than the literal input (https://github.com/advisories/GHSA-c859-jr93-m5j4)
- frontend: **tar** high (dev), fix available: node-tar UnpackSync never completes sync-stream extraction after any failing entry (PEND/UNPEND imbalance) (https://github.com/advisories/GHSA-25mm-r35j-6hgm); node-tar: Symlink containment bypass via nested symlink + '..' (lexical linkpath check) (https://github.com/advisories/GHSA-mhqm-9wj8-w7r4)

The gate follows repository policy: shipped high/critical advisories fail it; development findings are reported. A green gate does not mean development tooling has no findings.

A separate raw-response audit completed at 2026-12-05T20:28:56.798190Z on both recorded source trees and unchanged dependency locks. All twelve full/omit-dev responses parsed successfully, contained no audit error and supplied valid vulnerability metadata. The receipt records each query's own UTC interval, exit code and raw JSON/stderr fingerprints. This is supplemental evidence at its stated time, not a replacement timestamp or result for the full gates above.

Both supplemental audits reported zero production-dependency findings. Each frontend full audit reported three development-tooling packages: tar (high), glob and minimatch (moderate). API and MCP full audits were clear. npm audit's exit 1 for the frontend full query reflects these reported advisories; it was not a transport failure. The rendered gate audit table alone cannot exclude a failed development query, which is why the raw responses were separately validated.

## Independent review and publication checks

Fresh functional and standards agent review approved draft publication on the recorded source, including separate review of the shared test-cleanup increment. No unresolved newly introduced data/auth/sync blocker was found. This does not substitute for separately requested named production review or the owner's journey.

Publication checks cover final additions, historical merge-parent patches, messages, identity metadata, suspicious filenames, credential formats, private paths and high-entropy literal candidates. No credential or private-path leak was detected in outgoing file content. Fixture/service email matches were inspected. Final documentation and rewritten history are rechecked before pushing. This is explicit-pattern and manual-context review, not a dedicated-scanner certification.

Nonblocking follow-ups: pre-existing overlapping Account email-link cleanup can lose a newer link while an earlier request finishes; the diary summary retains its previous zero-total presentation with an unknown note (the new unknown-value treatment is on Home); lazy-view identity stabilization does not add chunk retry; unsupported-server photo empty states could better explain a disabled camera action. Earlier modal-history fixture reloads and Settings Advent feedback remain follow-ups. The Account overlap was traced in source, not runtime-reproduced.

## Remaining GitHub, hosted and owner gates

Current-main [Windows run 47555170577](https://github.com/sorensadrgit-art/openGym/actions/runs/47555170577) passed 26 account/guest-workout cases on exact main 40fe0df64d3437b83c696439a1b874d6dbca6258. [Linux run 47392499545](https://github.com/sorensadrgit-art/openGym/actions/runs/47392499545) ran substantive suites on c43489acdbee9cf9c694a88ebbdc397037ea1732. The later docs/workflow-only main run skipped substantive Linux jobs. These are baseline runs, not candidate CI. Both draft PRs trigger Linux and Windows workflows. Record each workflow's actual checkout: Linux Tests uses the PR merge result, while Windows explicitly checks out the PR head. The frontend PR's stacked base does not disable these workflows.

Still open: isolated exact-SHA preview/API/MCP/storage and disposable identity resources; two-account real email/OIDC, sync, scoped MCP, provider Coach, restart/restore and recovery journeys; owner phone/desktop and physical Safari/assistive-technology checks; native-language/content review; recorded credential-revocation and deployment-configuration follow-ups. Native distribution, billing, production promotion and an accepted baseline tag are separate decisions.

**Final verdict: local web acceptance passed; both candidates are ready for draft review. Hosted and production acceptance are not granted.**

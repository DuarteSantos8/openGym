# IronVane application acceptance — 2026-12-04

**Verdict: APP NOT READY FOR FRONTEND DEVELOPMENT.** No redesign, deployment, promotion, production data write, or infrastructure change was performed. This record is an acceptance checkpoint, not a release approval.

## Revisions and publication

- GitHub `main`: `890d63066c1eca560504e74ac09e7ab9dee88875`, including merged PRs [#176](https://github.com/sorensadrgit-art/openGym/pull/176), [#181](https://github.com/sorensadrgit-art/openGym/pull/181), [#182](https://github.com/sorensadrgit-art/openGym/pull/182). `tests-ok` succeeded on that revision; this is not CI for the acceptance candidate.
- Recovered candidate: `69e69baf9ec0219e7ded9033dcf538986be8d99e`. Its bundle verifies against `main`; it preserves the recovered Tour priority, dependency, activity import/ownership and App Help work. Reported older `5633e14a5` is already an ancestor of `main`.
- Remediation candidate: `e5e955448064ce9e6bffcfac1c1c54e25f9763b9` on `next/ironvane-portable-openapi-20261204` (local, verified bundle). Its full exact-head regression is queued behind the active recovered-revision browser run; the targeted checks below are not a clean full-suite pass. No candidate PR exists: GitHub authenticated CLI returned `401 Bad credentials`; unauthenticated reads still work. Independent Claude Code final review: **BLOCKED**. A fresh isolated probe returned no model output before its 70-second deadline.

## Exact recovered revision: local regression

Linux, non-root UID 1000, Node 26.13.1, npm 11.20.0, Playwright 1.65.1. Dependency installation used pinned lockfiles, with install scripts disabled and no inherited credentials; API optional dependencies were omitted, in line with the fixture CI setup. Application/test containers had no external network interface or host services, isolated loopback and disposable storage. Browser environments use local synthetic identity rather than live Supabase. Counts are taken from the underlying test processes.

| Command | Exit | Observed result |
|---|---:|---|
| `npm --prefix api test` | 0 | 1,408 passed, 0 failed, 0 skipped |
| `npm --prefix mcp test` | 0 | 159 passed, 0 failed |
| `npm --prefix mcp run check:node-loadable` | 0 | Plain-Node import graph loads |
| `npm --prefix frontend test` (baseline invocation also passed a worker flag; the actual Vitest worker cap was set via environment) | 1 | 11,347 passed, 2 failed (SetVideo test timing) |
| `npm --prefix frontend run build` | 0 | Built default web bundle; hashed local MediaPipe model staged |
| `check-bundle-budget.mjs` and `check-season-clock.mjs` | 0 | Both build guards passed |
| `check-locales.mjs`, `check:native-localizations` | 0 each | Locale checks passed; no native runtime claim |
| `build.mjs --check` (catalogue), `build-coach-assets.mjs --check`, `build-api-docs.mjs --check`, `check-core-loadable.mjs` | 0 each | Generated assets/reference and imports passed; JS YAML generation alone missed portability issue below |
| `npm --prefix watch-zepp test`, `npm --prefix contrib/node-red test` | 0 each | 35 and 22 passed respectively, 0 failed/skipped |
| `npm --prefix frontend run test:e2e -- --shard=N/4 --workers=1` | Shard 1: 1; later shards pending at checkpoint | 62 passed, 1 failed, 0 skipped out of 63 scheduled on shard 1. German 320px starter cards blocked by the translated Tour. Browser projects use Chromium, Pixel Chromium, iPhone WebKit and two synthetic-cloud projects; see [device matrix](DEVICE_COMPATIBILITY.md) for configured exclusions. |

Supplemental Node-RED E2E, platform builds, fixture-vs-hosted migration coverage and manual devices were not verified. See [feature matrix](FEATURE_TEST_MATRIX.md), [API inventory and coverage](API_COVERAGE.md), [frontend integration contract](FRONTEND_INTEGRATION_CONTRACT.md) and [security audit](SECURITY_AUDIT.md) for scope limits.

## Remediation and focused evidence

1. **Portable OpenAPI.** Strict YAML parsing rejected the OIDC link example with its unquoted query string. The existing JavaScript doc generator accepted it. A focused regression failed before the change (exit 1); quoting the example fixed parsing without changing the example value or OIDC handlers. The route/inventory suite passed 11/11 (exit 0); strict parse, source declarations and inventory agree on 175 operations / 162 paths. Antigravity reviewed this narrow patch and returned PASS, not the final application verdict.
2. **SetVideo tests.** The full suite observed a missing attachment and a subsequent ingest mock call with the previous pick's limits. The chooser helper was waiting eight event-loop ticks rather than for asynchronous import/ingest completion. A delayed-ingest fixture reproduced the missing-media failure on the old helper (exit 1; nine tests filtered out of that one-file diagnostic). The fix waits for each pick's completion toast before asserting the unchanged media/cap checks. There is no product code change. The targeted run with the corrected lock passed 34/34 across three files (exit 0).
3. **Development dependencies.** Fresh install-free audits found 0 affected entries in API/MCP and 8 in frontend (1 critical, 3 high, 4 moderate; all reported affected packages were development dependencies). Compatible lockfile updates remove the `cross-spawn` and `ws` findings and one `glob` advisory. New frontend audit: exit 1; 0 critical, 2 high, 4 moderate. Capacitor/tar and other advisories need disposition. No served-browser exploitability is inferred.
4. **Starter-card browser fixture.** The 320px German case clicked a card under a localized first-run modal; the generic helper recognizes the English Skip label. Start the starter-card tests explicitly after onboarding, matching the App Help fixture and preserving the separate first-run suite. Antigravity's static review and syntax check passed; the exact rerun is not yet complete.

## Hosted and deployment state (read-only)

| Target | Live observation | Not established |
|---|---|---|
| Production Vercel domain | HTTPS 200; domain lookup maps to deployed source `593a7a47fed9bf183bcb375d916fc7709cbd7e9d` | Not the candidate. |
| Latest Vercel production-target build | Ready at `890d63066c1eca560504e74ac09e7ab9dee88875`, no aliases in deployment read-back | Production-target build status is not applied traffic. |
| Vercel cloud preview | Deployment Git source `f9e6b60686c723d3c33fcc149757433daf3dc8bb`; not exact-candidate QA | Hosted flows not verified. |
| Authoritative Render API | Production proxy's `/api/health` HTTP 200 with Render request header; response still includes `users` | Source revision and safeguards not re-certified; MCP hosted authentication not run. Health is not release evidence. |
| Railway | Existing migration candidate remains isolated by project policy, not independently certified here | Exact revision, isolation, volume, restart and restore evidence. No hosted writes or deployment. |
| Supabase | IronVane active and healthy; four migrations listed; only the production default branch found | No authorized isolated tenant/branch for real authentication, redirect, email, sync or data tests. |

## Agent execution

Paseo daemon reachable; no registered hosts/agents and requested providers unavailable on that daemon. Antigravity CLI returned the scoped triage, source-based frontend QA gap audit, and three narrow patch reviews through its isolated account. OpenCode's approved headless readiness check timed out; Codex is ineligible with revoked OAuth. Neither received the candidate. Claude was reserved for independent final review; no trusted replacement was substituted. Hermes integrated and executed local verification without enabling automatic dispatch or altering team roles.

See [release blockers](RELEASE_BLOCKERS.md) for the exact outstanding gates. Report passing subsets as subsets, and do not promote or tag an accepted baseline while this verdict is in force.

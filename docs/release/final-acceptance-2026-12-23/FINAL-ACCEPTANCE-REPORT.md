# IronVane final acceptance report, 2026-12-23

**Update 2026-12-24: the owner approved the release in writing and `ef3174f92` was deployed to production in the documented order;
post-release checks pass. Record: [PRODUCTION-RELEASE-2026-12-24.md](PRODUCTION-RELEASE-2026-12-24.md). G16 to G20 and G22 remain open.**

**Verdict on 2026-12-23: NO-GO for production. State: TECHNICALLY PREPARED.** Every gate an agent can clear from this workstation
is cleared or has a fixed, regression-tested change on this branch. Seven gates stay blocked on owner-only work
(staging access and deploy, phones, both hosted restores, legal sign-off, written go). Nothing hosted was written to.

## 1. Candidate

| | |
|---|---|
| Base | `main` `eb87000f6cae68afa389373e635dd96443c3df77` (0 open PRs, 0 open issues at start) |
| Branch | `release/final-acceptance-2026-12-23` (draft PR; the merge commit becomes the candidate) |
| Full CI baseline | `fc173423244646da1535f246c65319b9a111cd45`, run 51255984521, all jobs incl. 4 e2e shards; base differs in 4 docs files (run 51306904310 on the base ran docs jobs only) |
| Staging rehearsal | run 51244959730 on `4bbd134b` (web rehearse + rollback) |

## 2. Defects found and fixed (all test-first, red then green)

| # | Severity | Defect | Fix | Test |
|---|---|---|---|---|
| D1 | HIGH (hosted) | Sign-in throttle buckets shared by every visitor behind the Worker | `cloudflare/ironvane-preview/src/router.js` `forwardVisitor` (secret-vouched `X-Forwarded-For`); docs and `wrangler.toml` comment | 3 Worker tests; activation is owner step A4 |
| D2 | MEDIUM | `POST /api/tokens`, `/api/oauth/approve`, `/api/calendar`, `/api/inbox/address` mint a credential after a mid-body sign-out of every session | one recheck line each (`api/server.js`, `api/inbox-routes.js`) | `api/test/server-token-session-recheck.test.js`, 6 tests |
| D3 | LOW (visual) | 1000 to 1239 px rail breaks tab labels mid-word (`Explor/e`, `Progr/ess`) | `frontend/src/adaptive.css` specificity | e2e "compact desktop rail keeps every tab label on whole words" |
| D4 | LOW (test env) | `check-privacy-headers.test.mjs` fails on Windows paths | regex order | 8/8 on Windows |
| D5 | LOW (acceptance harness, flaky) | `scripts/acceptance/staging-check.mjs` sign-in helper hangs until the test timeout: `isEnabled()` waits with no timeout after `isVisible()` passed, and the landing click reaches the sign-in panel under the First Rep 3D stage, a path no person takes (first CI run on the PR, then 2 of 15 local WebKit repeats) | bounded `isEnabled`, landing through "Skip to sign in" (`landing`), bounded clicks | 2 of 15 red before; after: 0 of 18 on this hang, 1 of 18 on a separate connection reset of one poll, since made a retry |

Found and documented, not changed (see [SECURITY-PRIVACY-REPORT.md](SECURITY-PRIVACY-REPORT.md)): production bundle
placeholder (cleared by the release build), missing `no-transform`/HSTS on production (cleared by the candidate
Worker), Cloudflare RUM auto-install and zone TLS settings (owner A5), 17 non-minting routes without a post-body
recheck (S10), proxy secret also reaching MCP (S11).

## 3. Test results

Complete list with commands, exit codes and logs: [VERIFICATION-EVIDENCE.json](VERIFICATION-EVIDENCE.json).

| Suite | Result |
|---|---|
| API (branch) | 1,349 tests: 1,348 passed, 0 failed, 1 skipped (Windows: bash+gpg drill). One earlier run had a load-induced flake in `server-wrapped-push` (passes alone 2/2) |
| MCP | 277 passed (17 files) |
| Worker | 43 passed (base 47 before the two suites were counted apart) |
| Frontend unit | 12,217 passed; 8 environment failures on the CRLF checkout, 6 cleared by LF, 1 fixed here, 2 symlink tests NOT APPLICABLE on Windows (pass in Linux CI) |
| Playwright e2e (chromium, iPhone WebKit, Pixel, cloud ×2) | 807 tests: 795 passed, 6 skipped (WebKit camera, by design), **6 failed**: all `forge.e2e.mjs` on iPhone WebKit, deterministic on this Windows WebKit build (7/20 in an isolated rerun), untouched by this diff, green in the Linux CI WebKit shards on the baseline. Classified environment; CI on the PR decides |
| Supabase offline | 72 passed |
| Two-account isolation (local) | 12 passed |
| Scripts / routines / catalogue / acceptance scripts | 16 / 41 / 33 / 20 passed; validators rc 0 |
| Bundle | Safari 15.5 syntax guard ok; first load script 105.7 kB, styles 49.0 kB gzip |
| npm audit (prod deps ×4) | 0 vulnerabilities |
| UI audit (80 shots + reduced motion, 2 builds) | 0 overflow, 0 axe violations, 0 console errors, 0 external requests |
| Staging public check at base SHA | 9/11 (expected: staging serves an older build) |
| Staging accounts, live Supabase, phones, hosted restores | NOT RUN / BLOCKED (owner) |

## 4. Gates

[RELEASE-GATE-MATRIX.md](RELEASE-GATE-MATRIX.md): G01 to G15 PASS or PASS-local (G15 performance NOT RUN beyond
the bundle budget; G24 monitoring NOT RUN by design, no telemetry); G16, G17, G18, G19, G20, G22, G26 BLOCKED;
G21 PASS on staging, production rollback NOT RUN; G23 PASS with draft content marks; G25 PASS on the baseline,
PENDING CI on this branch.

## 5. Hosted, device, recovery and legal evidence

- [STAGING-VERIFICATION.md](STAGING-VERIFICATION.md): staging and production identity, versions, headers.
- [DEVICE-ACCEPTANCE.md](DEVICE-ACCEPTANCE.md): no physical device here; emulated coverage listed; owner checklist.
- [BACKUP-RESTORE-VERIFICATION.md](BACKUP-RESTORE-VERIFICATION.md) and [ROLLBACK-RUNBOOK.md](ROLLBACK-RUNBOOK.md):
  synthetic restores and the staging rehearsal passed; current hosted backups unrestored; the way back re-read today.
- Legal and media rights: 13 `[LAWYER:` and 3 `[CONFIRM:` marks open; pages hidden until `VITE_LEGAL_EFFECTIVE`;
  exercise guides marked drafts; licence checks green on the baseline. No legal conclusion is asserted.

## 6. What stays blocked, and who clears it

[OWNER-ACTION-PACKET.md](OWNER-ACTION-PACKET.md), A1 to A8. Production authorization: **none exists**; no
production deploy, migration, data change or setting change was made or is requested here.

## 7. Limits of this pass

Windows workstation: no Firefox, no symlink privilege, no real phone, no staging or Railway credentials, no
production write access (and none wanted). The Supabase connector sees only the production project. Lighthouse
was not rerun (last recorded 2026-12-20). Stale evidence rule: any further commit on the branch invalidates the
branch-level test rows above; the base-SHA rows stand.

First CI run on the PR (run 51331440933): every job green except e2e shard 4, where one cloud-iphone-webkit test
(`e2e/cloud/staging-check.e2e.mjs`, the two-account staging steps) hit its 180 s timeout in its sign-in step. The
rerun on the same code (run on ca063cd) was green in every job, and local repeats reproduced the hang in 2 of 15
runs with two signatures, both in the acceptance script's sign-in helper (defect D5, fixed in this branch). The
CI job log and the `e2e-report-4` artifact of the failed run need a GitHub sign-in this session does not have.

# Release gate matrix, 2026-12-23

Candidate: `main` `eb87000f6cae68afa389373e635dd96443c3df77` plus this branch (`release/final-acceptance-2026-12-23`,
two security fixes, one Windows-only test fix, this package). Statuses: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE.
A gate is PASS only on evidence named in [VERIFICATION-EVIDENCE.json](VERIFICATION-EVIDENCE.json).

| Gate | Status | Evidence | What is missing |
|---|---|---|---|
| G01 Requirements and existing feature scope | PASS | Route inventory of 33 hash routes; `nutrition` and `forge` modules off by default; no placeholder copy found; owner decisions (free US launch, Pro later) unchanged | `IRONVANE-FUNCTIONAL-MATRIX.md` snapshot predates Forge and the Coach removal; regenerate from the manifest before launch (not blocking) |
| G02 Frontend correctness | PASS (local) | frontend vitest 12,217 passed, 8 env failures resolved: 6 by LF normalisation, 1 Windows path fix in this branch, 2 symlink tests NOT APPLICABLE on Windows (pass in CI Linux run 51255984521); e2e 795 passed, 6 skipped by design, 6 Forge failures on Windows WebKit only (environment, untouched by the diff, green in Linux CI) | No full LF rerun of the 1,054-file unit suite on this workstation (only the 7 affected files); CI on the PR reruns it on Linux |
| G03 UX quality and responsive design | PASS (emulated) | 80 screenshots, 8 widths × 10 routes, 0 px horizontal overflow everywhere; reviewed by eye, no defect ([VISUAL-ACCEPTANCE.md](VISUAL-ACCEPTANCE.md)) | Real phones (G18) |
| G04 Accessibility and reduced motion | PASS (automated) | axe WCAG 2.2 AA tags: 0 violations on 10 routes; e2e a11y specs on three engines; reduced-motion shot and `active-session-accessibility` e2e | Manual screen-reader pass (VoiceOver/TalkBack rows 10 of the phone checklist) |
| G05 Workout domain correctness | PASS (local) | API 1,344 passed incl. units, volume, records, dates; routines 41, catalogue 33 passed; e2e `log-text-reconcile`, `workout-feedback`, `guided-workout` | none |
| G06 Backend and API contracts | PASS | `build-api-docs --check` and `build-capabilities --check` in sync; endpoint inventory line references rechecked after this branch's edits; openapi route tests | none |
| G07 MCP reliability | PASS (local) | mcp vitest 277 passed; `/mcp/health` on hosts answers (old versions) | Hosted MCP at 0.5.1 (G16) |
| G08 Account privacy and tenant isolation | PASS (local) | two-account-isolation 12/12; offline Supabase 72; RLS policies read on production | Hosted two-account journey (G17) |
| G09 Account export and deletion | PASS (local) | `export-account` v4 and `delete-account` v5 deployed, bearer-verified; API delete and export tests | Hosted deletion on staging (G17) |
| G10 Supabase authentication and RLS | PASS (read-only) | Advisor: 0 errors/warnings, 1 info; 4 migrations applied; policies own-row | Staging project not visible to the connector |
| G11 Offline reliability and synchronization | PASS (emulated) | e2e `offline-reopen`, `boot-no-server`, cloud sync specs; staging public check "opens again with the network off" passed | Phone rows 3 and 4 |
| G12 Camera, movement tracking and media | PASS (emulated) | e2e `repbuddy`, `kinelab`, `pictures`, `mannequin-demo` with fake camera; WebKit skips camera by design | Phone rows 7, 8, 9 |
| G13 Dependency and security review | PASS for production, with follow-ups | Production dependencies: 0 vulnerabilities ×4 on 2026-12-24. New test-only advisory in the frontend (`linkedom`, 3 high): [LIVE-EVIDENCE-2026-12-24.md](LIVE-EVIDENCE-2026-12-24.md). [SECURITY-PRIVACY-REPORT.md](SECURITY-PRIVACY-REPORT.md): S1, S2 fixed in code, S4 and S5 cleared by the release | S1 is not active until A4; S6 needs A5 (read 2026-12-24: TLS 1.0 allowed, `http://` not redirected); update `linkedom` when a fixed version exists |
| G14 Build integrity and artifact provenance | PASS (local and production, 2026-12-24) | `vite build` ok, bundle syntax guard for Safari 15.5 ok, bundle budget ok; deploy workflow builds production from the SHA with real `VITE_SUPABASE_*` and the placeholder guard | [PRODUCTION-RELEASE-2026-12-24.md](PRODUCTION-RELEASE-2026-12-24.md): CI digest `5b27d6f3…` = local, live bundle = local |
| G15 Performance and resource usage | FAIL (lab, live `ef3174f92`, 2026-12-24) | Bundle budget passes. Lighthouse mobile, 3 runs: score 68 to 69 against 90; LCP 1.75 s; CLS 0; blocking time about 2.9 s from the 3D opening. Reduced motion: LCP 5.7 s against 2.5 s. [LIVE-EVIDENCE-2026-12-24.md](LIVE-EVIDENCE-2026-12-24.md) | A fix, or the owner's written acceptance of these figures; a run on a real phone |
| G16 Exact-candidate isolated staging | BLOCKED | [STAGING-VERIFICATION.md](STAGING-VERIFICATION.md): staging runs an older build; Railway project not readable; 9/11 public checks | Owner A3 |
| G17 Hosted synthetic account journeys | BLOCKED | needs two staging users and the candidate on staging | Owner A3 |
| G18 Physical-device acceptance | BLOCKED | [DEVICE-ACCEPTANCE.md](DEVICE-ACCEPTANCE.md) | Owner A6 |
| G19 Current hosted account-backup restore | BLOCKED | [BACKUP-RESTORE-VERIFICATION.md](BACKUP-RESTORE-VERIFICATION.md); synthetic and real-row rehearsals passed | Owner A7 (paid copy) |
| G20 Current hosted training-backup restore | BLOCKED | same; `server-ops-drill` 3 passed | Owner A7 |
| G21 Tested rollback and recovery | PASS (staging) / NOT RUN (production; way back recorded 2026-12-24) | [ROLLBACK-RUNBOOK.md](ROLLBACK-RUNBOOK.md): web rehearse+rollback run 51244959730; Render rollback not rehearsed | Production rollback path |
| G22 Legal and operator approval | BLOCKED | 13 `[LAWYER:` + 3 `[CONFIRM:` marks; pages hidden in production | Owner A2 |
| G23 Third-party and media rights | PASS (documented), with draft marks | licence checks in CI (`tests-ok` on fc17342); exercise guides marked drafts; media hashes check ok | Content review listed as post-launch in OWNER_DECISIONS |
| G24 Operational monitoring and support | NOT RUN | `/api/health`, `/mcp/health` answer; no uptime monitor or error tracker configured for the hosted edition by design (no telemetry). No error or warning in the API and MCP logs from the release to 2026-12-24 22:50 UTC | Owner decides whether an external uptime check is wanted |
| G25 Required CI and independent review | PASS (ca063cd and b5bb382, every job) | Full CI on fc17342 (run 51255984521) all jobs; eb87000 differs only in docs; this branch's PR will run CI. Independent review of this branch's diff by a separate reviewer agent: one finding (a fourth credential-minting route, `POST /api/inbox/address`, with the same missing recheck), confirmed against source, fixed test-first; no other defects | CI green on this branch; owner review of the PR  First CI run on the PR (baf4aba): every job green except e2e shard 4, one cloud-iphone-webkit test timed out in its sign-in step; the rerun on ca063cd was green in every job; the hang reproduced locally in 2 of 15 repeats and is fixed in the acceptance script (D5); the commit carrying that fix ran CI on PR #357 with every suite skipped by the path filter (no entry for scripts/acceptance/**, added since); the run after that is the one that tests it. |
| G26 Written production-release authorization | PASS (2026-12-24) | owner's written approval in chat for `ef3174f92`; release done, see [PRODUCTION-RELEASE-2026-12-24.md](PRODUCTION-RELEASE-2026-12-24.md) | |

## Final state

**2026-12-23: NO-GO for production. TECHNICALLY PREPARED.** Every gate an agent can clear from this workstation was PASS or had a
fixed, tested change on this branch. The blocked gates (G16 to G20, G22, G26) were owner-only.

**2026-12-24: PRODUCTION RELEASE DEPLOYED on the owner's written approval; post-release checks PASS.** `ef3174f92` is live on
web, API, MCP, functions and database ([PRODUCTION-RELEASE-2026-12-24.md](PRODUCTION-RELEASE-2026-12-24.md)). G16 to G20 and G22
stay open: no staging proof, no phone run, no hosted restore, no legal sign-off. Read-only checks of the live release the same evening: [LIVE-EVIDENCE-2026-12-24.md](LIVE-EVIDENCE-2026-12-24.md); G15 was measured and misses its targets. Exact steps in [OWNER-ACTION-PACKET.md](OWNER-ACTION-PACKET.md).

# Release blockers for backend and functional web acceptance

**APP NOT READY FOR PRODUCTION.** This record separates local candidate checks, prior GitHub runs, and hosted acceptance. The two publication candidates are being verified for draft review. A production deployment, accepted baseline tag, or traffic promotion requires its own decision.

## Baseline evidence

- Current merged baseline: `40fe0df64d3437b83c696439a1b874d6dbca6258`.
- [Windows web acceptance run 47555170577](https://github.com/sorensadrgit-art/openGym/actions/runs/47555170577) checked out that exact baseline and passed 26 Cloud account/guest-workout tests. This is baseline evidence, not Windows evidence for the later candidates.
- [Linux Tests run 47392499545](https://github.com/sorensadrgit-art/openGym/actions/runs/47392499545) passed the substantive API, MCP, frontend and four browser shards on `c43489acdbee9cf9c694a88ebbdc397037ea1732`. The successful main workflow after the docs/workflow-only change skipped those substantive suites.

## Candidate gates

| Gate | State | Evidence or next action |
|---|---|---|
| Complete local web regression | PENDING | The integration attempt at `9463facb27f17980c1dc920f1863e28f31934d93` passed 1,438 API, 162 MCP and 11,371 frontend assertions but exited 1 on a Vitest console-RPC teardown error in the search-count fixture. Build and browser stages were not reached. Settle the fixture's lazy imports and rerun the gate. |
| Candidate GitHub Linux and Windows CI | PENDING PUBLICATION | Retain results for each exact published candidate. Prior main or PR passes do not certify these source changes. |
| Independent final review | PENDING | Review the final diff and its executed evidence. Prior worker approvals and earlier PR reviews are scoped to their respective revisions. |
| Isolated hosted auth, sync, storage, MCP and Coach | BLOCKED / NOT RUN | Provision an approved exact-SHA preview, isolated API/MCP services, fresh persistent storage and a separate disposable identity environment. Verify two synthetic accounts, real email/OIDC, sync, scoped MCP, restart/restore and one real provider answer. Do not copy production data or reuse historical credentials. |
| Production health, OIDC and MCP routing | HISTORICAL DRIFT / RECHECK REQUIRED | Earlier read-only observations found an extra health field, a mismatched OIDC web origin and unavailable MCP discovery routes. Verify current approved deployment configuration separately; local regression does not establish hosted behavior. |
| Credential revocation | OWNER FOLLOW-UP | Confirm the outstanding revocation recorded in the private operations runbook without testing or reusing the credential. |
| Development dependency advisories | RE-AUDIT REQUIRED | The candidate lockfile improved the recorded development-only findings. Record a fresh network-enabled advisory result and keep residual tooling risks explicit; do not force incompatible native toolchain overrides. |
| Physical-device and owner evidence | OPEN | Phone/desktop sync, physical Safari, assistive technology, rotation, native-language review and the owner's final journey remain separate from browser emulation. |

The local script excludes native-only suites and CI-only layout/container-image jobs. Source-string checks are report-only. Native distribution, billing, content/media sign-off, deployment and production promotion remain separate.

Non-blocking follow-ups retained from worker reviews: test-only reloads around the modal history race, and no Settings Advent feedback when an optional seasonal module cannot load.

**Final verdict:** PENDING LOCAL REGRESSION; HOSTED ACCEPTANCE BLOCKED.

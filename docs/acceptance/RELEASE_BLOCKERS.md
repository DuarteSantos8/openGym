# Release blockers — web acceptance

**APP NOT READY FOR PRODUCTION.** Updated 2026-12-05 after PR #183 merged. This is a current gate index; the December 4 [acceptance report](APP_ACCEPTANCE_FINAL.md) remains a historical checkpoint. Do not promote a deployment, merge as the owner, cut over traffic, or tag an accepted baseline from this record.

The merged baseline `c43489acdbee9cf9c694a88ebbdc397037ea1732` passed the [Linux Tests workflow, run 542](https://github.com/sorensadrgit-art/openGym/actions/runs/47392499545), including all four browser shards, frontend, API, MCP, images, Android and `tests-ok`. The Vercel build is ready but not promoted. The active production deployment resolves to `593a7a47fed9bf183bcb375d916fc7709cbd7e9d` (119 commits behind the merged baseline). Do not confuse a green build with deployed or hosted acceptance.


| Gate | State | Evidence needed to close |
|---|---|---|
| First-workout acceptance | NOT RUN as one signed-in fresh-user flow (with and without AI) | Complete and assert saved sets/reps, History, Progress, reload, new context re-login and persistence on desktop, mobile Chromium and iPhone WebKit. |
| Isolated hosted auth, sync, persistent application storage, MCP and MiniMax | BLOCKED (only default Supabase branch and one Railway environment observed) | An owner-approved preview/API/MCP/volume on the exact SHA with a separate Supabase tenant/branch and synthetic identities; no production data copies or reused historical credentials. Verify restore/redeploy and one real provider answer. |
| Final regression | PASS on the merged Linux baseline; Windows evidence OPEN | Run the Windows web acceptance workflow and retain its checkout SHA, account-browser report and failures/skips. Run the complete Linux checks on any subsequent source changes; a previous revision's pass does not certify a new revision. |
| GitHub branch and CI | PASS for #183 publication and merged Linux CI | Continue using authorized repository-scoped access and draft PRs. The prior CLI credential failure is historical and does not authorize reuse of quarantined credentials. |
| Independent final Claude Code review | OPEN | Codex and Devin reported no findings on PR #183; these reviews are not the separately required Claude Code final review or a security review. Obtain a fresh authorized review of the final candidate and evidence. |
| Hosted deployment, safeguards and recovery | BLOCKED/NOT RUN | Production health discloses an extra field; verify Render/Railway metadata, volumes, backups/restore, Blueprint Auto Sync, and all no-auto-promotion controls through approved read-only paths. A protected preview login is not permission for production writes. |
| Complete feature, API and frontend contracts | NOT RUN at scenario level | Map every implemented case to an executed assertion, reconcile OpenAPI drift and exercise configured paths, not just route counts and aggregate unit tests. |
| Frontend development dependency audit | FAIL (fresh lockfile audit: 0 critical, 2 high, 4 moderate) | Capacitor CLI/tar and remaining tooling findings require a compatible upgrade or documented, reviewed risk disposition. Do not downgrade Capacitor across major versions or force transitive overrides without native toolchain validation. These are development dependencies, not confirmed exposure in the production browser bundle. |

Owner-only: authorize or supply the isolated hosted QA path and approved reviewer, confirm the outstanding credential revocations through the private runbook. Native Android, physical-device, billing and production promotion are separate decisions.

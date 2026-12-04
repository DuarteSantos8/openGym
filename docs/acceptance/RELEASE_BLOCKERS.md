# Release blockers — web acceptance

**APP NOT READY.** The recovered candidate is not the same as deployed production or as the configured preview. Do not promote a deployment, merge as the owner, cut over traffic, or tag an accepted baseline from this record.

| Gate | State | Evidence needed to close |
|---|---|---|
| First-workout acceptance | NOT RUN as one signed-in fresh-user flow (with and without AI) | Complete and assert saved sets/reps, History, Progress, reload, new context re-login and persistence on desktop, mobile Chromium and iPhone WebKit. |
| Isolated hosted auth, sync, persistent application storage, MCP and MiniMax | BLOCKED | An owner-approved preview/API/MCP/volume on the exact SHA with a separate Supabase tenant/branch and synthetic identities; no production data copies or reused historical credentials. Verify restore/redeploy and one real provider answer. |
| Final regression | NOT RUN on the remediation head as a complete suite | Same-SHA Linux suite, all browser projects, applicable release checks, separately required Windows reproduction and exact named skip records. |
| GitHub branch and CI | BLOCKED | Active GitHub CLI credential returns HTTP 401. Use approved repository-scoped write access or an owner-side push of the verified bundle, then a draft PR and passing tests on its exact head. Never use the quarantined credential or write to `main`. |
| Independent final Claude Code review | BLOCKED | Isolated fresh Claude Code probe timed out; a prior scoped approval and the Antigravity patch review do not count. Obtain a fresh authorized read-only review of the final candidate and evidence. |
| Hosted deployment, safeguards and recovery | BLOCKED/NOT RUN | Production health discloses an extra field; verify Render/Railway metadata, volumes, backups/restore, Blueprint Auto Sync, and all no-auto-promotion controls through approved read-only paths. A protected preview login is not permission for production writes. |
| Complete feature, API and frontend contracts | NOT RUN at scenario level | Map every implemented case to an executed assertion, reconcile OpenAPI drift and exercise configured paths, not just route counts and aggregate unit tests. |
| Frontend development dependency audit | FAIL | Remaining high findings in the Capacitor CLI/tar dependency chain require compatible remediation or verified scope disposition. These are development dependencies, not confirmed exposure in the production browser bundle. |

Owner-only: authorize or supply the isolated hosted QA path and approved reviewer, replace the invalid GitHub credential or publish from an authorized checkout, and confirm the outstanding credential revocations through the private runbook. Native Android, physical-device, billing and production promotion are separate decisions.

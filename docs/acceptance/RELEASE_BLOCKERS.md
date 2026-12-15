# Release blockers for backend and functional web acceptance

## Release-readiness checkpoint, 2026-12-15

The [current readiness receipt](RELEASE-READINESS-2026-12-15.md) supersedes the dated checkpoints
below for source fixes, hosted inventory and access state. [PR #286](https://github.com/sorensadrgit-art/openGym/pull/286)
contains the candidate; use its current head and linked runs for required CI evidence.

Review fixes cover legacy nutrition Undo across pending same-owner saves, opaque timestamp
sorting, cold recap/year-card share actions, and incomplete dependency-audit failures. CI now
enforces the established bundle limits and strict translated-source coverage.

Final source verification passed 11,727 frontend tests, 1,659 API tests (plus three root-only
skips covered on an unprivileged runner), 210 MCP tests, 60 selected three-engine browser cases
and a six-migration PostgreSQL rehearsal with 59 additional assertions. These results do not
establish the missing required GitHub check.

GitHub again rejected both workflow dispatches on `eac7fc00` with HTTP 422: `Actions has been
disabled for this repository.` Repository Actions permissions report enabled and both workflows
report active, but no run exists. GitHub documents a separate provider-controlled disabled state
that settings changes cannot clear; the owner must request GitHub Support review. The
[readiness receipt](RELEASE-READINESS-2026-12-15.md#github-actions-execution-blocker) includes the
official reference and prepared request. Branch protection remains intact.

Staging health/config/discovery routes pass but the Worker serves an older build. The Railway
connection and existing CLI cannot read staging project `54b731ec-d1fc-45e4-bf53-27d17b5d8def`;
the Supabase connection cannot read staging project `bdcxmnjcohvufgzweuzt`. Reconnect both to
Soren-Staging before verifying active revisions, identity/storage isolation and hosted fixtures.
The connected Browser was unavailable from this session's context, so it could not supply that
read-back. An access failure is not evidence that hosted acceptance passed.

Production still needs rehearsed migration/function ordering and recovery evidence before
promotion. `billing_review` updates some existing entitlements, so a frontend-only promotion
would not close the release gate. Physical-device/assistive-technology and human content/language
review remain separately recorded requirements. No merge, deployment or production mutation is
included in this readiness work.

## Audit remediation checkpoint, 2026-12-14

The [audit remediation record](../next/IRONVANE-AUDIT-REMEDIATION.md) is the current code and
validation receipt. The 2026-12-12 observation below that staging health routes were
unconfigured is historical: read-only checks on 2026-12-14 returned HTTP 200 from staging
`/api/health` (`ok: true`, `writable: true`) and `/mcp/health` (`ok: true`, version `0.4.0`).
The OAuth and protected-resource discovery documents returned 200 and consistently named
the staging origin.

Health and discovery do not prove that the candidate revision is deployed or that storage and
identity are isolated. The provider read of the dedicated staging Railway project was blocked
by missing viewer access. Active API/MCP SHAs, volume provenance and staging identity must be
verified before signing in or writing hosted fixtures. Follow
[HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md); in particular, use the
explicit preview environment, whose configured origins belong to the dedicated staging project.

The remediation deploys nothing. Candidate GitHub checks, hosted lifecycle/sync/MCP/real-provider
acceptance, physical devices, assistive technology, native-language review and owner release
approval remain required. The production Supabase integration can act on a merge to `main`,
so publication as a draft PR is not permission to merge or promote.

For [draft PR #286](https://github.com/sorensadrgit-art/openGym/pull/286), GitHub rejected both
Tests and Windows web acceptance dispatches with HTTP 422: `Actions has been disabled for this
repository.` Repository Actions execution must be restored under the owner's approved settings
before exact-candidate CI can run. The active workflow definitions alone do not prove that the
repository is allowed to execute them; no Actions run was created by either dispatch.

## Takeover release gate, 2026-12-12

Production promotion remains gated. Read-only public checks returned 200 from the production homepage, API health and MCP health. The public Worker hostname returned the same status. The separate staging Worker served its app shell, with `preview-api-not-configured` and `preview-mcp-not-configured` on its two health endpoints. An exact-revision hosted candidate could not be exercised.

Read-only provider inventory confirmed both live Render services have automatic deploys off. Render last showed API `a71f7318f130ce6b19cd35d8aefd4660d2e87545` and MCP `9224fd0db20113cb115270cd41924f36e56a075f` live. The discovered Supabase project reported all four repository migration names and only `delete-account` and `export-account` deployed. Keep billing inactive until its separate staging and owner gates clear. The Railway project has candidate services. It was left untouched.

1. Verify required checks and review at the selected merge result. Only the owner merges.
2. Authorize and configure the existing staging Worker with isolated API/MCP origins, a dedicated persistent disk and staging identity. Verify route isolation, two disposable users, mocked and real provider boundaries, recovery from backup and account lifecycle using the [hosted acceptance plan](../next/HOSTED-ACCEPTANCE-PLAN.md).
3. At this checkpoint Cloudflare served production Worker version `20f08d6f-f212-46ee-b638-2b7a74086931` and staging version `590b9a56-1c6a-484d-80a6-81827d61d22c`, each at 100%. Re-read the active versions and origin deployments immediately before approved promotion. Use the [rollback runbook](../deployment/ROLLBACK.md) to restore the captured Worker version and the previous live Render revisions above if the rollout fails. Recheck the health and auth/sync fixtures before resuming traffic. The lineage rollout changes the application profile format additively. Preserve a tested copy of the pre-rollout data.
4. Obtain physical-device, accessibility and native-language review, and complete owner sign-off on deployment. Retain the separate B09 print and B14 decisions.

**APP NOT READY FOR PRODUCTION.** Both publication candidates passed local web acceptance and are ready for draft review. The [final record](FINAL-PUBLICATION-2026-12-05.md) is the source of truth for exact revisions, complete counts and boundaries.

| Gate | State | Evidence or next action |
|---|---|---|
| Complete local web regression | PASS on both recorded source trees | Full API/MCP/frontend/build/guard/audit/browser gate exited 0 on each. Configured skips and failed prior attempts are explicit in the receipt. |
| Candidate GitHub Linux and Windows CI | TRACK ON EACH DRAFT | Preserve each result and its actual checkout SHA: Linux PR merge result, Windows PR head. Main's 26-case Windows pass is baseline evidence only. |
| Independent source review | APPROVED FOR DRAFT PUBLICATION | Independent agent review covered functional/standards checks and the shared-cleanup increment; named final production review and owner approval remain separate. |
| Isolated hosted auth, sync, storage, MCP and Coach | BLOCKED / NOT RUN | Approved exact-SHA preview, isolated API/MCP, fresh persistent storage and disposable identity resources; verify two accounts, real email/OIDC, sync, scopes, provider answer and restart/restore. |
| Production health, OIDC and MCP routing | HISTORICAL DRIFT / RECHECK REQUIRED | Earlier public observations found an extra health field, mismatched OIDC origin and missing discovery routes. Verify current approved configuration separately. |
| Credential revocation | OWNER FOLLOW-UP | Confirm the recorded private-runbook revocation without testing or reusing the credential. |
| Development dependency findings | RESIDUALS RECORDED | Fresh counts are in the final audit table. Passing shipped-dependency policy does not close tooling findings. |
| Physical-device and owner evidence | OPEN | Phone/desktop sync, physical Safari, assistive technology, rotation, native-language/content review and the owner's journey remain required. |

The local script excludes native-only suites and CI-only layout/container-image jobs. Source strings are report-only. Native distribution, billing, content/media sign-off and production promotion remain separate.

**Final verdict: READY FOR DRAFT REVIEW; HOSTED AND PRODUCTION ACCEPTANCE NOT GRANTED.**

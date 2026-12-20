# Release blockers for backend and functional web acceptance

## Current checkpoint, 2026-12-16 (UTC)

The [readiness record](RELEASE-READINESS-2026-12-15.md) holds the status lines, the evidence, the
promotion order, the rollback steps and the owner actions. This table lists what blocks promotion.
The release is not ready for promotion, and nothing is deployed.

| Blocker | State | What clears it |
|---|---|---|
| Follow-up to PR #291 | CHECK EXACT HEAD | Both workflows passed on `bae13fe3b`. Review `fix/gear-distance-recovery-guard` and its own required check. Two local API tests need Unix sockets. The [follow-up evidence](RELEASE-READINESS-2026-12-15.md#follow-up-verification) covers application and recovery tests. |
| Hosted acceptance on isolated staging | BLOCKED | The owner gives the connected Railway account at least the viewer role on staging project `54b731ec-d1fc-45e4-bf53-27d17b5d8def` (Railway answers `required role (viewer)`) and the connected Supabase account access to staging project `bdcxmnjcohvufgzweuzt`. The staging site answers but serves an older build |
| Human acceptance | BLOCKED | The owner's phone and desktop check of water units, a large picture shared on a Safari 15.5 device, and the real files, phones and guide review in [CAPABILITIES.md](../CAPABILITIES.md) sections 4c and 4e |
| Production schema and functions | OPEN, nothing deployed | Supabase production still has the four original migrations, so both billing migrations are pending. They need a proven backup restore, the [recovery kit](../deployment/billing-review-recovery/README.md) (files 0, 1 and 1b before, file 2 right after) and the promotion order |
| Supabase GitHub integration | OPEN RISK | A merge that changes `supabase/` can start a production sync that applies both pending migrations. Look at what a PR does to `supabase/` before merging it. PR #290 merged as a merge commit (`9c8c98c9a`) with no net change there, and PR #291 (`bae13fe3b`) changed nothing there. The Supabase check was skipped on both merges |
| Auto-merge | RULE | PR #286 merged by itself at 21:45:55Z on 2026-12-15 because auto-merge was already on. Check it before any push, including the follow-up |
| Deploy order | RULE | The API first, or together with the web app. With an older API a deleted favourite or recipe comes back |
| Data in a public repository | OWNER DECISION | [INFRASTRUCTURE-INVENTORY.md](../next/INFRASTRUCTURE-INVENTORY.md), line 18, holds an email address and a Cloudflare account id. The owner decides what to do. This record does not repeat them, and the inventory file is unchanged |
| PR #285 (age policy) and PR #287 (Remove the AI Coach) | OWNER DECISION | Both conflict with current `main`. #287 contradicts the instruction to keep the Coach |

Cleared: PR #290 merged at 00:03:25Z (`9c8c98c9a`) and PR #291 at 00:47:03Z (`bae13fe3b`) on 2026-12-16,
both as merge commits. The `Tests` workflow passed on `a283c4361`, `9c8c98c9a` and `000dc99aa`, as well as on `bae13fe3b`, and
Windows web acceptance passed on `a283c4361`, `9c8c98c9a` and `bae13fe3b`. The weekly audit passed on
`2e4153192` (all five jobs). GitHub Actions works again. Notes below that say Actions is disabled
are stale. The rules are written out in
[HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md#merge-and-push-rules).

## Earlier checkpoint, 2026-12-15 (superseded)

Kept for the record. The checkpoint above replaces it.

Review fixes covered legacy nutrition Undo across pending same-owner saves, opaque timestamp
sorting, cold recap/year-card share actions, and incomplete dependency-audit failures. CI now
enforces the established bundle limits and strict translated-source coverage.

Source verification at `eac7fc00e` passed 11,727 frontend tests, 1,659 API tests (plus three
root-only skips covered on an unprivileged runner), 210 MCP tests, 60 selected three-engine browser
cases and a six-migration PostgreSQL rehearsal with 59 additional assertions. The
[readiness record](RELEASE-READINESS-2026-12-15.md#validation-at-eac7fc00e-before-pr-286-merged)
keeps those numbers.

At that time GitHub rejected both workflow dispatches with HTTP 422 (`Actions has been disabled for
this repository`), so no required check could run. That is resolved: see the
[GitHub Actions section](RELEASE-READINESS-2026-12-15.md#github-actions) of the readiness record.

Staging health, config and discovery routes passed, but the Worker served an older build. The
Railway connection and CLI could not read staging project `54b731ec-d1fc-45e4-bf53-27d17b5d8def`,
and the Supabase connection could not read staging project `bdcxmnjcohvufgzweuzt`. Access is still
missing, and it is the hosted acceptance blocker above. An access failure is not evidence that
hosted acceptance passed.

Production still needs rehearsed migration/function ordering and recovery evidence before
promotion. `billing_review` updates some existing entitlements, so a frontend-only promotion would
not close the release gate. Physical-device/assistive-technology and human content/language review
remain separately recorded requirements.

## Audit remediation checkpoint, 2026-12-14 (history)

The [audit remediation record](../next/IRONVANE-AUDIT-REMEDIATION.md) is the code and validation
receipt for that day. The 2026-12-12 observation below that staging health routes were
unconfigured is historical: read-only checks on 2026-12-14 returned HTTP 200 from staging
`/api/health` (`ok: true`, `writable: true`) and `/mcp/health` (`ok: true`, version `0.4.0`).
The OAuth and protected-resource discovery documents returned 200 and consistently named
the staging origin.

Health and discovery do not prove that the candidate revision is deployed or that storage and
identity are isolated. The provider read of the dedicated staging Railway project was blocked
by missing viewer access, and it still is. Active API/MCP SHAs, volume provenance and staging
identity must be verified before signing in or writing hosted fixtures. Follow
[HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md); in particular, use the
explicit preview environment, whose configured origins belong to the dedicated staging project.

That remediation deployed nothing. Candidate GitHub checks, hosted lifecycle/sync/MCP/real-provider
acceptance, physical devices, assistive technology, native-language review and owner release
approval remained required. The production Supabase integration can act on a merge to `main`,
so publication as a draft PR is not permission to merge or promote. PR #286 later merged by itself
on 2026-12-15 because auto-merge was on (see the current checkpoint).

For the draft PR #286, GitHub rejected both Tests and Windows web acceptance dispatches with
HTTP 422: `Actions has been disabled for this repository.` That is resolved: Actions works again.

## Takeover release gate, 2026-12-12

Historical. The current checkpoint above replaces the state this section describes. The gate table
stays for the gates that are still open.

Production promotion remains gated. Read-only public checks returned 200 from the production homepage, API health and MCP health. The public Worker hostname returned the same status. The separate staging Worker served its app shell, with `preview-api-not-configured` and `preview-mcp-not-configured` on its two health endpoints. An exact-revision hosted candidate could not be exercised.

Read-only provider inventory confirmed both live Render services have automatic deploys off. Render last showed API `a71f7318f130ce6b19cd35d8aefd4660d2e87545` and MCP `9224fd0db20113cb115270cd41924f36e56a075f` live. The discovered Supabase project reported all four repository migration names and only `delete-account` and `export-account` deployed. Keep billing inactive until its separate staging and owner gates clear. The Railway project has candidate services. It was left untouched.

1. Verify required checks and review at the selected merge result. Only the owner merges.
2. Authorize and configure the existing staging Worker with isolated API/MCP origins, a dedicated persistent disk and staging identity. Verify route isolation, two disposable users, mocked and real provider boundaries, recovery from backup and account lifecycle using the [hosted acceptance plan](../next/HOSTED-ACCEPTANCE-PLAN.md).
3. At this checkpoint Cloudflare served production Worker version `20f08d6f-f212-46ee-b638-2b7a74086931` and staging version `590b9a56-1c6a-484d-80a6-81827d61d22c`, each at 100%. Re-read the active versions and origin deployments immediately before approved promotion. Use the [rollback runbook](../deployment/ROLLBACK.md) to restore the captured Worker version and the previous live Render revisions above if the rollout fails. (ROLLBACK.md has no Cloudflare Worker steps. The Worker and recovery steps are in [HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md#rollback-and-recovery).) Recheck the health and auth/sync fixtures before resuming traffic. The lineage rollout changes the application profile format additively. Preserve a tested copy of the pre-rollout data.
4. Obtain physical-device, accessibility and native-language review, and complete owner sign-off on deployment. Retain the separate B09 print and B14 decisions.

**APP NOT READY FOR PRODUCTION.** Both publication candidates passed local web acceptance and are ready for draft review. The [final record](FINAL-PUBLICATION-2026-12-05.md) is the source of truth for exact revisions, complete counts and boundaries.

| Gate | State | Evidence or next action |
|---|---|---|
| Complete local web regression | PASS on both recorded source trees | Full API/MCP/frontend/build/guard/audit/browser gate exited 0 on each. Configured skips and failed prior attempts are explicit in the receipt. |
| Candidate GitHub Linux and Windows CI | TRACK ON EACH DRAFT | Preserve each result and its actual checkout SHA: Linux PR merge result, Windows PR head. Main's 26-case Windows pass is baseline evidence only. |
| Independent source review | APPROVED FOR DRAFT PUBLICATION | Independent agent review covered functional/standards checks and the shared-cleanup increment; named final production review and owner approval remain separate. |
| Isolated hosted auth, sync, storage and MCP | BLOCKED / NOT RUN | Approved exact-SHA preview, isolated API/MCP, fresh persistent storage and disposable identity resources; verify two accounts, real email/OIDC, sync, scopes and restart/restore. (The AI Coach, which this row used to include, was removed: ADR 0018.) |
| Production health, OIDC and MCP routing | HISTORICAL DRIFT / RECHECK REQUIRED | Earlier public observations found an extra health field, mismatched OIDC origin and missing discovery routes. Verify current approved configuration separately. |
| Credential revocation | OWNER FOLLOW-UP | Confirm the recorded private-runbook revocation without testing or reusing the credential. |
| Development dependency findings | RESIDUALS RECORDED | Fresh counts are in the final audit table. Passing shipped-dependency policy does not close tooling findings. |
| Physical-device and owner evidence | OPEN | Phone/desktop sync, physical Safari, assistive technology, rotation, native-language/content review and the owner's journey remain required. |

The local script excludes native-only suites and CI-only layout/container-image jobs. Source strings are report-only. Native distribution, billing, content/media sign-off and production promotion remain separate.

**Final verdict: READY FOR DRAFT REVIEW; HOSTED AND PRODUCTION ACCEPTANCE NOT GRANTED.**

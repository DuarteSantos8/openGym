# IronVane hosted release operations

The acceptance environment is the dedicated staging workspace and organization. The Railway project is named ironvane-staging. Railway assigned its default environment the name production. Verify the project ID is 54b731ec-d1fc-45e4-bf53-27d17b5d8def before any Railway operation. Its API is configured to mount a dedicated 500 MB volume at /data. A mounted volume or a green health response alone is not evidence of isolation. Supabase project bdcxmnjcohvufgzweuzt contains synthetic accounts and the staging OAuth client. The ironvane-staging Worker routes to these two Railway services.

## Merge and push rules

Added 2026-12-15, after [PR #286](https://github.com/sorensadrgit-art/openGym/pull/286) merged without a
separate approval. Only the owner merges ([AGENTS.md](../../AGENTS.md)).

### Check auto-merge before any push

PR #286 merged to `main` at 21:45:55Z on its own. Auto-merge had been enabled on it earlier, and a push
of `87621398f` turned the required `tests-ok` check green. Nobody approved that merge separately.
While auto-merge is on, a PR merges as soon as its requirements are met, and a push can be what meets
them.

Before pushing to a branch that has an open PR, check the PR and turn auto-merge off if it is on:

```text
gh pr view <number> --repo sorensadrgit-art/openGym --json autoMergeRequest
gh pr list --repo sorensadrgit-art/openGym --json number,title,autoMergeRequest
gh pr merge <number> --repo sorensadrgit-art/openGym --disable-auto
```

An empty `autoMergeRequest` means auto-merge is off. Do not enable it on a PR that is not meant to
merge on its own. Auto-merge was off on PR #290 and PR #291 when they merged.

### Look at what a PR does to `supabase/` before merging it

The Supabase GitHub integration is connected to production, and it skips a PR when `supabase/` has no
changes. Before any merge, list what the PR changes there:

```text
git diff --stat origin/main...<branch> -- supabase/
```

[PR #290](https://github.com/sorensadrgit-art/openGym/pull/290) had two commits that touched
`supabase/` (`d32a34c47` added a recovery kit under `supabase/recovery/billing-review/` and
`a8a236edc` moved it to `docs/deployment/billing-review-recovery/`) but no net change there. It merged
as a merge commit, `9c8c98c9a`, at 00:03:25Z on 2026-12-16. The Supabase check on that merge was
skipped, and a read-only check afterwards found nothing deployed. PR #286 and PR #289 also had no net
change under `supabase/`. [PR #291](https://github.com/sorensadrgit-art/openGym/pull/291) changed
nothing there. It merged as a merge commit, `bae13fe3b`, at 00:47:03Z on 2026-12-16, the Supabase check
on that merge was skipped, and a read-only check afterwards again found nothing deployed. The merge
method stays the merge-commit rule in [NEXT-STEPS.md](NEXT-STEPS.md#2-merging-only-the-owner-merges).

On 2026-12-23 the owner found **Deploy to production** off, so a merge no longer starts a production sync. If
it is ever turned on again, the next merge that changes `supabase/` can start one that applies the pending
billing migrations. When this was written there were two, `20261213094500_billing_operation_guard` then `20261213120000_billing_review`.
Both reached `main` with PR #278 on 2026-12-13, and production still shows only the four original
migrations. The reason is not recorded, so do not count on that as protection. Any other PR that
changes `supabase/` needs the owner's separate decision before it merges.

### Deploy the API first

The API goes first, or together with the web app, never after it. With an older API, a deleted
favourite or recipe comes back. Rolling the API back past this release brings deleted saved foods
back, and can drop saved foods if an old web client then saves. The
[data contracts](../product/DATA_CONTRACTS.md) record that an older client or server may collapse or
drop a list it does not know, and that the older-client tests simulate request shapes and do not
certify every old build.

### Billing review recovery kit

[The recovery kit](../deployment/billing-review-recovery/README.md) previews what `billing_review`
would change, saves the old values and puts them back. It was rehearsed on 2026-12-15 on disposable
local PostgreSQL 17.12 databases and repeated on 2026-12-16 with the post-#291 guards.
Use the [rehearsal](../deployment/billing-review-recovery/README.md#rehearse-locally) before
any rollout. Pause billing writes, run files 0, 1 and 1b before the migration and file 2 right after.
Files 1 and 1b reject an already migrated schema or a saved after-export. On any error or drift,
stop and preserve the original backups. File 3 restores only verified grants without later edits
or subscription changes. The kit cannot replace a checksummed database and volume backup.

## Stage a release

1. Push the selected source revision to `staging/ironvane-release` and record the full SHA. Before starting or signing in to staging, verify in Railway that both public origins in `wrangler.toml` belong to the dedicated staging project, that MCP points to its private staging API, and that the API uses the staging Supabase issuer/client and a dedicated `/data` volume. Require a provisioning or sanitized manifest receipt proving the volume was created empty or contains only known synthetic fixtures; never attach or restore the old production copy. If provenance cannot be verified, stop; do not inspect or import production user records to establish isolation. Confirm available Free-plan credits. Explicitly deploy the selected SHA to the staging API (Docker build context `/api`) and then the staging MCP (repository root, `RAILWAY_DOCKERFILE_PATH=mcp/Dockerfile`), using the provider's manual deployment controls. A branch push alone does not establish a deployment. Verify each active revision and health before proceeding.
2. For the web app, use the [Cloudflare deploy workflow](../deployment/CLOUDFLARE-RELEASES.md) with target `staging`: it does steps 2 and 3 up to the public checks. Then run `node scripts/acceptance/staging-check.mjs` as [RELEASE-CHECKS.md](../release/RELEASE-CHECKS.md) says. The manual way, if the workflow is unavailable: build Cloud edition with the staging Supabase URL, publishable key and entitlement public key. Set `APP_BUILD` to the selected full Git SHA; the existing build-version hook displays it in the app without a runtime request. Record the clean checkout SHA and artifact digest, then compare the served app version after deployment. Stage licensed catalog photos and demos as described in the [Worker README](../../cloudflare/ironvane-preview/README.md). Verify the staging artifact contains the staging project reference and not the production reference. From `cloudflare/ironvane-preview`, run `npx wrangler deploy -c wrangler.toml --env preview --dry-run`. Verify that the dry run targets `ironvane-staging`, uses only the verified staging origins and has no production custom-domain route.
3. Record the currently deployed version of `ironvane-staging` with `npx wrangler deployments list -c wrangler.toml --env preview`. Upload a new version with the staging assets using `npx wrangler versions upload -c wrangler.toml --env preview`, inspect its bindings, then select that version for the staging Worker using `npx wrangler versions deploy -c wrangler.toml --env preview`. Never run a bare deploy: the top-level configuration targets the same staging Worker with placeholder origins and can take the live staging routes offline. Never use `--env production` for staging. Compare HTTP 200 on /api/health and /mcp/health, OAuth discovery, and one full authenticated browser journey. Exercise a two-browser sync, account isolation and a scoped MCP call.
4. Download a synthetic workout JSON from Settings → Data & backup and import it in an empty staging account. Compare the saved workout sets and check that the source account's API revision stayed unchanged. Restart the staging API and verify that the stored workout and authorized MCP reads still work.

## Production deployment after separate approval

The order for the current candidate, with its backup and stop points, is the
[release order](../deployment/restore-tests/README.md#order-for-the-release). The steps below are the detail.

### Schema and function ordering

The read-only production inventory on 2026-12-15 showed the four original migrations through
`20261123031720_advisors`, plus `export-account` version 3 and `delete-account` version 4.
A read-only check after PR #286 and PR #289 merged the same day found the same state, and so did
checks after PR #290 and after PR #291 merged on 2026-12-16.
On 2026-12-23 it had the same four, with `export-account` version 4 and `delete-account` version 5.
The repository also contains `20261213094500_billing_operation_guard`, `20261213120000_billing_review`,
`20261216130000_stripe_snapshot` and `20261218151000_billing_reservation_confirmation`. Re-read the selected
target's history before deployment.

Apply the operation guard before the billing review migration, then deploy the revised functions
before the matching frontend, following [ADR 0011](adr/0011-payments-iap.md#migration-rollout-for-existing-billing-records).
The first migration adds the nullable `paid_through` column and the service-role-only operation
table. The second adds `cancel_at` and deletion intents, and also changes existing Stripe Pro
entitlements for a bounded set of legacy past-due records. It is a data-changing migration;
schema compatibility alone is not restoration evidence. Rehearse both against synthetic staging
fixtures, preserve backup/restore receipts, and complete the documented reconciliation before
enabling billing. A frontend-only promotion does not satisfy this dependency. The
[recovery kit](../deployment/billing-review-recovery/README.md) previews the data change, saves the
old values and restores them; run its files 0, 1 and 1b before the migration and file 2 right after.

1. Before merging or promoting, confirm the approved Git SHA and green CI. Verify both service declarations in render.yaml use autoDeployTrigger: off, both live services have Git auto-deploy off, and live Blueprint auto-sync is off. Verify whether Cloudflare and Supabase can deploy on the merge. The current Supabase production integration triggers on main, so a merge requires a separate owner decision (see [Merge and push rules](#merge-and-push-rules)). Record the current API and MCP deployment IDs, the Cloudflare version, Supabase OAuth settings and backup receipts. Stop if any provider target or trigger state differs from the approved release procedure.
2. Before any production migration or data-changing operation, obtain a current checksummed backup of each affected data store and verify restoration on a disposable isolated target (including data manifest comparison, authentication and representative workout reads where applicable). Record the backup identifier, restore result and rollback owner; a checksum alone is insufficient. If a restore cannot be demonstrated, stop. In the production Supabase project, review the migration diff and backward compatibility with the prior deployment before applying approved migrations or deploying changed Edge Functions. Keep the production OAuth issuer, callback, Site URL, DNS and signing keys in their established configuration.
3. In Render, manually deploy the approved commit to ironvane-api, preserving its existing volume. Wait for writable health and verify OAuth discovery. Then manually deploy the same commit to ironvane-mcp and check its health and an authorized tool call. The API must be live before the web app in step 5, or together with it, never after it.
4. Choose one route for the web app, and use it for both this step and step 5. Either way, use the approved commit, the owner-approved production origin and its publishable key, and leave the entitlement public key unset while payments are off.
   - **Deploy workflow (preferred):** the [Cloudflare deploy workflow](../deployment/CLOUDFLARE-RELEASES.md) builds the Cloud edition, stages the licensed assets, checks the bundle's project reference and prints a digest. Compare the digest and do not approve the run until step 5.
   - **By hand:** in a fresh checkout with no `frontend/dist`, run the production build in the [Worker README](../../cloudflare/ironvane-preview/README.md). It is fail-closed, but a failure does not always remove earlier output: only a rejected Cloud configuration with supported output settings clears the reserved `frontend/dist`. An invalid release flag, a refused output path or a cleanup error can leave files behind. Stop on any nonzero build exit. Only after a successful build may you stage licensed assets, verify the bundle's project reference, and run the production Wrangler dry run from the Worker directory with the explicit config file.
5. Deploy that build once, to ironvane-preview. With the workflow, approve the waiting run. By hand, run the command in the [Worker deployment instructions](../../cloudflare/ironvane-preview/README.md#deploy-production), which also list the expected production routes. Preserve the existing Cloudflare custom domain and DNS.
6. Verify the public frontend, both routed health checks, OAuth sign-in and a synthetic workout sync. Repeat the MCP smoke against the production origin with an approved test identity. Monitor errors and compare the active revision IDs to the release record.

## Production trigger inventory

Verify these controls from the provider dashboards immediately before authorizing a merge or deploy.

| Surface | Trigger and observed state |
|---|---|
| Render API and MCP | Both services track main. Their live Git auto-deploy triggers were off. A service deployment can still be initiated from the Render dashboard, API or deploy hook. Record the selected commit and both service deployment IDs. Keep deploy-hook URLs private. |
| Render Blueprint | The ironvane Blueprint tracks main and render.yaml. Live auto-sync was off and the Blueprint was paused. A manual sync can still apply the declared service settings. Ensure both definitions have autoDeployTrigger set to off before any sync. Keep Blueprint sync and service deployment separate release actions. |
| Supabase production | The GitHub integration tracks main at repository root with Deploy to production **off**, as the owner read it on 2026-12-23. It was recorded as on when the rest of this row was written, on 2026-12-15. Read it again before the release. It skips a PR when `supabase/` has no changes. A merge that changes `supabase/` can start production synchronization, which would apply all four pending migrations. On 2026-12-23 production still had its four original ones and both functions from November, and the Supabase check on the last four merges that changed `supabase/` (#312, #313, #314 and #317) was skipped. The setting being off would explain that. PR #290 had no net change there and PR #291 changed nothing there. Both merged as merge commits and the Supabase check on each merge was skipped (see [Merge and push rules](#merge-and-push-rules)). Any other merge that touches `supabase/` needs the owner's separate decision first. Other production write paths include dashboard SQL and Edge Function operations, migration or function deployment via CLI, and Management API calls. |
| Supabase staging | The separate staging project receives its own schema, functions and auth configuration. Confirm the project reference before a CLI or dashboard mutation. |
| Cloudflare production | The ironvane-preview Worker had no Git build triggers. Production changes can still start from the named Wrangler production environment, the dashboard or Worker API version deployments, or a separately authorized custom domain or DNS edit. Approve the target Worker, version and account before changing traffic. |
| GitHub | Tests, Windows acceptance, dependency audit and release checks validate changes. The Pages, Docker publication and GitLab mirror jobs are guarded to the upstream repository identity. The enabled external Supabase integration still receives changes to main. Check that auto-merge is off before pushing to a branch with an open PR: PR #286 merged by itself on 2026-12-15 because auto-merge was already on. Do not publish a release, merge to main, enable auto-merge or use provider deploy hooks as part of staging review. |
| Railway staging | Git branch activity can create deployments in the isolated Railway project. Ensure the branch and project identity match the acceptance candidate. Use the deployment's source commit as evidence and confirm Free-plan headroom. |

## Rollback and recovery

Redeploy the previously recorded Cloudflare Worker version at 100% of traffic. Check the served entry chunk and both health routes from the public hostname. If an origin release also needs rollback, select its recorded known-good deployment in Render or Railway. A code rollback uses the current data volume. Verify an existing synthetic account can sign in and read its saved workout after the switch. If data itself must be restored, follow the procedure below for the affected store. A user workout export restores that user's application data and cannot restore credentials, server metadata or a provider volume.

Rolling the API back past PR #286 (saved foods) brings deleted saved foods back, and can drop saved foods if an old web client then saves. Take a fresh `/data` backup first and decide with the owner.

To undo the `billing_review` data change, use kit file 3 (restore). To remove the added tables and columns too, run files 5 and then 6, in that order; file 6 loses every `paid_through` value. See [the recovery kit](../deployment/billing-review-recovery/README.md). [ROLLBACK.md](../deployment/ROLLBACK.md) describes the Render, Railway and Vercel changes up to 2026-12-06 and has no Cloudflare Worker steps.


### Data recovery

1. Identify the affected store, the backup timestamp and the last known successful write. Keep the active data intact while testing. Restore to a disposable target scoped to the correct environment. Use synthetic fixtures for staging, and an approved production recovery target for a production snapshot.
2. For an off-host API volume backup, use the encrypted envelope procedure below. A provider-native snapshot can be restored through that provider to a disposable target. For a historical plain archive, check its recorded digest and compare extracted files against its manifest using the [archive verification steps](../deployment/DATA_MIGRATION.md#procedure). The historical Render-to-Railway transfer is a migration. Use the current provider's volume tools for a routine restore.
3. Boot the pinned API with the extracted directory as its data directory on an isolated listener, with outgoing connections blocked. Use [`restore-check.mjs`](../deployment/restore-tests/README.md#b-training) for this: the copy still has people's notification addresses and reminders, and a server started by hand would send them again. Verify writable health, account sign-in and representative workouts before attaching the recovered volume. For Supabase data, use an approved snapshot and [Supabase database restore procedure](https://supabase.com/docs/guides/platform/backups), verify schema and identity isolation on the disposable target, and confirm application compatibility before restoring in place.
4. After approval to restore the affected environment, record the recovery point and checksums and preserve the displaced volume or snapshot. Recheck API health, hosted sign-in, a representative workout sync and scoped MCP access after the switch.


#### Encrypted staging volume snapshots

1. Create a tar of the staging API data and compare before-and-after SHA-256 file manifests. Repeat the snapshot if writes changed the manifest. Include the stable manifest in the encrypted payload.
2. Encrypt the payload on the source host with a fresh 256-bit AES-GCM key and 12-byte nonce. Wrap the data key to the operator's RSA-3072 public key using OAEP-SHA256. The IRONVANE2 envelope has a 9-byte authenticated header, 384-byte wrapped key, 12-byte nonce, 16-byte authentication tag and ciphertext. Encrypt the JSON payload containing the Base64 tar and the text manifest. Keep the recovery private key in protected storage separately from the archive.
3. Write the encrypted envelope as a Base64 value to the unbound, staging-only ironvane-staging-backups Cloudflare KV namespace with 30-day expiration. Record the object key and SHA-256 of the decoded envelope. Fetch it back, decode Base64 and verify SHA-256 before attempting recovery.
4. With the approved recovery private key, unwrap the data key and authenticate the envelope before writing the decrypted archive. Extract into an empty disposable directory, verify each file digest, then boot the pinned API on an isolated listener with outgoing connections blocked, as in [Data recovery](#data-recovery) step 3, and verify its recovered state. The rehearsed key is Windows DPAPI-protected and requires the operator's original Windows identity and machine. Require separately recoverable key custody before adopting this procedure for production.

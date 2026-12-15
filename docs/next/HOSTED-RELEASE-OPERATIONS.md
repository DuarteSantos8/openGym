# IronVane hosted release operations

The acceptance environment is the Soren-Staging workspace and organization. The Railway project is named ironvane-staging. Railway assigned its default environment the name production. Verify the project ID is 54b731ec-d1fc-45e4-bf53-27d17b5d8def before any Railway operation. Its API is configured to mount a dedicated 500 MB volume at /data. A mounted volume or a green health response alone is not evidence of isolation. Supabase project bdcxmnjcohvufgzweuzt contains synthetic accounts and the staging OAuth client. The ironvane-staging Worker routes to these two Railway services.

## Stage a release

1. Push the selected source revision to `staging/ironvane-release` and record the full SHA. Before starting or signing in to staging, verify in Railway that both public origins in `wrangler.toml` belong to the dedicated staging project, that MCP points to its private staging API, and that the API uses the staging Supabase issuer/client and a dedicated `/data` volume. Require a provisioning or sanitized manifest receipt proving the volume was created empty or contains only known synthetic fixtures; never attach or restore the old production copy. If provenance cannot be verified, stop; do not inspect or import production user records to establish isolation. Confirm available Free-plan credits. Explicitly deploy the selected SHA to the staging API (Docker build context `/api`) and then the staging MCP (repository root, `RAILWAY_DOCKERFILE_PATH=mcp/Dockerfile`), using the provider's manual deployment controls. A branch push alone does not establish a deployment. Verify each active revision and health before proceeding.
2. Build Cloud edition with the staging Supabase URL, publishable key and entitlement public key. Set `APP_BUILD` to the selected full Git SHA; the existing build-version hook displays it in the app without a runtime request. Record the clean checkout SHA and artifact digest, then compare the served app version after deployment. Stage licensed catalog photos and demos as described in the [Worker README](../../cloudflare/ironvane-preview/README.md). Verify the staging artifact contains the staging project reference and not the production reference. From `cloudflare/ironvane-preview`, run `npx wrangler deploy -c wrangler.toml --env preview --dry-run`. Verify that the dry run targets `ironvane-staging`, uses only the verified staging origins and has no production custom-domain route.
3. Record the currently deployed version of `ironvane-staging` with `npx wrangler deployments list -c wrangler.toml --env preview`. Upload a new version with the staging assets using `npx wrangler versions upload -c wrangler.toml --env preview`, inspect its bindings, then select that version for the staging Worker using `npx wrangler versions deploy -c wrangler.toml --env preview`. Never run a bare deploy: the top-level configuration targets the same staging Worker with placeholder origins and can take the live staging routes offline. Never use `--env production` for staging. Compare HTTP 200 on /api/health and /mcp/health, OAuth discovery, and one full authenticated browser journey. Exercise a two-browser sync, account isolation and a scoped MCP call.
4. Download a synthetic workout JSON from Settings → Data & backup and import it in an empty staging account. Compare the saved workout sets and check that the source account's API revision stayed unchanged. Restart the staging API and verify that the stored workout and authorized MCP reads still work.

## Production deployment after separate approval

### Schema and function ordering

The read-only production inventory on 2026-12-15 showed the four original migrations through
`20261123031720_advisors`, plus `export-account` version 3 and `delete-account` version 4.
The repository also contains `20261213094500_billing_operation_guard` and
`20261213120000_billing_review`. Re-read the selected target's history before deployment.

Apply the operation guard before the billing review migration, then deploy the revised functions
before the matching frontend, following [ADR 0011](adr/0011-payments-iap.md#migration-rollout-for-existing-billing-records).
The first migration adds the nullable `paid_through` column and the service-role-only operation
table. The second adds `cancel_at` and deletion intents, and also changes existing Stripe Pro
entitlements for a bounded set of legacy past-due records. It is a data-changing migration;
schema compatibility alone is not restoration evidence. Rehearse both against synthetic staging
fixtures, preserve backup/restore receipts, and complete the documented reconciliation before
enabling billing. A frontend-only promotion does not satisfy this dependency.

1. Before merging or promoting, confirm the approved Git SHA and green CI. Verify both service declarations in render.yaml use autoDeployTrigger: off, both live services have Git auto-deploy off, and live Blueprint auto-sync is off. Verify whether Cloudflare and Supabase can deploy on the merge. The current Supabase production integration triggers on main, so a merge requires a separate owner decision. Record the current API and MCP deployment IDs, the Cloudflare version, Supabase OAuth settings and backup receipts. Stop if any provider target or trigger state differs from the approved release procedure.
2. Before any production migration or data-changing operation, obtain a current checksummed backup of each affected data store and verify restoration on a disposable isolated target (including data manifest comparison, authentication and representative workout reads where applicable). Record the backup identifier, restore result and rollback owner; a checksum alone is insufficient. If a restore cannot be demonstrated, stop. In the production Supabase project, review the migration diff and backward compatibility with the prior deployment before applying approved migrations or deploying changed Edge Functions. Keep the production OAuth issuer, callback, Site URL, DNS and signing keys in their established configuration.
3. In Render, manually deploy the approved commit to ironvane-api, preserving its existing volume. Wait for writable health and verify OAuth discovery. Then manually deploy the same commit to ironvane-mcp and check its health and an authorized tool call.
4. Build Cloud edition from the approved commit using the production Supabase URL, publishable key and entitlement public key. Stage licensed catalog assets. Verify the artifact's project reference and run the production Wrangler dry run from the Worker directory using the explicit config file.
5. From the Worker directory, deploy to ironvane-preview using the explicit production environment. The exact command and expected production routes are in the [Worker deployment instructions](../../cloudflare/ironvane-preview/README.md#deploy-production). Preserve the existing Cloudflare custom domain and DNS.
6. Verify the public frontend, both routed health checks, OAuth sign-in and a synthetic workout sync. Repeat the MCP smoke against the production origin with an approved test identity. Monitor errors and compare the active revision IDs to the release record.

## Production trigger inventory

Verify these controls from the provider dashboards immediately before authorizing a merge or deploy.

| Surface | Trigger and observed state |
|---|---|
| Render API and MCP | Both services track main. Their live Git auto-deploy triggers were off. A service deployment can still be initiated from the Render dashboard, API or deploy hook. Record the selected commit and both service deployment IDs. Keep deploy-hook URLs private. |
| Render Blueprint | The ironvane Blueprint tracks main and render.yaml. Live auto-sync was off and the Blueprint was paused. A manual sync can still apply the declared service settings. Ensure both definitions have autoDeployTrigger set to off before any sync. Keep Blueprint sync and service deployment separate release actions. |
| Supabase production | The GitHub integration tracks main at repository root with Deploy production enabled and automatic preview branching off. A merge to main can start production synchronization. Keep merges blocked until the owner separately approves handling the live trigger. Other production write paths include dashboard SQL and Edge Function operations, migration or function deployment via CLI, and Management API calls. |
| Supabase staging | The separate staging project receives its own schema, functions and auth configuration. Confirm the project reference before a CLI or dashboard mutation. |
| Cloudflare production | The ironvane-preview Worker had no Git build triggers. Production changes can still start from the named Wrangler production environment, the dashboard or Worker API version deployments, or a separately authorized custom domain or DNS edit. Approve the target Worker, version and account before changing traffic. |
| GitHub | Tests, Windows acceptance, dependency audit and release checks validate changes. The Pages, Docker publication and GitLab mirror jobs are guarded to the upstream repository identity. The enabled external Supabase integration still receives changes to main. Do not publish a release, merge to main, enable auto-merge or use provider deploy hooks as part of staging review. |
| Railway staging | Git branch activity can create deployments in the isolated Railway project. Ensure the branch and project identity match the acceptance candidate. Use the deployment's source commit as evidence and confirm Free-plan headroom. |

## Rollback and recovery

Redeploy the previously recorded Cloudflare Worker version at 100% of traffic. Check the served entry chunk and both health routes from the public hostname. If an origin release also needs rollback, select its recorded known-good deployment in Render or Railway. A code rollback uses the current data volume. Verify an existing synthetic account can sign in and read its saved workout after the switch. If data itself must be restored, follow the procedure below for the affected store. A user workout export restores that user's application data and cannot restore credentials, server metadata or a provider volume.


### Data recovery

1. Identify the affected store, the backup timestamp and the last known successful write. Keep the active data intact while testing. Restore to a disposable target scoped to the correct environment. Use synthetic fixtures for staging, and an approved production recovery target for a production snapshot.
2. For an off-host API volume backup, use the encrypted envelope procedure below. A provider-native snapshot can be restored through that provider to a disposable target. For a historical plain archive, check its recorded digest and compare extracted files against its manifest using the [archive verification steps](../deployment/DATA_MIGRATION.md#procedure). The historical Render-to-Railway transfer is a migration. Use the current provider's volume tools for a routine restore.
3. Boot the pinned API with the extracted directory as its data directory on an isolated listener. Verify writable health, account sign-in and representative workouts before attaching the recovered volume. For Supabase data, use an approved snapshot and [Supabase database restore procedure](https://supabase.com/docs/guides/platform/backups), verify schema and identity isolation on the disposable target, and confirm application compatibility before restoring in place.
4. After approval to restore the affected environment, record the recovery point and checksums and preserve the displaced volume or snapshot. Recheck API health, hosted sign-in, a representative workout sync and scoped MCP access after the switch.


#### Encrypted staging volume snapshots

1. Create a tar of the staging API data and compare before-and-after SHA-256 file manifests. Repeat the snapshot if writes changed the manifest. Include the stable manifest in the encrypted payload.
2. Encrypt the payload on the source host with a fresh 256-bit AES-GCM key and 12-byte nonce. Wrap the data key to the operator's RSA-3072 public key using OAEP-SHA256. The IRONVANE2 envelope has a 9-byte authenticated header, 384-byte wrapped key, 12-byte nonce, 16-byte authentication tag and ciphertext. Encrypt the JSON payload containing the Base64 tar and the text manifest. Keep the recovery private key in protected storage separately from the archive.
3. Write the encrypted envelope as a Base64 value to the unbound, staging-only ironvane-staging-backups Cloudflare KV namespace with 30-day expiration. Record the object key and SHA-256 of the decoded envelope. Fetch it back, decode Base64 and verify SHA-256 before attempting recovery.
4. With the approved recovery private key, unwrap the data key and authenticate the envelope before writing the decrypted archive. Extract into an empty disposable directory, verify each file digest, then boot the pinned API on an isolated listener and verify its recovered state. The rehearsed key is Windows DPAPI-protected and requires the operator's original Windows identity and machine. Require separately recoverable key custody before adopting this procedure for production.

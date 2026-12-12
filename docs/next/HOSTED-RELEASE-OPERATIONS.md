# IronVane hosted release operations

The acceptance environment is the Soren-Staging workspace and organization. The Railway project is named ironvane-staging. Railway assigned its default environment the name production. Verify the project ID is 54b731ec-d1fc-45e4-bf53-27d17b5d8def before any Railway operation. Its API mounts the dedicated 500 MB volume at /data. Supabase project bdcxmnjcohvufgzweuzt contains synthetic accounts and the staging OAuth client. The ironvane-staging Worker routes to these two Railway services.

## Stage a release

1. Push the source revision to staging/ironvane-release. This branch is the source for both Railway services. Check each deployment's commit and health, and confirm the API mount at /data. The API Docker build context is /api. The MCP build context is the repository root with RAILWAY_DOCKERFILE_PATH=mcp/Dockerfile. On Railway Free, check usage and remaining credits before starting an extended run.
2. Build Cloud edition with the staging Supabase URL, publishable key and entitlement public key. Stage licensed catalog photos and demos as described in the [Worker README](../../cloudflare/ironvane-preview/README.md). Verify the staging artifact contains the staging Supabase URL and run the Worker build dry run with --env preview.
3. Record the currently deployed version of ironvane-staging. Upload a new version with the staging assets, inspect its bindings, then deploy it to the staging Worker. Compare HTTP 200 on /api/health and /mcp/health, OAuth discovery, and one full authenticated browser journey. Exercise a two-browser sync, account isolation and a scoped MCP call.
4. Download a synthetic workout JSON from Settings → Data & backup and import it in an empty staging account. Compare the saved workout sets and check that the source account's API revision stayed unchanged. Restart the staging API and verify that the stored workout and authorized MCP reads still work.

## Production deployment after separate approval

1. Confirm the approved Git SHA and green CI. Verify live Render auto deploy is off for both services, Cloudflare has no automatic build tied to the merge, and Supabase has no automatic production migration tied to this branch. Record the current API and MCP deployment IDs, the Cloudflare version, Supabase OAuth settings and the verified backup checksum.
2. In the production Supabase project, review the migration diff and backward compatibility with the prior deployment before applying approved migrations or deploying changed Edge Functions. Keep the production OAuth issuer, callback, Site URL, DNS and signing keys in their established configuration.
3. In Render, manually deploy the approved commit to ironvane-api, preserving its existing volume. Wait for writable health and verify OAuth discovery. Then manually deploy the same commit to ironvane-mcp and check its health and an authorized tool call.
4. Build Cloud edition from the approved commit using the production Supabase URL, publishable key and entitlement public key. Stage licensed catalog assets. Verify the artifact's project reference and run the production Wrangler dry run from the Worker directory using the explicit config file.
5. From the Worker directory, deploy to ironvane-preview using the explicit production environment. The exact command and expected production routes are in the [Worker deployment instructions](../../cloudflare/ironvane-preview/README.md#deploy-production). Preserve the existing Cloudflare custom domain and DNS.
6. Verify the public frontend, both routed health checks, OAuth sign-in and a synthetic workout sync. Repeat the MCP smoke against the production origin with an approved test identity. Monitor errors and compare the active revision IDs to the release record.

## Rollback and recovery

Redeploy the previously recorded Cloudflare Worker version at 100% of traffic. Check the served entry chunk and both health routes from the public hostname. If an origin release also needs rollback, select its recorded known-good deployment in Render or Railway. A code rollback uses the current data volume. Verify an existing synthetic account can sign in and read its saved workout after the switch. If data itself must be restored, use the backup procedure in the cloud operations runbook and prove the snapshot on a disposable target first. A user workout export restores that user's application data and cannot restore credentials, server metadata or a provider volume.

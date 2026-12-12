# IronVane hosted release operations

The acceptance environment is the Soren-Staging workspace and organization. The Railway project is named ironvane-staging. Railway assigned its default environment the name production. Verify the project ID is 54b731ec-d1fc-45e4-bf53-27d17b5d8def before any Railway operation. Its API mounts the dedicated 500 MB volume at /data. Supabase project bdcxmnjcohvufgzweuzt contains synthetic accounts and the staging OAuth client. The ironvane-staging Worker routes to these two Railway services.

## Stage a release

1. Push the source revision to staging/ironvane-release. This branch is the source for both Railway services. Check each deployment's commit and health, and confirm the API mount at /data. The API Docker build context is /api. The MCP build context is the repository root with RAILWAY_DOCKERFILE_PATH=mcp/Dockerfile. On Railway Free, check usage and remaining credits before starting an extended run.
2. Build Cloud edition with the staging Supabase URL, publishable key and entitlement public key. Stage licensed catalog photos and demos as described in the [Worker README](../../cloudflare/ironvane-preview/README.md). Verify the staging artifact contains the staging Supabase URL and run the Worker build dry run with --env preview.
3. Record the currently deployed version of ironvane-staging. Upload a new version with the staging assets, inspect its bindings, then deploy it to the staging Worker. Compare HTTP 200 on /api/health and /mcp/health, OAuth discovery, and one full authenticated browser journey. Exercise a two-browser sync, account isolation and a scoped MCP call.
4. Download a synthetic workout JSON from Settings → Data & backup and import it in an empty staging account. Compare the saved workout sets and check that the source account's API revision stayed unchanged. Restart the staging API and verify that the stored workout and authorized MCP reads still work.

## Production deployment after separate approval

Use the established Render services, production Supabase project and ironvane-preview Worker. Record both active Render deployment IDs and the production Worker version, check the production backup and record the OAuth redirect and Site URL. Build the approved revision with the production Supabase URL, publishable key and entitlement public key. Review newly pending Supabase migrations, their backward compatibility with the prior deployment and the restore plan before applying them. Roll out Render and Cloudflare in the order in [Cloud production operations](CLOUD-SERVER.md). Use the production Worker command only after confirming the build and account against that runbook. Check app, API, MCP, OAuth and a synthetic workout after each switch.

## Rollback and recovery

Redeploy the previously recorded Cloudflare Worker version at 100% of traffic. Check the served entry chunk and both health routes from the public hostname. If an origin release also needs rollback, select its recorded known-good deployment in Render or Railway. A code rollback uses the current data volume. Verify an existing synthetic account can sign in and read its saved workout after the switch. If data itself must be restored, use the backup procedure in the cloud operations runbook and prove the snapshot on a disposable target first. A user workout export restores that user's application data and cannot restore credentials, server metadata or a provider volume.

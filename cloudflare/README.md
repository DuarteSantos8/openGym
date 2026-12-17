# openGym on Cloudflare

This independently deployable Worker targets the **unmodified openGym iOS/Android/Web client**. It does not replace the client sync algorithm. The openGym Node/Docker server is unchanged.

## Current functionality (tested)

- WebAuthn registration and login against persistent SQLite AccountDO
- Cookie sessions, bearer sessions and session-version invalidation
- Fresh-passkey-proof phone pairing, one-use/expiring pairing codes
- Second passkey creation/rename/removal with actual WebAuthn assertion and last-way-in protection
- Browser-to-browser device link (60-bit one-time code, 10-minute TTL, replay-safe registration)
- Account deletion: immediate revocation plus idempotent profile/media deletion, with durable retry alarms
- Persistent profile deletion tombstone blocks stale writes and in-flight R2 upload resurrection
- GET /api/me, GET /api/config, GET /api/health, GET /api/account/passkeys
- GET /api/data, GET /api/data/rev, PUT /api/data and native background GET /api/nudge-check
- Original state stamps and revision/write-ID conflict contract (api/sync-stamps.js)
- Actual Vite UI and 13k public exercise-media assets served via Workers Static Assets
- Request-origin filtering and native Capacitor preflight
- SQLite unit tests for authentication, media retention, failed cleanup/retries, quota and user isolation
- Full local Wrangler/WebAuthn/paired-client integration test including R2 and account deletion
- R2 orphan reconciliation: recover objects that landed before an interrupted SQLite commit;
  preserve referenced blobs and apply the existing grace period to unreferenced blobs; an alarm is persisted before R2 writes so interrupted uploads are revisited
- Personal Cloudflare production Worker with its existing R2 bucket and SQLite Durable Objects

**Parity limitations:** Admin-issued recovery, admin dashboard, watch relay, push,
AI coach, integration APIs, verified migration/backup tooling and full native app parity
are not complete. Missing optional routes return HTTP 404. The owner uses this restricted instance in production; this does not imply full upstream feature parity.

**Runtime evidence:** The restricted personal Cloudflare deployment has been exercised with its own R2 bucket, SQLite Durable Objects and the original frontend assets. Real native-device acceptance remains pending. Resource names, private hostnames and identity policies are intentionally omitted from reusable public deployment instructions.


## Profile storage: immutable R2 snapshots

Each user owns one SQLite-backed \`ProfileDO\`. The **entire original JSON profile**
is stored as a single immutable object in the existing private R2 bucket under
\`users/<user-id>/snapshots/\`. SQLite holds only the current revision, write ID,
snapshot key, SHA-256 checksum, a short revision history with the referenced
media hashes of each retained snapshot, and the existing media metadata.
Media reference extraction is shared with the original Node/Docker backend
(`api/media-references.js`). No JSON schema mapping, Drizzle or application-specific DB migrations
are required for new upstream fields.

Writes load the snapshot, run the original \`stampPut\`, upload a *new* R2
object and then atomically compare and update the SQLite pointer/history/media
references. The final CAS includes the snapshot revision actually read before
the async R2 operation. Versioned writers receive the original HTTP 409
conflict shape. Unversioned writers retry against the newest state, rerunning
\`stampPut\` (bounded retries). \`GET /api/data/rev\` reads SQLite alone.

**Recovery/GC:** A persistent DO alarm is armed before each R2 PUT. A repeated,
prefix-scoped mark-and-sweep lists R2 snapshots and reconciles against SQLite.
Unpublished objects must be at least 24h old before automatic removal.
Committed snapshots are preserved for 35 days, plus the current snapshot and
the immediately preceding PITR-window anchor, even when an account is idle
for months. GC is *application-managed*; do not configure an age-based R2
lifecycle rule on the snapshot prefix. Intentional account deletion revokes
access, purges R2 snapshots and retains temporary sweep wakeups for delayed
uploads. Point-in-time recovery covers the DO SQLite pointer only, not R2
objects; this retention policy is necessary for recoverability, not a backup
substitute. Media GC uses the same retained-version set as snapshot GC, so
manual sweeps cannot delete content needed by a historical snapshot.
Expired media upload reservations and interrupted deletions are reconciled
idempotently; the single per-DO alarm is also retained through account deletion
to catch late R2 uploads.

The client continues to send whole profiles and is **still subject to the
shared 5 MiB HTTP request limit**, enforced on actual UTF-8 bytes during
stream ingestion on both Node/Docker and Cloudflare. Only the SQLite per-row
2 MiB limit is removed. Media upload bodies are bounded independently by
the original per-type caps. Cloudflare uses a single reusable payload buffer
and reserves a per-DO 48 MiB concurrency budget *before* buffering; large
simultaneous uploads can receive the original HTTP 429 retry response. The
original Node/Docker backend retains its own streaming/file-backed upload
adapter and does not need Cloudflare's memory-budget mechanism.

**Clean-slate layout:** No legacy document reader, migration, dual-write or
cutover compatibility guard is shipped. Existing installations using the
previous `document` table require a separate, operator-controlled, verified
one-shot conversion into R2 snapshots and SQLite pointers **before** this
Worker is deployed ([#6](https://github.com/sphr2k/openGym/issues/6)).
Code rollback does not automatically restore a previous storage format.

## Cloudflare CLI modes

Project configuration lives in cloudflare/cloudflare.config.ts. Use the new
Cloudflare CLI (cf) for builds, development, and deployments. The generated
wrangler.config.ts is only the internal bundler adapter.

The default mode targets Worker opengym-cloudflare and R2 bucket
opengym-media. Explicit --mode production targets the existing personal Worker
opengym-mcp and the private R2 bucket opengym. The personal Worker
binds to the SQLite-backed AccountDO and ProfileDO namespaces on opengym.
The default Worker keeps its own namespaces. Deploy the browser app at its
existing Passkey origin, https://opengym.janwerner.de, with
`cf deploy --mode canonical`. This mode deploys to `opengym`, keeps its existing
storage and serves the app through the Access-protected custom domain.
The MCP Worker serves its custom domain with workers.dev disabled.

Use `cf deploy --mode canonical` from `cloudflare/` for the PWA. The cf dev server
normally listens on port 8787.

## Local development

From the repository root:

~~~sh
npm ci --prefix frontend
npm run build --prefix frontend
node scripts/catalogue/stage-media.mjs frontend/dist
npm ci --prefix cloudflare
npm ci --prefix mcp    # Cloudflare MCP imports the shared training logic
npm run check --prefix cloudflare
npm run dev --prefix cloudflare
# another terminal:
npm run test:integration --prefix cloudflare
~~~

Wrangler creates local SQLite Durable Objects and an R2 binding. The test intentionally creates its own temporary account using a synthetic WebAuthn authenticator.

## Deploy and maintain your own Cloudflare instance

This is an experimental alternative backend for the **existing** openGym
web/iOS/Android application, not a separate product. It requires a Cloudflare
account with Workers, SQLite-backed Durable Objects and private R2 enabled.

**Current supported path:** deploy from the full source checkout. There is
**no GitHub Actions or custom CI requirement**, and no end-user database
migration commands for a *new* installation. Setup still requires a terminal
and Cloudflare authorization; do not advertise it as a completed one-click
deployment for nontechnical users.

1. Use a dedicated Cloudflare account or isolated application resources.
   Review the resource names in \`cloudflare/cloudflare.config.ts\`. The app needs
   two SQLite Durable Object classes and an R2 bucket for media and immutable
   full-profile snapshots.
2. Build the **original** frontend from the repository root:

   ~~~sh
   npm ci --prefix frontend
   npm run build --prefix frontend
   node scripts/catalogue/stage-media.mjs frontend/dist
   npm ci --prefix cloudflare
   npm ci --prefix mcp
   ~~~

3. Create the R2 bucket named in your *own* Wrangler config, once, through
   the Cloudflare Dashboard or Wrangler. Keep the bucket private; do not
   expose it as a public development or website bucket.
4. Check the Worker bundle, then deploy from \`cloudflare/\` using that
   folder's Wrangler config:

   ~~~sh
   npm run check --prefix cloudflare
   cd cloudflare
   cf deploy
   ~~~

5. Open the deployed HTTPS hostname. Register/sign in using the app's
   existing passkey flow; pair an unmodified native app using the existing
   one-time pairing flow. Keep the hostname stable. When routing through a
   custom domain, configure \`APP_ORIGIN\` and \`RP_ID\` consistently **before**
   the first passkey registration, because passkeys are bound to origin/RP ID.

### Optional Cloudflare Access protection

For an **existing private** application, Cloudflare Access can add an
independent outer access boundary, but it is not an application feature.
If enabled, protect **all Worker/static-asset routes**, not only \`/api/*\`.
Browser users may authenticate through an Access identity policy. Native
app connections require an explicitly scoped Service Auth policy and
separately generated client ID/secret supplied through the original native
connection screen. Never commit or publish tokens, identity allowlists or
private origins. A one-time pairing code does not replace the Access policy.

For an ordinary installation without Cloudflare Access, openGym still
enforces its own passkey/session/bearer authentication. Configure your
registration/invite policy deliberately rather than assuming all endpoints
are automatically private.

### Updates and recovery

Application code updates do not require a CI pipeline or manual SQL for
the current fixed schema. **Back up your data before a storage architecture
change.** The original frontend already supports portable JSON and ZIP
(with photos/videos) export/import via Settings → Data & backup, across both
backends; an export with reported missing media is not a complete backup.

SQLite PITR alone is **not** a portable backup for R2 snapshots and media.
R2 snapshot GC must retain the current snapshot, the recovery-window history,
its pre-window anchor, and the media referenced by those snapshots. Do not
install an R2 age-based lifecycle rule on the private snapshot/media prefix.

An existing installation's \`document\` storage needs a **separate one-shot
data migration** before upgrading; the product runtime deliberately has no
legacy migration path. See [#6](https://github.com/sphr2k/openGym/issues/6)
and remove the temporary cutover guard via
[#17](https://github.com/sphr2k/openGym/issues/17).

### Why there is no one-click button yet

Cloudflare's [Deploy to Cloudflare button](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
can provision resources and connect Workers Builds, but **subdirectory
deployments require all application dependencies to live within that
subdirectory**. Our Worker imports shared modules from \`api/\` and serves
assets built in \`frontend/\`. A button pointing only at \`cloudflare/\`
would therefore fail to assemble this monorepo correctly.

A maintainer-ready one-click option needs a verified packaging/build
strategy that preserves the **shared Node/Docker domain code**, not a
Cloudflare-only copy. Track in
[#11](https://github.com/sphr2k/openGym/issues/11); do not advertise a
button until tested from a fresh account. Cloudflare's hosted Workers Builds
is an optional managed deploy mechanism, not a requirement to configure
GitHub Actions yourself.

## Compatibility and testing

- The existing client sends a whole JSON profile with baseRev, baseWid and stamps. The ProfileDO handles the CAS in one SQLite transaction, calling the original api/sync-stamps.js and returning HTTP 409 with the current profile.
- Pairing requires a fresh WebAuthn assertion, not just a browser session. The one-use verification and code state live in AccountDO SQLite, not Worker memory.
- The official phone holds the bearer token and polls /api/data/rev; it needs no new API library or mobile build.
- The current integration fixture validates real WebAuthn registration and proof, iPhone pairing, two profile writes, stale write rejection and reload under cf dev.
- **Still required before production**: real iOS end-to-end acceptance, independently verified backup/restore, optional/admin/watch/recovery routes and full security review.

The source-repository [Issues](https://github.com/sphr2k/openGym/issues) and relevant PRs are the authoritative acceptance backlog. Do not create parallel specifications or silently switch the client to a different sync protocol.

## Personal production deployment and PWA

The personal openGym PWA and its MCP endpoint use the same
AccountDO, ProfileDO and R2 storage. They use distinct Worker deployments and hostnames:

- `opengym.janwerner.de` serves the Access-protected PWA and API.
- `opengym-mcp.janw.eu` is the custom domain on the `opengym-mcp` Worker. All paths
  except `/mcp` return 404, including `/`, `/api/*`, and browser registration.
  `/mcp` requires the 32-byte random `MCP_UPSTREAM_TOKEN` secret. Cloudflare
  MCP Portal checks user OAuth/Access before sending that bearer to the Worker.

The MCP endpoint serves exactly what `buildServer()` in `mcp/src/server.js` serves: the
same tools, annotations and instructions as the stdio and HTTP servers, including the write
tools `create_routine`, `update_routine`, `delete_routine`, `update_gyms`, `assign_workouts_gym`
and `log_workout`. The Worker holds no per-tool list of its own, so new shared tools reach the Portal after a deploy.
The bearer means "the owner", so every tool is offered (no scoped tokens here).

Writes save to the owner's ProfileDO in-process, with no network hop: the shared write
tools call `GET /api/me`, `GET /api/data(/rev)` and `PUT /api/data` through a `fetchImpl`
that `src/mcp.js` routes to the ProfileDO (anything else answers 404). They get the same
optimistic concurrency a phone gets: `PUT` carries `baseRev` / `baseWid`, a 409 is merged
and retried, and `expected_revision` turns a concurrent change into a `conflict` instead of
a save. `dry_run` previews without writing, and `delete_routine` needs `confirm: true` plus
`expected_revision`. The save rate limit (20 per hour) is counted per isolate in memory.
The MCP transport is the SDK v1 stateless Streamable HTTP transport (JSON answers), the same
SDK `mcp/` uses; `npm ci --prefix mcp` is needed to build. It fails closed if there is not
exactly one active profile.
The custom domain is attached as Cloudflare account configuration; avoid applying
browser Access policies to this MCP hostname (the portal cannot complete those
interactive Access challenges). Protect `/mcp` with its bearer instead.

For the initial migration, deploy the merged app once with
`cd cloudflare && cf deploy --mode production --secrets-file /private/mcp-secret.json`
(using an `MCP_UPSTREAM_TOKEN` key), and attach the Custom Domain to the
existing production Worker. Rotate the Portal upstream's credential to match and
synchronize MCP capabilities (the Portal only lists the write tools after that). Do not put the bearer in Git or a CLI argument.

**Automatic Builds:** the `opengym-mcp` Workers Builds project
watches `main` on `sphr2k/openGym`, with repository root `/` and:

~~~text
Build:   bash scripts/cloudflare-staging-build.sh
Deploy:  npm run deploy:staging --prefix cloudflare
~~~

These build commands target the MCP Worker. The canonical
PWA on `opengym` uses its own deployment.

### Existing resource identities

The `production`, `staging` and `canonical` modes bind `MEDIA` to the private
`opengym` R2 bucket. The SQLite Durable Objects on the `opengym` Worker hold
account data and profile snapshot pointers. `staging` remains a compatibility
alias for existing build jobs.

The app hostname serves the PWA and `/api` on the same origin. The MCP hostname
continues to serve only `/mcp`. Install the app from the browser's home-screen
menu after signing in to both Access and openGym. This change does not revoke
sessions, change Access policies or repair an expired browser session.

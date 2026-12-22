# IronVane Cloudflare Worker (Workers + Static Assets) — PRODUCTION

> ⚠ **This Worker is production.** Since 2026-12-11 (the owner deleted
> the Vercel deployment and approved the Cloudflare move) the Worker
> named `ironvane-preview` serves **https://ironvane.sorensadr.com**,
> proxying same-origin to the production Render API/MCP. The
> `ironvane-preview` name and this folder's name are leftovers from the
> preview phase; renaming the Worker is a separate migration.
>
> The only production deploy command is:
>
> ```sh
> cd cloudflare/ironvane-preview
> npx wrangler deploy -c wrangler.toml --env production
> ```
>
> The bare deploy targets the staging shell with unconfigured origins and HTTP 503 on proxied paths.
> Use the explicit preview environment for live staging on workers.dev. It routes to isolated Railway services.
> Before this layout, `--env preview` *was* the production deploy —
> if you find that command in old notes, it no longer means production.
>
> Always pass `-c wrangler.toml`: without it, wrangler's config
> discovery from this folder picks up `../wrangler.jsonc` (the upstream
> opengym.ch failover Worker) instead of this file — verified with
> wrangler 4.172.1, 2026-12-11.

This folder is separate from `cloudflare/worker.js` (the upstream
opengym.ch failover Worker) and does not touch it.

## What is here

- `wrangler.toml` — env layout: `production` = Worker
  `ironvane-preview` + custom domain `ironvane.sorensadr.com` +
  production Render origins. The top level is the fail-closed staging shell.
  The preview environment is the live staging configuration. Static Assets from `../../frontend/dist`
  (inherited by every env).
- `src/worker.js` / `src/router.js` — the proxy: `/mcp` +
  `/mcp/health` → MCP origin; the four `/.well-known` discovery paths
  → API origin (`no-store`); `/api/*` → API origin; everything else →
  static assets with an SPA fallback (extensionless paths serve
  `index.html`, missing files with extensions 404). Method, body,
  `Cookie`, `Authorization`, `Origin` and `Sec-Fetch-*` pass through
  untouched; `Set-Cookie` passes through unchanged; no CORS headers
  are added (the API owns CORS); redirects are not followed upstream.
  Security headers on Worker-served/proxied responses: see
  `SECURITY-HEADERS.md`.
- `worker.test.mjs` — routing-contract test mirroring
  `frontend/scripts/vercel.test.mjs`:
  `node --test cloudflare/ironvane-preview/worker.test.mjs`
- `frontend/public/_headers` — security headers + CSP (verbatim from
  `web/Dockerfile`'s `CONTENT_SECURITY_POLICY`) and cache rules for
  asset responses. Asset hits are served by the platform without
  invoking the Worker, so this file — not the router — is what sets
  headers on them.

Var names are historical: `PREVIEW_API_ORIGIN` / `PREVIEW_MCP_ORIGIN`
are the router's config contract. In `[env.production.vars]` their
values are the production origins
(`https://ironvane-api.onrender.com`,
`https://ironvane-mcp.onrender.com`, `PUBLIC_ORIGIN=
https://ironvane.sorensadr.com`). In the staging envs they hold
`REPLACE-WITH-…invalid` placeholders, and proxied paths answer
`503 preview-api-not-configured` rather than ever falling back to
production.

## Build the SPA (Cloud edition)

Build env must match deploy env: a production bundle inlines the
**production** Supabase project's publishable config; a staging bundle
inlines a separate staging project's (see "Supabase" below).
Deploying one env's bundle to the other points sign-in at the wrong
Supabase project.

```sh
cd frontend && npm ci &&
VITE_EDITION=cloud \
VITE_SUPABASE_URL="${STAGING_SUPABASE_URL:?set the approved staging origin}" \
VITE_SUPABASE_PUBLISHABLE_KEY="${STAGING_SUPABASE_PUBLISHABLE_KEY:?set the staging publishable key}" \
  npm run build &&
node ../scripts/catalogue/stage-photos.mjs dist &&
test ! -e dist/exercise-media
```

`VITE_ENTITLEMENT_PUBLIC_JWK` is the public key that turns the paid plan on: without it, the app shows no
subscription screens. To test billing on staging, export it with staging's public key before the build.

For production, start in a fresh checkout of the approved commit with no `frontend/dist`.
`frontend/dist` is reserved for build artifacts. Do not share it, symlink it,
choose another output path, override Rolldown output, or disable writes or cleanup. A root
reached through a symbolic link is refused too, including one under `/tmp` on macOS. The error
prints the real path to build from.
Run the following from the repository root after dependencies are installed:

```sh
cd frontend &&
test ! -e dist && test ! -L dist &&
unset VITE_ENTITLEMENT_PUBLIC_JWK &&
OPENGYM_CLOUD_RELEASE=production \
OPENGYM_EXPECTED_SUPABASE_URL="${APPROVED_SUPABASE_URL:?set the owner-approved origin}" \
VITE_EDITION=cloud \
VITE_SUPABASE_URL="${VITE_SUPABASE_URL:?set the production origin}" \
VITE_SUPABASE_PUBLISHABLE_KEY="${VITE_SUPABASE_PUBLISHABLE_KEY:?set the production publishable key}" \
  npm run build &&
test -s dist/index.html
```

The command unsets `VITE_ENTITLEMENT_PUBLIC_JWK` on purpose: payments are off in production, so the
subscription screens stay hidden. Once the owner approves selling the paid plan, replace that line with
`VITE_ENTITLEMENT_PUBLIC_JWK="${PRODUCTION_ENTITLEMENT_PUBLIC_JWK:?set the production entitlement public key}" \`
after `VITE_EDITION=cloud \`. The deploy workflow follows the same rule with its repository variable.

A rejected production Cloud configuration can clear only the approved `dist`.
An invalid release flag or refused output setting leaves earlier files alone,
and cleanup itself can fail. Never stage assets, package, dry-run Wrangler, or
continue to deployment if the build command exits nonzero, even if files exist.
The unflagged command is for staging, development and previews only.

Do not use the old Vercel media-staging sequence for the Cloud edition.
ADR 0009 excludes the Gym visual assets in `catalogue/media/` from public
Cloud builds. The separately licensed `catalogue/photos/` and
`catalogue/demos/` have their own attribution notices; retain those notices
and review unresolved source-licence claims before publication. The final
artifact must not contain `exercise-media/`. `VITE_*` values are inlined at build
time — rebuild whenever they change. Only publishable/public config
may be used; the build itself refuses a privileged Supabase credential
(`publicCloudConfig` in `frontend/vite.config.js`).

## Deploy production

Use the deploy workflow: [CLOUDFLARE-RELEASES.md](../../docs/deployment/CLOUDFLARE-RELEASES.md) has the
setup, the approval, the rollback and the checks afterwards. The steps below do the same by hand.

Requires Cloudflare auth (`wrangler login` or an API token with
Workers Scripts Edit) and the owner's go-ahead — this is a production
deploy, not a preview. Stop unless the pinned production build above succeeded,
licensed assets and the project reference were verified, and the production
Wrangler dry run passed on that same artifact. Do not substitute an earlier
build. Record the current production version first for rollback.

```sh
cd cloudflare/ironvane-preview &&
npx wrangler deploy -c wrangler.toml --env production
```

Rollback: `npx wrangler rollback -c wrangler.toml --env production` (to the previous
version), or redeploy a named prior version from the dashboard. The
custom domain binding is declared in `wrangler.toml`
(`routes = [{ pattern = "ironvane.sorensadr.com", custom_domain =
true }]` under `[env.production]`), so a production deploy reproduces
the same binding it already serves.

## Live staging origins

Use the preview environment for the dedicated Railway project in Soren-Staging.
The Railway hostnames contain the default environment label, production.
They belong to the isolated staging project 54b731ec-d1fc-45e4-bf53-27d17b5d8def.
The API has its own synthetic /data volume and staging Supabase OAuth issuer.
MCP uses the API's private Railway address. For deployment and recovery, see
[hosted release operations](../../docs/next/HOSTED-RELEASE-OPERATIONS.md).

## Supabase (separate staging project)

Production sign-in runs against the production Supabase project
(Site URL `https://ironvane.sorensadr.com`). Cloud sign-in cannot
complete against that project from a staging origin: the OAuth
consent step is only accepted from the Site URL's origin. So staging
uses a **separate staging Supabase project**; production Supabase
settings are not changed for staging. Configure on the staging
project:

- Site URL: `https://<staging-host>`
- Redirect URLs: `https://<staging-host>/**` (exact host — never a
  host wildcard)
- OAuth 2.1 server enabled; register the API's OIDC client with
  callback `https://<staging-host>/api/oidc/callback`
- Edge Functions only if in scope; function secret
  `APP_ORIGIN=https://<staging-host>`
- Run `supabase/migrations/` against the staging project (profiles,
  billing, content tables, all with RLS enabled)

Do not connect any Supabase–hosting integration to staging (it
rewrites the Site URL and injects secret variables into the frontend
project — the 2026-11-27 incident).

## Run locally

```sh
# Isolated API + MCP on loopback, synthetic data:
cd api && DATA_DIR=/tmp/ironvane-staging-data PORT=10000 \
  ORIGIN=http://127.0.0.1:8787 RP_ID=127.0.0.1 MCP=on node server.js &
cd mcp && MCP_PORT=3100 OPENGYM_API_URL=http://127.0.0.1:10000 \
  ORIGIN=http://127.0.0.1:8787 node src/http.js &
cd cloudflare/ironvane-preview
npx wrangler dev -c wrangler.toml --env preview --port 8787 \
  --var PREVIEW_API_ORIGIN:http://127.0.0.1:10000 \
  --var PREVIEW_MCP_ORIGIN:http://127.0.0.1:3100
```

Then `http://127.0.0.1:8787/` serves the SPA, `/api/health` and
`/mcp/health` answer through the proxy, and discovery documents name
`http://127.0.0.1:8787` as issuer. OIDC sign-in stays unconfigured
locally (no staging Supabase project yet) — guest mode and the API
surface are what local runs verify.

## Known risks

- **Media uploads:** the API accepts uploads up to the web cap
  (default 112 MB); Cloudflare request-body limits vary by plan. Test
  a max-size upload through the Worker; if the plan cannot carry it,
  route media uploads to a direct-to-API origin without weakening the
  API's auth/origin checks.
- **Client IP:** verify throttling/audit key on the real client IP
  through the Worker → API chain.
- **Passkeys:** production `RP_ID` is `ironvane.sorensadr.com` and
  must not change; staging uses `RP_ID=<staging-host>` with fresh
  staging passkeys — production passkeys do not work on staging.
- **Bundle/env mismatch:** `VITE_*` Supabase config is inlined at
  build time. Always rebuild with the target env's values before
  deploying that env.

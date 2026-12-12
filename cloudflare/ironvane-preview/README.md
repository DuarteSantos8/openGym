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
> `wrangler deploy` with no `--env`, and `--env preview`, deploy a
> placeholder `ironvane-staging` Worker (workers.dev only, placeholder
> origins, proxied paths answer 503) and cannot touch production.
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
  production Render origins; top level and `preview` = placeholder
  `ironvane-staging`. Static Assets from `../../frontend/dist`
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
cd frontend
npm ci
VITE_EDITION=cloud \
VITE_SUPABASE_URL=https://<project-ref>.supabase.co \
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
  npm run build
node ../scripts/catalogue/stage-photos.mjs dist
test ! -e dist/exercise-media
```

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

Requires Cloudflare auth (`wrangler login` or an API token with
Workers Scripts Edit) and the owner's go-ahead — this is a production
deploy, not a preview:

```sh
# 1. Build the SPA with production VITE_* values (above).
# 2. Note the current production version first (dashboard or
#    `npx wrangler deployments list -c wrangler.toml --env production`) for rollback.
cd cloudflare/ironvane-preview
npx wrangler deploy -c wrangler.toml --env production
```

Rollback: `npx wrangler rollback -c wrangler.toml --env production` (to the previous
version), or redeploy a named prior version from the dashboard. The
custom domain binding is declared in `wrangler.toml`
(`routes = [{ pattern = "ironvane.sorensadr.com", custom_domain =
true }]` under `[env.production]`), so a production deploy reproduces
the same binding it already serves.

## Staging API options (decision needed)

No staging API host exists yet, which is why the staging envs carry
placeholder origins. Two options:

**A. Revive the frozen Railway candidate for staging.** The Railway
stack (`ironvane-web`/`ironvane-api`/`ironvane-mcp`) was frozen
2026-11-28 with a stale Nov 27/28 copy of production `/data`. Only
after that copy is archived/reconciled: refresh or replace it with
synthetic data, set the staging origin config below, and point the
staging env's `PREVIEW_API_ORIGIN` / `PREVIEW_MCP_ORIGIN` at its
public hosts. Usage-based cost; can be suspended between test
sessions. Never point staging at the production Render origins —
staging would become write-capable against production data.

**B. New Render staging services.** Create `ironvane-api-preview` +
`ironvane-mcp-preview` from `render.yaml`'s shape (Docker, `/data`
disk on the API, health checks `/api/health` and `/mcp/health`),
manual deploy of a pinned commit, synthetic `/data`. Always-on cost
(~$7+/mo per service at Starter). Keeps staging on the same platform
as production.

Staging API/MCP origin config (staging instance only):

- API: `ORIGIN=https://<staging-host>`, `RP_ID=<staging-host>`,
  `MCP=on`, `TRUST_PROXY=cloudflare` (verify the `CF-Connecting-IP`
  chain end-to-end; adopt the `TRUST_PROXY_SECRET` reviewed-proxy
  pattern only if throttling keys on Worker egress instead of the real
  client, and only as `docs/next/CLOUD-SERVER.md` describes it),
  `OIDC_ISSUER`/`OIDC_CLIENT_ID` from the staging Supabase
  project. `ORIGIN_ALIASES` unset.
- MCP: `ORIGIN=https://<staging-host>`, `OPENGYM_API_URL` → the
  staging API's private address. `MCP_PUBLIC_ORIGIN` unset;
  `MCP_ALLOWED_ORIGINS` left at default.

When a staging backend exists, set the staging env's vars and
`PUBLIC_ORIGIN` to the real staging host and deploy with
`npx wrangler deploy -c wrangler.toml --env preview`.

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

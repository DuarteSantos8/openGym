# IronVane Cloudflare preview (Workers + Static Assets)

Preview-only deployment of the IronVane SPA on Cloudflare, replicating the
production Vercel routing contract (`frontend/vercel.json`) with a Worker
that proxies same-origin to an **isolated preview API/MCP**. Production
stays on Vercel/Render; moving production traffic is a separate approval.

This folder is separate from `cloudflare/worker.js` (the upstream
opengym.ch failover Worker) and does not touch it.

## What is here

- `wrangler.toml` — Worker `ironvane-preview`, Static Assets from
  `../../frontend/dist`, `--env preview` vars.
- `src/worker.js` — the proxy: `/mcp` + `/mcp/health` → preview MCP;
  the four `/.well-known` discovery paths → preview API (`no-store`);
  `/api/*` → preview API; everything else → static assets with an SPA
  fallback (extensionless paths serve `index.html`, missing files with
  extensions 404). Method, body, `Cookie`, `Authorization`, `Origin`
  and `Sec-Fetch-*` pass through untouched; `Set-Cookie` passes through
  unchanged; no CORS headers are added (the API owns CORS); redirects
  are not followed upstream.
- `worker.test.mjs` — routing-contract test mirroring
  `frontend/scripts/vercel.test.mjs`:
  `node --test cloudflare/ironvane-preview/worker.test.mjs`
- `frontend/public/_headers` — security headers + CSP (verbatim from
  `web/Dockerfile`'s `CONTENT_SECURITY_POLICY`) and cache rules for
  asset responses.

While `PREVIEW_API_ORIGIN` / `PREVIEW_MCP_ORIGIN` hold their
`REPLACE-WITH-…` placeholders, proxied paths answer
`503 preview-api-not-configured`. The preview never falls back to the
production API.

## Build the SPA (Cloud edition)

```sh
cd frontend
npm ci
VITE_EDITION=cloud \
VITE_SUPABASE_URL=https://<preview-project-ref>.supabase.co \
VITE_SUPABASE_PUBLISHABLE_KEY=<preview publishable key> \
  npm run build
node ../scripts/catalogue/check-media.mjs
node ../scripts/catalogue/stage-media.mjs dist --web
node ../scripts/catalogue/stage-photos.mjs dist
```

This is the exact `buildCommand` from `frontend/vercel.json`. `VITE_*`
values are inlined at build time — rebuild whenever they change. Only
publishable/public config may be used; the build itself refuses a
privileged Supabase credential (`publicCloudConfig` in
`frontend/vite.config.js`).

## Preview API options (decision needed)

No preview API host exists yet. Two options, either is fine for Tier 1:

**A. Revive the frozen Railway candidate for preview.** The Railway
stack (`ironvane-web`/`ironvane-api`/`ironvane-mcp`) was frozen
2026-11-28: triggers removed, domains pointed at a closed port, nothing
deleted. To revive as *preview* (not the prepared production cutover):
re-enable deploys for the API+MCP services only, refresh or replace its
stale Nov 27/28 `/data` copy with synthetic data, set the preview
origin config below, and point `PREVIEW_API_ORIGIN` /
`PREVIEW_MCP_ORIGIN` at its public hosts. Usage-based cost; can be
suspended between test sessions.

**B. New Render preview services.** Create `ironvane-api-preview` +
`ironvane-mcp-preview` from `render.yaml`'s shape (Docker, `/data`
disk on the API, health checks `/api/health` and `/mcp/health`),
manual deploy of a pinned commit, synthetic `/data`. Always-on cost
(~$7+/mo per service at Starter). Keeps preview on the same platform
as production.

Preview API/MCP origin config (preview instance only):

- API: `ORIGIN=https://<preview-host>`, `RP_ID=<preview-host>`,
  `MCP=on`, `TRUST_PROXY=cloudflare` (verify the `CF-Connecting-IP`
  chain end-to-end; adopt the `TRUST_PROXY_SECRET` reviewed-proxy
  pattern only if throttling keys on Worker egress instead of the real
  client), `OIDC_ISSUER`/`OIDC_CLIENT_ID` from the preview Supabase
  project. `ORIGIN_ALIASES` unset.
- MCP: `ORIGIN=https://<preview-host>`, `OPENGYM_API_URL` → the preview
  API's private address. `MCP_PUBLIC_ORIGIN` unset;
  `MCP_ALLOWED_ORIGINS` left at default.

## Supabase (separate preview project recommended)

Cloud sign-in cannot complete against the production Supabase project
from a preview origin: the OAuth consent step is only accepted from
the Site URL's origin. So Tier 1 uses a **separate preview Supabase
project**; production Supabase settings are not changed. Configure on
the preview project:

- Site URL: `https://<preview-host>`
- Redirect URLs: `https://<preview-host>/**` (exact host — never a
  host wildcard)
- OAuth 2.1 server enabled; register the API's OIDC client with
  callback `https://<preview-host>/api/oidc/callback`
- Edge Functions only if in scope; function secret
  `APP_ORIGIN=https://<preview-host>`
- Run `supabase/migrations/` against the preview project (profiles,
  billing, content tables, all with RLS enabled)

Do not connect any Supabase–hosting integration to the preview (it
rewrites the Site URL and injects secret variables into the frontend
project — the 2026-11-27 incident).

## Run locally

```sh
# Isolated preview API + MCP on loopback, synthetic data:
cd api && DATA_DIR=/tmp/ironvane-preview-data PORT=10000 \
  ORIGIN=http://127.0.0.1:8787 RP_ID=127.0.0.1 MCP=on node server.js &
cd mcp && MCP_PORT=3100 OPENGYM_API_URL=http://127.0.0.1:10000 \
  ORIGIN=http://127.0.0.1:8787 node src/http.js &
cd cloudflare/ironvane-preview
npx wrangler dev --env preview --port 8787 \
  --var PREVIEW_API_ORIGIN:http://127.0.0.1:10000 \
  --var PREVIEW_MCP_ORIGIN:http://127.0.0.1:3100
```

Then `http://127.0.0.1:8787/` serves the SPA, `/api/health` and
`/mcp/health` answer through the proxy, and discovery documents name
`http://127.0.0.1:8787` as issuer. OIDC sign-in stays unconfigured
locally (no preview Supabase project yet) — guest mode and the API
surface are what local runs verify.

## Deploy the preview

Requires Cloudflare auth (`wrangler login`) — preview environment only:

```sh
cd cloudflare/ironvane-preview
npx wrangler deploy --env preview
```

After the first deploy, set `PUBLIC_ORIGIN` in `wrangler.toml` to the
actual preview host and redeploy. Rollback:
`npx wrangler rollback --env preview`.

## Known preview risks

- **Media uploads:** the API accepts uploads up to the web cap
  (default 112 MB); Cloudflare request-body limits vary by plan. Test
  a max-size upload through the Worker at Tier 1; if the plan cannot
  carry it, route media uploads to a direct-to-API origin without
  weakening the API's auth/origin checks.
- **Client IP:** verify throttling/audit key on the real client IP
  through the Worker → preview API chain.
- **Passkeys:** preview uses `RP_ID=<preview-host>` with fresh preview
  passkeys; production passkeys do not work on the preview host (and
  production `RP_ID` must not change).

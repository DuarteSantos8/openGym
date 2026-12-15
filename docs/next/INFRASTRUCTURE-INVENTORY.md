# Infrastructure inventory

Current-state inventory of the IronVane hosted surface, for the Phase 5 target evaluation.

**This is an inventory, not a migration plan and not an authorization.** The target architecture
under evaluation is: Cloudflare for frontend hosting and edge delivery, Supabase for
authentication/data/supported backend, Railway or Render for the existing application services
until consolidation is validated, GitHub Actions for automated validation and deployment
controls. Nothing here says which service should be replaced, moved or removed.

**Everything below was read, not changed.** No cloud resource, DNS record, secret, database
object, deployment, environment variable, billing setting or user datum was created, modified or
deleted. The unused Cloudflare Pages project was left in place. Only GET operations were issued
against provider APIs, and no secret value was printed, stored or transmitted: environment
variable names appear without their values throughout.

- Read on: 2026-12-12 (UTC), against `origin/main` = `7c8e70d9`.
- Cloudflare account: `2a8e1f13e51e53231b56cfdca5207cb4` ("Sorensadr@gmail.com's Account"),
  authenticated as `sorensadr@gmail.com`.
- Builds on: [INFRASTRUCTURE-AUDIT-2026-12-12.md](INFRASTRUCTURE-AUDIT-2026-12-12.md). Section 11
  lists what changed since that snapshot and where this document corrects it.

---

## 1. What was reachable, and what was not

| Provider | Access used | Result |
|---|---|---|
| Cloudflare | the connected App, read-only GET calls on the Cloudflare API | full inventory in section 2 |
| GitHub | the authenticated `gh` CLI (scopes `gist`, `read:org`, `repo`, `workflow`) | full inventory in section 3 |
| Railway | none | **not readable** - see section 10 |
| Render | none | **not readable** - see section 10 |
| Supabase | none | **not readable** - see section 10 |
| Vercel | none | **not readable** - see section 10 |

The connected-connector catalogue was enumerated in full (148 tools across 5 providers: Cloudflare
8, GitHub 121, Matrix 15, Context7 2, email-workbench 2). There is no Railway, Render, Supabase or
Vercel connector, and no Railway, Render, Supabase or Vercel CLI is installed on this host
(`railway`, `render`, `supabase`, `vercel`, `wrangler` all resolve to NOT FOUND).

**Two of those four providers are nevertheless connected to this repository, through GitHub apps
rather than through an API.** Every open pull request carries check suites from the **Render** app
and from the **Supabase** app (section 3.6). The Supabase check is named "Supabase Preview",
reports **skipped** on branches that have no preview configuration, and its details URL points at
the Supabase project's integrations settings page - a URL that also carries the Supabase project
reference. The reference is deliberately not written into this document, to keep the repository's
own convention intact.

The Render app's presence means Render can read this repository and see every merge. Whether it
can *act* on one - a merge deploying the production API - is a setting, not an installation fact,
and is still unverified (risk R4).

---

## 2. Cloudflare

### 2.1 Zones and plan

| Zone | Id | Plan | Status |
|---|---|---|---|
| `sorensadr.com` | `6c8cf0e1430575b113cda250f5942288` | Free Website, 0 USD | active |
| `sorensadr.cloud` | `e07de1374dacc6287d6e11e5a31a00ed` | Free Website, 0 USD | active |

Both zones sit in the audited account and both are on the free plan. The account's
`GET /accounts/{id}/subscriptions` returned **HTTP 403 "Authentication error"**, so billing and
plan entitlements were not readable through the API; the plan field on each zone is what is
recorded above.

Note for later: the repository's only Cloudflare configuration, `cloudflare/wrangler.jsonc`,
targets zone `1bc5adc37e669a8168a9cfa7333155e6` (opengym.ch). That zone is **not** in this
account, and the `opengym` Worker it describes is **not** in this account's Worker list. The
IronVane Workers are therefore in a different Cloudflare account from the repository's own
Cloudflare config. See risk R2.

### 2.2 Workers

The account's Workers subdomain is `sorensadr`, so every Worker has a
`<name>.sorensadr.workers.dev` address.

| Worker | Created | Deployed | Versions | Bindings | Custom domain | Routes |
|---|---|---|---|---|---|---|
| `ironvane-preview` | 2026-12-10T03:09:54Z | 2026-12-11T14:42:18Z | 3 | `ASSETS`, `PREVIEW_API_ORIGIN`, `PREVIEW_MCP_ORIGIN`, `PUBLIC_ORIGIN` | `ironvane.sorensadr.com` (on) | none |
| `ironvane-staging` | 2026-12-12T03:14:07Z | 2026-12-12T03:15:36Z | 1 | same four names | none | none |
| `soren-ide-password-gate` | 2026-11-26T12:59:44Z | 2026-11-26T13:05:14Z | not read | not read | none | `sorensadr.cloud/*`, `ide.sorensadr.cloud/*` |

`soren-ide-password-gate` is personal infrastructure, not an IronVane service. It is listed only
so the account inventory is complete.

Both IronVane Workers have: observability enabled with invocation logs on and head sampling rate
1, traces off, `logpush` false, usage model `standard`, compatibility date `2026-12-09`, no
cron schedules, no secrets, no durable objects, no queues, no service bindings.

**Both carry the tag `cf:environment=preview`.** There is no tag that distinguishes the
production surface from the staging surface. See risk R1.

### 2.3 Active deployment versions

**`ironvane-preview` - this is the production surface of `ironvane.sorensadr.com`.**

| Version | Number | Created | Source | Traffic |
|---|---|---|---|---|
| `20f08d6f-f212-46ee-b638-2b7a74086931` | 3 | 2026-12-11T14:42:17Z | wrangler | 100% |

Deployment `0bfb5540-af33-430c-ba82-edc5fcefeb88`, strategy `percentage`, created
2026-12-11T14:42:18Z, annotation `workers/triggered_by=deployment`. Two older versions remain
immutable in history: `0c7f8fe0-8ba2-4b1e-b3a6-4d2d80b47612` (#2, 2026-12-10T03:13:07Z) and
`5b528c0f-e54d-4c78-aba4-5bab5a431672` (#1, 2026-12-10T03:12:05Z). Both are the rollback
targets.

**The deployed build is not attributable to a commit in this repository.**
`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md` checked all 191 served assets and found the
deployed build lacks four feature markers merged since 2026-12-09. The deployed preview is
therefore behind `main`. See risk R3.

**`ironvane-staging` - no traffic, no domain.**

| Version | Number | Created | Source | Traffic |
|---|---|---|---|---|
| `590b9a56-1c6a-484d-80a6-81827d61d22c` | 1 | 2026-12-12T03:15:36Z | wrangler (upload) | 100% of a Worker with no route |

Deployment `ca95e260-cdc5-4788-b5c1-ea4aa575d9e9`, annotation `workers/triggered_by=upload`,
author `sorensadr@gmail.com`. It has no custom domain and no route, so it is reachable only at
`https://ironvane-staging.sorensadr.workers.dev`.

**Worker configuration, by name only.** `ASSETS` is a static-assets binding. The other three
are plain-text configuration variables that point the Worker's reverse proxy at the API and MCP
origins and at its own public origin. Their values are not reproduced here; for
`ironvane-preview` they point at the Render service addresses already published in
`frontend/vercel.json`, and for `ironvane-staging` all three are `REPLACE-WITH-...` placeholder
values on an `.invalid` host. The names are the historical `PREVIEW_*` names; on the production
Worker they hold production origins.

### 2.4 Domains and routing

The Worker is a static-SPA host plus a same-origin reverse proxy. Route order, first match wins,
read from the deployed source of both Workers:

1. `/mcp`, `/mcp/health` -> the MCP origin
2. `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-protected-resource`,
   `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration` -> the API
   origin, always `cache-control: no-store`
3. `/api`, `/api/*` -> the API origin
4. everything else -> static assets, with SPA fallback to `index.html` for extensionless paths

It re-implements the routing contract that `frontend/vercel.json` provides on Vercel, so the SPA,
the API, the MCP transport and OAuth discovery share one public origin. The proxy forwards
`Cookie`, `Authorization`, `Origin`, `Referer` and `Sec-Fetch-*` untouched and adds no CORS
headers; the API owns CORS.

**DNS, zone `sorensadr.com` (4 records, all proxied):**

| Name | Type | Target | Notes |
|---|---|---|---|
| `ironvane.sorensadr.com` | AAAA | `100::` | Worker custom-domain record, `read_only: true`, `origin_worker_id: 831e78b4e71c78b242ab140bc0b44f7dbf01e266` (the `ironvane-preview` Worker), created 2026-12-11T14:42:44Z |
| `sorensadr.com` | CNAME | `4ab118e3-...cfargotunnel.com` | Cloudflare Tunnel |
| `www.sorensadr.com` | CNAME | `4ab118e3-...cfargotunnel.com` | Cloudflare Tunnel |
| `hermes.sorensadr.com` | CNAME | `4ab118e3-...cfargotunnel.com` | Cloudflare Tunnel |

**No record in either zone points at Railway, Render, Vercel or Supabase.** Zone
`sorensadr.cloud` holds only personal infrastructure (tunnels, Access-protected dashboards, mail
records); no IronVane record is in it, and it carries the two routes of the password-gate Worker.

**Live read-only checks (2026-12-12):**

| URL | Result |
|---|---|
| `https://ironvane.sorensadr.com/` | 200, the app's sign-in screen |
| `https://ironvane.sorensadr.com/api/health` | 200 `{"ok":true,"writable":true}` |
| `https://ironvane-preview.sorensadr.workers.dev/` | 200, the app |
| `https://ironvane-preview.sorensadr.workers.dev/api/health` | 200 `{"ok":true,"writable":true}` |
| `https://ironvane-staging.sorensadr.workers.dev/` | 200, the static app |
| `https://ironvane-staging.sorensadr.workers.dev/api/health` | **503** `{"error":"preview-api-not-configured","detail":"No isolated staging API/MCP origin is configured for this environment yet. Production is deliberately not used as a fallback."}` |

The staging Worker refuses to proxy to production. Its source contains an explicit guard
(`isPlaceholderOrigin`) that treats a missing origin, any value containing `REPLACE-WITH`, any
`.invalid` host, and any plain-`http` origin other than loopback as "not configured", and
answers an honest 503 rather than falling through to production. That behaviour is the single most
useful isolation fact in this inventory, and it is already live. See
[HOSTED-ACCEPTANCE-PLAN.md](HOSTED-ACCEPTANCE-PLAN.md).

### 2.5 Pages

| Project | Created | Deployments | Custom domains |
|---|---|---|---|
| `ironvane-preview` | 2026-12-09T18:02:36Z | **none** (`latest_deployment` and `canonical_deployment` are null; the deployment list is empty) | none beyond `ironvane-preview.pages.dev` |
| `kinelab-motion-preview` | 2026-12-09T18:02:34Z | latest `d45ff824`, production branch `preview` | `kinelab-motion-preview.pages.dev` |
| `kinelab-anatomy-preview` | 2026-12-10T03:43:21Z | latest `8545762b`, production branch `anatomy-cloud-preview` | `kinelab-anatomy-preview.pages.dev` |

The `kinelab-*` projects are not IronVane services.

**The empty Pages project `ironvane-preview` is a cleanup candidate only. It has not been
deleted, and this inventory proposes no deletion.** It is worth noting that its name is the exact
name of the live production Worker, which is a standing confusion hazard, and that the
`ironvane-preview.pages.dev` subdomain resolves to a Pages project with nothing deployed on it.

### 2.6 Storage and data products

| Product | State |
|---|---|
| R2 | **not enabled** - `GET /accounts/{id}/r2/buckets` returned HTTP 403, code 10042, "Please enable R2 through the Cloudflare Dashboard." |
| D1 | no databases (0) |
| Workers KV | no namespaces (0) |
| Queues | none (0) |
| Durable Objects | no namespaces (0) |

The IronVane Workers hold no Cloudflare data product at all. Every API call they serve is proxied
from inside the Worker to the Render services; no training data, no session, no account ever
reaches Cloudflare storage.

### 2.7 Resource usage and costs

The only Workers usage endpoint reachable with a GET is
`GET /accounts/{id}/workers/observability/usage`, which counts **observability events**, not
billable requests. Read per UTC day on 2026-12-12:

| Date | Events | By service |
|---|---|---|
| 2026-12-01 .. 2026-12-09 | 0 | - |
| 2026-12-10 | 5 | `ironvane-preview` 5 |
| 2026-12-11 | 443 | `ironvane-preview` 443 |
| 2026-12-12 (partial, to about 03:30Z) | 202 | `ironvane-preview` 189, `ironvane-staging` 13 |

The zeroes before 2026-12-10 are consistent with the account: `ironvane-preview` was created
2026-12-10T03:09:54Z. The password-gate Worker has observability disabled, so it contributes no
events to this counter.

**Cost in currency is not available.** The Cloudflare API exposes counts, not charges, and the
account subscriptions endpoint is 403 for this session. Both zones are on the Free Website plan at
0 USD, and the volumes above are three orders of magnitude below any free allowance, so the
Cloudflare line is expected to be 0 USD - but that is an expectation from the plan, not a read
invoice. Render, Railway, Vercel and Supabase costs were not readable at all (section 10).

---

## 3. GitHub Actions and repository controls

### 3.1 Workflows

Twelve workflows: nine repository-owned and three agent workflows (Copilot, OpenAI Codex, Copilot
cloud agent), which are not deploys.

| Workflow | Trigger | Guard | Deploys? |
|---|---|---|---|
| Tests | pull_request; push to `main` and `ci-*`; workflow_dispatch | path filters per job (dorny/paths-filter) | no |
| Windows web acceptance | pull_request (only its own journeys, build tooling and dependencies); push to `main`; workflow_dispatch | path filters | no |
| Deploy demo to GitHub Pages | push to `main` | `if: github.repository == 'DuarteSantos8/openGym'` -> always skipped here | Pages, static demo only |
| Publish Docker images | push to `main` (paths-ignore); release published | same fork guard -> always skipped here | GHCR `api`, `web`, `mcp` |
| Mirror to GitLab | push to `main`, tags `v*` | same fork guard -> always skipped here | mirrors the repo to GitLab |
| Release check | scheduled | - | no |
| Weekly audit | scheduled | - | no |
| CLA, CLA (issue) | - | disabled manually | no |

**The three deploy workflows never run in this repository**, because their bodies are guarded by
the upstream fork name. This is why the Pages, Docker and GitLab workflows show as "skipped" on
every push to `main`.

**The validation workflow that does run** is `Tests`, and its last job `tests-ok` is the single
required check. It aggregates the jobs `frontend`, `ui-layout`, `e2e`, `api`, `mcp`,
`catalogue`, `routines`, `images`, `nodered` and `changes`, and it is green when every job
that had something to check passed, with jobs that had nothing to check reported as skipped rather
than red. `Windows web acceptance` runs the account and guest-workout journeys on
`windows-latest` in Chromium and WebKit against **synthetic loopback services**, with no hosted
credentials and no production data.

**GitHub merges are not deployments here.** No workflow in this repository deploys the IronVane
frontend, the API or the MCP service. The Workers are deployed by `wrangler` from outside the
repository; Render and Railway deploy from their own platforms' Git integrations, outside
GitHub Actions.

### 3.2 Branch protection on `main`

| Setting | Value |
|---|---|
| Required status check | `tests-ok`, strict (must be up to date with the branch) |
| Required approving reviews | **0** |
| Dismiss stale reviews | true |
| Enforce for admins | true |
| Require conversation resolution | true |
| Force pushes | not allowed |
| Branch deletion | not allowed |
| Repository rulesets | none (`[]`) |

The enforced gate is therefore **one automated check and no human review**. See risk R5.

### 3.3 Deployment environments and GitHub's own secret store

Five environments exist, all created by the owner, all with **no protection rules**, no required
reviewers, no wait timer, no branch policy, and `can_admins_bypass: true`:

| Environment | Created |
|---|---|
| `copilot` | 2026-11-13 |
| `main - ironvane-api` | 2026-11-24 |
| `main - ironvane-mcp` | 2026-11-24 |
| `Production` | 2026-11-27 |
| `renewed-freedom / production` | 2026-11-27 |

**Repository Actions secrets: 0. Repository Actions variables: 0. Every one of the five
environments has 0 secrets and 0 variables.** The names `main - ironvane-api` and
`main - ironvane-mcp` are Render's deploy-hook environment names; `renewed-freedom / production`
is Railway's.

(`mirror.yml` reads `secrets.GITLAB_MIRROR_TOKEN`, which does not exist in this repository.
It is harmless today because the workflow is skipped by the fork guard, and it would fail loudly
rather than silently if the guard were ever removed.)

### 3.4 Deployment history recorded by GitHub

GitHub records who created each deployment, which is the only direct evidence of the hosted
platforms available without their APIs:

| Created by | Environment | Count | Last |
|---|---|---|---|
| `railway-app[bot]` | `renewed-freedom / production` | 9 | 2026-11-28T02:59:43Z |
| `sorensadrgit-art` | `main - ironvane-api` | 4 | 2026-12-06T19:45:27Z |
| `sorensadrgit-art` | `main - ironvane-mcp` | 3 | 2026-12-06T21:26:31Z |

The Railway deployments are from the 2026-11-28 incident window described in
`docs/deployment/ROLLBACK.md`. They establish that **a Railway project named `renewed-freedom`
exists and deployed from this repository**, and that Railway has the GitHub app installed with
deploy reporting enabled.

### 3.5 Recent run shape (2026-12-12)

`Tests` and `Windows web acceptance` run on every open pull request; both are green on the
recent `mimo/*` branches, with cancelled runs being superseded pushes rather than failures. On a
push to `main` at 2026-12-12T02:55:54Z: `Tests` success, `Windows web acceptance` success, and
`Publish Docker images`, `Mirror to GitLab` and `Deploy demo to GitHub Pages` all **skipped** by
the fork guard. One `Tests` run failed on 2026-12-12T03:08:24Z on branch
`mimo/b14a-finish-workout-export`; it is outside this task's scope and is not investigated here.

### 3.6 GitHub apps installed on this repository

Check suites attached to the pull requests on 2026-12-12, identical on every open pull request
checked:

| App slug | Present | What it did on the pull request |
|---|---|---|
| `github-actions` | yes | the repository's own `Tests` workflow |
| `render` | yes | no check run of its own; it files a suite against the head commit |
| `supabase` | yes | check run `Supabase Preview`, conclusion **skipped**, details URL on the project's integrations settings page |
| `devin-ai-integration` | yes | the automatic review service, reported in `FEATURE-INVENTORY-2026-12-11.md` as having no credits left |
| `coderabbitai`, `claude`, `cursor`, `factory-droid`, `mcp-use`, `warp-factories`, `freebuff-web`, `indigo-envelopee` | yes | agent workflows, not deploys |

The two that matter for this inventory are **Render** and **Supabase**: both providers have a
GitHub app installed and connected to this repository even though neither has an API connection
available here. A **skipped** Supabase preview check means the integration found no preview
configuration for that branch. It does **not** show that branching is disabled on `main`, and it
does not show what a push to `main` would do. Both questions are in section 10.

---

## 4. Services and responsibilities (repository evidence)

For the four providers with no live access, the responsibility map comes from the repository. It
is the **intended** stack, not a verified live state.

| Service | Responsibility | Evidence |
|---|---|---|
| Cloudflare Worker `ironvane-preview` | the live public surface at `ironvane.sorensadr.com`: static SPA plus a same-origin proxy to the API and the MCP service | live Worker; deployed source read on 2026-12-12 |
| Cloudflare Worker `ironvane-staging` | the same code against placeholder origins; no domain, no route, no traffic | live Worker; live 503 on `/api/health` |
| Render `ironvane-api` | the app's own server: API, sync, Coach, storage on a 1 GB disk `ironvane-data` mounted at `/data`, health `/api/health`, OIDC-only sign-in | `render.yaml`; the Worker's API origin points here |
| Render `ironvane-mcp` | the remote MCP server, port 3100, health `/mcp/health` | `render.yaml`; the Worker's MCP origin points here |
| Vercel (project `opengym`) | the web app, with rewrites sending `/api/*` to `ironvane-api.onrender.com`, `/mcp` to `ironvane-mcp.onrender.com`, and the four OAuth discovery paths to the API | `frontend/vercel.json`; `docs/deployment/ROLLBACK.md` |
| Supabase (project `ironvane`) | the OIDC issuer for hosted sign-in, plus the Edge Functions for Stripe checkout, portal, webhook, entitlement token, account deletion and account export | `render.yaml`, `supabase/functions/`, `supabase/README.md` |
| Railway `ironvane-api` / `ironvane-mcp` / `ironvane-web` | the prepared cutover target: a frozen candidate with no deploy triggers, holding a point-in-time copy of production data | `docs/deployment/CUTOVER.md`, `ARCHITECTURE.md`, `ROLLBACK.md`, `DATA_MIGRATION.md`; the 9 `railway-app[bot]` deployments |

The Supabase project reference is deliberately absent from the repository; it is typed into the
platform dashboards when the services are created. The repository is public.

That convention holds for the repository, but not for GitHub's own metadata: the Supabase app's
check-run details URL on every pull request points at
`https://supabase.com/dashboard/project/<ref>/settings/integrations`, which carries the reference.
The reference is an identifier, not a credential - the dashboard behind that URL requires the
owner's login - but it was meant to be non-public.

**Two deployment paths serve the app.** The Cloudflare Worker (the live public surface) proxies to
Render, and the Vercel frontend (the documented product path) also rewrites to Render. The Worker
is an edge in front of Render, not an alternative to it. Railway is a third copy of the same
services. See risk R7 and section 9.

---

## 5. Authentication dependencies

| Dependency | Where it is configured | Notes |
|---|---|---|
| Supabase as the OIDC issuer | `OIDC_ISSUER` on the API service | the issuer URL is the Supabase project address; not in the repository |
| A public OAuth client on the API | `OIDC_CLIENT_ID` | PKCE only, no client secret |
| The API's own OIDC flow | `OIDC_ONLY`, `OIDC_LABEL`, `OIDC_SCOPES`, `OIDC_REDIRECT_URI`, `OIDC_EMAIL_LINKING`, `OIDC_LOGOUT`, `OIDC_TOKEN_AUTH`, `OIDC_GROUPS_CLAIM`, `OIDC_ALLOWED_GROUPS`, `OIDC_ROLE_MAP` | hosted sign-in is OIDC-only: no passkey or password sign-up straight on the server |
| Passkeys / RP binding | `RP_ID`, `ORIGIN`, `ORIGIN_ALIASES`, `RP_NAME`, `BASE_PATH` | the RP is the exact host; every link the app hands out is derived from `ORIGIN` |
| Admin identity | `ADMIN_UIDS` | a comma-separated list of account ids; `FIRST_USER_ADMIN` is deliberately **not** used on the hosted service |
| Session cookie | `SESSION_DAYS`, `SESSION_SAMESITE` | the cookie is host-only, so the SPA and the API must share one origin - the reason the Worker proxies rather than redirecting |
| MCP connector sign-in | `MCP`, `MCP_PUBLIC_ORIGIN`, `OPENGYM_API_URL`, `MCP_PORT` | dynamic client registration and pending authorization codes live in API process memory, so `/api/*`, the discovery documents and the MCP transport must reach the **same single API process** |
| Stripe, through Supabase Edge Functions | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_IDS`, `APP_ORIGIN`, `ENTITLEMENT_SIGNING_JWK` | set as Supabase function secrets, never in a file in the repository |
| Entitlements, checked offline in the browser | `VITE_ENTITLEMENT_PUBLIC_JWK` | public half only, built into the frontend |
| GitHub | 0 secrets, 0 variables | nothing in CI authenticates to a hosted service |

The API is a **single process with file storage**: `db.json` is held in memory and rewritten whole
on each save, so the service must run with exactly one writer and a persistent disk.

---

## 6. Database and storage dependencies

| Data | Where it lives | Consequence |
|---|---|---|
| Accounts, passkey credentials, push subscriptions, invites | `DATA_DIR/db.json` | the file is rewritten whole on each write; two writers lose data |
| Per-profile training state | `DATA_DIR/state-<uid>.json` | |
| The session-signing key | `DATA_DIR/secret` | losing it signs every user out |
| VAPID push keys | `DATA_DIR/vapid.json` | generated on first run |
| Activity log | `DATA_DIR/audit.log` | retention capped by `AUDIT_MAX` / `AUDIT_DAYS` |
| Uploaded exercise photos and videos | `DATA_DIR/uploads/<profile>/` | capped by `MEDIA_QUOTA_MB` and friends |
| Coach configuration and credentials | `DATA_DIR/coach.json`, `DATA_DIR/coach/`, and `COACH_CREDENTIAL_DIR` | the credential cache sits outside the backup archive on purpose |
| The persistent volume | Render disk `ironvane-data`, 1 GB, at `/data`; Railway volume `/data` on the candidate | the disk is the data; there is no database server |
| Supabase Postgres (accounts, entitlements, content) | the `ironvane` Supabase project | holds **who** the account is and **what it pays for**, not training data |
| Cloudflare | nothing | no R2, no D1, no KV, no Durable Objects, no Queues |

---

## 7. Environment variable names

**Names only. No values are recorded anywhere in this document.** Grouped by where each is read.

**Render `ironvane-api`** (from `render.yaml`): `PORT`, `DATA_DIR`, `OIDC_ONLY`,
`OIDC_LABEL`, `ORIGIN`, `RP_ID`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `ADMIN_UIDS`.

**Render `ironvane-mcp`** (from `render.yaml`): `MCP_PORT`, `OPENGYM_API_URL`, `ORIGIN`.

**Cloudflare Worker bindings**: `ASSETS`, `PREVIEW_API_ORIGIN`, `PREVIEW_MCP_ORIGIN`,
`PUBLIC_ORIGIN`. No Worker secret exists on either IronVane Worker.

**Vercel build variables**: `VITE_EDITION`, `VITE_CLOUD_SERVER`, `VITE_SUPABASE_URL`,
`VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_ENTITLEMENT_PUBLIC_JWK`.

**Supabase Edge Function secrets**: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
`STRIPE_PRICE_IDS`, `APP_ORIGIN`, `ENTITLEMENT_SIGNING_JWK`; plus the platform-provided
`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.

**The server's own `.env.example` (472 lines, the documented full surface)** - names only:

> `RP_ID`, `ORIGIN`, `ORIGIN_ALIASES`, `RP_NAME`, `BASE_PATH`, `WEB_PORT`,
> `NGINX_PORT`, `BACKEND`, `PORT`, `DATA_DIR`,
> `FIRST_USER_ADMIN`, `ADMIN_UIDS`, `INVITE_ONLY`, `ALLOW_GUEST`, `PASSWORD_LOGIN`,
> `DEFAULT_LANG`, `SESSION_DAYS`, `SESSION_SAMESITE`,
> `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_LABEL`, `OIDC_SCOPES`,
> `OIDC_ONLY`, `OIDC_EMAIL_LINKING`, `OIDC_LOGOUT`, `OIDC_TOKEN_AUTH`, `OIDC_REDIRECT_URI`,
> `OIDC_GROUPS_CLAIM`, `OIDC_ALLOWED_GROUPS`, `OIDC_ROLE_MAP`,
> `TRUST_PROXY`, `TRUST_PROXY_SECRET`, `CF_CONNECTING_IP`,
> `AUDIT_LOG`, `AUDIT_MAX`, `AUDIT_DAYS`, `AUDIT_IP`,
> `MEDIA_UPLOADS`, `MEDIA_QUOTA_MB`, `MEDIA_IMAGE_MAX_MB`, `MEDIA_GIF_MAX_MB`,
> `MEDIA_VIDEO_MAX_MB`, `MEDIA_VIDEO_MAX_SEC`, `MEDIA_AUDIO_MAX_MB`,
> `MEDIA_GC_GRACE_DAYS`, `MEDIA_UPLOADS_PER_HOUR`, `MEDIA_MIN_FREE_MB`, `MEDIA_UPLOAD_MAX`,
> `VAPID_SUBJECT`,
> `API_TARGET`, `COACH_DISABLED`, `COACH_JOB_TIMEOUT_MS`, `COACH_EFFORT`,
> `COACH_CHATGPT_PLAN`,
> `INTEGRATIONS`, `INTEGRATIONS_ALLOW_LAN`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`,
> `LIBRARY`, `SHARE_REVIEW`, `SHARE_PERSONAL_MEDIA`, `SHARE_QUOTA_MB`,
> `SHARE_VIDEO_MAX_MB`, `SHARE_AUTOHIDE_REPORTS`,
> `TRAINERS`, `TRAINERS_LEAD_ACCESS`, `SHARE_LOG_DAYS`,
> `NUTRITION_SOURCE`, `NUTRITION_URL`, `ADMIN_DATA_VIEW`,
> `FOOD_LOOKUP`, `FOOD_LOOKUP_CONTACT`, `ADDON_NUTRITION`, `OPEN_FOOD_FACTS_USER_AGENT`,
> `HEVY_API_KEY`,
> `API_TOKENS`, `TOKEN_READS_PER_MIN`, `TOKEN_WRITES_PER_HOUR`, `ACTIVITY_UPLOADS`,
> `COMPOSE_PROFILES`, `MCP`, `MCP_PUBLIC_ORIGIN`.

`TRUST_PROXY_SECRET` is documented in `docs/next/CLOUD-SERVER.md`, and its
value is never committed.

**Read by the API but absent from `.env.example`** (found in `api/`): `PORT`,
`REMINDER_TICK_MS`, `STATE_CACHE_TTL_MS`, `OIDC_BURST_PER_MIN`, `OAUTH_ANON_PER_MIN`,
`BODY_TIMEOUT_MS`, `ALLOWED_PRIVATE_IPS`, `COACH_CREDENTIAL_DIR`, `TMPDIR`.

**Test-only, never a hosted setting**: `FIXTURE_MODE`, `FOOD_TEST_REPLY`,
`LIVE_SUPABASE_URL`, `LIVE_SUPABASE_KEY`, `LIVE_USER_A`, `LIVE_USER_B`,
`LIVE_USER_DISPOSABLE`.

**Absent from every store that could be read**: GitHub Actions secrets and variables are empty in
the repository and in all five environments; the Cloudflare Workers have no secret bindings.

---

## 8. Deployment and rollback mechanisms

| Layer | How a deployment happens | How a rollback happens |
|---|---|---|
| Cloudflare `ironvane-preview` (production) | `wrangler deploy`, outside the repository and outside CI. The Worker has **no build configuration** (`GET /accounts/{id}/builds/workers/ironvane-preview` returned HTTP 404, "No build configuration associated with that script"), so Workers Builds is not wired to it | redeploy a previous immutable version (versions 1 and 2 are still in history) or `npx wrangler rollback`; the custom domain does not move |
| Cloudflare `ironvane-staging` | `wrangler deploy`, same route | same |
| Render `ironvane-api`, `ironvane-mcp` | Blueprint `ironvane`, branch `main`, `autoDeployTrigger: checksPass`, build filter `api/**` plus `render.yaml` (and the equivalent filters for MCP). **A merge touching those paths is a deployment** unless auto-deploy has been switched off | Render service -> Deploys -> roll back to the previous live deploy (from `ROLLBACK.md`) |
| Vercel (project `opengym`) | a push to `main` builds a production deployment. Traffic moves only on `vercel promote`; the promotion model depends on `autoAssignCustomDomains` being `false` | `vercel rollback <id>` for a deployment that has been production; `vercel promote <rollback-target>` otherwise |
| Railway (candidate) | **no deploy triggers** on any service; an operator deploys a named commit | stop and redeploy the previous commit; the candidate is already frozen |
| Supabase | the Supabase-Vercel integration can re-sync variables into Vercel and run migrations on a push to `main`; branching was observed enabled on the auth project | manual: remove the integration's access to `opengym`, disable branching, restore the Site URL |
| GitHub Actions | validates only. `tests-ok` is the required check on `main` | revert the merge; `main` forbids force-push and branch deletion |
| GitHub environments | all five have no protection rules and admins may bypass | n/a |

**A merge is not a deployment on Cloudflare, Vercel or GitHub Actions. On Render it currently
is**, because the blueprint's auto-deploy trigger is `checksPass` on `main`. `CUTOVER.md` gate
G9 requires auto-deploy to be off and the Blueprint's Auto Sync to be off before a cutover; that
setting could not be verified from here. See risk R4.

---

## 9. Risks found in the current setup

Ordered by how much damage they could do if ignored.

**R1 - Production and staging are indistinguishable by tag.** Both IronVane Workers carry
`cf:environment=preview` and both have `cf:service=ironvane-<name>`. The only thing that tells
them apart is the custom domain on `ironvane-preview`. A Cloudflare dashboard listing shows two
workers that both look like previews, one of which is the production surface of
`ironvane.sorensadr.com`. Any operator or agent that selects a Worker by name or by tag can pick
the wrong one.

**R2 - The IronVane Workers are not in this repository.** The only Cloudflare config in the repo,
`cloudflare/wrangler.jsonc`, is a different Worker (`opengym`) for a different zone
(`opengym.ch`, zone id `1bc5adc37e669a8168a9cfa7333155e6`) that is not in the audited account.
There is no in-tree configuration, no reproducible build, no in-tree rollback recipe for the
production Worker. `docs/next/FINALIZATION-LEDGER.md` already records this as a blocker; it
remains open. The deployed source's own comment refers to `../README.md` and `../wrangler.toml`
outside the repository, so the config-as-code exists somewhere, but not here and not versioned
alongside the app.

**R3 - The deployed build is not attributable to a commit.** The production Worker runs version
`20f08d6f` (2026-12-11T14:42:17Z). The asset-level check in
`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md` found the deployed build lacks four feature
markers merged since 2026-12-09. The live surface is behind `main`, and no release record ties a
version to a SHA.

**R4 - Render auto-deploys on merge, and that could not be verified as switched off.**
`render.yaml` sets `autoDeployTrigger: checksPass` on branch `main` with a build filter of
`api/**`. `CUTOVER.md` G9 requires auto-deploy and Blueprint Auto Sync to be off. Those are
dashboard settings; without Render access there is no way to confirm they hold. If they do not,
merging a change under `api/` redeploys the production API and MCP service, and a merge touching
`render.yaml` re-applies blueprint defaults (which include no maintenance mode).

The Render GitHub app is installed on this repository and files a check suite on every pull request
(section 3.6), so Render is connected to the repository and can see every merge. Installation is
not the same as the ability to deploy, but it removes one possible explanation and raises the
consequence of the unverified setting.

**R5 - Branch protection requires zero approving reviews.** `main` requires only the
`tests-ok` check, with `required_approving_review_count: 0`. `CUTOVER.md` describes the
protection as requiring "an approving review by someone other than the author (admins included)".
The repository configuration does not enforce that. There are also no rulesets.

**R6 - The Supabase-Vercel integration is an unverified write path into production.** On
2026-11-27 it wrote 18 Production variables into the `opengym` Vercel project, including the
service-role key, and Supabase branching was enabled on the auth project tied to `main` with
status `MIGRATIONS_FAILED`. `ARCHITECTURE.md` lists prevention as an owner-side dashboard action
and says nothing in the app depends on the integration. Whether the integration's access to
`opengym` was removed and whether branching was disabled could not be checked from here. If it is
still connected, a push to `main` can run migrations against the production auth project and
re-sync variables into the production frontend.

The Supabase GitHub app is installed on this repository and its "Supabase Preview" check runs on
every pull request (section 3.6). The check skips on a branch with no preview configuration, so it
proves the integration is connected but proves nothing about whether branching is still enabled on
`main`. `ARCHITECTURE.md`'s prevention list removes the integration's access to the *Vercel
project*; it does not disconnect the *GitHub* app, so the half of this risk that is about
migrations running on a push to `main` is still open.

**R7 - Three copies of the same services, one of them holding production data.** Render
`ironvane-api` plus `ironvane-mcp` serve production; the Cloudflare Worker fronts them; Railway
`ironvane-api` plus `ironvane-mcp` plus `ironvane-web` are a frozen candidate whose `/data` volume
holds a point-in-time copy of production data including `db.json`. The copy is stale by
construction (Render keeps taking writes), and it is a copy of the accounts file. It is the
obvious consolidation candidate, but consolidating it is a decision, and the candidate must not be
touched without the owner's approval.

**R8 - The Vercel frontend and the Cloudflare Worker both serve the app, and the Worker is
already production.** The stated target architecture puts frontend hosting and edge delivery on
Cloudflare. That is close to today's live shape. The open question is what happens to the Vercel
project `opengym` and its production deployment - not whether Cloudflare can do the job.

**R9 - An empty Pages project shares the production Worker's name.** `ironvane-preview` as a
Pages project has never had a deployment. Cleanup candidate only; **not deleted**.

**R10 - The staging Worker is a shell.** It is live, correctly isolated, and answers an honest 503
on every proxied path, but there is no staging API, no staging MCP service and no staging data
store behind it. Twelve of the fourteen acceptance areas in
[HOSTED-ACCEPTANCE-PLAN.md](HOSTED-ACCEPTANCE-PLAN.md) are therefore currently unexercisable
against it.

---

## 10. Exact missing access

Each item below is a read-only capability that does not exist on this host today. None of them
may be satisfied by pasting a token into a conversation; each is set up from the provider's own
login or the connector marketplace.

### 10.1 Railway

- **Needed:** a read-only listing of the project `renewed-freedom` and its services
  (`ironvane-api`, `ironvane-mcp`, `ironvane-web`), their environments, their deploy triggers,
  their volume usage, their current deployment ids and commit SHAs, and the **names** of their
  environment variables.
- **How to get it, either way:** the Railway CLI (`railway` is not installed here) logged in as
  the account owner, **or** a Railway API token with read access to the project, **or** a Railway
  connector installed from the marketplace. The CLI path (`railway status`, `railway variables
  --json`) is what `CUTOVER.md` G6 already prescribes.
- **Why it matters here:** it is the only way to confirm whether Railway still holds a copy of
  production data, and whether the deploy triggers really are off.

### 10.2 Render

- **Needed:** a read-only listing of the services `ironvane-api` and `ironvane-mcp`, their
  auto-deploy settings, the Blueprint `ironvane`'s Auto Sync setting, their current live deploy
  ids and commit SHAs, their disk usage, and the **names** of their environment variables.
- **How to get it, either way:** the Render API key with read scope (Render has no public CLI),
  **or** a Render connector installed from the marketplace.
- **Why it matters here:** it is the only way to verify risk R4 - whether a merge is still a
  production deployment - and the only way to read Render's live cost.

### 10.3 Supabase

- **Needed:** a read-only listing of the project `ironvane`: its project reference, its Edge
  Functions and their deployed versions, its migration history, the **names** of its function
  secrets, and its authentication settings (OAuth server, OAuth client and its redirect URIs, Site
  URL, Redirect URLs, branching state, and the state of the Vercel integration).
- **How to get it, either way:** the Supabase CLI (`supabase` is not installed here) logged in as
  the account owner, **or** a Supabase access token plus the project reference, **or** a Supabase
  connector installed from the marketplace.
- **Why it matters here:** it is the only way to verify risk R6, and the only way to read the
  Supabase plan's cost.
  The Supabase GitHub app's presence on the repository (section 3.6) is not a substitute for this
  access: it shows the integration is connected, not what it would do to a push to `main`.

### 10.4 Vercel

- **Needed:** a read-only listing of the project `opengym`: its domains, its current production
  deployment id, the value of `autoAssignCustomDomains`, the **names** of its environment
  variables per target, and the list of its deployments.
- **How to get it, either way:** the Vercel CLI (`vercel` is not installed here) logged in as the
  account owner, **or** a Vercel connector installed from the marketplace. Note that a second
  Vercel account now holds the old team-scoped branch alias, so the account that matters is the
  one that owns project `opengym` and `opengym-sage.vercel.app`.
- **Why it matters here:** `autoAssignCustomDomains` is the single value that decides whether a
  merge moves production traffic. It has been read as `false` at every promotion and turned back on
  by every promote; it is unverified right now.

### 10.5 Cloudflare

Cloudflare access is **sufficient** for the inventory and for the acceptance plan's isolation
work. Two gaps remain, both non-blocking:

- **Cost in currency.** The account subscriptions endpoint returns HTTP 403 to this session's
  scope. Reading an invoice needs the Cloudflare dashboard or a scope with billing read.
- **The Workers Builds configuration and the Worker source for the IronVane Workers.** The
  `opengym` Worker's build configuration is in a different account. The IronVane Workers have no
  build configuration attached (HTTP 404), so their source of truth is a local checkout outside
  this repository. Bringing that package into the repository - or at least naming its location -
  is what removes risk R2.

---

## 11. Corrections to INFRASTRUCTURE-AUDIT-2026-12-12.md

Read against the same account, the earlier audit is accurate on everything it covered. The
differences are these, with the evidence.

| # | The earlier audit says | Evidence now |
|---|---|---|
| 1 | The account has two Workers, `ironvane-preview` and `soren-ide-password-gate` | There are **three**. `ironvane-staging` was created 2026-12-12T03:14:07Z, after that snapshot. Not an error, a delta - and a significant one, because the staging Worker is the isolation anchor for the acceptance plan |
| 2 | `ironvane-preview` has "`ASSETS` only" as a binding, and "any API call it serves is proxied from inside the Worker rather than bound to a Cloudflare resource" | Correct about Cloudflare resources, but it understated the configuration: the Worker carries three plain-text variables by name - `PREVIEW_API_ORIGIN`, `PREVIEW_MCP_ORIGIN`, `PUBLIC_ORIGIN` - which point the proxy at the API, the MCP service and the Worker's own public origin. Those three names are what the staging Worker still holds as placeholders |
| 3 | "Workers requests per day, account-wide (both Workers)" with 561, 353, 76, 650, 632, 422, 73, 117, 162, 505 for 2026-12-01 to 2026-12-11 | **Not reproducible with a GET.** The only Workers usage endpoint reachable by GET is `/workers/observability/usage`, which counts observability events, not requests, and reports 0 for 2026-12-01 to 2026-12-09 and 443 for 2026-12-11. The earlier series most likely came from the GraphQL analytics API, which is a POST and was out of scope here. Both figures are recorded in section 2.7, each labelled with its metric. The audit's series may still be right for the metric it used; it cannot be confirmed from a GET-only pass |
| 4 | "Railway is unverified... This must be confirmed by a read-only listing before anything is consolidated or removed" | The conclusion was right, but Railway's existence is now verifiable from a source the audit did not use: GitHub's own deployment history records nine deployments created by `railway-app[bot]` into the environment `renewed-freedom / production` on 2026-11-28, and the repository's `docs/deployment/` files name the services `ironvane-api`, `ironvane-mcp` and `ironvane-web`. That is evidence a Railway project exists and holds a copy of production data. It is still not a live inventory, and the audit's recommended confirmation still stands |
| 5 | The Vercel row mentions only a plugin with no connected account | It omits what the repository itself records: `docs/deployment/ROLLBACK.md` names the live production Vercel project `opengym` and the production address `opengym-sage.vercel.app`, and that project's `autoAssignCustomDomains` is the setting that decides whether a merge moves traffic |
| 6 | The three deploy workflows "do not run on a merge, so merging to `main` publishes nothing" | Correct, and the audit did not explain why. Each of `pages.yml`, `docker-publish.yml` and `mirror.yml` carries `if: github.repository == 'DuarteSantos8/openGym'` - an upstream fork guard - so in this repository they always report "skipped" rather than never being triggered |
| 7 | (not covered) | The Cloudflare account is in the **Free Website** plan on both zones, and the account subscriptions endpoint returns HTTP 403, so the "no dollar cost is reported here" line holds for Cloudflare but no invoice could be read. GitHub Actions **secrets and variables are empty** in the repository and in all five environments. All five environments have **no protection rules** and no branch policy |
| 8 | "no plugin in the marketplace, no connected App" for Supabase, and "the project reference is not in the repository" | The project reference is indeed not in the repository, but it **is** discoverable: the Supabase GitHub app's check-run details URL on every pull request points at the Supabase project's integrations page, which carries the reference. The audit's statement was about the repository and is correct; the reference is simply not as private as the repository's convention assumes. The Supabase GitHub app is also installed and connected, which the audit did not record |

---

## 12. What this inventory does not cover

- The live state of Railway, Render, Supabase and Vercel (no access, section 10).
- Currency costs anywhere (Cloudflare's billing endpoint is 403 for this scope; the other four
  providers are unreadable).
- The source and build configuration of the IronVane Workers, which live outside this repository.
- Whether Render auto-deploy, Render Blueprint Auto Sync, Vercel `autoAssignCustomDomains`,
  Railway deploy triggers, Supabase branching and the Supabase-Vercel integration are currently in
  the state `CUTOVER.md` requires. Each is a dashboard or API read that needs section 10's
  access.
- The contents of any user account, workout or file. Nothing was read from the data stores and
  no live request was made that could write to one.

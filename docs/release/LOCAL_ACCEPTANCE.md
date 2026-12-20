# Local and staging acceptance: HSTS, restore, tenant isolation, accessibility

What was run on this machine, what it showed, and what still needs a hosted environment, a device or a person. Every identity and every record here is synthetic. Nothing here is a merge, deploy or release approval, and none of it replaces the owner gates in [OWNER_DECISIONS.md](OWNER_DECISIONS.md).

Revisions: the Worker tests and one isolation run were at `main` `439301272`. A second isolation run and the accessibility run were at `2575e9936`, the head of #326, which adds the unfinished-delete follow-ups in `api/server.js`, `api/share-log.js` and `api/token-activity.js`. Machine: Windows, Node 24.23.0; CI uses Node 26. Hosted reads on 2026-12-20, about 20:57 UTC, were unauthenticated `GET` and `HEAD` requests only.

## 1. HSTS and the security headers

| Where | Command | Result |
|---|---|---|
| Local | `node --test cloudflare/worker.test.mjs cloudflare/ironvane-preview/worker.test.mjs` | 25 tests, 25 passed |
| Staging | `curl -sI https://ironvane-staging.sorensadr.workers.dev/<path>` for `/`, `/sw.js`, `/nope-xyz.js`, `/api/health`, `/mcp/health`, `/.well-known/openid-configuration` | step 1 of the ladder on every response |
| Production | `curl -s -D - -o NUL https://ironvane.sorensadr.com/` and `/api/health` | no `Strict-Transport-Security` |

- **Local.** The Worker tests cover HSTS on proxied, Worker-served, fallback and error responses, https-only HSTS, no `preload`, and that `frontend/public/_headers` carries the same value as the router.
- **Staging.** Every response checked carried `Strict-Transport-Security: max-age=86400; includeSubDomains`, and `/` carried the full asset CSP with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`. Step 1 of the ladder in [SECURITY-HEADERS.md](../../cloudflare/ironvane-preview/SECURITY-HEADERS.md) is therefore already live on the staging Worker.
- **Production.** Still no HSTS on `/` or `/api/health`. Prepared, not deployed, as the records say.
- **Open.** The staging alias's HTML carried no `X-Robots-Tag`. The Worker sets `noindex` on what it serves from a `*.workers.dev` host, but an asset hit is served by the platform without invoking the Worker, and the `_headers` rule for workers.dev did not apply to this alias. [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md) step 5 asks for noindex on Worker aliases, so this needs a decision. Nothing was changed here.
- **Open.** Raising the value to `31536000`, the soak, and the production deploy are owner decisions. Rollback does not clear HSTS a browser has cached.

## 2. Restore

Not run on this machine. There is no PostgreSQL client or server and no Docker, and WSL does not start (`wsl -l -q` answers `REGDB_E_CLASSNOTREG`).

The local rehearsal is ready: `bash test/check.sh ironvane_recovery_test` from `docs/deployment/billing-review-recovery/`, with PostgreSQL 17.12 on the path and a new, empty, disposable database of that name. It uses the real migration and recovery files with 17 synthetic accounts. The 2026-12-15 rehearsal named in [that README](../deployment/billing-review-recovery/README.md) is a historical observation, not current evidence. The hosted backup restore drill stays with O1.

## 3. Tenant isolation

`scripts/acceptance/two-account-isolation.mjs` checks account isolation with two synthetic accounts. Each invocation starts a new local API with its own temporary data directory and removes the directory on teardown.

```
node scripts/acceptance/two-account-isolation.mjs --spawn api
```

- **Local result: 12 of 12 passed**, at `main` `439301272` and again at `2575e9936`. A's state, image, activity file and token were invisible to B; B's write naming A's revision was refused with 409 and left A unchanged; a token read only its own account; a token was not a session; B was refused both admin views; a signed-out request was refused.
- **Hosted isolation: not tested.** The probe only accepts `--spawn <api-directory>`; it does not accept external URLs, origins, or session cookies. The historical staging observations below are read-only and separate from the probe.
- **Not covered.** The MCP service (the MCP suite covers binding to profile and scope), Supabase row-level security (the offline tests prove nothing about hosted RLS), delegated trainer access beyond the admin views, and shared-library files.

## 4. Accessibility

```
npm.cmd run test:e2e -- --project=chromium --project=iphone-webkit a11y.e2e.mjs active-session-accessibility.e2e.mjs
```

**32 passed** (16 on Chromium at 390x844, 16 on the iPhone 13 WebKit profile) in 1.3 minutes, against the local production build of `2575e9936`, with synthetic English guest fixtures, reduced motion, and a failure if any request leaves the machine. The axe gate fails on serious or critical violations of WCAG 2.1 A and AA; it does not fail on moderate or minor ones.

Not covered: physical devices, screen readers, zoom and large text, contrast across charts, other languages, and Safari 15.5 itself. A WebKit profile is not Safari.

## Staging is no longer what the inventory describes

[INFRASTRUCTURE-INVENTORY.md](../next/INFRASTRUCTURE-INVENTORY.md) and [HOSTED-ACCEPTANCE-PLAN.md](../next/HOSTED-ACCEPTANCE-PLAN.md) say the staging Worker's origins are placeholders, so every proxied path answers 503. Read-only requests on 2026-12-20 showed otherwise:

| Request to the staging Worker | Answer |
|---|---|
| `GET /api/health` | `{"ok":true,"writable":true}` |
| `GET /api/config` | label `IronVane Staging`, web origin `ironvane-staging.sorensadr.workers.dev` |
| `GET /mcp/health` | `{"ok":true,"version":"0.4.0"}` (production answers `0.3.0`) |

A staging API and a staging MCP now answer behind the staging Worker, and the API reports the staging host as its origin, which is what a separate staging API would answer; the production API reports its own host. That is consistent with isolation, not proof of it. The data store, the identity project, the entitlement key, the billing mode and the deploy triggers behind it were not read, and cannot be read without the owner's access.

Before any staging acceptance session: read back who configured this, from which revision and against which services (obligation P6), then update the inventory and the plan. Factory wrote nothing to staging.

## What none of this proves

- That the production build is deployed, or that production serves HSTS.
- That a hosted backup restores, or that hosted row-level security isolates two accounts.
- That a physical device, a screen reader or Safari 15.5 works.
- That the 25-language unfinished-delete notice reads correctly to a native speaker.

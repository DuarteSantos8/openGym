# Production release, 2026-12-24

The owner gave written approval in chat on 2026-12-24 ("Soren says deploy ... ship the certified candidate as-is, do not
wait for #356"). This page records what was done, in the [README release order](../../deployment/restore-tests/README.md#order-for-the-release),
with the evidence for each step. Times are UTC. No credential, user row or backup content appears here.

## Candidate

| | |
|---|---|
| Commit | `ef3174f9240036233c3b560c8fae573fec391da3` (main: the #357 merge plus #360) |
| Application tree | identical to `15bf60257`, where every CI suite was green |
| Production web build | digest `5b27d6f310a7034e45e651ede367680697d642807bf13ab794298c26651626e6`, entry `assets/index-LLbaYz2D.js` (local build and CI build agree) |

## The way back, recorded before any change

| Part | Before the release |
|---|---|
| Web Worker `ironvane-preview` | version `20f08d6f-f212-46ee-b638-2b7a74086931` (2026-12-11), entry `assets/index-BEAib7ZS.js` |
| API, Render `ironvane-api` | commit `a71f7318`, deploy `dep-dcarmlt9el5s73agat50` |
| MCP, Render `ironvane-mcp` | commit `9224fd0d`, deploy `dep-dcat61p7lnhs73coo11g`, `/mcp/health` 0.3.0 |
| `delete-account` / `export-account` | version 5 / version 4, verify_jwt off |
| Database | 4 migrations, newest `20261123031720` |

## Steps

| README step | Done | Evidence |
|---|---|---|
| 0 Supabase GitHub integration | **Not re-checked** (dashboard-only); nothing auto-deployed during the release: migrations were applied by hand and the function versions moved only when deployed below | |
| 1 The way back | recorded above, 01:22 | Cloudflare, Render and Supabase connectors |
| 2 Backups | **Owner-only, not done**: training-data copy B needs the owner's SSH key on Render; the same-day Supabase backup is a dashboard action | |
| 3 Kit files 0, 1, 1b | 0: zeros. 1 (export-before, 01:25): entitlements 0, subscriptions 0, rows the migration changes 0; `ops_backup` tables created, RLS on. 1b after migration 1: every must-be-0 count 0 | `execute_sql`, production project `krpnvhygxvupniurqytj` |
| 4 Four migrations | applied 01:26 to 01:28, each recorded in `supabase_migrations.schema_migrations`: `20261213094500`, `20261213120000` (kit 2 after it: rows changed 0, planned 0), `20261216130000`, `20261218151000`. Versions now 8 | fingerprint before 01:25:32 and after 01:28:55: row counts identical (8 users, 8 profiles), row hashes identical (`8250ebc6…`), policies, user grants and row-security unchanged; columns, functions, triggers and constraints changed as the migrations say |
| 5 Edge functions | `delete-account` → version 6, `export-account` → version 5, both from the candidate's six files, verify_jwt off. Smoke: POST without a session → 401 `unauthorized` on both | `deploy_edge_function` |
| 6 API | Render deploy `dep-dcm7cht9el5s7386470g`, live 01:33:50; `/api/health` `{"ok":true,"writable":true}` after a brief 502 during the swap | see the note on the commit below |
| 7 MCP | Render deploy `dep-dcm7dgl9el5s73868200`, live 01:35:54; `/mcp/health` `{"ok":true,"version":"0.5.1"}` | |
| 8 Web | workflow run [51483733471](https://github.com/sorensadrgit-art/openGym/actions/runs/51483733471): plan ok, build ok (digest matches), `cloudflare-production` approved 01:38:04, deploy ok 01:38:37 → Worker version `1ba4eaf4-e2bd-4bf8-b01c-6192aab48aec`, deployment `955e6347`, 100 % | the run's last step is red, see below |

**Render built `c3378db4`, not `ef3174f92`.** Render deploys the head of `main`, and #356 (Kinetic Iron) was merged by
the owner at 01:27:35, five minutes before the API deploy was triggered. `git diff ef3174f92 c3378db4 -- api mcp render.yaml`
is empty, and the one `frontend/src/lib` file #356 touched (`accent.js`) is not among the 32 lib files the MCP server imports,
so both images are byte-for-byte the certified code. The web build was pinned to `ef3174f92` by the workflow's `ref` input.

**The web run's last step failed on `robots.txt` only.** The zone's Managed robots.txt prepends Cloudflare's crawler
rules to the file the Worker serves; the byte-for-byte check could never match. The build's rules are present at the end of
the live file. Fix with a test: PR #362. Nothing was rolled back (that step is skipped on `deploy`).

## Production after the release, 01:41

| Check | Result |
|---|---|
| Entry script | `assets/index-LLbaYz2D.js`; live bundle sha256 equals the local production build |
| Placeholder Supabase reference in the bundle | 0 (was present in `index-BEAib7ZS.js`) |
| `beacon.min.js` in the page | 0 |
| `Cache-Control` | page `no-cache, must-revalidate, no-transform`; assets `public, max-age=31536000, immutable` |
| Security headers | CSP, HSTS, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` present |
| `/api/health`, `/mcp/health` | ok, 0.5.1 |
| `/api/oidc/start?mode=web` | 302 to `https://krpnvhygxvupniurqytj.supabase.co/auth/v1/oauth/authorize` |
| `/api/me` without a session | 401 |
| `/sw.js`, `/manifest.json` | 200, 200 |
| Security advisor | 7 INFO "RLS enabled, no policy" (3 new public billing tables and the 4 `ops_backup` snapshots, all service-role only); no WARN or ERROR |

### Live sign-in, browser, 01:44

Landing → "Sign in or create account" → age gate "18 or older" → `#/account` e-mail form. Submitted a throwaway address
(`acceptance-probe@example.invalid`) with a wrong password: the page POSTed to
`https://krpnvhygxvupniurqytj.supabase.co/auth/v1/token` and showed "That email or password is not right." So the live
form reaches the production Supabase project and renders its answer. No account was created and no real user was used; a
signed-in journey on production is the owner's, with their own account.

Not seen in this browser: the service worker (the in-app pane registers none; `/sw.js` serves 200 publicly).

## Gates this changes

G14 PASS (production build made and matched), G21 production rollback path recorded (still not executed), G26 PASS (written
approval 2026-12-24 for `ef3174f92`). G16, G17, G18, G19, G20 and G22 are unchanged and remain open; see
[OWNER-ACTION-PACKET.md](OWNER-ACTION-PACKET.md).

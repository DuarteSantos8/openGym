# Security and privacy report, candidate `eb87000f` + this branch, 2026-12-23

Scope: source review of `api/`, `mcp/`, `cloudflare/ironvane-preview/`, `supabase/`, the built bundle, the production
and staging hosts (read-only, public endpoints and the owner's provider connectors), dependency audit. No active exploit
testing against production. OWASP and STRIDE used as checklists, not as certification.

## Findings

| # | Severity | Surface | Finding | Status |
|---|---|---|---|---|
| S1 | HIGH | Sign-in throttle, hosted | The API behind the Worker sees only the Worker's egress address (`TRUST_PROXY` unset on Render; `CF-Connecting-IP` is the Worker, not the visitor). Every visitor shares a few throttle buckets, so one client can pause sign-in for everyone (documented as a known limit in `docs/next/CLOUD-SERVER.md`) | **FIXED in code**, this branch: `cloudflare/ironvane-preview/src/router.js` `forwardVisitor` implements the reviewed proxy-secret pattern (drops client `X-Proxy-Secret`, vouches for `CF-Connecting-IP` when `TRUST_PROXY_SECRET` is set). 3 Worker tests, red then green. **Hosted activation is owner-only** (secret on Worker and API, staging first): OWNER-ACTION-PACKET A4 |
| S2 | MEDIUM | `POST /api/tokens`, `POST /api/oauth/approve`, `POST /api/calendar`, `POST /api/inbox/address` | Session checked before `await readBody`, not after: a sign-out of every session (`POST /api/logout/all`) that lands while the body is in flight still ends in a new scoped token, OAuth grant, calendar feed or upload address. `PUT /api/data` already rechecked. The inbox route (the fourth `createToken` caller, `api/inbox-routes.js`) was found by the independent review pass | **FIXED**, this branch: one recheck line per route, as `PUT /api/data`. Regression test `api/test/server-token-session-recheck.test.js` (raw-socket split body, 6 tests, red then green for tokens, calendar and inbox; the OAuth approve recheck shares the pattern and has no split-body test of its own) |
| S3 | MEDIUM | Production bundle | `assets/index-BEAib7ZS.js` inlines `https://preview-placeholder.supabase.co` and a placeholder publishable key; that host does not resolve, so hosted sign-up cannot work today | Not a defect of the candidate: the deploy workflow builds production with `OPENGYM_CLOUD_RELEASE=production` and the real `VITE_SUPABASE_*` secrets, and `check-cloud-bundle-config` refuses a placeholder. Cleared by the production release itself (G26) |
| S4 | MEDIUM | Production HTML | `Cache-Control: public, max-age=0, must-revalidate` without `no-transform`; Cloudflare RUM (`auto_install`) injects `static.cloudflareinsights.com/beacon.min.js` into HTML. Observed in a real browser: the CSP blocks the script (console error), no third-party request completes | Candidate sends `no-cache, must-revalidate, no-transform` on HTML (`router.js`, `_headers`; commits 59e4d22/e9ec116) and `check-privacy-headers.test.mjs` guards it. Zone setting "Web Analytics auto-install" is the owner's; turning it off is recommended but is a production setting change: OWNER-ACTION-PACKET A5 |
| S5 | LOW | Production HTML | No `Strict-Transport-Security` on production; staging sends it | Candidate Worker sends HSTS (`HSTS` export in `router.js`, tested). Cleared by the release |
| S6 | LOW | Zone | `min_tls_version` 1.0, `always_use_https` off on the zone (owner settings) | Report only. Recommended: TLS 1.2 minimum and Always Use HTTPS. Not changed |
| S7 | LOW | Self-hosted nginx | Calendar feed tokens appear in nginx access logs (URL path) | Documented limit of the self-hosted edition; hosted edition proxies through the Worker, which does not log paths. No change |
| S8 | LOW | Sessions | `POST /api/logout` ends only the cookie's session, not a paired bearer; `logout/all` does. Account delete needs no recent sign-in beyond the owner proof | Design as documented; no change |
| S9 | LOW | API memory | Rest-timer push `next` string is unbounded per subscription | Bounded by the per-profile subscription limit; no change |
| S10 | INFO | Other session routes after `readBody` | 17 more session routes read a body without a recheck (password, email, passkeys, device-link before its own recheck, media sweeps, push, activity). None mints a credential except `passkeys/verify`, whose challenge is bound to the user and single-use | Listed for a follow-up; not a launch blocker |
| S11 | INFO | Proxy secret reaches MCP | The Worker vouches the visitor address to both origins; the MCP service never reads the secret. Sending it only to the API would expose it to one service fewer | Reviewer note; left as documented in `CLOUD-SERVER.md`. Railway's own `X-Forwarded-For` handling is unverified: do the two-network check on staging before relying on S1 |

## Controls verified sound (source + tests)

Constant-time session comparison; CORS allow-list with no credentials; WebAuthn challenges single-use and user-bound;
scoped tokens stored hashed, revocable, logged; PKCE and redirect checks on the OAuth routes; OIDC issuer, audience,
nonce and `at_hash` checks; MCP rechecks token scope on every call; edge functions verify the bearer themselves
(`verify_jwt` off by design); CSRF by `Sec-Fetch-Site` then Origin, with the alias list (section 5.1 of the contract,
line references rechecked by test); CSP with no scheme sources; service worker caches only same-origin assets; no
analytics or third-party request from the app (e2e asserts zero external requests; the UI audit saw 0 external requests
across 80 page loads).

## Supabase (production, read-only via connector)

RLS on `profiles`, `customers`, `subscriptions`, `entitlements`, `webhook_events`, `content_items`; own-row SELECT
policies, profiles own-row UPDATE, `webhook_events` service-role only (intended, advisor INFO). `handle_new_user`
SECURITY DEFINER, `has_entitlement`, `touch_updated_at`. Security advisor: 1 INFO, 0 WARN/ERROR. Staging project
`bdcxmnjcohvufgzweuzt` not visible to the connector (other organisation); its public auth settings: email sign-up
enabled, autoconfirm off.

## Dependencies

`npm audit --omit=dev` in `frontend`, `api`, `mcp` and the root: 0 vulnerabilities each (log `npm-audit.log`).

## Tenant isolation

`node scripts/acceptance/two-account-isolation.mjs --spawn api`: 12 passed, 0 failed (local API, synthetic accounts).
Offline Supabase policy tests: 72 passed. Hosted two-account check: NOT RUN (needs staging users, G17).

## Privacy and legal consistency (G22, G23)

13 `[LAWYER:` and 3 `[CONFIRM:` marks remain in `frontend/src/lib/cloud/legal-text.js`; the pages stay hidden while
`VITE_LEGAL_EFFECTIVE` is unset in production (`draft` on staging). `AUDIT_IP`, `LIBRARY`, `TRAINERS` are absent from
the live API environment (Render connector, names only), so the three `[CONFIRM:` facts hold today. Media and exercise
content stays marked as drafts. No legal conclusion is asserted here.

# Security headers: HSTS + proxied-response headers

Status: **prepared, not deployed.** This note is the deploy/verify/
rollback record for the change; deploying it is a production deploy
(`wrangler deploy -c wrangler.toml --env production`, see README.md)
and needs the owner's go-ahead plus working Cloudflare auth.

## Why

A 2026-12-11 production audit found:

- **No HSTS anywhere** on `https://ironvane.sorensadr.com`.
- Proxied responses (`/api/*`, `/mcp`, `/.well-known/*`) carried **no**
  `X-Frame-Options`, CSP, or `X-Content-Type-Options` — the Worker
  passed upstream headers through and added none, and the Render
  API/MCP don't send them on those routes. Static assets already had
  the full set via `frontend/public/_headers`.

## What changes when this deploys

Two places, because asset hits never invoke the Worker
(`run_worker_first` covers only proxied paths):

1. **`src/router.js`** — every Worker-touched response gains:
   - `Strict-Transport-Security: max-age=86400; includeSubDomains` (rollout step 1, below)
     (https requests only; local http dev is untouched).
   - Proxied responses additionally: `X-Frame-Options: DENY`,
     `X-Content-Type-Options: nosniff`,
     `Referrer-Policy: same-origin` **only if upstream sent none**
     (OIDC's `no-referrer` is preserved), and
     `Content-Security-Policy: frame-ancestors 'none'` **only if
     upstream sent none** (media's `default-src 'none'; sandbox` is
     preserved). Worker-generated 502/503 JSON gets the same set.
   - SPA fallback and asset 404s gain HSTS (they already had
     X-Frame/nosniff/referrer, HTML also the full CSP).
2. **`frontend/public/_headers`** — `/*` gains the same
   `Strict-Transport-Security` value, covering platform-served static
   assets. Requires a frontend rebuild so the new `_headers` lands in
   `frontend/dist` before deploying.

Nothing else changes: routing, origins, status codes, bodies,
`Set-Cookie`, cache headers, and the no-CORS-added rule are untouched.
The 502 body error string changes from `preview-upstream-unreachable`
to `upstream-unreachable` (no client reads it; verified by grep).

## HSTS rollout ladder (owner decision, 2026-12-11)

First production rollout starts **short**, then raises:

1. **Step 1 (this change): `max-age=86400; includeSubDomains`, no
   preload** — in both `src/router.js` and `frontend/public/_headers`.
   Deploy, run the verification below plus the owner's sign-in
   round-trip, and soak at least 24 hours (one full max-age) with no
   https/subdomain breakage.
2. **Step 2 (separate change + separate deploy approval): raise both
   files together to `max-age=31536000; includeSubDomains`**, still no
   preload. `31536000` is the standard production value and the minimum
   preload lists accept, should preload ever be wanted.
3. **Preload: not planned.** It bakes the host into browser-shipped
   lists and is effectively irreversible on any useful timescale. It is
   not needed for HSTS to work; revisit only after step 2 has soaked
   for months, as its own decision.

Why start short: HSTS is cached by each browser for `max-age` from the
last response it saw. Rolling back the Worker does **not** un-send
HSTS to browsers that already received it — they keep forcing https
(which production serves anyway). A 1-day first step bounds that
exposure while the header set is new in production.

- `includeSubDomains`: covers any `*.ironvane.sorensadr.com` host.
  Before deploying, confirm no http-only service lives on a subdomain
  of `ironvane.sorensadr.com` (none is known; the zone's other hosts
  are outside this subdomain and unaffected). Note HSTS is per-host:
  this does not force https on `sorensadr.com` itself or siblings.

## Risks

- **Framing:** `X-Frame-Options: DENY` + `frame-ancestors 'none'` on
  proxied responses means no site can iframe `/api/*`, `/mcp`, or
  discovery documents. Nothing legitimate does (the SPA is same-origin
  and is served from assets, which already deny framing). OAuth
  consent is an SPA page, not an API response, so connector sign-in is
  unaffected; discovery/token endpoints are fetched, not framed.
- **CSP on proxied:** `frame-ancestors` only — no `default-src`, so
  JSON parsing, MCP transport, and OAuth flows see no new resource
  restrictions. Upstream CSPs win where present.
- **Referrer:** only filled in when absent, as `same-origin` (the
  value assets already send). OIDC/integration redirects keep their
  stricter `no-referrer`.
- **nosniff:** proxied responses already carry correct content types
  from upstream; media already sent nosniff. A mislabelled upstream
  response would now be blocked instead of sniffed — that is the
  point, and no such route is known.

## Verification after deploy

Read-only checks (no writes, no auth needed):

```sh
for p in / /api/health /mcp/health /.well-known/openid-configuration \
         /.well-known/oauth-protected-resource /sw.js /nope-xyz.js; do
  echo "== $p"
  curl -sI "https://ironvane.sorensadr.com$p" | grep -iE \
    '^(HTTP|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|content-security-policy|cache-control)'
done
curl -s https://ironvane.sorensadr.com/api/health   # {"ok":true,...}
curl -sI https://ironvane.sorensadr.com/api/oidc/start | grep -iE \
  '^(HTTP|location|referrer-policy|set-cookie)'     # 302, no-referrer kept
```

Expected: HSTS on **every** response above; proxied paths also show
DENY/nosniff/`frame-ancestors 'none'`; `/` keeps the full asset CSP;
OIDC start keeps `Referrer-Policy: no-referrer` and its
`__Host-gymoidc` cookie. Then the owner's sign-in round-trip and one
MCP connector call as the authenticated smoke test.

Local proof before deploy:
`node --test cloudflare/ironvane-preview/worker.test.mjs`
(header presence, upstream preservation, https-only HSTS, error-path
headers are all covered).

## Rollback

- Record the pre-deploy production version first
  (`wrangler deployments list -c wrangler.toml --env production`).
  The 2026-12-11 record names version
  `20f08d6f-f212-46ee-b638-2b7a74086931` as production — **re-verify
  in the dashboard** before relying on it; it may no longer be current
  by deploy time.
- Roll back with `wrangler rollback -c wrangler.toml --env production`
  (previous version) or redeploy the named prior version from the
  dashboard. Custom domain and origins are untouched by rollback.
- HSTS caveat above: rollback stops *new* HSTS headers; browsers that
  already cached the policy keep it until `max-age` expires — at most
  1 day at step 1, which is exactly why step 1 is 86400. Since
  production is https-only already, this should never need undoing.

---

# Edge-injected Web Analytics beacon: no-transform on HTML (2026-12-22)

Status: **prepared, not deployed.** Deploying is the production deploy
step (README.md); until then the beacon markup is blocked from running
by the existing CSP (below), but it is still injected into production
HTML, which the no-telemetry charter does not allow.

## What was observed (2026-12-22, read-only probes)

- `https://ironvane.sorensadr.com/` served to a **browser User-Agent**
  carries an extra final line after the built HTML: a
  `<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v84a…"
  integrity="sha512-…" data-cf-beacon='{"version":…,"token":…,"r":1,"spa":2}'>`
  tag. The same URL fetched with curl's default User-Agent has **no**
  such line — bot-like agents are skipped by the injection. No tracker
  script was ever fetched or executed by these probes; the probe reads
  the raw HTML text only.
- `https://ironvane-staging.sorensadr.workers.dev/` (same app, same
  build pipeline) has **no** beacon under any User-Agent: the staging
  host is outside the `sorensadr.com` zone.
- No commit in the repository has ever contained `cloudflareinsights`,
  `beacon.min.js` or `data-cf-beacon` (pickaxe search across all
  refs). The beacon is injected at the Cloudflare edge.
- The zone setting `rum` for `sorensadr.com` reads `on` (read-only
  provider check by the Hermes review, 2026-12-22): Cloudflare Web
  Analytics **automatic setup**, which per the official FAQ injects the
  JS snippet into HTML on all pages under the zone. No Cloudflare API
  credential was available to the Droid session to re-read it
  independently; the raw-HTML evidence above is.
- The enforcing CSP served with production HTML
  (`script-src 'self' …`) does **not** include
  `static.cloudflareinsights.com`, so browsers refuse to execute the
  injected beacon. No telemetry transmission has been shown; the markup
  still violates the policy, and a future CSP relaxation would let the
  beacon run silently.

## The change (this branch)

Add `no-transform` to the Cache-Control of every HTML response:

1. `frontend/public/_headers` — `/` and `/index.html`
   `Cache-Control: no-cache, must-revalidate, no-transform`
   (platform-served asset hits; a frontend rebuild is required so the
   new `_headers` lands in `frontend/dist`), plus the same rule for
   every secondary HTML page shipped from `public/` (`/forge/index.html`
   today — found in review: the entry rules did not cover it;
   `check-privacy-headers.test.mjs` enumerates the shipped pages from
   the filesystem, so a page added without the rule fails CI).
2. `src/router.js` — the SPA-fallback shell the Worker serves sends the
   same value, and **proxied HTML** (a `text/html` answer from the
   API/MCP/discovery upstream) gets `no-transform` appended to its
   upstream Cache-Control: it is still served from IronVane's origin,
   so the zone would inject the beacon into it like into any other
   HTML. JSON and media proxied responses are unchanged.

Per the official Cloudflare Web Analytics FAQ, a `Cache-Control` with
`no-transform` means "Cloudflare proxy will not be able to modify the
original payload", so the beacon is not automatically injected. This is
scoped to IronVane's own responses only: no zone setting is touched,
and other hostnames/apps in the zone keep their current behavior. The
other effect of `no-transform` is to forbid edge rewrites of these
responses (Rocket Loader, Auto Minify, email obfuscation, Zaraz) —
none is in use on IronVane.

`worker.test.mjs` pins the Worker-served header, the `_headers` rules
and the CSP's beacon exclusion, and rejects broad `script-src` values
(`https:`, `http:`, `*`); `frontend/scripts/check-privacy-headers.test.mjs`
pins the entry HTML and `_headers` for known tracker markers, requires
a no-transform rule for every shipped HTML page, and runs upstream's
optional umami build transform both ways — with `VITE_UMAMI_*` set the
injected tag must be flagged by the denylist, and the default build
(no vars) must inject nothing. Synthetic-fixture cases prove the checks
flag a real beacon, not pass vacuously.

### Stale service-worker copies (review question)

`frontend/public/sw.js` caches under `opengym-rt-__BUILD__`, where the
stamp carries the **build hash** (vite.config.js `swStamp`), so every
deploy starts a fresh cache and drops old copies; and the Cache API
stores full `Response` objects, so a copy served from cache keeps the
CSP headers it was served with (the CSP blocks the beacon script even
in a pre-deploy copy). No additional versioning is needed for this
change; the deploy itself invalidates the old HTML.

## Verification after deploy (read-only)

```sh
# A browser UA is required: the injection skips bot-like agents.
curl -s -A "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" \
  https://ironvane.sorensadr.com | grep -c cloudflareinsights   # expect 0
curl -sI -A "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" \
  https://ironvane.sorensadr.com | grep -i '^cache-control'      # expect no-transform
```

Then the same fetches for a deep link (`/plan`) and `/index.html`, and
the owner's clean-browser network-log check (no request to
`static.cloudflareinsights.com` or `/cdn-cgi/rum`).

## Rollback

Revert the two `no-transform` values (or redeploy the previous Worker
version and rebuild without the `_headers` change) and the zone's
automatic setup injects the beacon again. Fully reversible; nothing is
changed outside IronVane's own responses.

## Owner alternative or complement (dashboard, no code)

Cloudflare Web Analytics is managed **per site (hostname)** in the
dashboard: Web Analytics → Manage site for the zone's site →
"Advanced options → Add rule" can scope injection by hostname and
path, and the site setting itself offers Disable. Adding an exclusion
rule for `ironvane.sorensadr.com` (or a separate Disable for it) stops
the injection without touching other hostnames. Rollback is removing
the rule. Choose this instead of, or in addition to, `no-transform`
if zone-side control is preferred; it is a production configuration
change, so it is the owner's action to make, and the dashboard's
current rules for the zone (which other hostnames are covered, if
any) were not readable from this session.

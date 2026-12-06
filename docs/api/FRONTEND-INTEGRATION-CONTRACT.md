# Frontend integration contract: the openGym API

Status: audit document, derived from the code at `main` `a4d830df7` (merge of PR #172).
Machine-readable twin: [`endpoints.json`](endpoints.json) (one object per route).

This contract describes what the backend does, read from the handlers, not from `api/openapi.yaml`.
Where the two disagree, section 13 lists it. Every endpoint entry cites the handler as
`file:line`. Lines refer to commit `a4d830df7`.

Contents

1. Scope and evidence
2. Deployment topology and base URLs
3. Request and response conventions, error shape
4. Authentication
5. CSRF and CORS
6. `GET /api/config` by state
7. Profile sync semantics
8. Media uploads and `X-OpenGym-Account`
9. Rate limits and `429`
10. MCP endpoints and OAuth discovery
11. Versioning and compatibility rules
12. Endpoint reference (generated, 175 routes)
13. `api/openapi.yaml` drift
14. Observations for frontend work (no code changed)
15. Verification log

---

## 1. Scope and evidence

- **Route table.** `api/server.js` dispatches through a `routes` object keyed `'METHOD /path'`
  (`api/server.js:2573`). It merges route objects from other modules:
  `passwordRoutes` (`api/server.js:1629`, only with `PASSWORD_LOGIN`), `passkeyRoutes`
  (`api/server.js:2007`), the OIDC routes (`api/oidc/routes.js:148`), the scoped-token block
  (`api/server.js:3041`, which also holds the MCP connector's OAuth routes, `api/server.js:2471`),
  `coachRoutes` (`api/coach/routes.js:50`), `integrationRoutes` (`api/integrations/routes.js:26`),
  the trainer routes (`api/trainers/routes.js:109`, `api/trainers/dashboard-routes.js:120`),
  the library (`api/library/routes.js:126`, `api/library/moderation.js:63`) and `mediaRoutes`
  (`api/server.js:2285`). The dispatcher (`api/server.js:3761`) maps six templated paths onto
  their keys (`api/server.js:3811-3821`).
- **Count.** 175 distinct `METHOD /path` keys. With every flag on they are all served. A key that
  a disabled feature removes answers `404 {"error":"not found"}`.
- **Not API routes.** `watch-relay.js`, `device-link.js`, `media.js`, `oauth.js` and `tokens.js`
  hold logic only. Their routes live in `api/server.js`. `/mcp` belongs to the separate MCP
  container (`mcp/src/http.js`), described in section 10. It is not in `api/openapi.yaml`.
- **Web client.** `frontend/src/lib/api.js` is the transport (`api()` at `frontend/src/lib/api.js:61`,
  `apiBlob` at `:165`, `apiUpload` at `:221`). Feature wrappers live in `frontend/src/lib/*-api.js`,
  `frontend/src/store/useStore.js` (sync) and `frontend/src/lib/media-sync.js` (media). The
  "Web client" line of each endpoint comes from a scan of `frontend/src` for literal API paths
  (tests excluded). 156 of the 175 routes have a web-client caller. The other 19 are called by
  the phone shell, the MCP server, the Zepp watch, calendar apps, identity providers or assistants.
  Section 14 lists them.
- **Runtime evidence.** Two API instances ran from this branch on `127.0.0.1` (ports 185xx), each
  with an empty temporary `DATA_DIR` and synthetic accounts. One ran with defaults. The other ran
  with `PASSWORD_LOGIN`, `MCP`, `LIBRARY`, `TRAINERS` and OIDC against the repository's test
  provider (`api/test/mock-oidc.mjs`). Section 15 lists what was exercised. Nothing was sent to a
  production host.

## 2. Deployment topology and base URLs

| Deployment | How the browser reaches the API | Origin rules |
|---|---|---|
| Hosted web app (Vercel) | Same origin. `frontend/vercel.json` rewrites `/api/:path*` to the external API service (Render today, see `docs/deployment/ARCHITECTURE.md`), with `x-vercel-enable-rewrite-caching: 0` on `/api/:path*`. There is no rewrite for `/mcp` or `/.well-known/*` yet. `docs/deployment/ARCHITECTURE.md:27-31` recommends adding them before the `/api` rule. | API `ORIGIN` must be the Vercel production origin, and `RP_ID` its host. Passkeys, the OIDC callback, CSRF and calendar URLs all derive from `ORIGIN`. |
| Self-hosted (Docker) | Same origin. The `web` nginx container serves the app and proxies `${BASE_PATH}/api/` (body cap 5 MB, `web/nginx.conf.template:44-48`), `${BASE_PATH}/api/media/` (cap `MEDIA_UPLOAD_MAX`, default 112m, `:135-136`), `${BASE_PATH}/mcp` (1 MB, 120 s, `:90-100`) and the OAuth discovery documents (`:110`). | The same as hosted. `TRUST_PROXY=1` makes the throttles read the client address from proxy headers. |
| Subpath install (`BASE_PATH`) | The client derives its API base from `location.pathname` (`frontend/src/lib/app-base.js`). Every call is `appBase() + '/api/...'`. | Discovery also answers under the path-insertion forms (`api/server.js:2462`). |
| Paired phone app (Capacitor) | Absolute base, chosen at pairing (`setRemoteAuth`, `frontend/src/lib/api.js:25`). Every request carries `Authorization: Bearer <session token>`. Optional `CF-Access-Client-Id`/`-Secret` go only to the origin they were entered for (`:26-34`). Android may retry on its native HTTP stack, which bypasses WebView CORS (`:100-120`). | WebView origins are `https://localhost`, `capacitor://localhost` and `http://localhost` (`api/server.js:3747`). The phone is cross-origin to the API, so it never uses the cookie. |
| Phone background check | The native NudgeCheck plugin calls `GET /api/nudge-check` with the same base and headers (`remoteAuth()`, `frontend/src/lib/api.js:38`). | — |

The web client has only two timeouts: 20 s for a GET and 60 s for anything else
(`frontend/src/lib/api.js:48-49`). The client treats any 2xx body that is not JSON as an error
(`bad-response`, `:122-131`): a proxy or SPA fallback that answers `/api/*` with HTML is not a success.

## 3. Request and response conventions, error shape

- **Bodies.** Every route that reads a body requires `Content-Type: application/json`, with any
  charset. Any other type gets `415 {"error":"content-type must be application/json"}`
  (`api/server.js:1034`). An empty body counts as `{}`. Invalid JSON, or JSON that is not an
  object, gets `400 {"error":"invalid json"}` (`:1039-1043`). The cap is 5 MiB, then
  `413 {"error":"body too large"}` (`:150`, `:1019`). Each request has 5 minutes to deliver its body
  (`BODY_TIMEOUT_MS`, `:3736`). The exceptions:
  - `PUT /api/media/{hash}` takes raw bytes and may take 30 minutes once admitted (`:2294`, `:3857`).
  - `POST /api/oauth/token` and `/api/oauth/revoke` take `application/x-www-form-urlencoded` or
    JSON, with a 16 KiB cap (`api/server.js:2426-2433`). An oversized body returns JSON
    `413 {"error":"body too large"}`.
- **Graceful shutdown.** A new request on an existing connection can receive
  `503 {"error":"server is shutting down, try again shortly"}` with `Connection: close` and
  the usual origin reflection. Keep locally owed edits for the existing sync retry flow.
- **Responses.** `json()` always sends `Content-Type: application/json` and `Cache-Control: no-store`
  (`api/server.js:992`). The exceptions:
  - Media bytes: `GET /api/media/{hash}`, `GET /api/shared/media/{hash}` and
    `GET /api/trainer/member/photo` (`sendMediaFile`, `:2253`).
  - `text/calendar` for the ICS feed (`:3134`).
  - `302` redirects: OIDC, the OAuth authorize step, integrations OAuth.
  - `text/plain` 400s from `/api/oauth/authorize`.
  - An empty `200` from `/api/oauth/revoke`.
  - `204` for every `OPTIONS`.
- **Error shape.** `{"error": "<English sentence>", "code"?: "<stable-kebab-code>", ...extra}`.
  `error` is for humans and may change. `code` is what a client branches on (`passkeyError`,
  `oidcErrorText`, `refusal()` in `frontend/src/lib/api.js:56`). Extras are endpoint-specific:
  - `expected` (origin-mismatch)
  - `retryAfter` (seconds, on most 429s)
  - `maxMB`, `maxSec`, `usedMB`, `quotaMB` (media)
  - `missing`, `consent`, `max`, `rev` (library and trainers)
  - `state`, `rev` and `wid` on a sync conflict

  The conflict body of `PUT /api/data` has **no `code`**: it is `{"error":"conflict", "rev", "state"}`.
  Other shapes:
  - `POST /api/oauth/token` uses the OAuth form `{"error":"invalid_grant","error_description":...}`.
  - `/mcp` answers JSON-RPC errors `{"jsonrpc":"2.0","error":{"code":-32000,"message"},"id":null}`.
- **Uncaught errors.**
  - An `HttpError` becomes `{error}` with its status.
  - A `MediaError` becomes `{error, code, ...extra}`, with its headers.
  - A `BusyError` (scrypt queue full) becomes `503 {"error":..., "code":"busy"}` plus `Retry-After: 2`.
  - Anything else is `500 {"error":"server error"}` (`api/server.js:3849-3868`).
- **Unknown or disabled route.** `404 {"error":"not found"}` (`api/server.js:3823`). A feature that
  keeps its routes but is switched off answers with its own code:
  - `404 sharing-off` (LIBRARY)
  - `404 trainers-off` (TRAINERS)
  - `404 off` on writes (INTEGRATIONS)
  - `503 off` (Coach user routes)
  - `404 "not enabled"` (`/api/addons/food`)
  - `403 food-lookup-disabled`
- **Path hygiene.** The server refuses with `400 {"error":"bad request"}` a target that does not
  parse, or one whose raw path differs from the normalised one, such as a backslash or a dot
  segment (`api/server.js:3799-3807`). `HEAD` is not routed and returns 404.
- **IDs and templates.**
  - `{hash}`: lowercase sha256 hex (64 characters).
  - Library `{id}`: `s_[a-z2-7]{16}`.
  - Calendar `{token}`: `ogt_[A-Za-z0-9_-]{43}`.
  - `{uid}`: `[A-Za-z0-9_-]{1,64}` (`api/server.js:3811-3821`).
- **PublicUser.** `{id, name, admin: bool, owner?: true, oidc?: true}` (`api/server.js:1446`).

## 4. Authentication

### 4.1 Session token

A session is `sign(payload)`: `payload + "." + base64url(HMAC-SHA256(secret, payload))`
(`api/server.js:714`). The payload is `<uid>:<expiry ms>:<session version>:<kind>[:<auth time, base 36>[:<nonce>]]`
(`api/server.js:741-746`). The kinds:

- `c` is a browser cookie. It carries a 16-byte random nonce, so every cookie is unique, and it
  can be revoked on its own through `endedSessions`.
- `b` is a paired phone's Bearer token.

Either kind is accepted in either place. A session ends in any of these cases:

- It expires (`SESSION_DAYS`, default 90, `:149`).
- The account's version `sv` moves on: logout-all, a new password, an admin reset or recovery,
  or OIDC group loss.
- It is listed in `endedSessions` (`POST /api/logout`, `:807`).
- The account is disabled or deleted (`api/server.js:794-809`).

### 4.2 Session cookie

| Attribute | Value | Source |
|---|---|---|
| Name | `__Host-gymsid` when `ORIGIN` is https, else `gymsid` | `api/server.js:755` |
| Path | `/` | `:833` |
| Max-Age | `SESSION_DAYS * 86400` (7,776,000 by default) | `:833` |
| HttpOnly | always | `:833` |
| Secure | when `ORIGIN` is https (implied by `__Host-`) | `:152` |
| SameSite | `Lax` (default) or `Strict` with `SESSION_SAMESITE=strict` | `:830` |
| Domain | never set (host-only) | `:833` |

- Sign-in sets the new cookie. Over https it also expires a legacy `gymsid` (`:836`).
- If two different values arrive under one cookie name, the server refuses both and treats the
  request as not signed in (`:769-780`).
- The cookie is HttpOnly, so the app cannot see it. `GET /api/config` → `signed_in` tells the app
  whether it would be accepted (`api/server.js:2620`).

Other cookies the client may meet:

- `gymoidc` / `__Host-gymoidc`: the OIDC flow binding. HttpOnly, Lax, 10 minutes (`api/oidc/routes.js:61-63`).
- `gymoidc-delete` / `__Host-gymoidc-delete`: a 2-minute deletion proof (`:64-65`).
- `gym_logout_owed=0`: not HttpOnly, `SameSite=Strict`. The OIDC callback sets it after a
  sign-in; the client manages it in `frontend/src/lib/cookie-cleanup.js` (`api/oidc/routes.js:305`).

### 4.3 Who is the caller (`readSession`)

The cookie wins when present. Otherwise the server takes `Authorization: Bearer <session token>`
(`api/server.js:783-791`). Guards:

- `requireAdmin` answers `401 {"error":"not signed in"}`, or `403 {"error":"forbidden"}` for a
  non-admin (`:814`).
- `requireOwner` adds `403 {"error":"only the owner can do this"}` (`:822`).

Admin status comes from `user.admin`, from `ADMIN_UIDS`, or from the OIDC role map. The owner is
one admin (`:213-229`).

Feature roles are decided per request in `api/permissions.js`. They are reported to the app in
`config.trainers.roles`:

- trainer
- gym lead
- library moderator (an admin or a gym lead)

### 4.4 Paired phone (Bearer)

1. A signed-in browser calls `POST /api/pair/create` with proof (4.6) and gets an 8-character code
   that lives 5 minutes.
2. The phone sends it to `POST /api/pair/redeem` from its WebView origin and gets
   `{token, user}`, where `token` has kind `b`.
3. The phone stores the token and sends it as a Bearer. On every start it calls `GET /api/me`.
   Once the token is past half its life, the answer carries a fresh `token` to store
   (`api/server.js:2673-2679`).
4. A phone Bearer that stops verifying gets `401 {"error":"not signed in"}`, even on a
   cross-origin write (`api/server.js:3830`). The app reads that as signed out.

The OIDC phone flow works like this:

1. The phone opens `GET /api/oidc/start?mode=app&return=opengym://oidc&challenge=<S256 of verifier>&astate=<16-128>`
   in the system browser.
2. The provider sends it back to `opengym://oidc?code=..&astate=..`, or `?error=<code>&astate=..`.
3. `POST /api/oidc/app/redeem {code, verifier}` returns the same `{token, user}`
   (`api/oidc/routes.js:310`).

### 4.5 Other credentials

| Credential | Format | Accepted by | Never accepted by |
|---|---|---|---|
| Scoped API token | `ogt_` + 43 base64url (`api/tokens.js:23`) as `Authorization: Bearer` | `/api/token/*` (`tokenAuth`, `api/server.js:1334`) and the MCP container | Any session route: `GET /api/data` with an `ogt_` Bearer is `401 not signed in` (verified). |
| Calendar token | an `ogt_` token of kind `calendar`, **in the path** | `GET /api/calendar/{token}.ics` only | `/api/token/*` (`api/server.js:1338-1339`) |
| Watch token | opaque, `Authorization: Bearer` | `GET`/`POST /api/watch/box` only (`api/server.js:980`) | everything else |
| OAuth access token | an ordinary scoped `ogt_` token made on the consent page | the MCP container | session routes |

Token scopes: the categories are `workouts`, `plans`, `bodyweight`, `measurements` (each `off`,
`view` or `apply`) and `notes` (`off` or `view`) (`api/tokens.js:27-33`). A profile may hold at
most 10 tokens (`:35`). Lifetimes are 7, 30, 90 or 365 days, or 0 (until revoked); the default is
90 (`:36-37`). Logout-all and a new password end every token (`api/server.js:2857`).

### 4.6 Proof of ownership (`proveOwner`, `api/server.js:1546`)

Routes that add or remove a way in, or delete the account, need fresh proof on top of the session:

- `POST /api/pair/create`
- `POST /api/account/passkeys/options`
- `DELETE /api/account/passkeys`
- `POST /api/account/device-link`
- password set, change and remove
- e-mail set and remove
- OIDC link and unlink
- `POST /api/account/delete`

The client sends one of three proofs in the JSON body:

1. A passkey step-up: `cid` from `POST /api/login/options`, plus `credential`, an assertion by one
   of this account's passkeys (`passkeyAssertion()`, `frontend/src/lib/api.js:446`).
2. `current`: the current password. Only valid while `PASSWORD_LOGIN` is on and the profile has one.
3. `provider: true`: an OIDC sign-in in the last 5 minutes, through `GET /api/oidc/start?mode=reauth`
   (`api/oidc/routes.js:21`, `:105`).

Refusals are all `403`:

- `passkey` (the assertion failed)
- `passkey-required` (no password way in)
- `current-required`
- `current-wrong`
- `reauth-required`

A wrong password counts toward the throttle (section 9).

### 4.7 OIDC browser flow (`OIDC_ISSUER` + `OIDC_CLIENT_ID`)

1. The app navigates the whole page (not a fetch) to `appBase() + 'api/oidc/start'`
   (`frontend/src/lib/oidc.js:16`). Modes:
   - `web` (default)
   - `link&ticket=<from POST /api/oidc/link>`
   - `reauth` (proof)
   - `delete` (Cloud account deletion)
   - `app` (phone)
2. The server answers `302` to the provider. The request uses PKCE S256, `state` and `nonce`, plus
   `prompt=login` for reauth and delete. It sets the flow cookie (`api/oidc/routes.js:149-195`).
3. The provider returns to `GET /api/oidc/callback`. The server checks the state against the flow
   cookie and verifies the ID token. It then `302`s to `<appBase>/?<result>#/<route>`
   (`webLanding`, `api/oidc/routes.js:76`):
   - `?oidc=signed-in#/` sets the session cookie and `gym_logout_owed=0`.
   - `?oidc=linked#/settings/account` and `?oidc=confirmed#/settings/account` answer `link` and `reauth`.
   - `?oidc-error=<code>` is the failure (`finishError`, `:77-83`). It lands on `#/settings/account`
     for link and reauth, and on `#/` otherwise.
   - Mode `delete` lands on `#/account?server-delete=ready|failed` and sets the `gymoidc-delete`
     cookie, which `POST /api/oidc/delete-profile` consumes.
4. The app reads and strips `oidc` / `oidc-error` once at boot (`takeOidcReturn`, `frontend/src/lib/oidc.js:39`).

`oidc-error` codes, collected from `api/oidc/routes.js` and `api/oidc/accounts.js:40`:

| Code | Meaning |
|---|---|
| `state` | Unknown, expired or used state, or a callback in another browser. |
| `cancelled` | The provider answered `access_denied`. |
| `provider` | Discovery or the token exchange failed, or the provider returned another error. |
| `token` | ID token checks failed: nonce, expired, audience, issuer, signature, alg, no-key, malformed, stale. |
| `throttled` | Per-address OIDC budget (section 9). |
| `link-expired` | Link or reauth without a valid ticket or session. |
| `wrong-account` | Reauth with another provider identity. |
| `taken` | The identity is already linked to another profile. |
| `already-linked` | — |
| `group` | Not in `OIDC_ALLOWED_GROUPS`. |
| `link-needed` | A profile with that e-mail exists and e-mail linking is off. |
| `invite` | `INVITE_ONLY` without group gating. |
| `disabled` | — |

`OIDC_ONLY=1` refuses passkey and password sign-up and sign-in for non-admins with
`403 {"code":"oidc-only"}` (`api/server.js:2411-2416`). With `OIDC_LOGOUT`, `POST /api/logout`
returns `provider_logout`, a URL to navigate to (`api/server.js:2838`).

## 5. CSRF and CORS

### 5.1 CSRF (`csrfOk`, `api/server.js:914`)

The dispatcher evaluates the rules in this order, after routing and before any handler or
throttle (`api/server.js:3823`):

1. `GET`, `HEAD` and `OPTIONS` are never checked.
2. A key in `CSRF_EXEMPT` passes (`api/server.js:886`). The set is `POST /api/oauth/register`,
   `/api/oauth/token`, `/api/oauth/revoke`, `/api/pair/redeem`, `/api/watch/redeem`,
   `/api/watch/box`, `/api/oidc/app/redeem` and `PUT /api/token/data`.
3. A Bearer that verifies as a session by itself, with no session cookie beside it, passes on any
   route except the sign-in routes. The sign-in routes are the four passkey register and login
   routes, `login/password`, `register/password`, `login/password-reset` and both
   `device-link/*` (`api/server.js:890-899`).
4. **`Sec-Fetch-Site`**, when present, must be `same-origin` or `none` (`api/server.js:931-932`).
   `same-site` (a sibling subdomain) and `cross-site` are refused.
5. **No `Origin` at all** passes. That is a non-browser caller (`:937`).
6. Otherwise, **`Origin`** passes when it equals `ORIGIN`, ignoring trailing slashes (`:933-938`).
7. On any route except the sign-in routes of rule 3, an `Origin` listed in `ORIGIN_ALIASES` also
   passes (`:941-942`). The entries are exact origins (https, or http for localhost), compared
   without trailing slashes and case-insensitively. They are an old address of the same app during
   a move (`docs/SELF_HOSTING.md`, "Moving to a new address"). They are never accepted on the
   sign-in routes, so an alias keeps an existing session syncing but never signs anyone in.
   Anything else is refused.

A refusal is `403 {"error":"cross-origin request refused","code":"origin-mismatch","expected":"<ORIGIN>"}`.
There is one exception: when the only credential is a Bearer that does not verify, the answer is
`401 {"error":"not signed in"}` (`api/server.js:3828-3837`). The web client shows `expected` in
its message (`frontend/src/lib/api.js:56-59`).

Consequences for the frontend:

- The Vite dev server works because the browser sends `Sec-Fetch-Site: same-origin` through the
  dev proxy.
- On Vercel the `/api` rewrite keeps the request same-origin.
- A preview deployment whose origin is not the API's `ORIGIN` can read, but every write gets 403.
  The one exception is an origin listed in `ORIGIN_ALIASES` (rule 7), and only in a browser that
  sends no `Sec-Fetch-Site`.

### 5.2 CORS (`api/server.js:3747-3794`)

- `Access-Control-Allow-Origin` names the request's `Origin` only when it is on the allow-list:
  `ORIGIN`, each `ORIGIN_ALIASES` entry, `MCP_PUBLIC_ORIGIN` and the three app WebView origins
  (`:3747-3758`). Any other origin gets no such header, so its page cannot read the answer. The
  exception is the connector's public OAuth client surface, `/api/oauth/register`, `/api/oauth/token`,
  `/api/oauth/revoke` and the `/.well-known/` documents, which name any origin because a browser
  client on any origin registers there and no session acts on them.
- Every response to a request with an `Origin` carries `Vary: Origin`. The server **never sends
  `Access-Control-Allow-Credentials`**, so a cross-origin page cannot use the cookie. Cross-origin
  callers authenticate with a Bearer only.
- The server answers `OPTIONS` to any path with `204` before routing:
  - `Access-Control-Allow-Methods: GET,POST,PUT,PATCH,DELETE,OPTIONS`
  - `Access-Control-Allow-Headers: Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret, X-OpenGym-Account, If-Match`
  - `Access-Control-Max-Age: 86400`
- `Access-Control-Allow-Private-Network: true` is added only when the request asks for it and the
  Origin is one of the three app WebView origins (`:3776-3792`).
- Exposed response headers: only `Content-Length`, and only on media file responses (`:2269`).
  `Retry-After` and `WWW-Authenticate` are **not exposed** to cross-origin fetch. Read `retryAfter`
  from the JSON body instead (section 9).

## 6. `GET /api/config` by state

`GET /api/config` (`api/server.js:2598-2649`) is public and never fails. The client caches it per
page load (`frontend/src/store/useStore.js:1816`). Each key in the table below is present only when
its condition holds.

| Key | Condition | Anonymous | Signed in | Shape |
|---|---|---|---|---|
| `invite_only` | always | yes | yes | bool (`INVITE_ONLY`) |
| `allow_guest` | always | yes | yes | bool (`ALLOW_GUEST`, default true). A missing key means allowed (`frontend/src/lib/guest.js:15`). |
| `signed_in` | always | `false` | `true` | Whether `/api/me` would accept this request's session. |
| `password_login` | `PASSWORD_LOGIN=1` | yes | yes | `true` |
| `oidc` | OIDC configured | yes | yes | `{label, webOrigin, deleteProfile: true, only?: true}`. `webOrigin` is the origin of `OIDC_REDIRECT_URI`. The app offers web sign-in only when it equals `location.origin` (`frontend/src/lib/oidc.js:11`). |
| `default_lang` | `DEFAULT_LANG` set | yes | yes | BCP-47 string |
| `media` | `MEDIA_UPLOADS` not 0 | yes | yes | `{imageMB, gifMB, videoMB, videoSec, audioMB, quotaMB, workouts, days, sets, sounds, avatar, builtin}` (`api/media.js:102`) |
| `api_tokens` | `API_TOKENS` on (default) | — | yes | `true` |
| `mcp` | `API_TOKENS` and `MCP=1` | — | yes | `true` |
| `mcpAddress` | the above and `MCP_PUBLIC_ORIGIN` set | — | yes | URL `<connector origin><BASE_PATH>/mcp` |
| `coach` | always for a session | — | yes | `null`, or `{enabled: true, provider, providerLabel, authMode, community, web, routinesUrl?}` once the Coach is enabled **and** connected (`api/coach/config.js:337`). The key's presence (even `null`) tells the client this answer was made for a session. |
| `shared` | `LIBRARY=on` | — | yes | `{types, review, personalMedia, limits: {quotaMB, videoMB, imageMB, gifMB, soundMB, soundSec, title, desc}, consent: {kind, v, hash}}` |
| `integrations` | `INTEGRATIONS` set | — | yes | `{providers: [ids], lan?: true}` |
| `foodLookup` | always for a session | — | yes | `{status: "disabled" \| "configured-unverified"}` |
| `addons` | `ADDON_NUTRITION=1` | — | yes | `{nutrition: true}` |
| `trainers` | `TRAINERS=1` | — | yes | `{on: true, leadAccess, roles: {trainer: bool, lead: bool}}` |

Observed at runtime (section 15):

- **Default instance, anonymous:** `{invite_only:false, allow_guest:true, signed_in:false, media:{...}}`.
- **All-flags instance, anonymous:** adds `password_login` and `oidc`.
- **All-flags instance, signed in:** adds `api_tokens`, `mcp`, `coach:null`, `shared`,
  `foodLookup`, `trainers`.

**Cloud vs self-hosted.** The API has no edition flag. The Cloud edition is a **frontend** build
(`VITE_EDITION=cloud`, code under `frontend/src/lib/cloud/`). It keeps accounts in Supabase, and
the API sees Supabase as an ordinary OIDC provider. On the hosted deployment that means:

- `oidc` is present, usually with `only: true` (`OIDC_ONLY=1`, see `docs/deployment/ROLLBACK.md`).
  `webOrigin` must equal the Vercel origin; the Cloud account page refuses otherwise
  (`frontend/src/views/cloud/Account.jsx:174`).
- `oidc.deleteProfile: true` enables the `mode=delete` flow.
- `mcp` / `mcpAddress` appear only if the API runs `MCP=1`, which is a deployment setting
  (`docs/deployment/CUTOVER.md`, step G6). Even then, `/mcp` and the discovery documents are not
  reachable on the Vercel origin until the extra rewrites in `docs/deployment/ARCHITECTURE.md:27-31`
  are added.

A self-hosted instance with defaults sends the minimal answer above. Every other block depends
only on the environment flags in the table.

## 7. Profile sync semantics

Each profile is one JSON document, `state-<uid>.json`, with a server-owned revision.

- **Read.** `GET /api/data` returns `{state, rev}` (`api/server.js:3209`). `state` is `null` before
  the first push. It carries `_rev`, `_wid` (write id), `_wids` (the last 50 ancestor ids) and
  `_ts`. The server's private `_unstamped` and `_prior` are stripped (`forClient`, `:288`).
- **Poll.** `GET /api/data/rev` returns `{rev, wid?}` from a stat cache (`:3223`). The web client
  polls every 30 s while open (`POLL_MS`, `frontend/src/store/useStore.js:82`). It also checks on
  focus, `visibilitychange`, `pageshow` and `online`, at most once per 3 s (`:81`, `:830-835`). It
  pulls the document only when `rev` or `wid` moved (`:816-818`).
- **Write.** `PUT /api/data` takes `{state, baseRev?, baseWid?, stamped?}` (`api/server.js:3253`):
  - `state` must be a non-array object with at least one key besides `_rev` and `_ts`. Otherwise
    the answer is `400 {"error":"state required"}`.
  - `workouts` and `routines`, when present, must be arrays or null. Otherwise
    `400 {"error":"invalid state"}`. Non-object entries in them are dropped silently.
  - `active`, an in-progress workout, is never stored (`:546`).
  - `_rev` sent by the client is ignored.
  - A document too deeply nested to serialise is `400 invalid state` (`:564`, `:579`).
- **Conditional write.**
  - With `baseRev` set, the write goes through only if `baseRev === current rev`.
  - With `baseWid` as well, the stored `_wid` must also match. This catches a data directory
    restored to an older copy that reuses revision numbers (`:3291-3299`).
  - On mismatch: `409 {"error":"conflict", "rev": <current>, "state": <current document>}`.
    There is no `code`. The current document is in the 409 so the client can merge without
    another request.
  - Without `baseRev`, the write is unconditional. Clients from before revisions and backup
    imports rely on that.
- **No `If-Match` here.** Profile sync uses `baseRev` and `baseWid` in the body. `If-Match` (or
  `rev` in the body) is used only by `PATCH /api/shared/{id}`, whose mismatch is
  `412 {"code":"rev-mismatch","rev"}` (`api/library/routes.js:200-201`).
- **Success.** `200 {"ok":true, "ts":<state._ts or null>, "rev":<current+1>, "wid":<new>}` (`api/server.js:597`).
  When the server had to put back fields an unstamped writer left out (`api/sync-stamps.js`), it
  stores `_rev = current+2` but still answers `rev: current+1`. That is deliberate (`:566-571`):
  the writer's next poll sees the revision moved and pulls.
- **`stamped`.** `stamped: true` means the client stamps its own edits and removals (the current
  web app sends it unless it is migrating a legacy copy, `frontend/src/store/useStore.js:880`). Writers that do not
  stamp get their changes stamped by the server. The `edited`/`deleted` records never shrink, and
  `resetAt` only moves forward (`api/server.js:552-571`).
- **Client conflict handling** (`frontend/src/store/useStore.js:886-961`):
  1. Push with `baseRev`/`baseWid` from the last read or write.
  2. On 409, merge field by field (`frontend/src/lib/sync-merge.js`), keep the in-progress workout,
     and push again against the 409's `rev`. Do this at most twice in a row.
  3. On any other failure, keep the copy marked "owed" and retry at the next check.
  4. A 413 from a proxy tells the user once. The client refuses to send a body over 5 MiB
     (`MAX_SYNC_BODY`, `frontend/src/store/useStore.js:47`).
- **Unreadable document.** If the state file exists but does not parse, `GET`/`PUT /api/data`,
  `GET`/`PUT /api/token/data` and the ICS feed answer `503 {"error":"state unreadable"}` instead
  of an empty profile (`api/server.js:277-286`). The client must not treat this as "no data".
- **Scoped-token writes** (`PUT /api/token/data`, `api/server.js:3160`):
  - `baseRev` is required (`400 base-rev`). There are no blind writes.
  - `409 not-synced` when the profile has no document yet.
  - A 409 conflict carries the *scoped* document and `wid`.
  - A key outside the token's `apply` scopes is `403 scope`.
  - Nothing changed: `200 {ok, unchanged: true, rev}`.
- **Other writers.** Trainer changes write through `writeStateAs` (`api/server.js:519`), always one
  revision forward. Devices see them on the next poll.

## 8. Media uploads and `X-OpenGym-Account`

Only with `MEDIA_UPLOADS` not 0 (`api/media.js:72`). The limits come from env (`api/media.js:64-83`)
and are advertised in `config.media`:

| Limit | Env | Default |
|---|---|---|
| Image (jpeg/png/webp) | `MEDIA_IMAGE_MAX_MB` | 2 MiB |
| GIF | `MEDIA_GIF_MAX_MB` | 8 MiB |
| Video (mp4/quicktime/webm) | `MEDIA_VIDEO_MAX_MB` | 100 MiB |
| Video length | `MEDIA_VIDEO_MAX_SEC` | 60 s (refused above +1 s) |
| Audio (WAV only) | `MEDIA_AUDIO_MAX_MB` | 2 MiB |
| Per-profile quota | `MEDIA_QUOTA_MB` | 200 MiB (0 = none) |
| Uploads per profile per hour | `MEDIA_UPLOADS_PER_HOUR` | 600 |
| Concurrent uploads per profile | `MAX_INFLIGHT` | 2 (`api/media.js:38`) |
| Free-disk floor | `MEDIA_MIN_FREE_MB` | 512 MiB (`507 storage-full` below it) |
| Unreferenced-file grace | `MEDIA_GC_GRACE_DAYS` | 14 days |

The upload protocol, as implemented in `frontend/src/lib/media-sync.js`:

1. Compute the sha256 locally.
2. `POST /api/media/missing {hashes: [<=1000]}` returns `{missing, usage}` (`api/server.js:2309`).
3. For each missing hash, `PUT /api/media/{hash}` with the raw bytes and the real `Content-Type`
   (`apiUpload`, `frontend/src/lib/api.js:221`). The server sniffs the magic bytes. A declared type
   in another category (still vs video vs audio) is `415 media-type`, and content that does not
   hash to the name is `400 hash-mismatch`. The answer is `201 {..., existed:false}` for a new
   file, or `200 {..., existed:true}`.
4. `GET /api/media/{hash}` streams the file back. Only the caller's own files are served
   (`api/server.js:2298`). The headers are `Cache-Control: private, no-store`, nosniff,
   `CSP: default-src 'none'; sandbox`, `CORP: same-origin` and `Content-Length`.

**`X-OpenGym-Account: <uid>`** (GHSA-699c-6p5r-q574, `api/server.js:2275-2283`):

- The client sends the account id the request is meant for on `PUT /api/media/{hash}` and
  `POST /api/media/missing` (`frontend/src/lib/media-sync.js:98`).
- If the session now belongs to another account (the user switched accounts in another tab
  mid-sync), the answer is `409 {"error":"signed in as another account now","code":"account-mismatch"}`.
  The upload body is drained.
- Without the header, the session alone decides. Older clients rely on that.
- CORS allows the header (section 5.2).

Proxies in front add their own caps. nginx uses `MEDIA_UPLOAD_MAX`, default 112m. A 413 that is
not the API's JSON reaches the client as `proxy-too-large` (`frontend/src/lib/api.js:245`).
Vercel's limit on external rewrites was not verified (section 15).

## 9. Rate limits and `429`

Every 429 carries a JSON body. Most also send a `Retry-After` header in seconds. Clients should
prefer the body's `retryAfter`, because cross-origin callers cannot read the header (section 5.2).
`apiUpload` does this, with a 60 s fallback (`frontend/src/lib/api.js:247-250`). The `code` varies
by subsystem:

| Limiter | Scope and budget | Routes | 429 body | Source |
|---|---|---|---|---|
| `AUTH_BURST` | 60/min per address | every route in `THROTTLED`: password routes, device-link, passkey add/remove, pair/create, watch pair/redeem, account delete, e-mail | `{code:"locked", retryAfter}` + Retry-After | `api/server.js:1217`, `:1228-1246`, `:3826-3831` |
| `ADDR_FAILS` | wrong answers per address and kind (password, signup, email, link, watch, oidc): 20 free, then 30 s doubling to 15 min | the same routes | `locked` | `api/server.js:1218` |
| `ACCOUNT_FAILS` | wrong passwords per account: 5 free, then 1 min doubling to 1 h | password sign-in and proof | `locked` | `api/server.js:1219` |
| OIDC burst | `OIDC_BURST_PER_MIN` (30)/min per address, plus the `oidc` address pause | `oidc/start`, `oidc/callback` (redirect `oidc-error=throttled`), `oidc/app/redeem` | `{code:"locked"}`, **no** Retry-After or retryAfter | `api/server.js:2395`, `api/oidc/routes.js:312` |
| OAuth anon | `OAUTH_ANON_PER_MIN` (30)/min per address | `oauth/register`, `oauth/authorize` | `locked` | `api/server.js:2452` |
| Token reads and writes | 120/min and 60/h per token | `/api/token/*`, the ICS feed | `locked` | `api/server.js:1311-1312` |
| Push | test 10 per 10 min; rest-timer 60/min, per user | `push/test`, `push/rest-timer` | `{code:"locked", retryAfter}` + Retry-After (verified: `600` on the 11th test) | `api/server.js:2214-2221` |
| Media | hourly budget; 2 in flight (`busy`, `retryAfter: 5`); sweeps 10/h | media routes | `locked` or `busy` | `api/server.js:2202-2231`, `api/media.js:651` |
| Account budgets (`budgets.js`) | per account and window, e.g. `sharing.write` 60/h, `library.publish` 20/h, `trainer.list` 120/h, `data.admin` 300/h | library, trainers, admin gyms, admin data view | `{code:"rate-limited", retryAfter}` + Retry-After | `api/budgets.js:9-27` |
| Invite-code guard | 10 wrong codes free, then 1 min doubling to 1 h, per address and per account | `sharing/code`, `sharing/connect` | `{code:"code-paused", retryAfter}` | `api/budgets.js:46-49` |
| Integrations | token buckets per user (test 6, query 30, other 20) | integrations writes and queries | `{code:"rate", retryAfter}` + Retry-After | `api/integrations/index.js:113-117` |
| Food | addon 12/min per user; lookup per user and per instance | `addons/food`, `food-lookup` | `locked`; `food-lookup-rate-limited` | `api/server.js:109`, `api/food-lookup.js:147-154` |
| Coach caps | per profile per day, per instance per day | Coach job routes | `{code:"cap"}`, no Retry-After | `api/coach/jobs.js:235-236` |
| Password hashing queue | all scrypt slots busy | password routes | `503 {code:"busy"}` + `Retry-After: 2` | `api/server.js:3862-3864` |
| MCP | 30 refused requests/min per client address | `/mcp` | JSON-RPC error + Retry-After | `mcp/src/http.js:67`, `:129-131` |

Counters are in memory and reset when the server restarts. The address is the socket's unless a
trusted proxy mode is set (`api/client-address.js`): `TRUST_PROXY=1` reads `X-Forwarded-For` /
`CF-Connecting-IP`, `TRUST_PROXY=cloudflare` reads `CF-Connecting-IP` only, and with
`TRUST_PROXY_SECRET` a server-side proxy that presents the secret is believed
(`docs/next/CLOUD-SERVER.md`). Anything else trusts no header. IPv6 is counted by /64. The origin
check runs before the throttles, so a forged request spends no budget (`api/server.js:3841-3848`).

## 10. MCP endpoints and OAuth discovery

These matter to the web client in two places: the consent page (`#/connect/<id>`,
`frontend/src/views/Connect.jsx`) and Settings → API tokens, which shows the MCP address.

- **Availability.** The OAuth routes exist only with `MCP=1` **and** `API_TOKENS` on. They are
  spread inside the token block (`api/server.js:3074`). Otherwise every one of them is `404`.
  `config.mcp` tells the app.
- **Discovery** (`api/oauth.js:64-86`):
  - `GET /.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` return
    RFC 8414 metadata. The fields are `issuer`, the `authorize`/`token`/`register`/`revoke`
    endpoints under `/api/oauth/`, `code_challenge_methods_supported: ["S256"]`,
    `token_endpoint_auth_methods_supported: ["none"]`, `scopes_supported` (`<category>:view|apply`
    plus `offline_access`), `client_id_metadata_document_supported: true` and
    `authorization_response_iss_parameter_supported: true`.
  - `GET /.well-known/oauth-protected-resource` and `/mcp` return RFC 9728 metadata:
    `{resource: <issuer>/mcp, authorization_servers: [issuer], ...}`.
  - The issuer is `ORIGIN + BASE_PATH`, or `MCP_PUBLIC_ORIGIN + BASE_PATH` when that is set
    (`api/server.js:2421-2427`).
  - Under `BASE_PATH` the documents also answer at `/.well-known/<doc><BASE_PATH>` and
    `/.well-known/oauth-protected-resource<BASE_PATH>/mcp` (`api/server.js:2462-2470`).
  - With `MCP_PUBLIC_ORIGIN` and `BASE_PATH` both set, `<BASE_PATH>/api/oauth/{authorize,register,token,revoke}`
    are aliases (`:2562-2568`).
- **Connector sign-in:**
  1. The assistant registers (`POST /api/oauth/register`, `201 {client_id:"ogc_..."}`) or uses a
     CIMD URL as its `client_id`.
  2. It sends the browser to `GET /api/oauth/authorize`. The server `302`s to
     `<ORIGIN+BASE_PATH>/#/connect/<requestId>` (`api/server.js:2499`).
  3. The web app, signed in, reads `GET /api/oauth/request?id=` and the user approves
     (`POST /api/oauth/approve {id, scopes, days}`) or denies (`POST /api/oauth/deny {id}`).
  4. Both return `{redirect}`, which the app navigates to.
  5. The assistant exchanges the code at `POST /api/oauth/token` (form, PKCE) for an `ogt_` access
     token, plus a refresh token when `offline_access` was granted.
  6. `POST /api/oauth/revoke` answers 200 for known and unknown tokens within the request limit;
     an oversized body returns 413.
  7. Pending requests and codes live in process memory (`api/server.js:2423-2424`). `/api/*` and
     `/.well-known/*` must reach the same single API process.
- **`/mcp`** (MCP container, `mcp/src/http.js`):
  - It is stateless JSON-RPC over HTTP POST (`StreamableHTTPServerTransport`, JSON responses, no
    sessions).
  - The only credential is `Authorization: Bearer ogt_...`. A paired session token is refused
    (`:129-133`).
  - Other methods get `405` with `Allow: POST` (`:124`).
  - A browser `Origin` not in `MCP_ALLOWED_ORIGINS` (default `ORIGIN`) gets `403` (`:123`).
  - Bodies are capped at 1 MiB, then `413` (`:24`).
  - Health: `GET /mcp/health` or `/health` returns `{ok, version}` (`:118`).
  - A `401` carries `WWW-Authenticate: Bearer ... resource_metadata="<origin><metadataPath>", scope="workouts:view plans:apply bodyweight:view offline_access"`
    (`:26`, `:78-81`).
  - The MCP server reaches the API at `OPENGYM_API_URL` through `/api/token/*`.

The web app itself never calls `/mcp` or `/.well-known/*`. It only shows the address:
`mcpAddress`, or `<origin><appBase>mcp` (`frontend/src/lib/api-tokens.js:20-24`).

## 11. Versioning and compatibility rules

These are inferred from the code. Neither the code nor the docs state a formal policy.

- **No URL versioning.** There is no `/v1`. `api/openapi.yaml` `info.version` (1.4.5) follows
  `api/package.json` (1.4.5). The server sends no version header. The MCP container reports its
  own `version` on `/mcp/health`.
- **Feature discovery, not version checks.** Clients learn what a server offers from
  `GET /api/config` blocks (section 6) and from status codes:
  - a `404` from an optional route means "this server does not have it" (media, password,
    tokens, OIDC);
  - a `404` from `/api/data/rev` makes the client fall back to a full pull
    (`frontend/src/store/useStore.js:823`);
  - an answer without `rev` means "a server from before revisions" (`:917`);
  - a missing `allow_guest` means allowed.
- **Additive changes only.** The server adds response keys behind conditions and leaves old ones
  in place. Examples:
  - `config.coach` is absent for anonymous callers;
  - `media.workouts`, `days`, `sets`, `sounds`, `avatar` and `builtin` are capability flags added
    over time (`api/media.js:86-102`);
  - `/api/me` adds `token` only when renewing.

  Clients must ignore unknown keys.
- **Old request fields keep working.** Examples:
  - login takes `identifier`, then `name`, then `email` (`api/server.js:1432-1443`);
  - `PUT /api/data` without `baseRev` and without `stamped` is still accepted;
  - media without `X-OpenGym-Account` is still accepted;
  - `/api/activity` without `reason` still works.
- **Codes are the contract, `error` text is not.** The app words every refusal from `code` in its
  own locale.
- **Server-owned fields.** The server owns `_rev`, `_wid`, `_wids`, `_ts`, `_unstamped` and `_prior`.
  Clients echo them but never compute them.
- **Mixed versions.** A paired phone app and its server can be a release apart, so a new field
  has to be optional on both sides. (This is an inference from the fallbacks above, not a stated rule.)
- **Spec checks.** `api/test/openapi-routes.test.js` keeps the route table and `openapi.yaml` in
  step at the key level. It reads 8 files with a static regex, so the dynamic aliases (section 10)
  and status codes are outside it (section 13).

## 12. Endpoint reference

Generated from the code. Each entry names the handler (`file:line`), the auth requirement, the
CSRF class (section 5.1), the request and response, and the error statuses with their `code`. A
`-` in an error means the body has `error` only, with no `code`. "Spec" is the operation's line in `api/openapi.yaml`.
"Web client" lists the frontend files that call the route.

Auth vocabulary:

- **anon**: no credential.
- **anon+body-credential**: the body carries a one-time code or a password.
- **session**: a cookie, or a paired-phone Bearer.
- **session + proof**: see section 4.6.
- **admin** and **owner**: see section 4.3.
- **token: ...**: an `ogt_` scoped token.
- **watch-token**, **calendar-token**: see section 4.5.

### 12.1 Platform and configuration (4)

#### `GET /api/health`

- Source: `api/server.js:2571` · Spec: `api/openapi.yaml:238`
- Auth: anon · CSRF: not checked (GET)
- Request: -
- Response: 200 {ok:true, writable:true}
- Errors: 503 {ok:false, writable:false} (data dir not writable; probe cached 5 s)
- Notes: Container healthcheck. HEAD is not routed (404).
- Web client: `frontend/src/lib/api.js:279`, `frontend/src/lib/api.js:300`
- Other clients: container healthcheck; phone pairing probe (lib/api.js)

#### `GET /api/addons/food`

- Source: `api/server.js:2577` · Spec: `api/openapi.yaml:358`
- Auth: session · CSRF: not checked (GET)
- Requires: ADDON_NUTRITION=1
- Request: query: barcode
- Response: status and body from the Open Food Facts addon (addons/food.js)
- Errors: 404 - "not enabled" (ADDON_NUTRITION off); 401 -; 429 locked (+Retry-After; 12/min per user)
- Web client: `frontend/src/views/Addons.jsx:71`

#### `GET /api/config`

- Source: `api/server.js:2592` · Spec: `api/openapi.yaml:419`
- Auth: session? (optional) · CSRF: not checked (GET)
- Request: -
- Response: see section 4 (fields by state)
- Notes: Never 401; `signed_in` says whether the session would be accepted by /api/me.
- Web client: `frontend/src/views/Settings.jsx:2138`, `frontend/src/lib/api.js:386`, `frontend/src/store/useStore.js:1832`

#### `GET /api/food-lookup`

- Source: `api/server.js:2645` · Spec: `api/openapi.yaml:281`
- Auth: session (checked inside the lookup) · CSRF: not checked (GET)
- Requires: FOOD_LOOKUP config (config.foodLookup.status)
- Request: query: barcode (GTIN; must be the only parameter)
- Response: 200 product object (food-lookup.js)
- Errors: 400 food-lookup-invalid-barcode; 401 food-lookup-auth-required; 403 food-lookup-disabled | nutrition-disabled; 404 food-lookup-not-found; 429 food-lookup-rate-limited (+Retry-After); 502 food-lookup-upstream; 504 food-lookup-timeout
- Web client: `frontend/src/components/nutrition/FoodLookup.jsx:66`

### 12.2 Session and passkey sign-in (8)

#### `GET /api/me`

- Source: `api/server.js:2667` · Spec: `api/openapi.yaml:551`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {user: PublicUser, token?: string}
- Errors: 401 -
- Notes: `token` only for a paired-phone Bearer (kind b) past half its SESSION_DAYS life: store it in place of the old one.
- Web client: `frontend/src/lib/sister-nutrition.js:308`, `frontend/src/store/useStore.js:2285`, `frontend/src/store/useStore.js:2395`

#### `POST /api/register/options`

- Source: `api/server.js:2675` · Spec: `api/openapi.yaml:577`
- Auth: anon+body-credential (invite code when INVITE_ONLY) · CSRF: origin-check (a Bearer never bypasses: sign-in route)
- Request: {name: string<=40, code?: invite}
- Response: 200 {cid, options: PublicKeyCredentialCreationOptionsJSON}
- Errors: 400 - "name required"; 403 invite; 403 oidc-only (OIDC_ONLY)
- Web client: `frontend/src/lib/api.js:437`

#### `POST /api/register/verify`

- Source: `api/server.js:2697` · Spec: `api/openapi.yaml:636`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route)
- Request: {cid, credential: RegistrationResponseJSON}
- Response: 200 {user: PublicUser} + Set-Cookie session
- Errors: 400 challenge-expired; 400 origin-mismatch {expected} (passkey made for another RP); 400 - "not verified"; 403 invite; 403 oidc-only; 409 - "credential already registered"
- Web client: `frontend/src/lib/api.js:439`

#### `POST /api/login/options`

- Source: `api/server.js:2753` · Spec: `api/openapi.yaml:696`
- Auth: anon · CSRF: origin-check (a Bearer never bypasses: sign-in route)
- Request: {} (ignored)
- Response: 200 {cid, options: PublicKeyCredentialRequestOptionsJSON}
- Notes: Also the first step of every passkey step-up proof (proveOwner).
- Web client: `frontend/src/lib/api.js:447`

#### `POST /api/login/verify`

- Source: `api/server.js:2761` · Spec: `api/openapi.yaml:720`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route)
- Request: {cid, credential: AuthenticationResponseJSON}
- Response: 200 {user: PublicUser} + Set-Cookie session
- Errors: 400 challenge-expired | origin-mismatch | - "not verified"; 403 disabled; 403 oidc-only; 404 unknown-credential; 500 - "user missing"
- Web client: `frontend/src/lib/api.js:452`

#### `POST /api/logout`

- Source: `api/server.js:2818` · Spec: `api/openapi.yaml:780`
- Auth: session? (cookie) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok:true, provider_logout?: url}
- Notes: Ends only the cookie this request carried (recorded server-side in endedSessions); sends NO Set-Cookie. `provider_logout` with OIDC_LOGOUT: navigate there to end the provider session.
- Web client: `frontend/src/lib/oidc.js:25`, `frontend/src/lib/api.js:62`, `frontend/src/store/useStore.js:1881`, `frontend/src/store/useStore.js:2138` (+1 more)

#### `POST /api/logout/all`

- Source: `api/server.js:2840` · Spec: `api/openapi.yaml:998`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok:true} + Set-Cookie clearing
- Errors: 401 -
- Notes: Bumps the session version: every cookie, phone token, pairing code, device link, OIDC hand-off and scoped token of the account ends.
- Web client: `frontend/src/store/useStore.js:2215`

#### `POST /api/account/delete`

- Source: `api/server.js:2871` · Spec: `api/openapi.yaml:1021`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Request: {name: exact profile name, subject?: oidc sub, cid?+credential? | current? | provider?:true}
- Response: 200 {ok:true} + Set-Cookie clearing
- Errors: 400 confirm-name; 401 -; 403 - "identity not confirmed"; 403 passkey | passkey-required | current-required | current-wrong | reauth-required; 409 last-admin; 429 locked
- Notes: Paired-phone Bearer (kind b) on a profile without a usable password needs no proof ("device").
- Web client: `frontend/src/store/useStore.js:2233`

### 12.3 Password sign-in (PASSWORD_LOGIN) (9)

#### `POST /api/login/password`

- Source: `api/server.js:1626` · Spec: `api/openapi.yaml:1622`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: {identifier | name | email, password}
- Response: 200 {user} + Set-Cookie session
- Errors: 400 missing; 401 bad-credentials; 403 disabled | oidc-only; 429 locked (+Retry-After); 503 busy (+Retry-After: 2)
- Web client: `frontend/src/lib/api.js:473`

#### `POST /api/register/password`

- Source: `api/server.js:1671` · Spec: `api/openapi.yaml:1693`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: {name, password, code?, email?}
- Response: 200 {user} + Set-Cookie session
- Errors: 400 missing | too-short | too-long | too-common | email-invalid; 403 invite | oidc-only; 409 name-taken | email-taken; 429 locked; 503 busy
- Web client: `frontend/src/lib/api.js:478`

#### `GET /api/account/password`

- Source: `api/server.js:1733` · Spec: `api/openapi.yaml:1823`
- Auth: session · CSRF: not checked (GET)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: -
- Response: 200 {set, setAt, passkeys:int, name, nameTaken, email|null}
- Errors: 401 -
- Web client: `frontend/src/components/PasswordAuth.jsx:330`

#### `POST /api/account/password`

- Source: `api/server.js:1746` · Spec: `api/openapi.yaml:1847`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: {next, cid?+credential? | current?}
- Response: 200 {ok:true} + Set-Cookie (browser) | 200 {ok:true, token} (paired Bearer)
- Errors: 400 too-short | too-long | too-common; 401 -; 403 proof codes; 409 name-taken; 429 locked; 503 busy
- Notes: Ends every other session.
- Web client: `frontend/src/components/PasswordAuth.jsx:365`

#### `DELETE /api/account/password`

- Source: `api/server.js:1778` · Spec: `api/openapi.yaml:1899`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: proof fields
- Response: 200 {ok:true}
- Errors: 401 -; 403 proof codes; 409 last-way-in; 429 locked; 503 busy
- Web client: `frontend/src/components/PasswordAuth.jsx:413`

#### `POST /api/account/email`

- Source: `api/server.js:1805` · Spec: `api/openapi.yaml:1937`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: {email (empty/null = remove), proof fields}
- Response: 200 {ok:true, email|null}
- Errors: 400 email-invalid; 401 -; 403 proof codes; 409 email-taken; 429 locked; 503 busy
- Web client: `frontend/src/components/PasswordAuth.jsx:459`

#### `DELETE /api/account/email`

- Source: `api/server.js:1838` · Spec: `api/openapi.yaml:1996`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: proof fields
- Response: 200 {ok:true, email:null}
- Errors: 401 -; 403 proof codes; 429 locked
- Web client: `frontend/src/components/PasswordAuth.jsx:493`

#### `POST /api/admin/user/password-reset`

- Source: `api/server.js:1850` · Spec: `api/openapi.yaml:2086`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: {id}
- Response: 200 {ok, name, code, expires}
- Errors: 400 - (target is admin); 401 -; 403 -; 404 -; 409 name-taken
- Web client: `frontend/src/views/Admin.jsx:120`

#### `POST /api/login/password-reset`

- Source: `api/server.js:1869` · Spec: `api/openapi.yaml:1765`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route) · auth throttle (section 9)
- Requires: PASSWORD_LOGIN=1 (else 404)
- Request: {identifier|name|email, code, next}
- Response: 200 {user} + Set-Cookie session
- Errors: 400 missing | reset-invalid | policy codes; 403 disabled | oidc-only; 409 name-taken; 429 locked; 503 busy
- Web client: `frontend/src/lib/api.js:481`

### 12.4 OIDC sign-in (8)

#### `GET /api/oidc/start`

- Source: `api/oidc/routes.js:149` · Spec: `api/openapi.yaml:810`
- Auth: anon (link/reauth need session) · CSRF: not checked (GET)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: query: mode=web|app|link|reauth|delete; app: return=opengym://oidc, challenge(43), astate(16-128); link: ticket
- Response: 302 to the provider authorize endpoint + Set-Cookie gymoidc / __Host-gymoidc (10 min)
- Errors: 400 - "unknown mode"; 400 oidc-return | oidc-app (mode=app); 302 to the app with ?oidc-error=throttled|provider|link-expired
- Notes: Top-level navigation, not fetch.
- Web client: frontend/src/lib/oidc.js:16 (startUrl, top-level navigation)

#### `POST /api/oidc/delete-profile`

- Source: `api/oidc/routes.js:197` · Spec: `api/openapi.yaml:845`
- Auth: gymoidc-delete cookie (from mode=delete callback) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: {subject, confirm:"delete"}
- Response: 200 {deleted:true, profileId} | {deleted:false}; always clears the deletion cookie
- Errors: 400 - "confirm profile deletion"; 403 - "identity not confirmed" | disabled; 409 - "another profile is signed in" | last-admin
- Notes: Cloud edition account page (views/cloud/Account.jsx).
- Web client: `frontend/src/views/cloud/Account.jsx:195`

#### `GET /api/oidc/callback`

- Source: `api/oidc/routes.js:218` · Spec: `api/openapi.yaml:881`
- Auth: provider-redirect (flow cookie + state) · CSRF: not checked (GET)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: query: state, code | error
- Response: 302 to <appBase>/?oidc=signed-in#/ (+ session cookie) | ?oidc=linked|confirmed#/settings/account | ?oidc-error=<code> | app: opengym://oidc?code=..&astate=.. | delete: #/account?server-delete=ready|failed
- Notes: Error codes: state, cancelled, provider, token, throttled, link-expired, wrong-account, taken, already-linked, group, link-needed, invite, disabled.
- Other clients: the identity provider (browser redirect)

#### `POST /api/oidc/app/redeem`

- Source: `api/oidc/routes.js:310` · Spec: `api/openapi.yaml:912`
- Auth: anon+body-credential · CSRF: exempt
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: {code, verifier}
- Response: 200 {token (kind b), user}
- Errors: 400 oidc-invalid; 429 locked (no Retry-After)
- Notes: CSRF-exempt; phone app only.
- Web client: `frontend/src/lib/api.js:376`
- Other clients: phone app (lib/api.js oidcRedeem)

#### `POST /api/oidc/link`

- Source: `api/oidc/routes.js:327` · Spec: `api/openapi.yaml:950`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: proof fields
- Response: 200 {url: "/api/oidc/start?mode=link&ticket=..."}
- Errors: 401 -; 403 proof codes; 409 already-linked
- Web client: `frontend/src/components/OidcAccount.jsx:59`

#### `POST /api/oidc/unlink`

- Source: `api/oidc/routes.js:343` · Spec: `api/openapi.yaml:976`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: proof fields
- Response: 200 {ok:true}
- Errors: 401 -; 403 proof codes; 409 last-way-in
- Web client: `frontend/src/components/OidcAccount.jsx:63`

#### `GET /api/admin/oidc`

- Source: `api/oidc/routes.js:371` · Spec: `api/openapi.yaml:4706`
- Auth: admin · CSRF: not checked (GET)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: -
- Response: 200 provider status (issuer, clientId, scopes, reachable, keys, algs, lastOk, lastError, linked, plainHttp, ...)
- Errors: 401 -; 403 -
- Web client: `frontend/src/components/AdminOidc.jsx:19`

#### `POST /api/admin/oidc/check`

- Source: `api/oidc/routes.js:376` · Spec: `api/openapi.yaml:4724`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: OIDC_ISSUER + OIDC_CLIENT_ID (else 404)
- Request: {}
- Response: 200 provider status (rediscovered)
- Errors: 401 -; 403 -
- Web client: `frontend/src/components/AdminOidc.jsx:23`

### 12.5 Passkeys and device links (8)

#### `GET /api/account/passkeys`

- Source: `api/server.js:2004` · Spec: `api/openapi.yaml:2137`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {passkeys:[{id,name,created,lastUsed,...}], password:bool, lastWayIn:bool, deleteBlocked?:"last-admin"}
- Errors: 401 -
- Web client: `frontend/src/components/Passkeys.jsx:64`, `frontend/src/components/DeleteAccount.jsx:48`

#### `POST /api/account/passkeys/options`

- Source: `api/server.js:2015` · Spec: `api/openapi.yaml:2208`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Request: proof fields
- Response: 200 {cid, options}
- Errors: 401 -; 403 proof codes; 409 passkey-limit; 429 locked
- Web client: `frontend/src/components/Passkeys.jsx:202`

#### `POST /api/account/passkeys/verify`

- Source: `api/server.js:2030` · Spec: `api/openapi.yaml:2248`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {cid, credential, name?}
- Response: 200 {ok:true, passkeys, password, lastWayIn}
- Errors: 400 challenge-expired | origin-mismatch | - "not verified"; 401 -; 409 passkeys-store codes (e.g. duplicate, limit)
- Web client: `frontend/src/components/Passkeys.jsx:183`

#### `POST /api/account/passkeys/rename`

- Source: `api/server.js:2052` · Spec: `api/openapi.yaml:2299`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id, name}
- Response: 200 {ok:true, ...passkey state}
- Errors: 401 -; 404 (code from passkeys-store)
- Web client: `frontend/src/components/Passkeys.jsx:121`

#### `DELETE /api/account/passkeys`

- Source: `api/server.js:2069` · Spec: `api/openapi.yaml:2151`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Request: query: id; body: proof fields
- Response: 200 {ok:true, ...passkey state}
- Errors: 401 -; 403 proof codes; 404 not found; 409 last-way-in; 429 locked
- Web client: `frontend/src/components/Passkeys.jsx:150`

#### `POST /api/account/device-link`

- Source: `api/server.js:2091` · Spec: `api/openapi.yaml:2334`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Request: proof fields
- Response: 200 {code, expires}
- Errors: 401 -; 403 proof codes; 409 passkey-limit; 429 locked
- Web client: `frontend/src/components/Passkeys.jsx:235`

#### `POST /api/device-link/options`

- Source: `api/server.js:2114` · Spec: `api/openapi.yaml:2369`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route) · auth throttle (section 9)
- Request: {code}
- Response: 200 {cid, options, id, name, recovery?:true}
- Errors: 400 link-invalid; 409 passkey-limit; 429 locked
- Web client: `frontend/src/components/Passkeys.jsx:322`

#### `POST /api/device-link/verify`

- Source: `api/server.js:2139` · Spec: `api/openapi.yaml:2408`
- Auth: anon+body-credential · CSRF: origin-check (a Bearer never bypasses: sign-in route) · auth throttle (section 9)
- Request: {code, cid, credential, name?}
- Response: 200 {user} + Set-Cookie session
- Errors: 400 link-invalid | challenge-expired | origin-mismatch; 403 oidc-only; 409 passkeys-store code; 429 locked
- Web client: `frontend/src/components/Passkeys.jsx:343`

### 12.6 Phone pairing and the watch relay (11)

#### `POST /api/pair/create`

- Source: `api/server.js:2907` · Spec: `api/openapi.yaml:1083`
- Auth: session + proof · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Request: proof fields (see 3.5)
- Response: 200 {code: 8 chars, 5-minute, one live per profile}
- Errors: 401 -; 403 proof codes; 429 locked
- Web client: `frontend/src/components/Passkeys.jsx:272`

#### `POST /api/pair/redeem`

- Source: `api/server.js:2927` · Spec: `api/openapi.yaml:1118`
- Auth: anon+body-credential · CSRF: exempt
- Request: {code}
- Response: 200 {token: session token (kind b), user: PublicUser}
- Errors: 400 pair-invalid
- Notes: CSRF-exempt; called by the phone from its own WebView origin. No cookie is set.
- Web client: `frontend/src/lib/api.js:355`
- Other clients: paired phone app (lib/api.js pairRedeem)

#### `POST /api/watch/pair`

- Source: `api/server.js:2950` · Spec: `api/openapi.yaml:1162`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie) · auth throttle (section 9)
- Request: {}
- Response: 200 {code: "XXXX-XXXX-XXXX", exp}
- Errors: 401 -; 429 locked (burst)
- Web client: `frontend/src/lib/watch-relay.js:30`

#### `POST /api/watch/redeem`

- Source: `api/server.js:2957` · Spec: `api/openapi.yaml:1183`
- Auth: anon+body-credential · CSRF: exempt · auth throttle (section 9)
- Request: {code, name?}
- Response: 200 {token: watch token, id, name}
- Errors: 400 pair-invalid; 429 locked
- Notes: Zepp settings page. CSRF-exempt.
- Other clients: watch-zepp (settings page)

#### `GET /api/watch/links`

- Source: `api/server.js:2972` · Spec: `api/openapi.yaml:1468`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {links:[...]}
- Errors: 401 -
- Web client: `frontend/src/lib/watch-relay.js:25`

#### `POST /api/watch/unlink`

- Source: `api/server.js:2977` · Spec: `api/openapi.yaml:1491`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id?} (none = all)
- Response: 200 {ok:true, links}
- Errors: 401 -
- Web client: `frontend/src/lib/watch-relay.js:34`

#### `PUT /api/watch/snapshot`

- Source: `api/server.js:2989` · Spec: `api/openapi.yaml:1508`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {json: snapshot}
- Response: 200 {ok:true}
- Errors: 400 - "not a snapshot"; 401 -; 409 no-watch
- Web client: `frontend/src/lib/watch-relay.js:60`

#### `GET /api/watch/events`

- Source: `api/server.js:2999` · Spec: `api/openapi.yaml:1533`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {events:[...], paired:int, seen:ms}
- Errors: 401 -
- Web client: `frontend/src/lib/watch-relay.js:50`, `frontend/src/lib/watch-relay.js:65`

#### `POST /api/watch/ack`

- Source: `api/server.js:3006` · Spec: `api/openapi.yaml:1554`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {ids:[...]}
- Response: 200 {ok:true}
- Errors: 401 -
- Web client: `frontend/src/lib/watch-relay.js:70`

#### `GET /api/watch/box`

- Source: `api/server.js:3015` · Spec: `api/openapi.yaml:1571`
- Auth: watch-token (Bearer) · CSRF: not checked (GET)
- Request: -
- Response: 200 {json: snapshot|null, at}
- Errors: 401 watch-unpaired
- Notes: Zepp Side Service only.
- Other clients: watch-zepp/lib/relay-client.js

#### `POST /api/watch/box`

- Source: `api/server.js:3021` · Spec: `api/openapi.yaml:1589`
- Auth: watch-token (Bearer) · CSRF: exempt
- Request: {events:[...]}
- Response: 200 {accepted:[...], json, at}
- Errors: 401 watch-unpaired
- Notes: CSRF-exempt.
- Other clients: watch-zepp/lib/relay-client.js

### 12.7 Profile sync (4)

#### `GET /api/data`

- Source: `api/server.js:3203` · Spec: `api/openapi.yaml:2463`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {state: State|null, rev:int}
- Errors: 401 -; 503 - "state unreadable"
- Notes: State has `_rev`, `_wid`, `_wids`, `_ts`; server notes `_unstamped`/`_prior` are stripped.
- Web client: `frontend/src/store/useStore.js:1371`, `frontend/src/store/useStore.js:1394`, `frontend/src/store/useStore.js:1699`, `frontend/src/store/useStore.js:1724` (+1 more)

#### `GET /api/data/rev`

- Source: `api/server.js:3217` · Spec: `api/openapi.yaml:2611`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {rev:int, wid?:string}
- Errors: 401 -
- Notes: Cheap poll (stat cache). Client polls every 30 s and on focus/visibility/online.
- Web client: `frontend/src/store/useStore.js:816`

#### `GET /api/nudge-check`

- Source: `api/server.js:3232` · Spec: `api/openapi.yaml:2631`
- Auth: session · CSRF: not checked (GET)
- Request: query: date=YYYY-MM-DD
- Response: 200 {date, done:bool, nudge:bool, rev:int}
- Errors: 400 date-invalid; 401 -
- Notes: Used by the native NudgeCheck plugin (Android/iOS), not the web bundle.
- Web client: frontend/src/lib/nudge-check.js (native NudgeCheck plugin, Android/iOS)
- Other clients: native NudgeCheck plugin (frontend/android, frontend/ios)

#### `PUT /api/data`

- Source: `api/server.js:3247` · Spec: `api/openapi.yaml:2489`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {state: object (non-empty, workouts/routines arrays or null), baseRev?: int, baseWid?: string, stamped?: bool}
- Response: 200 {ok:true, ts, rev, wid}
- Errors: 400 - "state required" | "invalid state"; 401 -; 409 {error:"conflict", rev, state} (no `code`); 413 - "body too large" (> 5 MiB); 415 - content-type; 503 - "state unreadable"
- Notes: See section 6. Without baseRev the write is unconditional (backup import / pre-revision client).
- Web client: `frontend/src/store/useStore.js:912`

### 12.8 Photos and videos (media) (4)

#### `PUT /api/media/{hash}`

- Source: `api/server.js:2285` · Spec: `api/openapi.yaml:2715`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: MEDIA_UPLOADS != 0
- Request: raw bytes; Content-Type one of image/jpeg|png|webp|gif, video/mp4|quicktime|webm, audio/wav; X-OpenGym-Account: <uid> (recommended)
- Response: 201 {ok, hash, mime, size, existed:false} | 200 {..., existed:true}
- Errors: 400 bad-request | hash-mismatch; 401 -; 408 timeout (60 s idle); 409 account-mismatch; 413 media-too-large {maxMB} | media-too-long {maxSec} | media-quota {usedMB, quotaMB}; 415 media-type | media-invalid; 429 busy {retryAfter:5} (2 in flight) | locked (hourly budget, +Retry-After); 507 storage-full
- Notes: {hash} = lowercase sha256 hex (64). Body is not JSON; nginx/Vercel body caps apply in front.
- Web client: `frontend/src/lib/media-sync.js:199`

#### `GET /api/media/{hash}`

- Source: `api/server.js:2294` · Spec: `api/openapi.yaml:2676`
- Auth: session · CSRF: not checked (GET)
- Requires: MEDIA_UPLOADS != 0
- Request: -
- Response: 200 raw bytes; Content-Type sniffed; Cache-Control private, no-store; CSP sandbox; CORP same-origin
- Errors: 401 -; 404 media-missing
- Notes: Only the caller's own folder.
- Web client: `frontend/src/lib/media-sync.js:292`, `frontend/src/components/TrainerPhotos.jsx:27`

#### `POST /api/media/missing`

- Source: `api/server.js:2305` · Spec: `api/openapi.yaml:2835`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: MEDIA_UPLOADS != 0
- Request: {hashes: string[<=1000] of sha256}
- Response: 200 {missing: string[], usage:{bytes, count, quotaBytes}}
- Errors: 400 bad-request; 401 -; 409 account-mismatch
- Web client: `frontend/src/lib/media-sync.js:153`

#### `POST /api/media/sweep`

- Source: `api/server.js:2318` · Spec: `api/openapi.yaml:2886`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: MEDIA_UPLOADS != 0
- Request: {}
- Response: 200 {removed, freedBytes, usage}
- Errors: 401 -; 429 locked (10/h)
- Web client: `frontend/src/views/Settings.jsx:2089`

### 12.9 Push and live presence (8)

#### `GET /api/push/public-key`

- Source: `api/server.js:3298` · Spec: `api/openapi.yaml:3213`
- Auth: anon · CSRF: not checked (GET)
- Request: -
- Response: 200 {key: VAPID public key (base64url)}
- Web client: `frontend/src/lib/push.js:84`, `frontend/src/lib/push.js:119`

#### `POST /api/push/subscribe`

- Source: `api/server.js:3300` · Spec: `api/openapi.yaml:3234`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {subscription:{endpoint, keys:{p256dh, auth}}, deviceId?}
- Response: 200 {ok:true}
- Errors: 400 - "invalid subscription" | push endpoint/key errors; 401 -; 409 - "this subscription belongs to another account"
- Notes: Upsert; max 20 per account (oldest dropped). Re-sent on every boot.
- Web client: `frontend/src/lib/push.js:57`

#### `GET /api/push/status`

- Source: `api/server.js:3354` · Spec: `api/openapi.yaml:3291`
- Auth: session · CSRF: not checked (GET)
- Request: query: endpoint
- Response: 200 {subscribed:true, deviceId|null} | {subscribed:false}
- Errors: 401 -
- Web client: `frontend/src/lib/push.js:134`

#### `POST /api/push/unsubscribe`

- Source: `api/server.js:3362` · Spec: `api/openapi.yaml:3332`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {endpoint}
- Response: 200 {ok:true}
- Errors: 401 -
- Web client: `frontend/src/lib/push.js:96`

#### `POST /api/push/test`

- Source: `api/server.js:3371` · Spec: `api/openapi.yaml:3355`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok:true}
- Errors: 401 -; 429 locked (+Retry-After; 10 per 10 min per user)
- Web client: `frontend/src/lib/push.js:140`

#### `POST /api/push/rest-timer`

- Source: `api/server.js:3379` · Spec: `api/openapi.yaml:3373`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {seconds: 1..3600, deviceId?, next?: string}
- Response: 200 {ok:true}
- Errors: 400 - "seconds required"; 401 -; 429 locked (+Retry-After; 60/min per user)
- Web client: `frontend/src/store/useUI.js:49`

#### `POST /api/push/rest-timer/cancel`

- Source: `api/server.js:3395` · Spec: `api/openapi.yaml:3423`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {deviceId?}
- Response: 200 {ok:true}
- Errors: 401 -
- Web client: `frontend/src/store/useUI.js:53`

#### `POST /api/activity`

- Source: `api/server.js:3406` · Spec: `api/openapi.yaml:3783`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {active:bool, reason?:"hidden"|"navigated"|"closed", name?, exIdx?, exTotal?, setsDone?, setsTotal?, startedAt?}
- Response: 200 {ok:true}
- Errors: 401 -
- Notes: Live-workout heartbeat (about every 20 s). The web app also sends the "left" signal with navigator.sendBeacon (same-origin cookie only).
- Web client: `frontend/src/views/Workout.jsx:2754`, `frontend/src/views/Workout.jsx:2773`, `frontend/src/views/Workout.jsx:2789`, `frontend/src/views/Workout.jsx:2790` (+1 more)

### 12.10 MCP connector OAuth (11)

#### `GET /.well-known/oauth-authorization-server`

- Source: `api/server.js:2467` · Spec: `api/openapi.yaml:4856`
- Auth: anon · CSRF: not checked (GET)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: -
- Response: 200 RFC 8414 metadata (issuer = ORIGIN+BASE_PATH or MCP_PUBLIC_ORIGIN+BASE_PATH)
- Other clients: MCP clients

#### `GET /.well-known/openid-configuration`

- Source: `api/server.js:2470` · Spec: `api/openapi.yaml:4868`
- Auth: anon · CSRF: not checked (GET)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: -
- Response: 200 the same document as oauth-authorization-server
- Other clients: MCP clients

#### `GET /.well-known/oauth-protected-resource`

- Source: `api/server.js:2471` · Spec: `api/openapi.yaml:4878`
- Auth: anon · CSRF: not checked (GET)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: -
- Response: 200 RFC 9728 {resource: <issuer>/mcp, authorization_servers, scopes_supported, bearer_methods_supported:["header"]}
- Other clients: MCP clients

#### `GET /.well-known/oauth-protected-resource/mcp`

- Source: `api/server.js:2472` · Spec: `api/openapi.yaml:4889`
- Auth: anon · CSRF: not checked (GET)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: -
- Response: 200 same as oauth-protected-resource
- Other clients: MCP clients (pointer in the /mcp 401)

#### `POST /api/oauth/register`

- Source: `api/server.js:2473` · Spec: `api/openapi.yaml:4896`
- Auth: anon (budget per address) · CSRF: exempt
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: RFC 7591 JSON {client_name, redirect_uris (https, or http loopback)}
- Response: 201 {client_id:"ogc_...", client_id_issued_at, client_name, redirect_uris, token_endpoint_auth_method:"none", grant_types, response_types}
- Errors: 400 RFC 7591 error; 429 locked
- Notes: CSRF-exempt. Called by the assistant's server, never by the web client.
- Other clients: MCP clients (Claude, ChatGPT) - RFC 7591

#### `GET /api/oauth/authorize`

- Source: `api/server.js:2481` · Spec: `api/openapi.yaml:4907`
- Auth: anon (budget per address) · CSRF: not checked (GET)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: query: response_type=code, client_id (ogc_ or a CIMD https URL), redirect_uri, code_challenge, code_challenge_method=S256, state, scope?, resource?
- Response: 302 Location: <ORIGIN+BASE_PATH>/#/connect/<requestId> | 302 to redirect_uri with error
- Errors: 400 text/plain "openGym could not start this sign-in: ..."; 429 locked
- Other clients: MCP clients via the browser

#### `GET /api/oauth/request`

- Source: `api/server.js:2496` · Spec: `api/openapi.yaml:4919`
- Auth: session · CSRF: not checked (GET)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: query: id
- Response: 200 {id, client, assistant, redirectHost, loopback, scopes, categories, days}
- Errors: 401 -; 404 expired
- Notes: Read by the consent page views/Connect.jsx.
- Web client: `frontend/src/views/Connect.jsx:25`

#### `POST /api/oauth/approve`

- Source: `api/server.js:2503` · Spec: `api/openapi.yaml:4928`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: {id, scopes:{...}, days}
- Response: 200 {redirect: url with code, state, iss}
- Errors: 400/409 ScopeError code; 401 -; 404/410 expired
- Web client: `frontend/src/views/Connect.jsx:37`

#### `POST /api/oauth/deny`

- Source: `api/server.js:2522` · Spec: `api/openapi.yaml:4936`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: {id}
- Response: 200 {redirect: url with error=access_denied}
- Errors: 401 -; 404/410 expired
- Web client: `frontend/src/views/Connect.jsx:37`

#### `POST /api/oauth/token`

- Source: `api/server.js:2530` · Spec: `api/openapi.yaml:4943`
- Auth: oauth-public-client (PKCE; code or refresh token in body) · CSRF: exempt
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: application/x-www-form-urlencoded (JSON accepted), <=16 KiB: grant_type=authorization_code&code&redirect_uri&client_id&code_verifier | grant_type=refresh_token&refresh_token&client_id
- Response: 200 {access_token:"ogt_...", token_type:"Bearer", scope, expires_in, refresh_token?}
- Errors: 400 {error:"invalid_grant"|..., error_description} (OAuth shape, not {error,code}); 413 {error:"body too large"}
- Notes: CSRF-exempt.
- Other clients: MCP clients

#### `POST /api/oauth/revoke`

- Source: `api/server.js:2543` · Spec: `api/openapi.yaml:4958`
- Auth: anon · CSRF: exempt
- Requires: MCP=1 and API_TOKENS on (else 404)
- Request: application/x-www-form-urlencoded (JSON accepted), <=16 KiB: token
- Response: 200 empty body for known and unknown tokens
- Errors: 413 {error:"body too large"}
- Notes: RFC 7009; CSRF-exempt.
- Other clients: MCP clients

### 12.11 Scoped tokens and calendar feed (11)

#### `GET /api/tokens`

- Source: `api/server.js:3036` · Spec: `api/openapi.yaml:1224`
- Auth: session · CSRF: not checked (GET)
- Requires: API_TOKENS != off (default on)
- Request: -
- Response: 200 {tokens:[{id,name,hint,scopes,created,exp,used,kind?,connector?}], categories, days, defaultDays, mcp:bool, mcpAddress?}
- Errors: 401 -
- Web client: `frontend/src/lib/api-tokens.js:15`

#### `POST /api/tokens`

- Source: `api/server.js:3041` · Spec: `api/openapi.yaml:1245`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: API_TOKENS != off (default on)
- Request: {name, scopes:{workouts|plans|bodyweight|measurements: off|view|apply, notes: off|view}, days: 7|30|90|365|0}
- Response: 200 {token: "ogt_..." (shown once), tokens, id}
- Errors: 400 nothing-granted | bad-days | (other ScopeError); 401 -; 409 too-many (10 per profile)
- Web client: `frontend/src/lib/api-tokens.js:16`

#### `POST /api/tokens/revoke`

- Source: `api/server.js:3053` · Spec: `api/openapi.yaml:1277`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: API_TOKENS != off (default on)
- Request: {id?} (none = all)
- Response: 200 {ok:true, revoked:int, tokens}
- Errors: 401 -
- Web client: `frontend/src/lib/api-tokens.js:17`

#### `GET /api/calendar`

- Source: `api/server.js:3071` · Spec: `api/openapi.yaml:1302`
- Auth: session · CSRF: not checked (GET)
- Requires: API_TOKENS != off (default on)
- Request: -
- Response: 200 {on:false} | {on:true, id, done, created, used, url?}
- Errors: 401 -
- Web client: `frontend/src/lib/api-tokens.js:46`

#### `POST /api/calendar`

- Source: `api/server.js:3078` · Spec: `api/openapi.yaml:1314`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: API_TOKENS != off (default on)
- Request: {done?:bool, renew?:bool}
- Response: 200 calendar view (as GET)
- Errors: 401 -; 503 - "the server secret is missing"
- Web client: `frontend/src/lib/api-tokens.js:47`

#### `POST /api/calendar/revoke`

- Source: `api/server.js:3102` · Spec: `api/openapi.yaml:1336`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: API_TOKENS != off (default on)
- Request: {}
- Response: 200 {on:false}
- Errors: 401 -
- Web client: `frontend/src/lib/api-tokens.js:48`

#### `GET /api/calendar/{token}.ics`

- Source: `api/server.js:3115` · Spec: `api/openapi.yaml:1349`
- Auth: calendar-token (in path) · CSRF: not checked (GET)
- Requires: API_TOKENS != off (default on)
- Request: -
- Response: 200 text/calendar (Cache-Control private, max-age=900)
- Errors: 404 -; 429 locked; 503 - "state unreadable"
- Notes: For calendar apps; never called by the web client.
- Other clients: calendar apps (webcal/https subscription)

#### `GET /api/token/me`

- Source: `api/server.js:3133` · Spec: `api/openapi.yaml:1369`
- Auth: token (any scope) · CSRF: not checked (GET)
- Requires: API_TOKENS != off (default on)
- Request: -
- Response: 200 {user:{id,name}, token:{id,name,scopes,exp}}
- Errors: 401 token-invalid (+WWW-Authenticate); 429 locked
- Other clients: mcp/src/api-client.js, mcp/src/remote.js; scripts (docs/API_TOKENS.md)

#### `GET /api/token/data`

- Source: `api/server.js:3139` · Spec: `api/openapi.yaml:1387`
- Auth: token: view on the categories read · CSRF: not checked (GET)
- Requires: API_TOKENS != off (default on)
- Request: -
- Response: 200 {state: scoped State|null, rev, wid?}
- Errors: 401 token-invalid; 429 locked; 503 -
- Other clients: mcp/src/api-client.js, mcp/src/remote.js

#### `GET /api/token/data/rev`

- Source: `api/server.js:3146` · Spec: `api/openapi.yaml:1451`
- Auth: token (any scope) · CSRF: not checked (GET)
- Requires: API_TOKENS != off (default on)
- Request: -
- Response: 200 {rev, wid?}
- Errors: 401 token-invalid; 429 locked
- Other clients: mcp/src/api-client.js, mcp/src/remote.js

#### `PUT /api/token/data`

- Source: `api/server.js:3154` · Spec: `api/openapi.yaml:1410`
- Auth: token: apply on every category changed · CSRF: exempt
- Requires: API_TOKENS != off (default on)
- Request: {state: object, baseRev: int (required), baseWid?}
- Response: 200 {ok, ts, rev, wid} | 200 {ok, unchanged:true, rev, wid}
- Errors: 400 - "state required" | base-rev | - "invalid state" | ScopeError; 401 token-invalid; 403 scope; 409 not-synced | {error:"conflict", rev, state (scoped), wid?}; 429 locked (120 reads/min, 60 writes/h per token); 503 -
- Notes: CSRF-exempt (token only in Authorization).
- Other clients: mcp/src/api-client.js, mcp/src/remote.js

### 12.12 Admin (12)

#### `GET /api/admin/users`

- Source: `api/server.js:3432` · Spec: `api/openapi.yaml:3843`
- Auth: admin · CSRF: not checked (GET)
- Request: -
- Response: 200 {users:[{id,name,created,disabled,admin,owner,invitedBy,workouts,lastSync,hasPush,live,lastWorkout?,password?,email?}], invite_only, data_view, trainers?, password_login?, now}
- Errors: 401 -; 403 -
- Web client: `frontend/src/views/Admin.jsx:438`

#### `GET /api/admin/user`

- Source: `api/server.js:3461` · Spec: `api/openapi.yaml:3872`
- Auth: admin (data view: ADMIN_DATA_VIEW) · CSRF: not checked (GET)
- Request: query: id
- Response: 200 {user, unit, lastSync, hasPush, bytes, counts, roles?, grants?, data_view:false} | data_view:true adds routines, bodyweight, workouts
- Errors: 401 -; 403 -; 404 -; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/views/Admin.jsx:69`

#### `POST /api/admin/user/recovery`

- Source: `api/server.js:3515` · Spec: `api/openapi.yaml:2025`
- Auth: admin (owner for an admin target) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id}
- Response: 200 {ok, name, code, expires}
- Errors: 400 self | disabled; 401 -; 403 owner | -; 404 -
- Web client: `frontend/src/views/Admin.jsx:132`

#### `POST /api/admin/user/disable`

- Source: `api/server.js:3528` · Spec: `api/openapi.yaml:3908`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id, disabled:bool}
- Response: 200 {ok, id, disabled}
- Errors: 400 - (admin target); 401 -; 403 -; 404 -
- Web client: `frontend/src/views/Admin.jsx:96`

#### `POST /api/admin/user/delete`

- Source: `api/server.js:3549` · Spec: `api/openapi.yaml:3953`
- Auth: admin (owner for an admin target) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id}
- Response: 200 {ok, id}
- Errors: 400 - (self | last admin | owner); 401 -; 403 -; 404 -
- Web client: `frontend/src/views/Admin.jsx:91`

#### `POST /api/admin/user/role`

- Source: `api/server.js:3568` · Spec: `api/openapi.yaml:4000`
- Auth: owner · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id, admin:bool}
- Response: 200 {ok, id, admin}
- Errors: 400 -; 401 -; 403 -; 404 -
- Web client: `frontend/src/views/Admin.jsx:101`

#### `POST /api/admin/owner`

- Source: `api/server.js:3584` · Spec: `api/openapi.yaml:4044`
- Auth: owner · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {id}
- Response: 200 {ok, id}
- Errors: 400 -; 401 -; 403 -; 404 -
- Web client: `frontend/src/views/Admin.jsx:108`

#### `GET /api/admin/invites`

- Source: `api/server.js:3598` · Spec: `api/openapi.yaml:4084`
- Auth: admin · CSRF: not checked (GET)
- Request: -
- Response: 200 {invites:[{code,note,createdBy,created,usedBy?,usedAt?,usedByName}], invite_only}
- Errors: 401 -; 403 -
- Web client: `frontend/src/views/Admin.jsx:444`

#### `POST /api/admin/invites/new`

- Source: `api/server.js:3607` · Spec: `api/openapi.yaml:4105`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {note?}
- Response: 200 {invite}
- Errors: 401 -; 403 -
- Web client: `frontend/src/views/Admin.jsx:313`

#### `POST /api/admin/invites/revoke`

- Source: `api/server.js:3623` · Spec: `api/openapi.yaml:4137`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {code}
- Response: 200 {ok:true}
- Errors: 400 - "already used"; 401 -; 403 -; 404 -
- Web client: `frontend/src/views/Admin.jsx:319`

#### `GET /api/admin/audit`

- Source: `api/server.js:3640` · Spec: `api/openapi.yaml:4173`
- Auth: admin · CSRF: not checked (GET)
- Request: query: limit 1..200, before (id), cat ("fail" or an event prefix)
- Response: 200 {events, total, nextBefore, enabled, ip_mode, retention:{max,days}, now}
- Errors: 401 -; 403 -
- Web client: `frontend/src/views/Admin.jsx:362`

#### `POST /api/admin/audit/clear`

- Source: `api/server.js:3664` · Spec: `api/openapi.yaml:4234`
- Auth: owner · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok:true}
- Errors: 401 -; 403 -
- Web client: `frontend/src/views/Admin.jsx:374`

### 12.13 AI Coach (22)

#### `GET /api/coach/disclosure`

- Source: `api/coach/routes.js:57` · Spec: `api/openapi.yaml:4256`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {provider, providerLabel, host|null, categories, version:1}
- Errors: 401 -
- Web client: `frontend/src/lib/coach-api.js:181`

#### `GET /api/coach/status`

- Source: `api/coach/routes.js:72` · Spec: `api/openapi.yaml:4298`
- Auth: session · CSRF: not checked (GET)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: -
- Response: 200 {job|null, pending|null, cap, last|null, maxMessageLen}
- Errors: 401 -; 503 off
- Web client: `frontend/src/lib/coach-api.js:86`, `frontend/src/lib/coach-api.js:148`

#### `POST /api/coach/plan`

- Source: `api/coach/routes.js:79` · Spec: `api/openapi.yaml:4320`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {intake?, lang?, refine?}
- Response: 202 {job}
- Errors: 401 -; 400 invalid; 403 consent; 409 busy | shared; 429 cap; 503 off | unprivileged
- Web client: `frontend/src/lib/coach-api.js:99`, `frontend/src/lib/coach-api.js:101`

#### `POST /api/coach/review`

- Source: `api/coach/routes.js:96` · Spec: `api/openapi.yaml:4360`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {lang?, note?, vitals?}
- Response: 202 {job}
- Errors: 401 -; 400 invalid; 403 consent; 409 busy | shared; 429 cap; 503 off | unprivileged
- Web client: `frontend/src/lib/coach-api.js:97`

#### `POST /api/coach/debrief`

- Source: `api/coach/routes.js:111` · Spec: `api/openapi.yaml:4531`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {lang?, workoutId?}
- Response: 202 {job}
- Errors: 401 -; 400 invalid; 403 consent; 409 busy | shared; 429 cap; 503 off | unprivileged
- Web client: `frontend/src/lib/coach-api.js:103`

#### `POST /api/coach/help`

- Source: `api/coach/routes.js:120` · Spec: `api/openapi.yaml:4396`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: help question and visible entries (coach/jobs.js explainHelp)
- Response: 200 {index}
- Errors: 401 -; 400 invalid; 403 consent; 409 busy | shared; 429 cap; 503 off | unprivileged
- Web client: `frontend/src/views/AppHelp.jsx:35`

#### `POST /api/coach/ask`

- Source: `api/coach/routes.js:128` · Spec: `api/openapi.yaml:4442`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {text (required), lang?, today?, vitals?, routines?[<=8]}
- Response: 202 {job}
- Errors: 401 -; 400 invalid; 403 consent; 409 busy | shared; 429 cap; 503 off | unprivileged
- Web client: `frontend/src/lib/coach-api.js:117`

#### `POST /api/coach/adapt`

- Source: `api/coach/routes.js:149` · Spec: `api/openapi.yaml:4481`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {today:{entries:[...]}, entry:int, text?, reason?, activeId?, lang?}
- Response: 202 {job}
- Errors: 401 -; 400 invalid; 403 consent; 409 busy | shared; 429 cap; 503 off | unprivileged
- Web client: `frontend/src/lib/coach-api.js:128`

#### `GET /api/coach/cohort`

- Source: `api/coach/routes.js:172` · Spec: `api/openapi.yaml:4600`
- Auth: session · CSRF: not checked (GET)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: -
- Response: 200 {ok:false, enabled:false} | cohort medians (coach/cohort.js)
- Errors: 401 -; 503 off
- Web client: `frontend/src/lib/coach-api.js:177`

#### `POST /api/coach/cohort/share`

- Source: `api/coach/routes.js:177` · Spec: `api/openapi.yaml:4618`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {share:bool}
- Response: 200 {ok:true, sharing}
- Errors: 401 -; 503 off
- Web client: `frontend/src/lib/coach-api.js:178`

#### `POST /api/coach/pending/resolve`

- Source: `api/coach/routes.js:183` · Spec: `api/openapi.yaml:4564`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: Coach enabled and connected (user routes answer 503 off otherwise)
- Request: {accepted?:[], rejected?:[], dismissed?:bool}
- Response: 200 result of jobs.resolvePending
- Errors: 401 -; 503 off
- Web client: `frontend/src/lib/coach-api.js:179`

#### `POST /api/coach/forget`

- Source: `api/coach/routes.js:195` · Spec: `api/openapi.yaml:4682`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok:true}
- Errors: 401 -
- Web client: `frontend/src/views/Settings.jsx:473`, `frontend/src/lib/coach-api.js:180`

#### `GET /api/admin/coach`

- Source: `api/coach/routes.js:204` · Spec: `api/openapi.yaml:4738`
- Auth: admin · CSRF: not checked (GET)
- Request: -
- Response: 200 the admin Coach card (provider list, model, caps, runtime check, auth state, recent jobs; never a credential)
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/views/AdminCoach.jsx:89`

#### `POST /api/admin/coach/config`

- Source: `api/coach/routes.js:277` · Spec: `api/openapi.yaml:4762`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {enabled?, provider?, model?, baseUrl?, headers?, community?, web?, routinesUrl?, caps?, maxMessageLen?, maxOutputTokens?}
- Response: 200 {ok:true}
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/App.jsx:210`, `frontend/src/views/AdminCoach.jsx:94`

#### `POST /api/admin/coach/test`

- Source: `api/coach/routes.js:352` · Spec: `api/openapi.yaml:4819`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 jobs.testRun() result
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/views/AdminCoach.jsx:111`

#### `POST /api/admin/coach/models`

- Source: `api/coach/routes.js:360` · Spec: `api/openapi.yaml:5029`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok, models, error?}
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/views/AdminCoach.jsx:101`

#### `POST /api/admin/coach/discover`

- Source: `api/coach/routes.js:373` · Spec: `api/openapi.yaml:4999`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {}
- Response: 200 {ok:true, found:[...]}
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/views/AdminCoach.jsx:80`

#### `POST /api/admin/coach/connect`

- Source: `api/coach/routes.js:387` · Spec: `api/openapi.yaml:5055`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {provider?, type: cli-token|oauth|apikey, token, account?}
- Response: 200 {ok:true}
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/App.jsx:209`, `frontend/src/views/AdminCoach.jsx:548`, `frontend/src/views/AdminCoach.jsx:577`

#### `POST /api/admin/coach/chatgpt/start`

- Source: `api/coach/routes.js:414` · Spec: `api/openapi.yaml:4970`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: COACH_CHATGPT_PLAN=on
- Request: {}
- Response: 200 {url, redirect}
- Errors: 401 -; 403 -; 404 - (COACH_CHATGPT_PLAN off)
- Web client: `frontend/src/views/AdminCoach.jsx:516`

#### `POST /api/admin/coach/chatgpt/finish`

- Source: `api/coach/routes.js:426` · Spec: `api/openapi.yaml:4985`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: COACH_CHATGPT_PLAN=on
- Request: {callback: the loopback URL the browser ended on}
- Response: 200 {ok, account, usage}
- Errors: 400 -; 401 -; 403 -; 404 -; 502 -
- Web client: `frontend/src/views/AdminCoach.jsx:522`

#### `POST /api/admin/coach/disconnect`

- Source: `api/coach/routes.js:450` · Spec: `api/openapi.yaml:5101`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Request: {provider?}
- Response: 200 {ok:true}
- Errors: 400 - (validation); 401 -; 403 -
- Web client: `frontend/src/views/AdminCoach.jsx:128`

#### `GET /api/coach/account`

- Source: `api/coach/routes.js:472` · Spec: `api/openapi.yaml:4649`
- Auth: session · CSRF: not checked (GET)
- Request: -
- Response: 200 {mode, provider, providerLabel, account, connected, reason, message}
- Errors: 401 -

### 12.14 Integrations (10)

#### `GET /api/integrations`

- Source: `api/integrations/routes.js:27` · Spec: `api/openapi.yaml:3449`
- Auth: session · CSRF: not checked (GET)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: -
- Response: 200 {providers:[{id,kind,category,events,max,lan?}], connections:[...]}
- Errors: 401 -
- Web client: `frontend/src/views/Integrations.jsx:49`, `frontend/src/views/Modules.jsx:43`, `frontend/src/components/NutriTraceCard.jsx:78`

#### `POST /api/integrations/connect`

- Source: `api/integrations/routes.js:31` · Spec: `api/openapi.yaml:3545`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: {provider, ...provider fields}
- Response: 200 {connection, ...} (secret shown once where the provider has one)
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After); 400 oauth | validation; 409 too-many
- Web client: `frontend/src/views/Integrations.jsx:397`, `frontend/src/components/NutriTraceCard.jsx:24`

#### `POST /api/integrations/update`

- Source: `api/integrations/routes.js:39` · Spec: `api/openapi.yaml:3596`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: {id, label?, events?, paused?, ...}
- Response: 200 connection view
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After)
- Web client: `frontend/src/views/Integrations.jsx:462`, `frontend/src/views/Integrations.jsx:481`, `frontend/src/views/Integrations.jsx:552`, `frontend/src/views/Integrations.jsx:555`

#### `POST /api/integrations/disconnect`

- Source: `api/integrations/routes.js:44` · Spec: `api/openapi.yaml:3629`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: {id}
- Response: 200 {ok:true}
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After)
- Web client: `frontend/src/views/Integrations.jsx:470`, `frontend/src/views/Integrations.jsx:545`, `frontend/src/components/NutriTraceCard.jsx:100`

#### `POST /api/integrations/test`

- Source: `api/integrations/routes.js:51` · Spec: `api/openapi.yaml:3655`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: {id, type?}
- Response: 200 {ok, status, ms, msg, connection}
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After)
- Web client: `frontend/src/views/Integrations.jsx:464`, `frontend/src/views/Integrations.jsx:562`, `frontend/src/components/NutriTraceCard.jsx:94`

#### `POST /api/integrations/retry`

- Source: `api/integrations/routes.js:56` · Spec: `api/openapi.yaml:3690`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: {id}
- Response: 200 {requeued, connection}
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After)
- Web client: `frontend/src/views/Integrations.jsx:465`

#### `GET /api/integrations/nutritrace/foods`

- Source: `api/integrations/routes.js:62` · Spec: `api/openapi.yaml:3484`
- Auth: session · CSRF: not checked (GET)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: query: q
- Response: 200 provider query result
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After); 409 paused; 502 upstream
- Web client: `frontend/src/components/NutriTraceCard.jsx:87`

#### `GET /api/integrations/oauth/start`

- Source: `api/integrations/routes.js:66` · Spec: `api/openapi.yaml:3721`
- Auth: session (redirects when absent) · CSRF: not checked (GET)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: query: provider
- Response: 302 to the provider | 302 to ORIGIN/settings/integrations?intg=..&error=signin|<code>
- Notes: Top-level navigation.
- Web client: `frontend/src/views/Integrations.jsx:519`

#### `GET /api/integrations/oauth/callback`

- Source: `api/integrations/routes.js:82` · Spec: `api/openapi.yaml:3734`
- Auth: provider-redirect (signed state) · CSRF: not checked (GET)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: query: state, code, scope | error
- Response: 302 to ORIGIN/settings/integrations?intg=<provider>&connected=1 | &error=<code>
- Other clients: Strava (browser redirect)

#### `GET /api/integrations/log`

- Source: `api/integrations/routes.js:95` · Spec: `api/openapi.yaml:3747`
- Auth: session · CSRF: not checked (GET)
- Requires: INTEGRATIONS (GET answers an empty list, writes 404 off)
- Request: query: id
- Response: 200 {log:[...], ...outbox counts}
- Errors: 401 -; 404 off | missing; 429 rate (+Retry-After)
- Web client: `frontend/src/views/Integrations.jsx:458`

### 12.15 Community library (LIBRARY) (11)

#### `GET /api/admin/shared`

- Source: `api/library/moderation.js:64` · Spec: `api/openapi.yaml:3137`
- Auth: admin or gym lead (library:moderate) · CSRF: not checked (GET)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: query: status, reported=1, type, owner
- Response: 200 {items (<=200, with owner and reports), counts:{reported,pending,all}, review}
- Errors: 401 -; 403 forbidden; 404 sharing-off; 429 rate-limited
- Web client: `frontend/src/lib/shared-api.js:39`

#### `POST /api/admin/shared/{id}`

- Source: `api/library/moderation.js:86` · Spec: `api/openapi.yaml:3165`
- Auth: admin or gym lead (library:moderate) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: {action: approve|hide|restore|remove, reason}
- Response: 200 {status, copiesRemoved?, item}
- Errors: 400 bad-action | reason-needed; 401 -; 403 forbidden; 404 sharing-off | not-found; 409 removed | withdrawn; 429 rate-limited
- Web client: `frontend/src/lib/shared-api.js:41`

#### `POST /api/admin/users/{uid}/sharing`

- Source: `api/library/moderation.js:111` · Spec: `api/openapi.yaml:3191`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: {banned:bool, reason (required to ban)}
- Response: 200 {banned, items:int}
- Errors: 400 self | reason-needed; 401 -; 403 -; 404 sharing-off | not-found; 429 rate-limited
- Web client: `frontend/src/lib/shared-api.js:42`

#### `GET /api/shared`

- Source: `api/library/routes.js:127` · Spec: `api/openapi.yaml:2933`
- Auth: session · CSRF: not checked (GET)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: query: type, q, lang (csv), sort=new|popular, mine=1, gym (id|"server"), ex, cursor
- Response: 200 {items: SharedItem[] (<=50), next: cursor|null, total}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/shared-api.js:23`

#### `GET /api/shared/{id}`

- Source: `api/library/routes.js:157` · Spec: `api/openapi.yaml:3020`
- Auth: session · CSRF: not checked (GET)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: -
- Response: 200 {item: SharedItem (full payload)}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 403 banned | not-owner (gym item seen by a non-member) | other permission reason
- Notes: {id} = s_[a-z2-7]{16}. A 403 `code` is the permission reason (api/permissions.js); `error` is just "not allowed".
- Web client: `frontend/src/lib/shared-api.js:25`

#### `POST /api/shared`

- Source: `api/library/routes.js:162` · Spec: `api/openapi.yaml:2967`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: {type, payload, consent:{own:true, v, hash}, title?, desc?, lang?, gymId?, src?}
- Response: 201 {id, status: live|pending, item}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 400 type-off | consent-own | payload validation; 403 banned | <permission reason>; 409 consent-outdated {consent} | too-many {max} | media-missing {missing}; 413 quota {quotaMB} | media-too-large {maxMB}; 422 media-blocked | media-type
- Web client: `frontend/src/lib/shared-api.js:26`

#### `PATCH /api/shared/{id}`

- Source: `api/library/routes.js:196` · Spec: `api/openapi.yaml:3029`
- Auth: session (owner) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: If-Match: <rev> (or body.rev); {title?, desc?, lang?, payload?}
- Response: 200 {rev, version, status, item}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 403 not-owner | banned; 409 withdrawn | media-missing; 412 rev-mismatch {rev}; 413 quota | media-too-large; 422 media-blocked | media-type
- Web client: `frontend/src/lib/shared-api.js:27`

#### `DELETE /api/shared/{id}`

- Source: `api/library/routes.js:226` · Spec: `api/openapi.yaml:3055`
- Auth: session (owner) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: {}
- Response: 200 {status:"withdrawn"}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 403 not-owner | banned
- Web client: `frontend/src/lib/shared-api.js:28`

#### `POST /api/shared/{id}/import`

- Source: `api/library/routes.js:237` · Spec: `api/openapi.yaml:3067`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: {}
- Response: 200 {payload, media:[hash], type, title, origin, item}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 403 not-importable; MediaError status/code (413 media-quota, 507 storage-full)
- Web client: `frontend/src/lib/shared-api.js:29`

#### `GET /api/shared/media/{hash}`

- Source: `api/library/routes.js:264` · Spec: `api/openapi.yaml:3125`
- Auth: session · CSRF: not checked (GET)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: -
- Response: 200 raw bytes (same headers as /api/media)
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 404 media-missing
- Web client: `frontend/src/lib/shared-api.js:31`

#### `POST /api/shared/{id}/report`

- Source: `api/library/routes.js:274` · Spec: `api/openapi.yaml:3097`
- Auth: session · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: LIBRARY=on (else 404 sharing-off)
- Request: {reason: spam|offensive|not-theirs|licensed|personal|other, note?}
- Response: 200 {ok:true, status}
- Errors: 401 -; 404 sharing-off | not-found; 429 rate-limited (+Retry-After); 400 bad-reason {reasons}; 403 own-item; 409 already-reported
- Web client: `frontend/src/lib/shared-api.js:30`

### 12.16 Trainers, gyms and sharing (TRAINERS) (34)

#### `GET /api/trainer/members`

- Source: `api/trainers/dashboard-routes.js:122` · Spec: `api/openapi.yaml:5594`
- Auth: session (trainer) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: query: today (ISO, within 1.5 days of server), inactive 2..60
- Response: 200 {today, members:[{grantId, member, gym, levels, paused, since, summary, exNames}], requests, leads}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/trainer-api.js:18`

#### `GET /api/trainer/member`

- Source: `api/trainers/dashboard-routes.js:145` · Spec: `api/openapi.yaml:5627`
- Auth: session (trainer or gym lead with a grant) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: query: id, before?, limit?, today?
- Response: 200 {member, today, levels, grants, ...projection, comments, suggestions, changes, pending}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 403 not-shared; 404 not-found
- Web client: `frontend/src/lib/trainer-api.js:21`

#### `GET /api/trainer/member/photo`

- Source: `api/trainers/dashboard-routes.js:182` · Spec: `api/openapi.yaml:5662`
- Auth: session (grant with photos) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: query: id, hash
- Response: 200 raw image (media headers)
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 400 bad-request; 403 not-shared | level; 404 not-found | media-missing
- Web client: `frontend/src/lib/trainer-api.js:20`

#### `POST /api/trainer/ops`

- Source: `api/trainers/dashboard-routes.js:197` · Spec: `api/openapi.yaml:5701`
- Auth: session (grant with apply/suggest) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {memberId, ops:[...], message?}
- Response: 200 {ok, applied, suggested, refused, undoId, suggestionId}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 403 level | not-shared; 404 not-found; OpError/OrgError codes
- Web client: `frontend/src/lib/trainer-api.js:22`

#### `POST /api/trainer/assign`

- Source: `api/trainers/dashboard-routes.js:223` · Spec: `api/openapi.yaml:5741`
- Auth: session (trainer) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {memberIds:[1..50], routineId, day?: 0..6, message?}
- Response: 200 {ok, results:[{memberId,name,outcome,reason?}], applied, suggested, skipped}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 400 members | day; 404 no-routine
- Web client: `frontend/src/lib/trainer-api.js:23`

#### `POST /api/trainer/comment`

- Source: `api/trainers/dashboard-routes.js:275` · Spec: `api/openapi.yaml:5782`
- Auth: session (grant with workouts) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {memberId, workoutId, text<=1000}
- Response: 200 {ok, id}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 400 empty; 403 <reason> | not-shared; 404 not-found | no-workout
- Web client: `frontend/src/lib/trainer-api.js:24`

#### `POST /api/trainer/leave-gym`

- Source: `api/trainers/dashboard-routes.js:293` · Spec: `api/openapi.yaml:5822`
- Auth: session (trainer) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {gymId}
- Response: 200 {ok, members:int}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 not-trainer
- Web client: `frontend/src/lib/trainer-api.js:29`

#### `GET /api/gym`

- Source: `api/trainers/dashboard-routes.js:306` · Spec: `api/openapi.yaml:5860`
- Auth: session (gym lead) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: query: id, today?
- Response: 200 {gym, leadMode, today, trainers, members, codes, iAmTrainer}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 not-found
- Web client: `frontend/src/lib/trainer-api.js:32`

#### `POST /api/gym/code`

- Source: `api/trainers/dashboard-routes.js:334` · Spec: `api/openapi.yaml:5888`
- Auth: session (gym lead) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {gymId, maxUses?, days?}
- Response: 200 {id, code, link, expires, maxUses, gymId}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 403/404 <reason>
- Web client: `frontend/src/lib/trainer-api.js:33`

#### `POST /api/gym/staff`

- Source: `api/trainers/dashboard-routes.js:344` · Spec: `api/openapi.yaml:5928`
- Auth: session (gym lead) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {gymId, user (account id), on?:bool}
- Response: 200 {ok, trainer, on}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 not-found | no-user
- Web client: `frontend/src/lib/trainer-api.js:34`

#### `GET /api/sharing/inbox`

- Source: `api/trainers/dashboard-routes.js:366` · Spec: `api/openapi.yaml:5968`
- Auth: session (member) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: -
- Response: 200 {items (<=100), undo (<=50), unseen}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/trainer-api.js:37`

#### `POST /api/sharing/inbox/seen`

- Source: `api/trainers/dashboard-routes.js:383` · Spec: `api/openapi.yaml:6034`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {ids?:[...]}
- Response: 200 {ok, seen:int}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/trainer-api.js:39`

#### `POST /api/sharing/inbox/answer`

- Source: `api/trainers/dashboard-routes.js:390` · Spec: `api/openapi.yaml:5993`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id, accept:bool, consent?, lang?}
- Response: 200 {ok, status, undoId? | grantId?, paused?}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 400 kind; 404 no-item; 409 not-free | consent-outdated; 410 not-open | expired
- Web client: `frontend/src/lib/trainer-api.js:38`

#### `POST /api/sharing/undo`

- Source: `api/trainers/dashboard-routes.js:436` · Spec: `api/openapi.yaml:6072`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id, force?:bool}
- Response: 200 {ok:true}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 no-undo; 409 already-undone | changed-since; 410 too-old
- Web client: `frontend/src/lib/trainer-api.js:40`

#### `GET /api/sharing/preview`

- Source: `api/trainers/dashboard-routes.js:458` · Spec: `api/openapi.yaml:6111`
- Auth: session (member) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: query: grant, today?
- Response: 200 the projection that grant sees
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 no-grant
- Web client: `frontend/src/lib/trainer-api.js:41`

#### `GET /api/sharing`

- Source: `api/trainers/routes.js:111` · Spec: `api/openapi.yaml:5129`
- Auth: session (member) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: -
- Response: 200 {leadMode, consent, leadConsent, defaults, connections, leadOnly, gyms, nutrition}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/sharing-api.js:12`

#### `POST /api/sharing/code`

- Source: `api/trainers/routes.js:130` · Spec: `api/openapi.yaml:5156`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {code}
- Response: 200 {kind:"gym", gym, leadMode, member, leadDefaults, consent, expires} | {kind:"trainer", trainer, gym, leadMode, defaults, leadDefaults, consent, expires}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 400 self; 404 code-invalid; 429 code-paused
- Web client: `frontend/src/lib/sharing-api.js:13`

#### `POST /api/sharing/connect`

- Source: `api/trainers/routes.js:148` · Spec: `api/openapi.yaml:5191`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {code, consent:{v,hash}, scopes?, leadScopes?, lang?}
- Response: 200 {ok, id, status, leadId} | gym code: {ok, gymId, leadId, status:"active"}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 code-invalid; 409 consent-outdated {consent}; OrgError codes; 429 code-paused
- Web client: `frontend/src/lib/sharing-api.js:15`

#### `POST /api/sharing/decline`

- Source: `api/trainers/routes.js:171` · Spec: `api/openapi.yaml:5230`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {code}
- Response: 200 {ok:true}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/sharing-api.js:16`

#### `POST /api/sharing/update`

- Source: `api/trainers/routes.js:178` · Spec: `api/openapi.yaml:5263`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id, scopes, consent, lang?}
- Response: 200 {ok, scopes, pairScopes}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 409 consent-outdated; OrgError codes
- Web client: `frontend/src/lib/sharing-api.js:18`

#### `POST /api/sharing/disconnect`

- Source: `api/trainers/routes.js:188` · Spec: `api/openapi.yaml:5300`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id}
- Response: 200 {ok:true}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 no-grant
- Web client: `frontend/src/lib/sharing-api.js:19`

#### `POST /api/sharing/leave`

- Source: `api/trainers/routes.js:199` · Spec: `api/openapi.yaml:5334`
- Auth: session (member) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {gymId}
- Response: 200 {ok, ended:int}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); OrgError codes
- Web client: `frontend/src/lib/sharing-api.js:20`

#### `GET /api/sharing/log`

- Source: `api/trainers/routes.js:210` · Spec: `api/openapi.yaml:5368`
- Auth: session (member) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: query: before, limit 1..200
- Response: 200 share-log page
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/sharing-api.js:21`

#### `GET /api/sharing/export`

- Source: `api/trainers/routes.js:218` · Spec: `api/openapi.yaml:5405`
- Auth: session (member) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: -
- Response: 200 JSON attachment {exported, server, grants, memberships, log, inbox, undo, ...}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/sharing-api.js:22`

#### `GET /api/trainer`

- Source: `api/trainers/routes.js:226` · Spec: `api/openapi.yaml:5431`
- Auth: session (trainer) · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: -
- Response: 200 {canInviteFree, gyms, codes, requests, members}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After)
- Web client: `frontend/src/lib/trainer-api.js:17`

#### `POST /api/trainer/codes`

- Source: `api/trainers/routes.js:245` · Spec: `api/openapi.yaml:5458`
- Auth: session (trainer) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {gymId?, maxUses?, days?}
- Response: 200 {id, code, link, expires, maxUses, gymId}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 403 <permission reason>
- Web client: `frontend/src/lib/trainer-api.js:25`

#### `POST /api/trainer/codes/revoke`

- Source: `api/trainers/routes.js:255` · Spec: `api/openapi.yaml:5494`
- Auth: session (trainer) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id}
- Response: 200 {ok:true}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); OrgError codes
- Web client: `frontend/src/lib/trainer-api.js:26`

#### `POST /api/trainer/requests/answer`

- Source: `api/trainers/routes.js:261` · Spec: `api/openapi.yaml:5527`
- Auth: session (trainer) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id, accept:bool}
- Response: 200 {ok, status}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); OrgError codes
- Web client: `frontend/src/lib/trainer-api.js:27`

#### `POST /api/trainer/disconnect`

- Source: `api/trainers/routes.js:270` · Spec: `api/openapi.yaml:5561`
- Auth: session (trainer) · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id}
- Response: 200 {ok:true}
- Errors: 401 -; 404 trainers-off; 429 rate-limited (+Retry-After); 404 no-grant
- Web client: `frontend/src/lib/trainer-api.js:28`

#### `GET /api/admin/gyms`

- Source: `api/trainers/routes.js:282` · Spec: `api/openapi.yaml:6138`
- Auth: admin · CSRF: not checked (GET)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: -
- Response: 200 {leadMode, gyms:[...counts, staff], freeTrainers, grants}
- Errors: 401 -; 403 -; 404 trainers-off; 429 rate-limited
- Web client: `frontend/src/views/Admin.jsx:245`

#### `POST /api/admin/gyms/new`

- Source: `api/trainers/routes.js:293` · Spec: `api/openapi.yaml:6164`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {name, contact?}
- Response: 200 {ok, gym}
- Errors: 401 -; 403 -; 404 trainers-off; 429 rate-limited; 400 name | gym-limit
- Web client: `frontend/src/views/Admin.jsx:298`

#### `POST /api/admin/gyms/update`

- Source: `api/trainers/routes.js:303` · Spec: `api/openapi.yaml:6199`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id, name?, contact?, disabled?}
- Response: 200 {ok, gym}
- Errors: 401 -; 403 -; 404 trainers-off; 429 rate-limited; 400 name; OrgError codes
- Web client: `frontend/src/views/Admin.jsx:269`

#### `POST /api/admin/gyms/staff`

- Source: `api/trainers/routes.js:314` · Spec: `api/openapi.yaml:6235`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {gymId, userId, role: lead|trainer, on?:bool}
- Response: 200 {ok:true}
- Errors: 401 -; 403 -; 404 trainers-off; 429 rate-limited; 400 role; 403 <reason>; 404 -
- Web client: `frontend/src/views/Admin.jsx:254`, `frontend/src/views/Admin.jsx:262`

#### `POST /api/admin/user/trainer`

- Source: `api/trainers/routes.js:332` · Spec: `api/openapi.yaml:6272`
- Auth: admin · CSRF: origin-check (bypassed by an authenticating Bearer with no cookie)
- Requires: TRAINERS=1 (else 404 trainers-off)
- Request: {id, free:bool}
- Response: 200 {ok, free}
- Errors: 401 -; 403 -; 404 trainers-off; 429 rate-limited; 404 -
- Web client: `frontend/src/views/Admin.jsx:222`

## 13. `api/openapi.yaml` drift

This compares the code at `a4d830df7` with `api/openapi.yaml` (`info.version` 1.4.5). The spec
is accurate at the route level and in most prose. The drift is in the declared responses and
security requirements. This document does not change the spec.

1. **Route keys: none missing in either direction.** 175 `METHOD /path` keys in code and 175 operations in `api/openapi.yaml`, the same set (`api/test/openapi-routes.test.js` enforces it).
2. Routes in code but not in the spec: the **dynamic aliases**. They are made at start-up, so the key-level test does not see them. Under `BASE_PATH` the discovery documents also answer at `/.well-known/<doc><BASE_PATH>` and `/.well-known/oauth-protected-resource<BASE_PATH>/mcp` (`api/server.js:2462-2470`). With `MCP_PUBLIC_ORIGIN` and `BASE_PATH` both set, `<BASE_PATH>/api/oauth/{authorize,register,token,revoke}` are served too (`api/server.js:2562-2568`).
3. **`OPTIONS` (CORS preflight) is not in the spec.** The server answers 204 for any path, lists the allowed methods and headers (including `X-OpenGym-Account` and `If-Match`) and grants Private Network Access to the three app origins (`api/server.js:3747-3794`). `Access-Control-Allow-Private-Network` appears nowhere in the spec.
4. **Security requirement wrong on 7 anonymous routes.** The spec has a global `security: [cookieAuth, bearerAuth]` (`api/openapi.yaml:219-221`). These operations declare no `security: []`, so the spec says they need a session, but the code serves them to anyone: `GET /.well-known/oauth-authorization-server`, `GET /.well-known/openid-configuration`, `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp`, `GET /api/oauth/authorize`, `POST /api/oauth/register`, `POST /api/oauth/revoke`.
5. **`409 account-mismatch` appears in the descriptions only.** `PUT /api/media/{hash}` (`api/openapi.yaml:2716`) and `POST /api/media/missing` (`:2835`) explain the `X-OpenGym-Account` refusal but declare no `409` response. The refusal was verified at runtime.
6. **`503 state unreadable` is undocumented** on `GET`/`PUT /api/data`, `GET`/`PUT /api/token/data` and `GET /api/calendar/{token}.ics` (`api/server.js:277-286`). The string 'state unreadable' does not occur in the spec. Verified at runtime for `/api/data`.
7. **`/mcp` is not in the spec.** That is by design: it is the separate MCP container (`mcp/src/http.js`), documented in `docs/MCP_REMOTE.md`. Section 10 of this contract covers it.
8. **Status codes: 34 operations can return a status their spec entry does not list.** The table below was made by a static scan of each handler and its guard; entries marked "verified" were reproduced at runtime. Most gaps are the shared guards: the library's 401/404/429, the trainer admin guard's 403, and the per-account budgets' 429.
9. **Test gap.** `api/test/openapi-routes.test.js` checks route keys, the error codes of `POST /api/register/password` and `POST /api/account/email`, and `mcpAddress`. It does not check status codes or security requirements, which is why the gaps above went unnoticed.

| Operation | Handler | Spec line | Status codes the code returns that the spec omits |
|---|---|---|---|
| `DELETE /api/shared/{id}` | `api/library/routes.js:226` | `api/openapi.yaml:3044` | 401 (verified), 429 |
| `GET /api/admin/gyms` | `api/trainers/routes.js:282` | `api/openapi.yaml:6125` | 403 (verified) |
| `GET /api/admin/shared` | `api/library/moderation.js:64` | `api/openapi.yaml:3126` | 401, 404, 429 |
| `GET /api/admin/user` | `api/server.js:3467` | `api/openapi.yaml:3861` | 429 |
| `GET /api/calendar/{token}.ics` | `api/server.js:3121` | `api/openapi.yaml:1338` | 503 |
| `GET /api/data` | `api/server.js:3209` | `api/openapi.yaml:2452` | 503 (verified) |
| `GET /api/shared/media/{hash}` | `api/library/routes.js:264` | `api/openapi.yaml:3114` | 401, 429 |
| `GET /api/shared/{id}` | `api/library/routes.js:157` | `api/openapi.yaml:3009` | 429 |
| `GET /api/token/data` | `api/server.js:3145` | `api/openapi.yaml:1376` | 503 |
| `PATCH /api/shared/{id}` | `api/library/routes.js:196` | `api/openapi.yaml:3018` | 401, 409, 413, 429 |
| `POST /api/admin/coach/chatgpt/finish` | `api/coach/routes.js:426` | `api/openapi.yaml:4972` | 401, 403, 404 |
| `POST /api/admin/gyms/new` | `api/trainers/routes.js:293` | `api/openapi.yaml:6151` | 400, 403 |
| `POST /api/admin/gyms/staff` | `api/trainers/routes.js:314` | `api/openapi.yaml:6222` | 400, 403 |
| `POST /api/admin/gyms/update` | `api/trainers/routes.js:303` | `api/openapi.yaml:6186` | 400, 403 |
| `POST /api/admin/shared/{id}` | `api/library/moderation.js:86` | `api/openapi.yaml:3154` | 401, 404, 429 |
| `POST /api/admin/user/trainer` | `api/trainers/routes.js:332` | `api/openapi.yaml:6259` | 403 |
| `POST /api/admin/users/{uid}/sharing` | `api/library/moderation.js:111` | `api/openapi.yaml:3180` | 400, 401, 429 |
| `POST /api/calendar` | `api/server.js:3084` | `api/openapi.yaml:1303` | 503 |
| `POST /api/media/missing` | `api/server.js:2309` | `api/openapi.yaml:2824` | 409 (verified) |
| `POST /api/oauth/deny` | `api/server.js:2530` | `api/openapi.yaml:4925` | 401 |
| `POST /api/push/rest-timer` | `api/server.js:3385` | `api/openapi.yaml:3362` | 429 |
| `POST /api/push/test` | `api/server.js:3377` | `api/openapi.yaml:3344` | 429 (verified) |
| `POST /api/shared` | `api/library/routes.js:162` | `api/openapi.yaml:2956` | 404 |
| `POST /api/shared/{id}/import` | `api/library/routes.js:237` | `api/openapi.yaml:3056` | 401, 403, 429 |
| `POST /api/shared/{id}/report` | `api/library/routes.js:274` | `api/openapi.yaml:3086` | 401, 404 |
| `POST /api/sharing/code` | `api/trainers/routes.js:130` | `api/openapi.yaml:5143` | 400 |
| `POST /api/sharing/inbox/answer` | `api/trainers/dashboard-routes.js:390` | `api/openapi.yaml:5980` | 400, 409, 410 |
| `POST /api/sharing/undo` | `api/trainers/dashboard-routes.js:436` | `api/openapi.yaml:6059` | 409, 410 |
| `POST /api/trainer/assign` | `api/trainers/dashboard-routes.js:223` | `api/openapi.yaml:5728` | 400 |
| `POST /api/trainer/codes` | `api/trainers/routes.js:245` | `api/openapi.yaml:5445` | 403 |
| `POST /api/trainer/comment` | `api/trainers/dashboard-routes.js:275` | `api/openapi.yaml:5769` | 400 |
| `PUT /api/data` | `api/server.js:3253` | `api/openapi.yaml:2478` | 503 (verified) |
| `PUT /api/media/{hash}` | `api/server.js:2289` | `api/openapi.yaml:2704` | 409 (verified) |
| `PUT /api/token/data` | `api/server.js:3160` | `api/openapi.yaml:1399` | 503 |

## 14. Observations for frontend work

No product code was changed. Each point is something a frontend change has to work with.

- **Routes the web bundle never calls (19).** `GET /.well-known/oauth-authorization-server`, `GET /.well-known/openid-configuration`, `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp`, `POST /api/oauth/register`, `GET /api/oauth/authorize`, `POST /api/oauth/token`, `POST /api/oauth/revoke`, `GET /api/calendar/{token}.ics`, `GET /api/token/me`, `GET /api/token/data`, `GET /api/token/data/rev`, `PUT /api/token/data`, `GET /api/coach/account`, `GET /api/integrations/oauth/callback`, `GET /api/oidc/callback`, `POST /api/watch/redeem`, `GET /api/watch/box`, `POST /api/watch/box`. Their callers are the phone shell, the MCP server, the Zepp watch, calendar apps, identity providers and assistants (see "Other clients" in section 12).
- **`Retry-After` is not readable cross-origin.** Only `Content-Length` is exposed, and only on media files (`api/server.js:2269`). A paired phone must use the body's `retryAfter`. The OIDC burst 429 (`api/oidc/routes.js:312`) and the Coach `cap` 429 have no `retryAfter` at all, so the client needs a fallback delay there.
- **The sync conflict has no `code`.** `PUT /api/data` and `PUT /api/token/data` answer `409 {"error":"conflict", ...}`. Branch on the status plus `error === "conflict"`, or on the presence of `state` (`frontend/src/store/useStore.js:886-961` uses the status).
- **`POST /api/logout` sends no `Set-Cookie`** (verified). The session ends server-side; the browser keeps a dead cookie until it expires or the next sign-in replaces it. `POST /api/logout/all` and account deletion do clear it.
- **Preview deployments can read but not write.** A Vercel preview origin differs from `ORIGIN`, so every same-origin write is refused `403 origin-mismatch` with `expected`. Passkeys are also bound to `RP_ID`.
- **Feature `404`s differ.** Some disabled features remove their routes (a plain `404 not found`). Others keep them and answer with a code (`sharing-off`, `trainers-off`, `off`, and `503 off` for the Coach). Prefer the `config` block over probing.
- **`HEAD` is not routed.** Monitoring must use `GET /api/health`.

## 15. Verification log

**Static checks.**

- The route keys were read out of the 8 route files with the same pattern as `api/test/openapi-routes.test.js`. The result is 175 keys.
- The spec's `paths` were parsed into 175 operations, and the two sets are equal.
- Every `file:line` in sections 1-11 was checked against the source at `a4d830df7`.
- The web-client callers come from a scan of literal `/api/...` strings in `frontend/src` (tests excluded). The method is taken from the call, or from the route when only one method serves the path.

**Runtime checks.** Two API instances ran from this branch (`node server.js`) on `127.0.0.1`, each with an
empty temporary `DATA_DIR`, synthetic accounts and synthetic data:

- **min**: all defaults.
- **full**: `PASSWORD_LOGIN=1 MCP=1 LIBRARY=1 TRAINERS=1 FIRST_USER_ADMIN=1`, with OIDC against the repository's test provider (`api/test/mock-oidc.mjs`) on loopback.

No production host was contacted. The calls below were made and their answers match sections 3-10:

| Instance | Call | Status | `code` | Notable headers |
|---|---|---|---|---|
| min | GET /api/health | 200 |  |  |
| min | config anon (minimal instance) | 200 |  |  |
| full | config anon (full instance) | 200 |  |  |
| full | me anon | 401 |  |  |
| full | HEAD health | 404 |  |  |
| full | preflight from app origin with PNA | 204 |  | PNA true |
| full | preflight from other origin | 204 |  |  |
| full | unknown route | 404 |  |  |
| full | path normalisation | 404 |  |  |
| full | register/password | 200 |  |  |
| full | config signed in (full instance) | 200 |  |  |
| full | GET /api/me | 200 |  |  |
| full | csrf same-site refused | 403 | origin-mismatch |  |
| full | csrf Origin mismatch, no Sec-Fetch-Site | 403 | origin-mismatch |  |
| full | csrf Origin match | 200 |  |  |
| full | csrf no Origin (non-browser) | 200 |  |  |
| full | content-type text/plain | 415 |  |  |
| full | array body | 400 |  |  |
| full | bad bearer cross-origin | 401 |  |  |
| full | GET /api/data | 200 |  |  |
| full | GET /api/data/rev | 200 |  |  |
| full | PUT data first | 200 |  |  |
| full | PUT data stale baseRev -> 409 | 409 |  |  |
| full | PUT data right rev, wrong wid -> 409 | 409 |  |  |
| full | PUT data empty state | 400 |  |  |
| full | PUT data workouts not array | 400 |  |  |
| full | GET /api/nudge-check?date=2026-11-28 | 200 |  |  |
| full | GET /api/nudge-check?date=bad | 400 | date-invalid |  |
| full | POST /api/media/missing | 200 |  |  |
| full | PUT media wrong account header | 409 | account-mismatch |  |
| full | PUT media ok | 201 |  |  |
| full | PUT media again (existed) | 200 |  |  |
| full | PUT media hash mismatch | 400 | hash-mismatch |  |
| full | PUT media bad type | 415 | media-type |  |
| full | GET media | 200 |  |  |
| full | POST /api/media/sweep | 200 |  |  |
| full | push/test #1 | 200 |  |  |
| full | push/test #2 | 200 |  |  |
| full | push/test #3 | 200 |  |  |
| full | push/test #4 | 200 |  |  |
| full | push/test #5 | 200 |  |  |
| full | push/test #6 | 200 |  |  |
| full | push/test #7 | 200 |  |  |
| full | push/test #8 | 200 |  |  |
| full | push/test #9 | 200 |  |  |
| full | push/test #10 | 200 |  |  |
| full | push/test #11 | 429 | locked | Retry-After 600 |
| full | GET /api/tokens | 200 |  |  |
| full | POST /api/tokens | 200 |  |  |
| full | token nothing-granted | 400 | nothing-granted |  |
| full | token bad-days | 400 | bad-days |  |
| full | GET /api/token/me | 200 |  |  |
| full | GET /api/token/data | 200 |  |  |
| full | GET /api/token/data/rev | 200 |  |  |
| full | token PUT no baseRev | 400 | base-rev |  |
| full | token PUT stale | 409 |  |  |
| full | token PUT plans view-only | 200 |  |  |
| full | token PUT ok | 200 |  |  |
| full | token invalid | 401 | token-invalid | WWW-Authenticate Bearer |
| full | ogt token is never a session | 401 |  |  |
| full | GET /api/calendar | 200 |  |  |
| full | POST /api/calendar | 200 |  |  |
| full | GET /api/calendar/ogt_<token>.ics | 200 |  |  |
| full | pair/create without proof | 403 | current-required |  |
| full | pair/create with password proof | 200 |  |  |
| full | pair/redeem from app origin | 200 |  |  |
| full | me with bearer from app origin | 200 |  |  |
| full | bearer write cross-origin ok | 200 |  |  |
| full | pair/redeem invalid | 400 | pair-invalid |  |
| full | oidc start web | 302 |  | Location provider authorize |
| full | oidc start unknown mode | 400 |  |  |
| full | oidc start app bad return | 400 | oidc-return |  |
| full | oidc callback bad state | 302 |  | Location …?oidc-error=state#/ |
| full | oidc start link w/o ticket | 302 |  | Location …?oidc-error=link-expired#/settings/account |
| full | oidc link no proof | 403 | current-required |  |
| full | oidc app redeem invalid | 400 | oidc-invalid |  |
| full | oidc delete-profile no proof | 403 |  |  |
| full | GET /api/admin/oidc | 200 |  |  |
| full | GET /api/oidc/start | 302 |  | Location provider authorize |
| full | oidc callback ok | 302 |  | Location …?oidc=signed-in#/ |
| full | GET /.well-known/oauth-authorization-server | 200 |  |  |
| full | GET /.well-known/openid-configuration | 200 |  |  |
| full | GET /.well-known/oauth-protected-resource | 200 |  |  |
| full | GET /.well-known/oauth-protected-resource/mcp | 200 |  |  |
| min | discovery with MCP off | 404 |  |  |
| full | oauth register (cross-origin, exempt) | 201 |  |  |
| full | oauth authorize | 302 |  | Location …/#/connect/<id> |
| full | GET /api/oauth/request?id=<id> | 200 |  |  |
| full | POST /api/oauth/approve | 200 |  |  |
| full | oauth token | 200 |  |  |
| full | oauth token bad | 400 |  |  |
| full | oauth revoke unknown | 200 |  |  |
| min | password route with PASSWORD_LOGIN off | 404 |  |  |
| min | library off, anon | 404 | sharing-off |  |
| min | trainers off, anon | 404 | trainers-off |  |
| min | integrations anon | 401 |  |  |
| min | oidc not configured | 404 |  |  |
| min | tokens anon (API_TOKENS default on) | 401 |  |  |
| full | coach off | 503 | off |  |
| full | GET /api/coach/disclosure | 200 |  |  |
| full | GET /api/coach/account | 200 |  |  |
| full | GET /api/integrations | 200 |  |  |
| full | integrations off connect | 404 | off |  |
| full | GET /api/shared | 200 |  |  |
| full | GET /api/sharing | 200 |  |  |
| full | GET /api/trainer | 200 |  |  |
| full | GET /api/admin/users | 200 |  |  |
| full | GET /api/admin/audit?limit=2 | 200 |  |  |
| full | GET /api/admin/gyms | 200 |  |  |
| full | GET /api/account/passkeys | 200 |  |  |
| full | GET /api/account/password | 200 |  |  |
| full | GET /api/watch/links | 200 |  |  |
| full | POST /api/watch/pair | 200 |  |  |
| full | watch box no token | 401 | watch-unpaired |  |
| full | GET /api/push/public-key | 200 |  |  |
| full | food lookup disabled | 403 | food-lookup-disabled |  |
| full | addons food off | 404 |  |  |
| full | body > 5 MiB | 413 |  |  |
| full | logout | 200 |  |  |
| full | me after logout | 401 |  |  |
| full | login/password | 200 |  |  |
| full | register bob | 200 |  |  |
| full | admin/gyms as non-admin (spec lacks 403) | 403 |  |  |
| full | admin/users as non-admin | 403 |  |  |
| full | media/missing account-mismatch (spec lacks 409) | 409 | account-mismatch |  |
| full | DELETE shared anon (spec lacks 401) | 401 |  |  |
| full | rest-timer 400 | 400 |  |  |
| full | GET /api/config | 200 |  |  |
| full | publish tip | 201 |  |  |
| full | PATCH stale If-Match -> 412 | 412 | rev-mismatch |  |
| full | PATCH If-Match ok | 200 |  |  |
| full | report own item | 403 | own-item |  |
| full | GET data, state unreadable (spec lacks 503) | 503 |  |  |
| full | PUT data, state unreadable (spec lacks 503) | 503 |  |  |
| full | POST /api/oidc/app/redeem | 400 | oidc-invalid |  |
| full | oidc start while throttled | 302 |  | Location …?oidc-error=throttled#/ |

Notes on the runtime checks:

- `GET /api/media/..%5Cdata` reached routing and answered 404. The 400 path-hygiene refusal is for a raw backslash or dot segment, which `urllib` cannot send.
- "token PUT plans view-only" answered 200 because the scoped write changed nothing (`unchanged`). A change to a view-only category is refused `403 scope` (`api/server.js:3160`), which was not exercised.
- The "OIDC app redeem" 429 arrived after 17 bad codes in a minute: the `oidc` address pause starts before the 30/min burst cap. No `Retry-After` was sent.

**Not verified.**

- The Vercel limits: body size on the external rewrite and timeouts.
- Coach, integrations and food lookup with real providers. They need credentials and third-party calls, so only their "off" answers were exercised.
- Passkey ceremonies, which need a WebAuthn authenticator.
- `/mcp` itself.

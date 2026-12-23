# Staging variables: names, places, checks

Every setting staging needs, where it goes, and how to tell that it is right. No values are written
here. The test steps are in [STAGING-ACCEPTANCE-CHECKLIST.md](STAGING-ACCEPTANCE-CHECKLIST.md).

**Never** put a value from the "Secret" rows in a chat, a file or a commit, and never copy a
production value into staging.

## Check the running site

```sh
node cloudflare/ironvane-preview/settings.mjs            # signed out, reads public answers only
node cloudflare/ironvane-preview/settings.mjs --sign-in  # also signs both test users in and out
```

Each line says PASS, FAIL with the setting to look at, or SKIP. It prints no key, address or password.
The computer or cloud environment must be allowed to reach `ironvane-staging.sorensadr.workers.dev` and
`bdcxmnjcohvufgzweuzt.supabase.co`.

Result on 2026-12-23, signed out: everything it could reach passed. The Supabase host was not allowed
from there, but that day's staging deploy test showed that the project accepts the key. Everything that
needs a test user is still open.

## Push notifications: nothing to set

The API makes its own push key pair on first start and keeps it in `/data/vapid.json`. Staging already
answers with a valid public key, and it is not production's. There is no push secret for Railway,
GitHub or Supabase.

- `VAPID_SUBJECT` is optional: the contact address sent to Apple, Google and Mozilla. Unset, it is
  `ORIGIN`. If set, it must start with `mailto:` or `https://`, or the API does not start.
- Do not delete or copy `vapid.json`. With a new key, phones that had reminders on get none until the
  app is opened again.
- A valid key does not prove delivery. That takes one test notification on a real phone.

## Railway, project `54b731ec-d1fc-45e4-bf53-27d17b5d8def`

Railway calls this project's only environment `production`. It is staging.

| Service | Variable | Value | Secret |
|---|---|---|---|
| `ironvane-api` | `ORIGIN` | `https://ironvane-staging.sorensadr.workers.dev` | no |
| | `RP_ID` | `ironvane-staging.sorensadr.workers.dev` | no |
| | `OIDC_ISSUER` | `https://bdcxmnjcohvufgzweuzt.supabase.co/auth/v1` | no |
| | `OIDC_CLIENT_ID` | the staging OAuth client's id | no |
| | `OIDC_ONLY`, `OIDC_LABEL` | `1`, `IronVane Staging` | no |
| | `DATA_DIR` | `/data`, on its own volume | no |
| | `PORT` | the port Railway sends traffic to | no |
| | `MCP` | `on` | no |
| | `ADMIN_UIDS` | staging account ids only, or unset | no |
| | `TRUST_PROXY_SECRET` | the same random value as the staging Worker's secret, 32+ characters, or unset | yes |
| `ironvane-mcp` | `OPENGYM_API_URL` | the staging API's private Railway address | no |
| | `ORIGIN` | the same as the API's | no |
| | `MCP_PORT` | the port Railway sends traffic to | no |
| | `RAILWAY_DOCKERFILE_PATH` | `mcp/Dockerfile` | no |

The API's session key and push keys are files it writes to `/data`, not variables.

`TRUST_PROXY_SECRET` makes the API throttle sign-in per visitor instead of per Worker egress; the Worker side is a `wrangler secret`, see docs/next/CLOUD-SERVER.md "Known limit: sign-in throttling". Set it on both or neither.

## Supabase, project `bdcxmnjcohvufgzweuzt`

| Place | Name | Value | Secret |
|---|---|---|---|
| Edge Functions > Secrets | `APP_ORIGIN` | the staging address, as `ORIGIN` above | no |
| | `ENTITLEMENT_SIGNING_JWK` | the **private** half of staging's own key pair | **yes** |
| | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_IDS` | Stripe test mode, only for billing tests | **yes** |
| Authentication > OAuth Server | redirect address of the client | `https://ironvane-staging.sorensadr.workers.dev/api/oidc/callback` | no |

Supabase provides `SUPABASE_URL` and the service key to functions itself.

## GitHub

| Place | Name | Value | Secret |
|---|---|---|---|
| Environment `cloudflare-staging` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | see [CLOUDFLARE-RELEASES.md](../deployment/CLOUDFLARE-RELEASES.md#set-up-once) | **yes** |
| Actions variables | `STAGING_SUPABASE_URL` | `https://bdcxmnjcohvufgzweuzt.supabase.co` | no |
| | `STAGING_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | no |
| | `STAGING_ENTITLEMENT_PUBLIC_JWK` | the **public** half: no `"d"` in it | no |
| | `STAGING_LEGAL_EFFECTIVE` | optional: `draft` shows the legal pages on staging, marked as drafts. Unset: no pages | no |

A deploy stops before the build if the Supabase project refuses the publishable key, or if the
entitlement variable holds a private key.

### The paid plan key pair

The two halves have to be from one pair. Do not make a new pair just to be safe: `--sign-in` checks the
one that is there. If that check fails, make a pair with the command in
[supabase/README.md](../../supabase/README.md#secrets-set-in-supabase-never-in-a-file-here), on your own
computer, set both halves, and deploy staging again.

## Test users and the live tests

These go in the separate staging cloud environment or in your own shell, never in the production
environment, GitHub or a file.

| Name | Value | Secret |
|---|---|---|
| `LIVE_SUPABASE_URL` | the same as `STAGING_SUPABASE_URL` | no |
| `LIVE_SUPABASE_KEY` | the same as `STAGING_SUPABASE_PUBLISHABLE_KEY`; never a secret or `service_role` key | no |
| `LIVE_USER_A`, `LIVE_USER_B` | `email:password` of two different made-up users | **yes** |
| `LIVE_USER_DISPOSABLE` | optional third user. The test **deletes** this account | **yes** |

Make each user in staging Supabase: Authentication > Users > Add user > Create new user, with "Auto
Confirm User" on. Use a password used nowhere else.

```sh
node cloudflare/ironvane-preview/settings.mjs --sign-in &&
node --test supabase/tests/live.test.mjs supabase/tests/live-account.test.mjs
```

Always run them in this order. The live tests skip when a name is missing or mistyped, and a skipped run
can look like a pass; the first command fails and names it, and accepts only the staging project. The
live tests have to report 0 skipped, or 1 without `LIVE_USER_DISPOSABLE`.

| Message | Meaning |
|---|---|
| `refuses this publishable key` | the key is from another project, or was revoked |
| `sign-in answered 400 invalid_credentials` | the user does not exist in staging, or the password is wrong |
| `sign-in answered 400 email_not_confirmed` | the user was made without "Auto Confirm User" |
| `may not be allowed to reach that host` | a network setting, not a key |
| `the function entitlement-token answered 404` | the function is not deployed to staging |

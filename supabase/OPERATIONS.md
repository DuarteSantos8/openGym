# Backend release and sandbox guide

## Local Stripe verification

Use Node 26 from the repository root. The isolated package is under supabase/tests/stripe. The SDK pin must match the three Edge imports. The first block is entirely local after installation.

```powershell
npm ci --prefix supabase/tests/stripe --ignore-scripts
npm test --prefix supabase/tests/stripe
node --test api/test/cloud-functions.test.js
```

### Opt-in test-mode run

Use a dedicated Stripe sandbox with no production forwarding, a working test Portal configuration, and existing approved recurring prices for licensed, fixed-amount subscription plans. Supply the test secret and price list through the runner's secret environment. No Supabase credential, real user, external webhook endpoint or private entitlement signing key is needed. The test creates its own signing material in memory.

The non-secret opt-in is scoped to the process. From the repository root in a fresh PowerShell session, run the following after securely injecting the two inputs.

```powershell
$env:IRONVANE_STRIPE_SANDBOX = '1'
npm run test:sandbox --prefix supabase/tests/stripe
```

The runner file is [sandbox.test.mjs](tests/stripe/sandbox.test.mjs). The first ID must identify a positive recurring sandbox price. A second compatible ID exercises changing plans in both directions on a disposable subscription. Supply a comma-separated list. Do not create prices to satisfy this test. Use a sandbox with customer, payment method, subscription and Checkout Session read and write permission, Portal Session creation and Price and Invoice reads. Avoid shell tracing or verbose network logs.

[config.mjs](tests/stripe/config.mjs) prefers STRIPE_TEST_SECRET_KEY and STRIPE_TEST_PRICE_IDS. It can reuse STRIPE_SECRET_KEY and STRIPE_PRICE_IDS in a sandbox-only environment. Missing authorization or a non-test key fails before contacting Stripe. Without opt-in the external case skips. The runner verifies price mode before creating a synthetic customer, and validates customer ownership before cleanup.

The external case creates and expires a hosted Checkout Session, validates its two return targets, and creates a paid test subscription separately with Stripe's supported PaymentMethod fixture. It exercises the Portal, subscription transitions, missed-event recovery, duplicate signed delivery, cancellation, and a declined test payment. The runner deletes only the customer it tagged in this run. If interrupted, review test customers marked ironvane_sandbox in the isolated sandbox. No product, pricing, Portal settings, live charges or hosted IronVane data should change.

The runner uses an in-memory Supabase substitute and locally signed deliveries. A completed payment in the hosted Checkout UI, actual webhook transport, email delivery and a linked hosted profile require a separate acceptance run. Use [Stripe test methods](https://docs.stripe.com/testing) in a browser only on the dedicated sandbox. Verify abandon, successful return, delayed confirmation, payment failure, recovery, plan change and end-of-term cancellation. Confirm a return URL alone never changes access.

## Environment inventory

Names only. Configure only the groups applicable to the deployment.

| Scope | Names |
|---|---|
| Node and origins | PORT, DATA_DIR, ORIGIN, ORIGIN_ALIASES, RP_ID, TRUST_PROXY, BODY_TIMEOUT_MS |
| Account policy | ALLOW_GUEST, INVITE_ONLY, PASSWORD_LOGIN, SESSION_DAYS, SESSION_SAMESITE, AUTH_BURST, ACCOUNT_FAILS, OIDC_BURST_PER_MIN |
| Identity provider | OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_LABEL, OIDC_SCOPES, OIDC_REDIRECT_URI, OIDC_TOKEN_AUTH, OIDC_GROUPS_CLAIM, OIDC_ALLOWED_GROUPS, OIDC_ROLE_MAP, OIDC_EMAIL_LINKING, OIDC_ONLY, OIDC_LOGOUT |
| Cloud web public configuration | VITE_EDITION, VITE_CLOUD_SERVER, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_ENTITLEMENT_PUBLIC_JWK |
| Server-side functions | SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_SERVICE_ROLE_KEY, APP_ORIGIN, ENTITLEMENT_SIGNING_JWK, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_IDS |
| MCP and scoped API clients | MCP, MCP_PUBLIC_ORIGIN, MCP_PORT, OPENGYM_API_URL, OPENGYM_DATA, OPENGYM_UID, API_TOKENS, TOKEN_READS_PER_MIN, TOKEN_WRITES_PER_HOUR |
| Local acceptance | IRONVANE_STRIPE_SANDBOX, STRIPE_TEST_SECRET_KEY, STRIPE_TEST_PRICE_IDS, LIVE_SUPABASE_URL, LIVE_SUPABASE_KEY, LIVE_USER_A, LIVE_USER_B, LIVE_USER_DISPOSABLE, E2E_PORT_OFFSET, E2E_FIREFOX, E2E_TEXT_ONLY |
| Local server operation logs | API_OPERATION_LOG |

## Migration and rollback

1. Check the migration history against the exact target before rollout. Verify recoverable backups of both the billing database and the training volume. Preserve identity mappings, signing key continuity, environment separation and the single-writer rule. Follow the [earlier migration recovery notes](../docs/deployment/billing-review-recovery/README.md) for the preceding versions.
2. Rehearse all migrations in order on an empty isolated database. For plain PostgreSQL only, apply tests/local-shim.sql before the migrations. Use tests/rls.sql only on synthetic data. The new [migration](migrations/20261216130000_stripe_snapshot.sql) is transactional. It adds a default-false flag and service-only function. It does not backfill payments, change account IDs or touch training data. Plan for a brief table lock. No new index is required for the existing user and customer lookups.
3. Deploy the database first. Confirm PostgREST sees the new RPC and role grants. Deploy the matching webhook, entitlement, checkout and portal functions as a coordinated set. Prevent overlap with old webhook writers during cutover. Browser-facing functions require verified Supabase sessions. Stripe calls only the signature-verifying webhook. Use a separate webhook secret per environment.
4. On a failed migration, let the transaction roll back and retain the previous code. On a failed function rollout, suspend new sales and webhook writes, restore known-good function artifacts and leave the additive schema in place. Keep signed deliveries available for replay. The previous writer does not understand processing invoices. Keep it paused until open payments have been compared with Stripe and active pending rows are resolved. Avoid dropping billing history or restoring the whole database over newer activity.
5. Only consider schema removal under a separately approved rollback after every caller has moved off the RPC, outstanding payments are reconciled and a verified export is available. Recheck per-owner subscription and entitlement counts before reopening billing. No rollback of workout files is needed for this change.

## Delivery and recovery

Register the following events in the approved environment.

- checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed
- customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, customer.subscription.paused, customer.subscription.resumed
- invoice.paid, invoice.payment_failed, invoice.payment_action_required, invoice.voided, invoice.marked_uncollectible

The SDK verifies the original body and the credential mode is checked before ledger writes. A finished duplicate is acknowledged. A busy lease or mismatched owner leaves the event open to retry. A crash after the SQL transaction and before the completion mark is safe to replay. The lease is checked again inside SQL. A stale owner cannot commit after the lease has been replaced.

For a discrepancy, compare Stripe's current subscription, invoice status and settled coverage against the account's existing customer mapping. Use the [explicit account refresh](INTEGRATION.md) for a missed delivery. A missing association or unexpected price requires review. Never attach a customer by email, trust a browser-supplied subscription ID, treat an empty list as cancellation or edit a grant to make the UI appear paid. After correcting configuration in the approved environment, resend the original event via Stripe, check the processing mark and confirm a freshly signed entitlement for the verified user. For an already processed event, use explicit refresh instead of changing the ledger.

Watch Edge status, duration, dbCalls, dbMs and bounded result categories in existing platform logs. Database time is cumulative client wait and can exceed elapsed time for concurrent reads. Investigate persistent review, orphan, unavailable or in-progress outcomes, undelivered events and old unprocessed ledger records. The Node API opt-in emits coarse status and duration for supported authentication and sync actions, plus other server errors. Aggregate by operation and status. Exclude conflicts from storage-failure rates and track session restoration separately from interactive sign-in. No external telemetry is introduced.

See [Stripe webhook guidance](https://docs.stripe.com/webhooks), [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests) and [Supabase's Edge example](https://supabase.com/docs/guides/functions/examples/stripe-webhooks).

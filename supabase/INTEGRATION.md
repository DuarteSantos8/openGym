# IronVane Cloud integration contract

The self-hosted app and MCP keep their current contracts. Only the Cloud build uses these billing functions. The exercise media restriction in ADR 0009 still applies. See [backend baseline](BACKEND-BASELINE.md), [sandbox and release guide](OPERATIONS.md) and the [API inventory](../docs/api/FRONTEND-INTEGRATION-CONTRACT.md).

## Account and training state

- First Rep controls presentation only. Skip, reduced motion and a successful lift must reveal the same authentication choices. None of these transitions creates a session or sets a billing flag.
- Obtain sign-in capabilities from `GET /api/config`. Respect `invite_only`, `allow_guest`, `password_login` and the optional `oidc` object including `only`. The paired passkey registration and login routes remain available according to server policy. Password registration, password sign-in and password reset remain conditional. Show an explicit loading state while restoring a session.
- For the training session use `GET /api/me`. The successful response contains `user` with `id`, `name`, `admin` and optional `owner` or `oidc`. A 401 requires sign-in. A temporary provider or transport error should preserve unsent work and offer retry. Normal browser clients use the existing cookie. Follow the existing logout or logout-all action. A Cloud and training account can have different subjects.
- Keep the Cloud client in frontend/src/lib/cloud/auth.js. Supabase handles email signup, verification, password sign-in, recovery, password change, token refresh and local logout. The hosted profile uses PostgREST `profiles`, filtered by the authenticated ID. Read `id,display_name,experience,node_uid`. Only display name and experience are editable. Wait for the Auth trigger to initialize it. Never infer a training link from a matching name or email.
- Keep the current OIDC start, callback, link, unlink and consent paths. Require the configured provider and approved return URLs. When a saved training session belongs to another subject, use the existing switch-account flow. A device-only fallback does not imply training sync. Preserve the two-session sign-out ordering, clear account-specific UI and discard stale responses when the user changes.
- Hosted export and deletion use `export-account` and `delete-account`. Keep the linked-profile preflight, subject match and existing prepare, abort and delete flow. An open Checkout or billable subscription blocks deletion. Export training history separately. Do not automate deletion after a failed preflight.
- Load training via `GET /api/data` and poll `GET /api/data/rev` before downloading another full document. A null state is a new profile. Save the complete document with `PUT /api/data` carrying `state,baseRev,baseWid,stamped` as supported by the existing sync client. Preserve unknown fields, programme state, routines, favourites, preferences and record history. Keep the active workout and unsent edits locally through reload. Only a completed workout belongs in synced history. Keep IDs stable on retry.
- On 409 merge against the returned document and revision before retrying. Never force an unconditional save to dismiss a conflict. On 400 keep the draft for repair, including duplicate IDs and empty saves. On 503 keep the last readable copy. Honor Retry-After. A profile switch must never replay another account's pending edits.

## Cloud requests

POST JSON to the named Supabase function with the existing authenticated client. Use the public project key and caller session only. Use no-store responses. All identifiers identifying ownership come from the verified subject or Stripe. Resolve display state through `entitlement-token` even after returning from a hosted page.

| Function | Input | Successful output and UI |
|---|---|---|
| entitlement-token | Empty object | Signed `token`, `features` array and Unix seconds `exp`. Verify the signature and subject before caching and clear on account switch. |
| entitlement-token | `billing` true | Same fields and `billing`. Render features immediately after verification. Prices may be unavailable independently of access. |
| entitlement-token | `billing` and `reconcile` true | Explicit refresh after suspected drift. Wait for completion, avoid background polling of this operation and retain last verified state on transient failure. |
| create-checkout-session | `priceId` and optional `returnToBilling` | A hosted Checkout `url`. Disable repeat submission in flight. A compatible open session can be resumed. |
| create-portal-session | Optional `returnToBilling` and `action` | A hosted `url`. Omit action for full management and invoice history if enabled. No raw payment data enters the app. |

The billing object contains the following fields.

| Field | Meaning |
|---|---|
| subscriptions | Newest verified coverage first. Read status, price_id, current_period_end, paid_through, payment_pending, cancel_at_period_end and cancel_at. Dates are ISO strings or null. |
| plans | Configured active fixed recurring prices. The shape is `{id,amount,currency,interval,count}`. Format the amount in the currency's minor units and label the actual count and interval. No fallback prices. |
| hasCustomer | Whether the account has a customer association. |
| pricingUnavailable | At least one price lookup failed. Keep valid options, show retry and retain existing access. |
| paymentPending | A processing or incomplete subscription exists. Show confirmation pending. This flag grants no access. |
| reconciliation | Present on explicit refresh. Values are synced, no-customer or no-subscriptions. An empty provider result must be reviewed if local history disagrees. |

Checkout defaults to the existing settings return routes. With `returnToBilling` true, return to `#/account?billing=done` or `#/account?billing=cancelled`. Portal returns to `#/account?billing=portal`. Treat these as navigation hints. On success refresh normally, then offer explicit repair if confirmation is delayed. Never unlock from a query string. After cancellation only send `replaceCanceledCheckout` true for an explicit plan switch. An open session and a canceled subscription are different states.

Portal actions are `payment_method_update`, `subscription_cancel`, `subscription_update` and `pay_open_invoice`. The update flow lets the customer choose among Stripe Portal options. Changes, prorations, cancellation timing and history depend on the approved Portal configuration. Use full Portal when multiple subscriptions need selection. Retain existing hosted URL validation.

### Error handling

The JSON error field carries a stable category. Keep retryable errors distinct from lost identity.

| Status | Action |
|---|---|
| 400 | Validate the price, intent or action. Refresh the configured price list. |
| 401 | Reauthenticate the current account. |
| 403 | Account required or verified subject mismatch. Stop the action. |
| 404 | No customer for this caller. Hide Portal until a customer exists. |
| 409 | For already-subscribed use Portal. For checkout_pending resume the open attempt. For billing_in_progress wait before retry. For select-in-portal keep the member in the app and offer the general Portal through “Manage or cancel in Stripe”. For cancellation_synced refresh. For no-open-invoice refresh without retrying payment. Respect deletion_pending and subscription_active. |
| 429, 502, 503 or offline | Preserve verified state. Back off on auth_unavailable, billing_unavailable and account_unavailable. Never clear the training draft or infer free access from a transient failure. |

### Source of access

Supabase identifies the caller. Stripe supplies current billing state. PostgreSQL computes Stripe Pro in the same transaction as the subscription snapshot. An active paid period or existing trial can grant coverage. A processing invoice or past-due renewal requires a verified previous paid period. Scheduled cancellation caps coverage. Canceled, unpaid, paused, incomplete and expired subscriptions grant nothing by themselves. Other valid subscriptions and non-Stripe grants remain independent.

The server signs the union of live features for at most seven days and shortens it at the earliest loss of a feature's final grant. The existing client offline grace window in frontend/src/lib/cloud/entitlement.js is unchanged. Server checks remain authoritative for hosted resources. The frontend team still owns presentation of pending confirmation, explicit reconciliation and the optional plan-change shortcut. The default Portal remains available without those UI additions.

### Provider references

[Supabase sessions](https://supabase.com/docs/guides/auth/sessions), [password flows](https://supabase.com/docs/guides/auth/passwords), [profile management](https://supabase.com/docs/guides/auth/managing-user-data), [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking) and [redirects](https://supabase.com/docs/guides/auth/redirect-urls).
[Stripe subscription behavior](https://docs.stripe.com/billing/subscriptions/overview), [subscription events](https://docs.stripe.com/billing/subscriptions/webhooks), [Checkout](https://docs.stripe.com/api/checkout/sessions/create) and [Portal deep links](https://docs.stripe.com/customer-management/portal-deep-links).

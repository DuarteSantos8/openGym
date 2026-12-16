# IronVane backend verification

16 December 2026. Review base 99c4132f7 includes First Rep. The [original audit](BACKEND-BASELINE.md) preceded implementation. The [integration contract](INTEGRATION.md) is the frontend handoff. See [operations](OPERATIONS.md) for the Stripe runner, environment inventory, event list, rollback and incident steps.

## Scope and evidence

The branch preserves the existing identity providers, training document storage, API names and MCP interface. No frontend source, deployment settings, provider accounts, active subscription or production record changed during local verification. Platform configuration was reviewed in the repository. Routing, active provider projects, production price values, the deployed schema and the contents of any hosted volume remain unverified.

| Check | Result |
|---|---|
| Node 26 API suite, including Cloud handler, migration history and API inventory checks | 1,696 passed with no skips |
| MCP suite and direct Node module loading | 231 tests passed and module load check passed |
| Frontend Vitest on the First Rep base | 12,160 tests passed across 1,042 files |
| Default production build, first-load budget and Safari bundle syntax | Build and budget passed. Eight syntax checks passed separately |
| Cloud production previews, synthetic Supabase and isolated training profiles | 48 Playwright checks passed across Chromium, iPhone WebKit emulation and Firefox |
| Deno 2.9 entry point type check and lint | All six Edge entry points checked. Functions, Stripe test files and benchmark linted |
| PostgreSQL 17.12 | Fresh local shim, all seven migrations in order, role policies, profile creation, deletion cascades, operation ownership and rollback of a mixed-owner batch passed |
| Stripe Node SDK 23.3.0 | Five local adapter, signature, configuration, observability and delivery tests passed. Sandbox case skipped. A separate negative run with opt-in and no credentials failed closed before contacting Stripe. |

Counts overlap for checks also included in a full suite. PostgreSQL ran locally with a synthetic auth schema using node-postgres on Windows. The SQL test transaction rolled back. Local handler tests use an in-memory PostgREST substitute. The hosted database and deployed function gateway were not involved.

### Auth and user data

The API and Cloud browser tests cover supported registration, login, email confirmation and recovery screens, session restoration, expiry behavior, cross-tab sign-out, linked training accounts, OAuth and OIDC flows with local providers, and refusal of unsafe deletion. Tests include disconnected saves, replay after a lost acknowledgement, conflicts, restart, owner separation and recoverable backups. Real email delivery, production redirect configuration and hardware authenticator behavior remain separate checks.

A regression test demonstrated that an otherwise empty snapshot carrying only bookkeeping could replace saved data. The API now rejects those saves and newly introduced duplicate workout and routine IDs while retaining revision conflict handling. An isolated Auth service outage is retryable. Recheck linked-account status before showing training data after recovery. The existing active workout remains local to its device. There is no new cross-device active-session feature.

### Billing and performance

Regression cases exercise delayed payment, renewal failures, paid-through limits, cancellation, retries, out-of-order delivery, overlapping operations, owner mismatch, unrelated prices, repaired events, returned hosted URLs and offline token expiry. The verified delivery path performs provider reads under the account lease and commits the subscription and Pro coverage together. PostgreSQL role tests exercise the same transaction separately from the simulated provider.

Run `node supabase/tests/benchmark-billing.mjs` from the repository root. Pass the path to an extracted base snapshot for comparison. The harness warms up twice, records 20 reads with two recurring price fixtures and inserts 15 ms per provider request. The same process configuration and nearest-rank calculation were used for both measurements.

| Billing snapshot | Median | p95 | Requests | Peak simultaneous requests |
|---|---:|---:|---:|---:|
| Base | 78.1 ms | 93.6 ms | 6 | 2 |
| This branch | 46.4 ms | 47.0 ms | 6 | 5 |

Independent reads after authentication reduced median simulated wait by about 41%. The tradeoff is higher concurrency. Cold price lookups are shared in the deployed handler and a failed lookup no longer occupies the cache for a minute. The benchmark injects its own fetch and therefore bypasses that cache. No hosted latency or throughput claim is made.

## Activation checklist for the owner

- [ ] Confirm the intended hosts and single training writer. Verify a synthetic-only staging volume and successful isolated restore. Resolve any routing discrepancy before sign-in.
- [ ] Confirm backups, migration history, service-role access and schema cache. Rehearse the additive migration, mixed-owner rollback and previous function recovery on isolated data.
- [ ] Check Supabase signup and email delivery, confirmation, recovery, sign-out, redirect allow-list, linked account switching and deletion with disposable identities. Validate both session stores.
- [ ] Approve eligible products, price IDs, currencies, intervals, Portal changes, cancellation policy and all price transitions. Match the Portal catalogue to the price list. No billing terms are implied by the fixtures.
- [ ] Run the opt-in test-mode runner, complete a hosted test checkout, verify actual signed delivery, duplicate and delayed processing, test renewal failure and recovery, and confirm the deployed Portal and invoice history.
- [ ] Verify that frontend pending and refresh states use the contract and that non-Stripe entitlements survive cancellation. Check the independent offline grace policy and approved content licensing before any paid build.
- [ ] Check status, latency and retry logs without user identifiers. Review branch CI and obtain owner approval before production migration, deployment, secret configuration or live billing.

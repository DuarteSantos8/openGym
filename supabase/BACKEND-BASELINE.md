# IronVane 2.0 backend baseline

16 December 2026. Fork main at 34be85215. Dedicated backend branch. The concurrent First Rep and Kinetic checkouts own the UI. No changes to frontend files, deployment configuration, provider projects or real accounts. Keep the handoff in this directory to avoid simultaneous edits to the frontend team's release notes.

## Boundaries observed before implementation

- The default application is local-first. The single Node API writer keeps accounts and per-user training JSON on persistent storage. See api/server.js, api/sync-stamps.js and api/oidc/. Passkeys, optional password sign-in, OIDC, the Cloud bridge and MCP share the existing identity and revision rules. No new provider or password store is appropriate.
- A Cloud build opts into Supabase email authentication, verified recovery and a separate training session. Supabase owns profiles and billing. The profile trigger initializes an empty profile. Row policies permit the authenticated owner's reads. Privileged writes and account deletion run through Edge Functions. Local active sessions intentionally stay on the device. Training state never belongs in a Stripe event or profile.
- Six SQL migrations cover profiles, billing, content, grants, per-account leases and deletion intents, and cancellation and paid-through dates. The customer mapping is one-to-one. Stripe and non-Stripe entitlements can coexist. The checkout and deletion functions already share a lease, and the webhook ledger records completion. A monthly or yearly label alone is not permission to sell a price.
- The checkout function already uses hosted Checkout, server-selected customers, a price list, reuse of open sessions and idempotency. The Portal supports payment methods, cancellation and invoice recovery. User return URLs are informational. Entitlement tokens are signed for offline use.
- Deployment files describe several generations. render.yaml describes Render, docs/deployment/ARCHITECTURE.md describes a Vercel rewrite and Railway single-writer target, and cloudflare/ contains Worker and preview routing. These are configuration records. No active host, volume contents, deployed migration set, active provider, price, portal policy or webhook registration has been inferred from them. Hosted acceptance remains gated by the owner and isolated data.
- CI in .github/workflows/test.yml runs Cloud handler and migration tests through api/test/cloud-functions.test.js. Frontend Vitest baseline on Node 26 passed 12,145 tests in 1,040 files, MCP passed 231 in 15 files, and 59 existing Cloud checks passed using the isolated in-memory provider. No Stripe sandbox key was available to this process.

## Findings to reproduce

1. The auth lookup maps provider outages to sign-out. An authenticated write checks its session before reading the request body. State writes filter malformed entries and have no explicit duplicate-ID policy. Protect valid prior snapshots and preserve the existing revision and legacy write rules.
2. Webhook deliveries can overlap after reading Stripe. The customer and subscription writes do not cross-check existing ownership or scope new grants to configured prices. Billing and non-billing subscription sources share a table.
3. Checkout events for delayed confirmation are absent from the handler. A currently active subscription can still have a processing invoice. A seven-day offline token can exceed the verified end of an individual grant.
4. Billing reads serialize independent calls and cache failed price requests. There is no user-scoped repair path for missed events. Record counts, duration and outcome without payment details.
5. Local provider doubles cannot certify the deployed Auth configuration, real redirects, card flows, price registration, the hosted data volume or production availability. Keep each release gate explicit.

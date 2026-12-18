# Hosted acceptance plan

> Historical setup plan, written 2026-12-12. Its placeholder-origin observations below are no
> longer current: staging health and discovery were verified on 2026-12-15. Use
> [the release operations runbook](HOSTED-RELEASE-OPERATIONS.md) for current resource IDs,
> deployment ordering and isolation checks, and [release blockers](../acceptance/RELEASE_BLOCKERS.md)
> for acceptance status. A healthy existing staging deployment is not acceptance of a new candidate.

A plan for a **separate staging environment** that can prove the whole product works end to end
without any possibility of overwriting the production Cloudflare Worker or changing
`ironvane.sorensadr.com`.

**Nothing in this plan has been executed.** It is a plan, and its first half is an access and setup
checklist. Every resource it asks for needs the owner's approval, and the items in section 9 need
separate authorization on top of that.

- Read on: 2026-12-12 (UTC), against `origin/main` = `7c8e70d9`.
- Companion: [INFRASTRUCTURE-INVENTORY.md](INFRASTRUCTURE-INVENTORY.md), which establishes what is
  live today. Section references below point at that document.
- The target architecture under evaluation puts frontend hosting and edge delivery on Cloudflare,
  authentication and data on Supabase, the existing application services on Railway or Render
  until consolidation is validated, and automated validation and deployment controls on GitHub
  Actions. This plan provisions a staging copy of that shape; it does not migrate anything.

---

## 1. Goal, and what this is not

**Goal.** A hosted environment, isolated from production by construction and provable by
read-back, in which all fourteen validation areas can be exercised against real services, real
authentication and real storage, using test data only.

**Not a goal, and explicitly out of scope:**

- Any change to the production Worker, its versions, its bindings, its custom domain or its
  traffic.
- Any change to production DNS, production authentication settings, production database schemas,
  production deployments, production billing, or existing user data.
- Deleting the unused Cloudflare Pages project. It is a cleanup candidate only.
- Deciding whether the Vercel frontend, the Render services or the Railway candidate is the one
  that survives. This plan provisions staging; it does not consolidate.
- Merging to `main` during staging acceptance. The production Supabase GitHub integration can
  deploy on a merge, even when other platforms have automatic deployments disabled.

---

## 2. What already exists, and why it matters

The isolation anchor for this plan is **already deployed and already verified**. It is not a
proposal; it is a live resource that this plan builds on and does not modify.

| Fact | Evidence (inventory section) |
|---|---|
| A second Cloudflare Worker exists: `ironvane-staging`, created 2026-12-12T03:14:07Z, worker id `baa5bd5fd4b941ee9cbbe8ccaaf0ad6f`, version `590b9a56-1c6a-484d-80a6-81827d61d22c` | 2.2, 2.3 |
| It is **not** the production Worker. The production Worker is `ironvane-preview`, id `8b8ae28ba7494ddfacf4e03e35698641` | 2.2 |
| It has **no custom domain and no route** in either zone | 2.2, 2.4 |
| It is reachable only at `https://ironvane-staging.sorensadr.workers.dev` | 2.3 |
| It runs the **same Worker code** as production (the same `src/router.js` and `src/worker.js`), with different configuration | 2.3, 2.4 |
| Its three origin variables are **placeholders**, so every proxied path answers an honest 503 with the message "No isolated staging API/MCP origin is configured for this environment yet. Production is deliberately not used as a fallback." | 2.3, 2.4 |
| That behaviour is enforced in code by a guard that treats a missing origin, a `REPLACE-WITH` value, a `.invalid` host, or plain `http` to a non-loopback host as "not configured" | 2.4 |
| Live proof: `https://ironvane-staging.sorensadr.workers.dev/api/health` -> **503** `preview-api-not-configured`, while the same path on production -> 200 `{"ok":true,"writable":true}` | 2.4 |

Two consequences.

**The isolation property is already true and already testable.** The staging Worker cannot reach
production today, because it has nothing to reach. This plan's job is to give it something real to
reach, **a staging API**, without ever giving it a production one.

**The guard is a safety net, not the isolation.** It rejects unconfigured origins; it does not
recognize or reject a valid production HTTPS origin. Before enabling staging traffic, prove that
each origin value points at its approved staging service (P6) and that an unconfigured Worker
returns 503 rather than falling back (P13). These are separate checks.

**The staging Worker is currently a shell**: it serves the static app and nothing else. Twelve of
the fourteen validation areas are unexercisable against it today (inventory R10).

---

## 3. Target staging topology

~~~text
                        browser / AI assistant
                                 |
                    https://ironvane-staging.sorensadr.workers.dev
                                 |
                +----------------+----------------+
                |                                 |
       static assets (ASSETS)        same-origin proxy, same code as prod
                |                                 |
                |                    /api/*  /mcp  /.well-known/*
                |                                 |
                |                       +---------+---------+
                |                       |                   |
                |            staging API origin      staging MCP origin
                |                       |                   |
                |              ironvane-api-staging    ironvane-mcp-staging
                |              (own service, own      (own service, own
                |               disk, own /data)        container, no disk)
                |                       |
                |             staging Supabase project
                |             (own OAuth client, own
                |              users, own Edge Functions)
                |
        guest-only data stays in the browser and never leaves it
~~~

| Component | Staging instance | Production counterpart (untouched) |
|---|---|---|
| Edge / frontend | Cloudflare Worker `ironvane-staging` | Cloudflare Worker `ironvane-preview` at `ironvane.sorensadr.com` |
| API | `ironvane-api-staging` | Render `ironvane-api` |
| MCP service | `ironvane-mcp-staging` | Render `ironvane-mcp` |
| Data store | a separate disk, mounted at `/data`, own mount, own manifest | Render disk `ironvane-data` (1 GB) at `/data` |
| Auth issuer | a separate Supabase project (or a Supabase preview branch) with its own OAuth client | Supabase project `ironvane` |
| Billing | Stripe **test mode**, a separate product and price set | Stripe live |
| Coach provider | a provider key with a hard daily and monthly cap, a separate provider account if the provider allows it | the production Coach credential |
| Deployment control | a staging branch and a GitHub environment with protection rules | `main` plus the production platforms' own triggers |

**The staging hostname.** The default is
`https://ironvane-staging.sorensadr.workers.dev`. It exists today, costs nothing, and
requires **no DNS change at all**, which is the strongest possible position on the "cannot modify
`ironvane.sorensadr.com`" requirement. A dedicated hostname such as
`staging.ironvane.sorensadr.com` would be nicer to remember, but it needs a new DNS
record, and DNS changes are on the "never without separate authorization" list. If the owner
prefers it, it must be a **new** name; the existing `ironvane.sorensadr.com` AAAA record
is never edited, replaced or deleted.

---

## 4. Isolation boundaries

Five boundaries. Each one is a physical or configuration separation, not a convention.

### B1 - A separate Worker script

The staging frontend is the Worker script `ironvane-staging` (id
`baa5bd5fd4b941ee9cbbe8ccaaf0ad6f`). It is not an environment, a route or a version of
the production Worker `ironvane-preview` (id
`8b8ae28ba7494ddfacf4e03e35698641`).

Why script-level and not environment-level: Cloudflare binds a custom domain to a **script**, and
versions belong to a script. A deploy to a second script cannot create a version on the production
script, cannot move its traffic percentage, and cannot touch its domain mapping, because it does
not address the production script at all. A second environment of the same script would share the
script's domain bindings, and that is a weaker guarantee than this plan needs.

Both scripts are built from **one source of truth** (the same Worker package, deployed with two
sets of configuration), so the staging surface exercises the production routing code rather than a
lookalike. The same source means the same route order, the same security headers, the same
SPA fallback - and the same `isPlaceholderOrigin` guard.

**B1 breaks if** the two scripts drift onto different source. The proof in section 5 covers it.

### B2 - A separate hostname, and no production DNS change

- The staging Worker has **no custom domain** and **no route** in either Cloudflare zone
  (inventory 2.2, 2.4).
- Its only address is the account's `workers.dev` subdomain.
- Zone `sorensadr.com` has exactly four records and **none of them** points at the staging
  Worker (inventory 2.4).
- The production record `ironvane.sorensadr.com` (AAAA, `100::`,
  `origin_worker_id: 831e78b4e71c78b242ab140bc0b44f7dbf01e266`, `read_only: true`) is
  **never edited**. That record's `origin_worker_id` is the single authoritative proof of
  which script serves the production hostname, and it is re-read before and after every staging
  operation.

### B3 - A separate data store

The staging API is a **different service with its own disk** and its own `/data`. It is
not a second process on the production disk, not a directory under the production volume, and not
a shared database. The production API holds `db.json` in memory and rewrites it whole on
every write (inventory 6), so a second writer on the same file would corrupt production data.
There is exactly one writer per data directory, always.

The API's own guard rails make the separation checkable from the outside:

- The staging API's `ORIGIN` and `RP_ID` are the **staging** host. The API refuses
  any same-origin write that does not match its configured origin (403 origin-mismatch), so a
  request issued against the production host cannot write to the staging API, and vice versa.
- `ADMIN_UIDS` on the staging API lists **only** staging account ids, and
  `FIRST_USER_ADMIN` stays unset (the hosted service deliberately does not use it).

### B4 - Restricted credentials

Every credential the staging environment uses is a distinct, scoped, low-privilege credential.

| Credential | Staging | Production | Rule |
|---|---|---|---|
| Supabase project | a separate project, or a Supabase **preview branch** with branching enabled on a non-production branch | project `ironvane` | never the same project reference |
| OAuth client | a new public (PKCE) client whose redirect is the staging API's `/api/oidc/callback` only | the existing client | the production client's redirect list is never edited |
| Stripe | **test mode**, its own product and prices, its own webhook secret | live mode | no live key is ever present in staging |
| Edge Function secrets | separate `STRIPE_*`, `APP_ORIGIN`, `ENTITLEMENT_SIGNING_JWK` values | the production set | the signing key pair is **not** shared: a staging entitlement token must not validate against production |
| Coach provider | a key with a hard daily and monthly spend cap, or a fixture provider | the production credential | staging never touches the production Coach credential in `/data/coach.json` |
| API/MCP service tokens | staging-scoped | production | a staging token must be refused by the production API |
| Platform credentials | a separate API key or CLI login whose only scope is the staging service | the production account key | an operator key is never shared between the two |

**The entitlement signing key is the sharpest edge.** `ENTITLEMENT_SIGNING_JWK` (private)
and `VITE_ENTITLEMENT_PUBLIC_JWK` (public) are a pair. If staging reused the production
pair, a staging build would accept production entitlement tokens and vice versa, and a staging
entitlement would grant production access. Staging therefore generates its **own** P-256 pair,
using the command already documented in `supabase/README.md`, and the output is pasted
straight into the two staging destinations and never committed.

### B5 - A separate deploy control

- Staging deploys from a **staging branch**, never from `main`.
- Staging deploys are **explicit**: an operator names a commit and deploys it. There are no
  automatic triggers on the staging services.
- Staging uses its **own GitHub environment** with protection rules that the production
  environments do not have: required reviewers, a wait timer, and a branch policy limited to the
  staging branch. The five existing environments all have **no protection rules and no branch
  policy** (inventory 3.3), and staging must not inherit that.
- **A merge is not a deployment.** Before staging is provisioned, the production path must satisfy
  the read-back in section 8.3, so that a merge cannot move production traffic while staging
  acceptance is running. This is the one requirement that depends on access this plan does not yet
  have (section 10).

---

## 5. Proof obligations

Before any staging traffic is allowed, each obligation must hold and be **recorded**. A
screenshot or an API response with a timestamp is the evidence. These are read-only checks
against production; none of them changes anything.

| # | Obligation | How it is proven | Evidence recorded |
|---|---|---|---|
| P1 | The production Worker script is untouched | read the production script's id, version id, deployment id and traffic percentage before and after every staging operation; they must be identical | the two read-backs, side by side |
| P2 | The production hostname still points at the production script | read the `ironvane.sorensadr.com` AAAA record; its `origin_worker_id` must still be `831e78b4e71c78b242ab140bc0b44f7dbf01e266` | the DNS read-back |
| P3 | No DNS record anywhere points at the staging script | list the records of both zones before and after; the set must be identical, and none may name the staging Worker | the two DNS listings |
| P4 | The staging Worker has no custom domain and no route | read the account's Worker domains and both zones' Worker routes; the staging script must appear in neither | the two listings |
| P5 | The staging Worker is running the same source as production | compare the deployed source of both scripts; the route table and the guard must be identical | the two source reads |
| P6 | The staging Worker is configured against staging origins | read back each of the three deployed origin values and compare it with the exact approved HTTPS origin for that binding from the staging service inventory; stop before sending traffic if any value is unknown or does not match | the approved staging destinations and settings read-back, without credentials |
| P7 | The staging API is on its own data | take a manifest of the staging `/data` before and after a staging write, and a manifest of the production `/data` before and after the same write; the production manifest must be byte-identical and must not list the staging file | the two manifest comparisons |
| P8 | A write against the production origin cannot reach staging | from a browser, call the staging API with the production origin and with the staging origin; the first must be refused with 403 origin-mismatch | the two responses |
| P9 | A staging sign-in cannot mint a production session | sign in on staging, then present the staging cookie to the production API; it must be refused (401) | the response |
| P10 | The production OAuth client is unchanged | read the production Supabase OAuth client's redirect URIs and the Site URL before and after; they must be identical | the two read-backs |
| P11 | The staging entitlement key is not the production key | compare the public JWK thumbprints of the staging and production pairs; they must differ | the two thumbprints |
| P12 | The staging Stripe keys are test-mode keys | a read of the staging function secret **names** plus one Stripe test-mode API call that proves the mode | the call result |
| P13 | Unconfigured proxy routes fail closed | blank the origins **on the staging Worker only** and confirm 503 for each proxied route class; restore only the approved staging values, repeat P6, then check staging health | the 503 responses, restored settings read-back, and staging health responses |
| P14 | No connected GitHub app can act on a push to `main` while acceptance runs | the Supabase GitHub app and the Render GitHub app are both installed on this repository (inventory 3.6), so read the Supabase project's branching state and the Render services' auto-deploy state and prove both inert | the two read-backs |

P13 is the standing guard test. It is re-run at the start of every acceptance session, and its
result is recorded next to the session's other evidence.

---

## 6. Test data isolation

**Rule 1 - the staging data directory starts empty.** A fresh staging service generates its own
`secret` and its own `vapid.json` on first start. Nothing is copied from the
production disk. The Railway candidate's copy of production data is **not** a source for staging
either: it is a stale copy of the accounts file (inventory R7) and copying it would put real
account identifiers into a second environment.

**Rule 2 - synthetic identities only.** Every account used in acceptance is created inside
staging, from a Supabase staging project whose user table starts empty. Test addresses live on a
domain the owner controls and that is dedicated to acceptance. No real user address is ever
entered, invited or imported into staging.

**Rule 3 - synthetic content only.** Workouts, programmes, exercises, equipment photos and
activity goals are generated by a fixture script, or typed by the tester. Real training history is
never imported into staging, and staging data is never imported into production.

**Rule 4 - guest data never leaves the browser.** Guest mode is device-only by design: guest
profiles never touch the server. The acceptance evidence for the guest area is a network trace
showing no write request, not a database row.

**Rule 5 - two staging accounts are enough.** One "owner" account (listed in the staging
`ADMIN_UIDS`) and one ordinary disposable account. The disposable account is the one
used for isolation checks: what it writes must never be visible to the owner account, and what the
owner writes must never be visible to it.

**Rule 6 - explicit teardown.** At the end of an acceptance cycle the staging data directory is
replaced with an empty one (a fresh service, or a cleared volume) and the staging Supabase users
are deleted. The teardown is recorded. A staging environment that is never reset accumulates
exactly the kind of ambiguous state the inventory warns about.

**Rule 7 - production data is read-only and unlisted.** The acceptance procedure never lists,
exports or browses production accounts, workouts or files. Where a production value must be
compared (for example, the account count in the health answer), the comparison uses the aggregate
manifest tool that already exists (`api/scripts/data-manifest.mjs`, per
`DATA_MIGRATION.md`), not a directory listing.

---

## 7. The fourteen validation areas

Each area states what is exercised, where it runs, what evidence is written down, and what
"passing" means. All of it runs against the staging origin. Where an area can be partly covered by
the existing CI suites, that is said, because those suites are free and already run on every pull
request.

### 7.1 Guest onboarding

- **Exercise:** open the staging origin in a clean browser profile with no account. Continue
  without an account. Confirm the six-question intake, the seeded starter plan, and that the
  profile is device-only. Confirm a guest cannot reach the admin dashboard, cannot mint an API
  token and cannot call a write endpoint.
- **Also:** the guest path on a phone-sized viewport.
- **Evidence:** a screenshot of the guest home, the seeded plan, the network trace showing no
  write request, and the HTTP status of a guest write attempt.
- **Pass:** the guest reaches a usable plan, nothing was written to the server, and the local
  data survives a reload.
- **Existing partial cover:** the Windows web acceptance workflow already runs guest journeys in
  Chromium and WebKit against loopback services.

### 7.2 Authentication

- **Exercise:** on the staging origin, sign in through the staging Supabase OAuth client
  (authorize, consent, callback, session restore, sign-out, sign-in again). Confirm the session
  cookie is host-only on the staging host. Confirm that the staging API's `ORIGIN` is
  reported by `/api/config` as the staging origin. Confirm a wrong-origin write is
  refused with 403 origin-mismatch. Confirm a signed-out request to `/api/me` is 401 and
  a signed-in one is 200.
- **Evidence:** the recorded request ids, the `/api/config` answer, and the two
  cross-origin refusals.
- **Pass:** the full round trip completes on staging; a staging session is refused by production
  (P9); the production OAuth client's redirect list is unchanged (P10).
- **Blocked on:** a staging Supabase project or branch, and a new OAuth client registered against
  the staging API's callback (section 10).

### 7.3 Workout logging

- **Exercise:** log a workout through the UI on staging. Log a second workout through the API on
  the same account. Confirm both appear in the account's history after a reload, and that both
  workout IDs are present in that account's single staging `state-<uid>.json` document.
- **Evidence:** the two synthetic workout IDs, the history screen, and the staging and production
  manifest comparisons (P7). Only the staging manifest changes.
- **Pass:** both workouts persist in staging; the production manifest is unchanged.

### 7.4 Text import and reconciliation

- **Exercise:** paste a text log into the staging app's log-from-text path. Review the parsed
  sessions, make one decision of each kind (new, replace, skip), and save. Confirm each reviewed
  session is written once, with the reviewed date and sets. Re-submit the same text and confirm
  nothing is written a second time. Edit the text and re-submit; confirm the edited session is
  matched against the registry rather than duplicated.
- **Evidence:** the decision screen, the summary of what was written, and the staging manifest
  diff.
- **Pass:** the decisions are honoured exactly, no session is written twice, and the production
  manifest is unchanged.
- **Existing partial cover:** `frontend/e2e/log-text-reconcile.e2e.mjs` covers twelve
  scenarios in Chromium and WebKit against local services.

### 7.5 Programme creation and progression

- **Exercise:** create a programme on staging and progress it (advance a session, change a
  prescription). Confirm the progression persists and the history reflects it. Do the same through
  the MCP tool (`create_programme`, `set_progression`) on the staging MCP
  service and confirm the UI and the tool agree.
- **Evidence:** the programme screen before and after, the MCP tool responses, and the staging
  manifest diff.
- **Pass:** the programme and its progression are identical whether created in the UI or through
  MCP, and they persist.

### 7.6 Coach parity

- **Exercise:** ask the questions with a synthetic staging account only. Compare the sections,
  caveats and out-of-scope refusals against an approved, already recorded baseline for those
  prompts. If no suitable baseline exists, produce it from the production revision in a separate
  isolated environment with synthetic data and non-production credentials. Do not submit Coach
  jobs to production; enqueueing a job already writes account and usage state.
- **Evidence:** the staging answers and baseline side by side, plus the staging provider usage and
  spend-cap read-back without credential values.
- **Pass:** the answers are equivalent, the staging spend cap is in force, and no production
  credential appears in staging.
- **Blocked on:** a suitable baseline and a staging provider credential with a spend cap. The
  fixture provider (`FIXTURE_MODE`) proves wiring only, not answer quality.

### 7.7 Equipment tracking

- **Exercise:** create gear on staging with a known starting distance and expected life. Link an
  activity and a cardio workout with known distance and duration. Verify the totals and links
  after reload and sync, then retire the gear and confirm it keeps its history.
- **Also:** attach a synthetic photo and a short video to separate custom exercises. Confirm the
  staging upload quota (`MEDIA_QUOTA_MB`), file-size caps, and cross-profile isolation.
- **Evidence:** gear totals and retirement state before and after sync, plus the staging upload
  and quota/isolation results.
- **Pass:** the gear links, totals and retirement persist, uploads are accessible only to their
  owner on staging, and the production manifest is unchanged.

### 7.8 Activity goals

- **Exercise:** set an activity goal on staging, complete a qualifying activity, and confirm the
  goal is stored and reflected in the statistics. Confirm the "all activity" variant of the goal
  is applied. Confirm a goal set on staging never appears against a production account.
- **Evidence:** the goal screen, the statistics screen, and the storage location.
- **Pass:** the goal is stored in staging, counts correctly, and does not cross over.

### 7.9 Import and export

- **Exercise:** export the staging owner account (the app's own export, and the Supabase
  `export-account` Edge Function) and confirm the export contains only staging data.
  Import that export into a second, empty staging account and confirm the profile is restored.
  Confirm the production account export is unchanged and that no export contains a production
  identifier.
- **Evidence:** both exports (checked for the absence of production identifiers), the import
  result, and the production manifest diff.
- **Pass:** export is staging-only, import restores into a staging account, production is
  untouched.
- **Blocked on:** the staging Supabase project, with the Edge Functions deployed there.

### 7.10 Offline functionality

- **Exercise:** on the staging origin, put the browser offline. Log a workout, change a
  prescription, and add a note. Reload while still offline and confirm the local state is intact.
  Go back online and confirm the queue drains into staging.
- **Evidence:** the offline screenshots, the network trace showing the failed writes and the
  later successful ones, and the staging manifest diff after the drain.
- **Pass:** the work survives offline and lands in staging once, and only in staging.

### 7.11 Cross-device synchronization

- **Exercise:** sign the same staging account into two browsers (one desktop, one phone-sized
  viewport). Log a workout on one and confirm it appears on the other. Confirm a profile created
  on device A is not visible to the disposable account on device B, and vice versa.
- **Evidence:** both screens, the sync timestamps, and the staging manifest diff.
- **Pass:** the two devices converge, the two accounts stay isolated, and a production account
  session shows none of it.

### 7.12 Mobile and desktop behaviour

- **Exercise:** walk the staging app's core screens at about 390 x 844 and about 1440 x 900.
  Confirm no blank page, no horizontal scrolling, no console errors, and that the floating action
  and the tab bar do not collide with the rest-timer overlay.
- **Evidence:** the screenshots and the console logs, for both sizes.
- **Pass:** every core screen renders correctly at both sizes with a clean console.
- **Existing partial cover:** the `ui-layout` CI job already does exactly this against a
  demo build in Chromium; the staging run repeats it against the cloud build and the real assets.

### 7.13 API and MCP compatibility

- **Exercise:** after P6 and P13 pass, send requests only to the approved staging origin; do not
  follow redirects to other origins. Check that `GET /api/health` returns 200 with `ok: true`,
  `GET /api/config` reports the staging web origin in `oidc.webOrigin`, and `GET /api/me`
  returns 401 signed out and 200 with the synthetic staging account's session cookie. Record
  status and checked fields, not credentials.
  `api/test/contracts-http.test.js` is loopback CI coverage, not hosted evidence.
  Then, on the staging MCP service: dynamic client registration (201), `tools/list` on a read-only
  grant (the
  read tools and no write tool), one read, one write, a write refused on the read-only grant,
  refresh, revoke, then 401. Check the discovery documents name the **staging** origin as issuer
  and staging resource, are `no-store`, and are not cached. Check `POST /mcp`
  without a token is 401 with `resource_metadata`, and `GET /mcp` is 405. Check a
  near-1 MB body passes and an oversized one gets the MCP's own 413.
- **Evidence:** every status code, the discovery documents, and the tool lists.
- **Pass:** all of it holds on staging, and the same tool list and grant behaviour as the
  production records in `ROLLBACK.md`.
- **Blocked on:** the staging MCP service and a staging OAuth client (section 10).

### 7.14 Deployment rollback

- **Exercise:** deploy a named staging commit to the staging Worker and record the new version id
  and deployment id. Then roll back to the previous staging version and confirm the previous
  build is served, the version id is the old one, and the staging data directory is byte-identical
  across the rollback. Throughout, re-read the production Worker's version id, deployment id and
  the production DNS record, and confirm they did not move.
- **Evidence:** the before and after read-backs for both Workers, the DNS read-back, and the
  staging manifest comparison.
- **Pass:** the staging rollback restores the previous build cleanly, and every production
  read-back is unchanged. The production rollback path is **not** exercised as part of this area;
  it is verified by read-back of the version history, not by performing it.

---

## 8. Deployment and rollback, verified

### 8.1 Staging deploy

1. An operator names a commit SHA on the staging branch. A merge to `main` is not a
   staging deploy and never is.
2. The staging API and MCP services are deployed explicitly, by name, with that SHA. No deploy
   trigger is configured on either.
3. The staging Worker is deployed with the staging configuration only. The production Worker is
   not addressed by any step.
4. Immediately after: the production read-back from P1 and P2 runs, and its result is written down
   next to the deploy's version id.

### 8.2 Staging rollback

The staging rollback is a Worker version rollback (previous immutable version) plus a redeploy of
the previous service commit. It must be rehearsed **before** acceptance starts, on staging, with
the production read-backs taken on both sides. A rollback path that has never been exercised is
not a rollback path.

### 8.3 The production path must be inert during acceptance

**This is the requirement that needs access this plan does not have.** Before any staging
acceptance session runs, the following must be read back and recorded:

| Check | Expected value | Source |
|---|---|---|
| Render `ironvane-api` and `ironvane-mcp` auto-deploy | off | Render API |
| Render Blueprint `ironvane` Auto Sync | off | Render API |
| Vercel project `opengym` `autoAssignCustomDomains` | `false` | Vercel API |
| Railway: deploy triggers on every service | none | Railway API |
| Supabase branching on the auth project | disabled | Supabase dashboard/API |
| Supabase to Vercel integration's access to `opengym` | removed | Supabase dashboard/API |
| GitHub environment for the staging branch | protected, branch-limited | GitHub API |

If any of these does not hold, a merge to `main` during an acceptance window could
redeploy production, and the acceptance run's own isolation guarantee is void. The Supabase and
Render **GitHub apps are installed on this repository** and file a check suite on every pull
request (inventory 3.6), so both providers are connected to it. That is why these two read-backs
are on the list even though neither provider has an API connection available today: a connected
app that can see every merge is exactly the kind of thing that turns a merge into a production
deployment. The cutover
runbook (`docs/deployment/CUTOVER.md`, gate G9 and the P0 check) already prescribes these
read-backs; this plan adopts them verbatim.

### 8.4 Rollback of the staging environment itself

If staging itself must be abandoned: the staging Worker keeps its placeholder origins (so it can
never point at production), the staging services are stopped, and the staging data directory is
archived or cleared. **Nothing in the production path is touched in either direction.**

---

## 9. Requires separate authorization

Each item below is a change to something real. None is performed by this plan. They are listed so
that the owner can authorize them one at a time.

| # | Action | Why it needs separate authorization |
|---|---|---|
| A1 | Creating the staging Render services (or Railway services) and their disk | creates paid resources and a second writer-capable API |
| A2 | Creating a staging Supabase project, or enabling Supabase branching on a branch that is not production | changes an identity provider's state |
| A3 | Registering a new OAuth client, and setting the staging Site URL and Redirect URLs | changes authentication settings |
| A4 | Applying or verifying schema migrations on staging, setting the staging `APP_ORIGIN`, and deploying the staging Edge Functions | changes staging schema or function configuration |
| A5 | Creating a Stripe **test-mode** product, prices and webhook endpoint | touches the billing provider |
| A6 | Setting the staging Worker origins from placeholders to the staging API and MCP addresses | changes a deployed Cloudflare Worker's configuration |
| A7 | Adding a dedicated staging hostname in DNS | changes production DNS; a new name only, never `ironvane.sorensadr.com` |
| A8 | Setting a staging GitHub environment with protection rules | changes repository controls |
| A9 | Switching Render auto-deploy and Blueprint Auto Sync off, or Vercel `autoAssignCustomDomains` off, if they are not already | changes production deployment behaviour |
| A10 | Disabling Supabase branching, removing the Supabase to Vercel integration's project access, and limiting the Supabase GitHub app's access to this repository, if any of that is still on | changes an integration that can write to production, and an integration that can run migrations against the production auth project |
| A11 | Creating a Coach provider key with a spend cap | creates a paid credential |
| A12 | **Deleting the unused Cloudflare Pages project `ironvane-preview`** | a cleanup candidate only. **Explicitly excluded from this plan.** |
| A13 | Any change to the production Supabase project `ironvane`: migrations, auth settings, Edge Function secrets, the Vercel integration | production |
| A14 | Any change to the production Render or Railway services, their disks, variables or deploy triggers | production |
| A15 | Any change to the production Vercel project `opengym` or its production deployment | production |
| A16 | Any change to the production Cloudflare Worker `ironvane-preview`: script, versions, deployments, bindings, custom domain | production |
| A17 | Any change to production billing, plan or subscription on any provider | production |
| A18 | Any write to existing user data | production |

---

## 10. Exact access and setup checklist

Nothing in section 7 can run until these exist. Each line names the artifact, not a token to be
pasted. **No credential may be sent through a conversation, a file in this repository, or a
commit.**

### 10.1 Read access needed first (to finish the inventory and to prove section 8.3)

| # | Artifact | How it is obtained | What it unlocks |
|---|---|---|---|
| S1 | Railway read access to project `renewed-freedom` | the Railway CLI logged in as the owner, or a read-scoped Railway API token, or a Railway connector from the marketplace | inventory 10.1; confirms whether Railway still holds a copy of production data; confirms the deploy triggers are off |
| S2 | Render read access (services `ironvane-api`, `ironvane-mcp`, Blueprint `ironvane`) | a read-scoped Render API key, or a Render connector from the marketplace | inventory 10.2; the auto-deploy read-back in 8.3; Render's live cost |
| S3 | Supabase read access to project `ironvane` | the Supabase CLI logged in as the owner, or a Supabase access token plus the project reference, or a Supabase connector from the marketplace | inventory 10.3; the branching and integration read-back in 8.3; the OAuth client's current redirect list |
| S4 | Vercel read access to project `opengym` | the Vercel CLI logged in as the owner of that project, or a Vercel connector from the marketplace | inventory 10.4; the `autoAssignCustomDomains` read-back in 8.3 |
| S5 | The location of the Worker package (the directory holding the IronVane Worker source, `wrangler.toml` and its README) | the owner's word is enough | removes inventory risk R2, and lets the staging Worker be rebuilt from the same source rather than a copy |

The Render and Supabase **GitHub apps** are installed on this repository and file a check suite on
every pull request (inventory 3.6). That is not a substitute for S2 and S3: an app's presence
shows the integration is connected, not what it would do to a push to `main`.

### 10.2 Setup needed to build staging

| # | Artifact | Detail |
|---|---|---|
| S6 | A staging API service | a second service of the same image as production, on its own disk, with a distinct name (for example `ironvane-api-staging`) and a distinct disk (for example `ironvane-data-staging`). Its variables: `ORIGIN`, `RP_ID` (staging host), `OIDC_ISSUER` (staging project), `OIDC_CLIENT_ID` (staging client), `ADMIN_UIDS` (staging ids only), `DATA_DIR`, `PORT`, `OIDC_ONLY`, `OIDC_LABEL`, `MCP` (when the MCP transport is enabled) |
| S7 | A staging MCP service | its own service, variables `MCP_PORT`, `OPENGYM_API_URL` (the **staging** API, over the staging private network), `ORIGIN` (staging host) |
| S8 | A staging Supabase project or branch | empty user table; explicitly verify the staging project reference is not production, then apply pending `supabase/migrations/` in order on staging and read back the migration history and required tables (including `profiles`, `subscriptions` and `entitlements`) before deploying all six Edge Functions there (`create-checkout-session`, `create-portal-session`, `delete-account`, `entitlement-token`, `export-account`, `stripe-webhook`) (A4); OAuth server enabled; authorization path `/#/account`; a new public (PKCE) client whose redirect is the staging API's `/api/oidc/callback`; Site URL and Redirect URLs naming the staging host |
| S9 | A staging entitlement signing key pair | generated with the command in `supabase/README.md`; private half into the staging function secret `ENTITLEMENT_SIGNING_JWK`; public half into the staging build as `VITE_ENTITLEMENT_PUBLIC_JWK`; output never committed |
| S10 | Stripe test-mode material | a test-mode product with a monthly and a yearly price; their ids in the staging secret `STRIPE_PRICE_IDS`; a staging webhook endpoint on the staging project; a test-mode `STRIPE_WEBHOOK_SECRET` |
| S11 | A staging build of the frontend | built with `VITE_EDITION=cloud`, `VITE_SUPABASE_URL` (staging project), `VITE_SUPABASE_PUBLISHABLE_KEY` (staging publishable key), `VITE_ENTITLEMENT_PUBLIC_JWK` (staging public key) |
| S12 | A staging deployment branch and GitHub environment | a branch such as `staging/acceptance`, never `main`; an environment with required reviewers, a wait timer and a branch policy limited to that branch |
| S13 | A Coach credential with a cap | a provider key with a hard daily and monthly spend limit, or the fixture provider for wiring-only checks |
| S14 | A staging hostname (optional) | if a dedicated name is wanted, a **new** DNS record; authorization A7 applies; the default is the workers.dev subdomain and needs nothing |
| S15 | Synthetic test data | a fixture script that generates staging workouts, programmes, exercises and goals, plus two staging test accounts (one owner, one disposable) and the acceptance email domain |

### 10.3 The order to do it in

1. **S1-S5** (read access), so the inventory's four gaps are closed and section 8.3 can be
   read back. Nothing else is safe until 8.3 is proven.
2. **S6, S7** (staging services and their disks), then the P7 manifest baselines.
3. **S8, S9, S10** (staging identity, entitlement key, test-mode billing), then P10 and P11.
4. **S11** (staging build) and a first deploy of the staging Worker with the staging origins -
   authorization A6. Then the full P1-P13 proof pass, recorded.
5. **S12-S15**, then the acceptance sessions, area by area, in section 7's order.
6. Teardown per rule 6 of section 6.

---

## 11. Exit criteria

The staging environment is accepted when all of the following hold.

- Every one of the fourteen areas in section 7 has a recorded pass, or a recorded, explained
  deferral with its reason.
- The P1-P13 obligations were proven at the start of the session and re-proven at the end, with
  the production read-backs identical.
- The production Worker version id, deployment id, custom domain and DNS record are unchanged
  across the entire exercise.
- The production data manifest is byte-identical before and after, with no extra files.
- The production Supabase OAuth client, Site URL and Redirect URLs are unchanged.
- The production Vercel project, the Render services and the Railway candidate are unchanged.
- The staging rollback was rehearsed successfully before the first acceptance session.
- No secret value was written into this repository, into a commit message, into a pull request or
  into a log.

**A staging acceptance pass is evidence for a consolidation decision. It is not the decision, and
it does not authorize removing anything.**

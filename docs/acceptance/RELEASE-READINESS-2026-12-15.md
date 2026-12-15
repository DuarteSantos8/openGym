# IronVane release readiness — December 15, 2026

## Candidate and scope

The owner requested closure of the remaining issues and preparation for publication.
This continuation follows `a675913379b378ba96be27bf1de46c8a70a268d7` on
`fix/ironvane-audit-remediation-20261214`, in [PR #286](https://github.com/sorensadrgit-art/openGym/pull/286).
The PR's current head and linked check runs identify the publishable candidate; the historical
December 14 results remain in [the audit receipt](../next/IRONVANE-AUDIT-REMEDIATION.md).

## Issues closed in this continuation

- Legacy nutrition Undo retains the deletion it actually made instead of adopting a competing
  deletion merged from another tab. A guarded store update checks available same-owner saved
  state before restoring; later edits, later removals, module changes and ownership changes
  prevent a stale restore. This uses the existing local merge rules, not an atomic cross-tab lock.
- Unsupported nutrition records stay opaque during sorting. Non-string `createdAt` fields cannot
  throw during coercion, and the source records and unknown nutrient counts remain intact.
- Recap and year-card image sheets load their shared action styles on a cold visit, without
  downloading the workout editor. The two actions remain aligned, equal-width and touch-sized
  at a 320px viewport. The workout editor remains deferred.
- The dependency audit rejects registry failures, malformed reports and interrupted commands.
  It cannot label an incomplete audit as clean. Runtime high/critical advisories still block;
  the existing lower-severity and development-only reporting policy is unchanged.
- Required frontend CI now enforces the existing bundle budget and strict source-string
  coverage. The full local web gate matches it, with the established eight-worker frontend cap.
- Verification commands name their working directory. The deployment runbook now records
  full-SHA build labeling and the pending production schema/function ordering. Device checks
  describe the universal PWA rather than removed native apps.

## Validation

CI links are recorded in the PR. Red-phase regressions
reproduced the opaque-timestamp crash, the competing-deletion Undo offer, both cold-share layout
failures and twelve incomplete-audit false-green cases before their fixes.

The final integrated frontend run passed **1,017 files / 11,727 tests**, with no skips, after
the guarded-update follow-up. It ran `cd frontend && npx vitest run --maxWorkers=8 --reporter=default`
on Node 24.24.0. Independent source review passed, including a separate 30-test run of the
nutrition and cross-tab ownership cases. The earlier 11,720-test run preceded that follow-up.

The MCP suite passed **14 files / 210 tests** and its plain-Node import check. The final
production build, Safari 15.5 guards and season-clock exclusion pass. Initial assets are
**825.8 kB JavaScript / 59.5 kB CSS** gzip across 72 files, below the unchanged 950/62 kB limits.
All 25 locales contain 6,256 keys; the strict source-string check covers 4,973 strings.

The complete API suite on Node 26.12.1 passed **1,659 tests, zero failures**, with three existing
permission-sensitive skips because that runner uses root. Those three permission cases passed
on the unprivileged local runner. The suite includes the 17 new audit regressions; total membership
is 1,662. API docs, catalogue generation, Coach assets, plain-Node imports, secret scanning and
the existing version/changelog consistency check also pass. One local inventory check initially
needed the unchanged `catalogue/media/NOTICE.md` from the sparse checkout; materializing that
text file resolved it without changing the test or reading licensed exercise media.

The existing six import/share journeys passed in Chromium, iPhone WebKit and Firefox (18/18).
These checks use synthetic loopback data and do not send or download a user's shared image.
The two new cold-share cases assert that no workout-editor JavaScript or stylesheet is fetched.
The dependency gate's 17 new CLI regressions passed; the live registry audit reported zero
runtime and development advisories for frontend, API and MCP. No dependency upgrade was needed.

### Local database rehearsal

All six repository migrations apply on PostgreSQL 17.12 in a fresh disposable database, and
the existing RLS suite passes. A second database began with the four migrations currently
recorded in production; its RLS suite also passed before applying the two pending migrations.
The upgrade rehearsal passed **59 additional SQL assertions**, including 17 synthetic
entitlement scenarios, new-table role permissions, uniqueness, identity preservation and
deletion cascades. No application source or hosted data was changed.

The test container used `--network none`, no host ports, no user/bind volumes, and tmpfs database
storage. It was removed after the run and its absence was verified. Source was `a6759133`;
the six migrations and RLS fixtures are unchanged by this continuation. The
[fixture order, SQL assertions and execution receipt](evidence/2026-12-15/README.md) are preserved
in the repository. Receipt SHA-256:
`9ecb5b2fae526b2bb3d36392444363fa2e884b5d4493903a1ad33ed8c25d9773`.
Log SHA-256: `dec1282f6b1559fcdb8476fa63eb9afa6c70e4c1a3ece27601283c639d0cf8c7`.
This demonstrates local migration behavior, not hosted restoration or production reconciliation.

## Hosted inventory and remaining acceptance

Read-only checks at approximately 10:20 a.m. Eastern on December 15:

| Surface | Verified observation |
|---|---|
| Staging Worker | `ironvane-staging`, version `d6bc69fb-5476-49d5-8e9b-151b804cc33e`, 100% traffic |
| Staging deployment | `fab07962-f05e-4115-ad2d-2648e48c42a0`; annotation `staging-f43f62713-billing`; not the PR #286 candidate |
| Staging public routes | Home, API writable health, MCP health, public config and both discovery documents return 200; anonymous `/api/me` returns 401 |
| Staging identity configuration | Served entry references `bdcxmnjcohvufgzweuzt`; discovery uses its issuer and the staging web origin |
| Production Worker | `20f08d6f-f212-46ee-b638-2b7a74086931`, 100%; custom domain remains on `ironvane-preview` |
| Production API | Render commit `a71f7318f130ce6b19cd35d8aefd4660d2e87545`, deployment `dep-dcarmlt9el5s73agat50` |
| Production MCP | Render commit `9224fd0db20113cb115270cd41924f36e56a075f`, deployment `dep-dcat61p7lnhs73coo11g` |
| Render triggers | API and MCP auto-deploy off; Blueprint paused and auto-sync off |

These public and provider observations do not prove candidate deployment, storage provenance,
account isolation, a successful restore or end-to-end hosted acceptance.

The Railway connection and existing CLI session cannot access staging project
`54b731ec-d1fc-45e4-bf53-27d17b5d8def`. The Supabase connection cannot access staging project
`bdcxmnjcohvufgzweuzt`. Both currently expose the original production workspace/project instead.
The connected Browser is unavailable from this session's originating context. Reconnecting the
two services to Soren-Staging is required to verify the target and exercise hosted fixtures.

Production currently has four original Supabase migrations and only `export-account` v3 and
`delete-account` v4. Before a matching release, rehearse `billing_operation_guard`, then
`billing_review`, then revised functions and frontend. The billing-review migration also caps
some legacy Stripe entitlements: it needs verified recovery evidence, not just a schema check.
Billing remains subject to its separate acceptance and owner decision.

## Promotion conditions

1. Green required `tests-ok` and Windows browser acceptance at the selected revision, with
   current review feedback resolved. Repository Actions settings alone do not prove execution.
2. Verified isolated staging service revisions, private routing, synthetic/empty storage
   provenance and identity configuration; then linked account lifecycle, two-account isolation,
   two-browser sync, scoped MCP/provider checks and backup restoration/restart.
3. Recorded physical-device, assistive-technology, native-language/content and relevant real-file
   acceptance. Browser emulation and automated axe checks do not replace those records.
4. Current production backup/restore receipts, migration/function ordering, rollback versions,
   and trigger inventory. The Supabase integration can act on a merge to `main`.
5. Owner merge and promotion approval, as required by `AGENTS.md`.

No deployment, production data/configuration change, billing activation or credential change is
included. Release readiness must not be inferred from a healthy older staging build.

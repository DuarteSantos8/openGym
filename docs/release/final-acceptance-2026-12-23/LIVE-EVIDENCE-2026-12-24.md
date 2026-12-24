# Read-only evidence for the live release, 2026-12-24

What was checked against production `ef3174f92` after the [release](PRODUCTION-RELEASE-2026-12-24.md), from 22:33
to 23:10 UTC. Nothing was deployed, migrated or changed in any provider, and nobody signed in. The gates are in
[RELEASE-GATE-MATRIX.md](RELEASE-GATE-MATRIX.md). Newer commits on `main` are **not** covered: they need a certification of
their own.

## Production, read from outside

| Check | Result |
|---|---|
| `/api/health`, `/mcp/health` | ok and writable; ok, 0.5.1 |
| Web Worker `ironvane-preview` | version `1ba4eaf4…` at 100 %, created 2026-12-24 01:38:37, entry `assets/index-LLbaYz2D.js`, as in the release record |
| Render API and MCP | deploys `dep-dcm7cht9el5s7386470g` and `dep-dcm7dgl9el5s73868200` live; auto-deploy off on the API |
| Supabase `krpnvhygxvupniurqytj` | healthy; 8 migrations, newest `20261218151000`; `delete-account` v6, `export-account` v5; security advisor 7 INFO, no warning or error |
| Sign-in start | 302 to the production Supabase project, returning to this site |
| `/api/me`, `/api/data`, `/api/admin/users` signed out | 401 |
| `/api/config` | hosted sign-in is the only way in |
| MCP discovery | names this site |
| Page | content security policy, HSTS (one day), no `beacon.min.js` |
| Scripts listed in `sw.js` | all answer 200; the production Supabase project is named, staging and the placeholder are not |
| API and MCP logs at level error or warning since 01:36 | none. A search of the request log for 5xx answers was not possible: Render's log service answered 503 |
| `http://` | **answers 200, no redirect** (A5) |
| Zone settings | **Always Use HTTPS off, minimum TLS 1.0** (A5) |

The web build carries no commit name (`APP_BUILD` is not set in the deploy workflow), so the bundle alone cannot say which
commit it is. The link from commit to bundle rests on the release record's digest.

## The live commit, tested again

A clean checkout of `ef3174f92` on Linux with Node 26.15.1 and its own `npm ci`:

| Suite | Result |
|---|---|
| Frontend unit and component | 12,225 passed in 1,054 files, 0 failed |
| API | 1,349 passed, 0 failed, 0 skipped |
| MCP | 277 passed; loads in plain Node |
| Browser tests, Chromium projects | 534 run: 533 passed, **1 failed**, then passed 5 of 5 alone (below) |
| Build, bundle budget | ok; first load 105.7 kB script, 49.0 kB styles (gzip) |
| Locales, source strings, catalogue, domain assets, API docs, media size, Worker tests | all ok |
| `npm audit` | API, MCP and root 0. Frontend: 3 high, see below |

**The failure:** `e2e/cloud/account.e2e.mjs`, "ten guest workouts survive linked sign-in and reach a clean browser", with three
test runs sharing four cores. It timed out on the second browser, waiting to press "18 or older". The page had shown the age
question a moment before, and the button was gone. The likely cause is the test's `inApp` helper: it looks for the question,
then clicks without a time limit, and the account's own answer can arrive in between. That is inferred, not proven. The run
stopped before it compared the workouts on the second browser; all five repeats made that comparison and passed. The helper
is the same on `main`.

WebKit is not installed on that machine, so the iPhone projects did not run here. The browser tests used the installed
Chromium 159 instead of the build Playwright 1.65.1 asks for.

**New advisory since the release review:** `linkedom` (through `htmlparser2` and `domutils`), 3 high. It is a development
dependency that only test files import. `npm audit --omit=dev` reports 0, so nothing in production is affected. The lockfile
is the same on `main`. npm's only automatic fix is a breaking downgrade.

## Performance of the live site (G15)

Lighthouse 13.9.1, mobile profile (412×823, 4× CPU slowdown, 150 ms, 1,638.4 kbps, simulated), signed out, three runs each:

| | Score | FCP | LCP | TBT | CLS |
|---|---:|---:|---:|---:|---:|
| Normal motion | 68 / 69 / 69 | 1.08 s | 1.81 / 1.75 / 1.74 s | **2,918 / 2,811 / 2,857 ms** | 0 |
| Reduced motion | 67 / 69 / 67 | 1.08 s | **5.73 / 5.76 / 5.72 s** | 478 / 384 / 466 ms | 0 |

Accessibility, best practices and SEO are 100 in each normal-motion run.

Against the targets in [PERFORMANCE_REPORT.md](../PERFORMANCE_REPORT.md) (score 90, LCP 2.5 s, CLS 0.1), **the score misses in
both modes, and LCP misses with reduced motion.** With normal motion the blocking time comes from the opening 3D scene
(`gsap` and `scene` chunks); with reduced motion the scene does not run and most of it goes away.

**Why reduced motion is slow to show content.** With normal motion a first visit paints its heading from a small opening screen
before the app is fetched. With reduced motion `wantsFirstRep` (`frontend/src/first-rep/entrance.js`) turns that screen off, so
the first heading ("Your workouts.") is inside the app and waits for it: about 890 kB of scripts against about 280 kB. The
largest are `daily-form` (325 kB), `sheets` (203 kB, 179 kB of it unused at that point) and `App` (167 kB). Two ways to fix it,
neither tried: paint a still version of the opening screen first, or stop loading `sheets` and `daily-form` for the signed-out
screen. Either is an app change, so it belongs to a later release.

Limits: a cloud machine without a graphics card draws the scene in software, which makes the blocking time worse than on a
phone, and traffic went through a proxy. These are lab figures. They are not from a real phone or real visitors.

## Restore check, rehearsed with the commits now in the instructions

`restore-check.mjs` on made-up data (5 users, 240 workouts, one upload), `a71f7318` as the rollback version and `c3378db4` as
the live one: `PASS`, 240 workouts in all three stages, no problems. This is not a restore of a real backup (G19, G20).

## Staging has no sign-in backend

The staging site answers, but it sends sign-in to `bdcxmnjcohvufgzweuzt.supabase.co`, and that name no longer exists in DNS
(NXDOMAIN at 23:11 UTC; production's resolves). The connected Supabase organization lists only the production project. So the
staging project was deleted, or it is paused under another account. Nobody can sign in on staging until it is restored or
replaced, which G16 and G17 need. Staging still runs the older build (MCP 0.4.0).

## What this does not show

No staging run, no signed-in journey, no phone, no restored backup, no legal review. Those gates stay open.

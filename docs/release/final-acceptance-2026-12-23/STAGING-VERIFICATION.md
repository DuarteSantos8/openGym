# Staging verification, 2026-12-23

**Status: G16 BLOCKED, G17 BLOCKED.** Staging is reachable and separately configured, but it runs an older build, its
Railway project is not readable from here, and the candidate was not deployed to it (deploying needs owner approval and
access, [RELEASE-CHECKS.md "Set up staging access, once"](../RELEASE-CHECKS.md#set-up-staging-access-once)).

## Read-only observations (public endpoints and the Cloudflare connector)

| | Staging | Production |
|---|---|---|
| Host | `https://ironvane-staging.sorensadr.workers.dev` | `https://ironvane.sorensadr.com` |
| Worker | `ironvane-staging`, version `0fa5c803…` (2026-12-19, build `1.4.5+034397635`) | `ironvane-preview`, version `20f08d6f…` (2026-12-11) |
| Entry bundle | `assets/index-CVXoLC-E.js` | `assets/index-BEAib7ZS.js` |
| Supabase URL in the bundle | `https://bdcxmnjcohvufgzweuzt.supabase.co` only | `https://preview-placeholder.supabase.co` (placeholder, see SECURITY-PRIVACY-REPORT) |
| Sign-in start | redirects to the staging issuer, client `7f3ccf4d…` | production issuer `krpnvhygxvupniurqytj`, client `9ca4e939…` |
| Worker bindings | Railway origins | Render origins |
| `/api/health` | ok, writable | ok, writable |
| `/mcp/health` | 0.4.0 (candidate: 0.5.1) | 0.3.0 |
| HSTS | present | **absent** |

Staging and production point at different Supabase projects, different sign-in clients and different API hosts. That
is separation of configuration, not proof of data separation: the Railway project `54b731ec-…` and its volume were not
visible to the Railway connector (it shows another workspace), so volume provenance stays unproven.

## Repository acceptance script against staging as it is

```
node scripts/acceptance/staging-check.mjs public --commit eb87000f6cae68afa389373e635dd96443c3df77
```

Exit 1: 9 passed, 2 failed. The two failures are exactly the expected gaps of an old build: the MCP runs 0.4.0 (candidate
0.5.1) and the web build is not the candidate (`/assets/admin-DjQmfcKM.js` answers 404). The nine passes cover: API up and
writable, hosted sign-in the only way in, MCP discovery names the site, sign-in goes to the staging project, signed-out
requests refused, security headers present, guest entry, reopening offline, nothing sent to another address.
Log: private evidence folder, `staging-check-public-eb87000.log`.

`staging-check.mjs accounts` and the live Supabase tests were **not run**: they need `LIVE_SUPABASE_URL/KEY/USER_A/USER_B`
for two synthetic staging users, which only the owner can create (step 1 of the setup).

## Rehearsal on record

[Run 51244959730](https://github.com/sorensadrgit-art/openGym/actions/runs/51244959730): `rehearse` of commit `4bbd134b`
on staging on 2026-12-23 deployed and rolled back successfully.

## What clears G16 and G17

Owner steps 4 and 5 in [OWNER_DECISIONS.md](../OWNER_DECISIONS.md#your-steps-in-order), then an agent runs checks 1 and 3
of RELEASE-CHECKS.md at the final SHA. The new Worker secret (`TRUST_PROXY_SECRET`, see OWNER-ACTION-PACKET A4 and
[CLOUD-SERVER.md](../../next/CLOUD-SERVER.md#known-limit-sign-in-throttling)) should be set on staging in the same window
so the per-visitor throttle is verified there first.

# Release gate evidence and owner-only decisions, 2026-12-21

Read-only evidence gathered from this workstation, plus the decisions that only the owner, an
operator or counsel can take. Nothing here clears a gate by itself, and no hosted target was
written to.

## 1. Hosted target identity and volume provenance (O1)

### What the deployed hosts serve

Both hosts answered read-only requests on 2026-12-21.

| | Staging | Production |
|---|---|---|
| Host | `https://ironvane-staging.sorensadr.workers.dev` | `https://ironvane.sorensadr.com` |
| Entry bundle | `assets/index-CVXoLC-E.js` | `assets/index-BEAib7ZS.js` |
| Supabase URL inlined in the bundle | `https://bdcxmnjcohvufgzweuzt.supabase.co` | `https://preview-placeholder.supabase.co` |
| That host resolves | yes; `/auth/v1/health` answers 401 without a key | **no: DNS name does not exist** |
| `/api/health` | `{"ok":true,"writable":true}` | `{"ok":true,"writable":true}` |
| `/mcp/health` | `{"ok":true,"version":"0.4.0"}` | `{"ok":true,"version":"0.3.0"}` |
| HSTS | `max-age=86400; includeSubDomains` | none |
| `X-Robots-Tag` | none | none |

### What the repository documents (`origin/main`)

- The staging Supabase project is `bdcxmnjcohvufgzweuzt` and "contains synthetic accounts and the
  staging OAuth client" (`docs/next/HOSTED-RELEASE-OPERATIONS.md`).
- The staging Railway project is `54b731ec-d1fc-45e4-bf53-27d17b5d8def`, named `ironvane-staging`,
  whose default environment Railway labels `production`; its API mounts a dedicated 500 MB volume at
  `/data`. The same document says a mounted volume or a green health response is not evidence of
  isolation.
- The production Supabase project is not named in the repository; only its Site URL
  (`https://ironvane.sorensadr.com`) is (`cloudflare/ironvane-preview/README.md`).
- The same README requires the build environment to match the deploy environment: a production
  bundle inlines the production project's publishable configuration.

### What the connected accounts show

Railway shows a production project only, and Supabase shows `main` only. The only project reference
visible from here is the one in the CI "Supabase Preview" check URL (`krpnvhygxvupniurqytj`), which
appears nowhere in the repository and in neither deployed bundle.

### Conclusion

The staging hostname answering 200 is not proof of isolation, and no deployed bundle can be tied to
the connected inventory from this host. Hosted synthetic tests and hosted backup/restore drills stay
blocked until the owner supplies read access and confirms, in writing:

1. the staging Railway project id is `54b731ec-d1fc-45e4-bf53-27d17b5d8def`;
2. the `/data` volume belongs to that project and has no production snapshot lineage;
3. the staging Supabase project is `bdcxmnjcohvufgzweuzt` and holds synthetic accounts only;
4. which Supabase project the production bundle is meant to point at.

### Finding for the owner: the production bundle points at a Supabase host that does not exist

The deployed production bundle inlines `https://preview-placeholder.supabase.co` as its Supabase URL,
and that name does not resolve. `cloudConfig()` in `frontend/src/lib/cloud/auth.js` accepts it (a
valid `https:` URL with a publishable key), so the production Cloud build offers sign-in against a
host that cannot answer. `preview-placeholder` appears nowhere in `origin/main`, so the value came
from the build environment, not from the source.

No deploy, rebuild or configuration change was attempted. The owner decides whether production
should inline the production project (and rebuild), or whether the placeholder is deliberate.

## 2. Free isolated target used instead

No paid service was used. The documented local stack runs the API and MCP on loopback against a
fresh temporary data directory with synthetic accounts, which is non-production by construction.
The drills below ran the API on loopback only; MCP was not part of them.

Evidence from this session, on the PR #326 worktree at `f21561819`:

- `node --test api/test/server-ops-drill.test.js`: 3 passed, 0 failed. Its own diagnostics: the
  listener closed and an in-flight write was acknowledged on SIGTERM; a restart preserved both
  profiles; after a cold backup, deliberate damage and a full restore, both records and both
  sessions came back.
- A byte-level round trip on a fresh temporary volume with the repository's own
  `api/scripts/data-manifest.mjs`: baseline counts `users 2, creds 2, stateFiles 2, files 7`; the
  manifest reported the deliberate damage (`equal=false`, 2 changed, 1 missing); after restoring the
  backup the counts matched and `--compare` exited 0 with `equal: true`; reads after the restore
  were identical to the pre-backup reads and the pre-existing session still worked.

The byte-level drill ran from a temporary script that is not part of the repository; the
repository's own drill test covers the restore path.

## 3. Minimal operator and counsel decision checklist (O3)

Nothing below is supplied yet. Paid paths stay off until the commercial items are answered.

| # | Decision | State |
|---|---|---|
| 1 | Legal entity that publishes the service | not supplied |
| 2 | Public contact address for privacy and support | not supplied |
| 3 | Jurisdictions and markets served | not supplied |
| 4 | Permitted ages, and the age policy that follows | not supplied |
| 5 | Lawful ground per processing purpose | not supplied |
| 6 | Processors and their locations | not supplied |
| 7 | Retention periods per data class | not supplied |
| 8 | How data-subject rights are handled, and in what time | not supplied |
| 9 | Incident procedure and notification duty | not supplied |
| 10 | Accessible privacy notice and terms, and who approves them | not supplied |
| 11 | Support channel | not supplied |
| 12 | Commercial rights for the exercise media, and the price, cancellation and refund terms — or a decision to keep paid paths off | not supplied |

## 4. Device, content and human review (O2)

Automated coverage that exists on the PR #326 head: Playwright on Chromium and WebKit, plus the
accessibility (axe) checks, in the four `e2e` jobs of the required CI run.

What automation cannot cover, and what is therefore still open:

- a real Safari 15.5 device check of sharing a large picture, and the water-units check;
- real phones and real export files for Flex, Garmin, Health Connect and Gadgetbridge;
- screen-reader passes with a person, and the language review;
- camera error cases on a device;
- the 56 exercise guides and the educational content;
- media rights for anything published.

No human, device or media-rights sign-off is claimed. The coordination request is: name the
reviewer and the device for each item above, and record the result in
`docs/release/ACCESSIBILITY_AUDIT.md` and `docs/next/devices.md`.

## 5. Current-tree metadata check (O4)

`docs/release/OWNER_DECISIONS.md` said, until this change, that the historical contact and account
metadata was in `docs/next/INFRASTRUCTURE-INVENTORY.md`. Checked against `origin/main` on 2026-12-21:

- that file contains no email-like string;
- its four 32-character values are Cloudflare zone ids, for `sorensadr.com`, `sorensadr.cloud` and
  `opengym.ch` (three distinct values, one of them twice);
- compared with every version of that file in its history, the contact address it used to hold
  appears nowhere in the current tree, and of its four 32-character values the three that remain
  are the zone ids above, so the one that is gone is the Cloudflare account identifier PR #327
  removed;
- other email-like strings remain elsewhere in the tree (62 distinct across text files); none of
  them is the address from that file;
- the historical values stay in git history; no history was rewritten.

## 6. What remains owner-only

1. The four identity and provenance confirmations in section 1, and read access to the staging
   Railway and Supabase projects.
2. The production bundle decision in section 1.
3. The checklist in section 3.
4. The reviewer and device assignments in section 4.
5. Whether to leave the historical contact and account values in git history, or rewrite it (O4).
6. Approval of an exact release revision after every gate passes.

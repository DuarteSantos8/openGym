# Cloudflare releases: deploy, roll back, verify

The web app and its Worker go to Cloudflare through one GitHub workflow,
[`cloudflare-deploy.yml`](../../.github/workflows/cloudflare-deploy.yml). It never runs on a merge. A
person starts it, and production also waits for the owner's approval in GitHub. The Cloudflare token
lives only in GitHub, where a saved secret cannot be read back.

This covers Cloudflare only. The API and MCP on Render, and Supabase, have their own steps in
[HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md#production-deployment-after-separate-approval).

| Target | Worker | Address |
|---|---|---|
| `staging` | `ironvane-staging` | `https://ironvane-staging.sorensadr.workers.dev` |
| `production` | `ironvane-preview` (an old name) | `https://ironvane.sorensadr.com` |

## Set up once

In the GitHub repository, under **Settings**:

1. **Environments**: create both environments before adding any token.

   | Environment | Deployment branches | Required reviewers |
   |---|---|---|
   | `cloudflare-staging` | `main` | none |
   | `cloudflare-production` | `main` only | the owner, with "Prevent self-review" off |

2. **Environment secrets**, in each of the two: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
   Do not save them as repository secrets: every workflow could use those. Make one account-owned
   API token per environment (Cloudflare > Manage account > Account API tokens), limited to one Worker with the
   [Workers roles](https://developers.cloudflare.com/workers/authorization/workers/):

   | Environment | Role | Scope |
   |---|---|---|
   | `cloudflare-staging` | Editor | the Worker `ironvane-staging` only |
   | `cloudflare-production` | Editor | the Worker `ironvane-preview` only |

   Neither needs Account Settings Read, because the account id is given. A commit from 2026-12-12 or
   later declares the custom domain in `wrangler.toml`, so deploying one to production also needs
   Workers Routes Write on `sorensadr.com`. Cloudflare says Custom Domains do not support per-Worker
   roles yet, so test that before relying on it. The sign-in fix below declares no domain.
3. **Secrets and variables > Actions > Variables**. These values are public: every visitor's browser
   gets them.

   | Variable | Value |
   |---|---|
   | `STAGING_SUPABASE_URL`, `PRODUCTION_SUPABASE_URL` | `https://<project-ref>.supabase.co`, nothing after it |
   | `STAGING_SUPABASE_PUBLISHABLE_KEY`, `PRODUCTION_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_…` key, never a secret key |
   | `STAGING_ENTITLEMENT_PUBLIC_JWK` | the public key that turns the paid plan on in staging |
   | `STAGING_LEGAL_EFFECTIVE` | `draft`: staging shows the legal pages, marked as not in force |

   Leave `PRODUCTION_ENTITLEMENT_PUBLIC_JWK` unset while payments are off.
   Leave `PRODUCTION_LEGAL_EFFECTIVE` unset until a lawyer has approved the legal pages, then set the
   date they take effect (`2027-01-31`). See [HOSTED-LEGAL-PAGES.md](../legal/HOSTED-LEGAL-PAGES.md).

## What a run checks

- The commit is given as a full SHA and is in this repository's history. For production, on `main`.
- The Supabase address is the one the target's own API signs people in with.
- The build carries that address and key and no other, no secret key and no `exercise-media/`.
- The commit's `wrangler.toml` has exactly one environment for that Worker and that address.
- Production still runs the version the release was approved against.
- Afterwards, every public file matches the build, and both health checks answer.
- A staging run also fails if the production site's entry script changed while it ran.

The build runs in a job of its own that has no token.

## Rehearse on staging

**Actions > Cloudflare deploy > Run workflow**: target `staging`, operation `rehearse`, and the commit
SHA. It deploys, verifies, and puts back the version that was there. Use `deploy` to leave it there.

A commit from before 2026-12-12 has no staging environment in its `wrangler.toml`, so it cannot go to
staging. That includes the sign-in fix below: staging proves the route, not that build.

First rehearsal, 2026-12-22, [run 51144748367](https://github.com/sorensadrgit-art/openGym/actions/runs/51144748367),
commit `4e0c39ce`: deployed as `f58e581c`, every public file matched, then `0fa5c803` was put back.
Production did not change.

## Deploy production

1. Get the owner's go for one commit SHA and one live version id. The version id is in the last run's
   summary, or in Cloudflare under Workers > `ironvane-preview` > Deployments.
2. Run the workflow from `main`: target `production`, operation `deploy`, the SHA, and the live version id.
3. The run builds, prints the build digest, and waits. Compare the digest, then approve.
4. Do the checks below. The run's summary has the values for a rollback.

### The sign-in fix

It rebuilds the commit that is live today with a real Supabase address and key, and changes nothing else.

| | |
|---|---|
| Commit | `30dba6623e4b86191be1e2f26d4a90c1b4ebffac` |
| Live version before, and the rollback target | `20f08d6f-f212-46ee-b638-2b7a74086931` |
| Live entry script before | `assets/index-BEAib7ZS.js` |
| Entry script after | `assets/index-C1C9DGvJ.js` |
| Expected build digest | `15810b12ae00f5d0cae36742c496abc99239da8f81aad25f10608412ccb62834` |

The digest comes from two builds outside GitHub, on Node 22 and on Node 26.15.1. If the run shows another one, do not approve
until the difference is explained.

This build does not repair opening the app offline. The live Worker redirects `/index.html` to `/`, the
service worker refuses redirected files, and so it never installs. That fault is older than this fix
and stays until a release with `html_handling = "none"` in `wrangler.toml`.

## Roll back

Roll back if a check below fails and the cause is the web app, or if the verify step fails.

1. Run the workflow from `main`: target `production`, operation `rollback`, and the version id to put
   back. For the sign-in fix that is `20f08d6f-f212-46ee-b638-2b7a74086931`. Approve it.
2. Without GitHub: Cloudflare > Workers > `ironvane-preview` > Deployments > that version > Rollback. Or, on a
   computer signed in to Cloudflare:

   ```sh
   npx wrangler@4.177.0 rollback 20f08d6f-f212-46ee-b638-2b7a74086931 --name ironvane-preview --message "Undo the sign-in fix"
   ```

3. Check it:

   ```sh
   curl -s https://ironvane.sorensadr.com/ | grep -o 'assets/index-[^"]*\.js' | head -1   # the entry script before
   curl -s https://ironvane.sorensadr.com/api/health                                      # {"ok":true,"writable":true}
   ```

A rollback changes the web app and Worker only. Accounts and workouts made in the meantime stay in
Supabase and on the API. Going back to `20f08d6f` also brings the broken sign-in form back.

## After a production deploy

Use one new test account with an inbox you can open, in a private window. Stop at the first failure.

| # | Do | Pass |
|---|---|---|
| 1 | Open the site, then the page source | It loads the expected entry script |
| 2 | Open `/api/health` and `/mcp/health` | Both show `"ok":true` |
| 3 | Open `/#/account`, choose **Create account**, use the test address | "Check your email" appears |
| 4 | Wait for the email | It arrives within a few minutes, and its link opens `https://ironvane.sorensadr.com` |
| 5 | Open the link in the same window | "Signed in as" and the test address |
| 6 | Choose **Continue**, then **Allow** | The app opens signed in, still on the same address |
| 7 | Log one workout, then reload | The workout is still there |
| 8 | On a second device or browser, sign in with the same account | The same workout appears |
| 9 | Change the workout there, then reload the first one | The change arrives |
| 10 | Sign out, then sign in again | Signed out shows no training; signed in shows the workout |
| 11 | Sign in with a wrong password | "That email or password is not right." |
| 12 | Open the site as a guest in a fresh window | It works without an account |
| 13 | In Settings, delete the test account's training, then delete the account on `/#/account` | Both finish, and signing in no longer works |

If the email in step 4 does not arrive, the web app is not the cause: check the Supabase project's
SMTP settings and auth logs. Rolling back would not help. Decide whether to leave sign-up open.

Record the date, commit, digest, version ids before and after, and the result of each row.

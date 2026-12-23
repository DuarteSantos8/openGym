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

   Neither needs Account Settings Read, because the account id is given, nor Workers Routes Write. The
   workflow uploads a version and moves traffic to it. It does not apply the `routes` in
   `wrangler.toml`: the custom domain is already attached. To change routes or the domain, a person
   signed in to Cloudflare does it separately.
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
- That project accepts the publishable key, and the paid plan variable holds no private key.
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
staging.

First rehearsal, 2026-12-22, [run 51144748367](https://github.com/sorensadrgit-art/openGym/actions/runs/51144748367),
commit `4e0c39ce`: deployed as `f58e581c`, every public file matched, then `0fa5c803` was put back.
Production did not change. After the change to `versions upload` and `versions deploy`, a second one the
same day also passed: [run 51196571151](https://github.com/sorensadrgit-art/openGym/actions/runs/51196571151),
commit `f2d05cea`, deployed as `97efd2c5`.

## Deploy production

1. Get the owner's go for one commit SHA and one live version id. The version id is in the last run's
   summary, or in Cloudflare under Workers > `ironvane-preview` > Deployments.
2. Run the workflow from `main`: target `production`, operation `deploy`, the SHA, and the live version id.
3. The run builds, prints the build digest, and waits. Compare the digest, then approve.
4. Do the checks below. The run's summary has the values for a rollback.

### The first release from `main`

The owner chose on 2026-12-22 to release the latest `main`, with the legal pages and a working sign-in,
instead of rebuilding the live commit. That choice is not a go to deploy.

The web app is the last part. With the old API or the old Supabase functions it would fail, for
example when someone deletes an account. The full order, with its stop points, is in the
[promotion order](../acceptance/RELEASE-READINESS-2026-12-15.md#promotion-order). What is new since it
was written:

- **Four migrations are pending, not two:** `20261213094500_billing_operation_guard`,
  `20261213120000_billing_review`, `20261216130000_stripe_snapshot`,
  `20261218151000_billing_reservation_confirmation`, in that order. Read production's list again first.
- **Step 10 is this workflow**, not a deploy by hand.

Before asking for the go, all of these are done:

- [ ] A lawyer has reviewed the legal pages, they are on `main`, and the variable
      `PRODUCTION_LEGAL_EFFECTIVE` is set. Without it a build hides them.
- [ ] A Supabase backup and a copy of the API's `/data` were each restored and compared.
- [ ] The candidate passed the [release checks](../release/RELEASE-CHECKS.md) on staging and on real phones.
- [ ] CI is green on the exact commit, and `rehearse` passed on staging for it.

| | |
|---|---|
| Commit | the final `main` commit, chosen after the list above |
| Live version before, and the rollback target | `20f08d6f-f212-46ee-b638-2b7a74086931` |
| Live entry script before | `assets/index-BEAib7ZS.js` |
| Expected digest and entry script | build the chosen commit outside GitHub and record both |

Trial on 2026-12-22: `main` at `b3908dd7` built with the production address and key passes every build
check. That is a check of the settings, not the release candidate.

This release also repairs opening the app offline, which the live version cannot do.

## Roll back

Roll back if a check below fails and the cause is the web app, or if the verify step fails.

1. Run the workflow from `main`: target `production`, operation `rollback`, and the version id to put
   back. For the first release from `main` that is `20f08d6f-f212-46ee-b638-2b7a74086931`. Approve it.
2. Without GitHub: Cloudflare > Workers > `ironvane-preview` > Deployments > that version > Rollback. Or, on a
   computer signed in to Cloudflare:

   ```sh
   npx wrangler@4.177.0 rollback 20f08d6f-f212-46ee-b638-2b7a74086931 --name ironvane-preview --message "Undo the release"
   ```

3. Check it:

   ```sh
   curl -s https://ironvane.sorensadr.com/ | grep -o 'assets/index-[^"]*\.js' | head -1   # the entry script before
   curl -s https://ironvane.sorensadr.com/api/health                                      # {"ok":true,"writable":true}
   ```

A rollback changes the web app and Worker only. Accounts and workouts made in the meantime stay in
Supabase and on the API. Going back to `20f08d6f` also brings the broken sign-in form back, and removes
the legal pages. It does not undo the migrations, functions, API or MCP: see
[Rollback and recovery](../next/HOSTED-RELEASE-OPERATIONS.md#rollback-and-recovery).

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
| 13 | On a phone, open the site once, turn on flight mode, open it again | The app opens |
| 14 | Open the privacy policy, terms and health data policy, signed out | Each page opens and shows the approved text |
| 15 | In Settings, delete the test account's training, then delete the account on `/#/account` | Both finish, and signing in no longer works |

If the email in step 4 does not arrive, the web app is not the cause: check the Supabase project's
SMTP settings and auth logs. Rolling back would not help. Decide whether to leave sign-up open.

Record the date, commit, digest, version ids before and after, and the result of each row.

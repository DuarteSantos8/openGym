# What is left before launch

Read again on 2026-12-23, at `main` `238780604`. This is the short list: the current state of each gate and
who can move it. The gate numbers are the ones older records use. **IronVane is not ready to launch.** Nothing
here is a go to merge, deploy, migrate or spend money.

## Decided by the owner

- The first release is the latest `main`, not a rebuild of the live version (2026-12-22).
- Free at launch, Pro later. Accounts in the United States only (2026-12-22).
- Operator Soren Sadr, an individual. Contact `sorensadr@gmail.com`. Delaware law (2026-12-22). A lawyer may still advise otherwise.
- Staging access stays separate from production (2026-12-22).
- No production deploy, migration or data change without an explicit go, and not before the lawyer's review and
  both restore tests (2026-12-22).

## Open gates

| Gate | Prepared | Still needed | Who |
|---|---|---|---|
| **O1. Restore tests** | [Scripts, steps and pass criteria](../deployment/restore-tests/README.md), rehearsed on made-up data | Part B, the workouts: copy the live disk to the owner's computer. Free | Owner |
| | | Part A, the accounts: restore a Supabase backup to a new project. **Costs money** while the project exists | Owner creates and deletes it, an agent compares |
| **O1. Staging** | [Checks 1 and 3](RELEASE-CHECKS.md). The site runs an older build | Access in an environment of its own, two test users, approval of the staging deploy | Owner, then an agent |
| **O2. Real phones** | [Check 4](RELEASE-CHECKS.md#check-4-real-phones) | One iPhone and one Android phone, after staging runs the candidate | Owner |
| **O3. Legal** | Pages are built, and hidden until a build sets their date | A lawyer answers every open mark in [the legal pages](../legal/HOSTED-LEGAL-PAGES.md) | Lawyer, through the owner |
| **O4. Go** | [Release order and way back](../deployment/restore-tests/README.md#order-for-the-release) | One named commit, approved in writing after everything above has passed | Owner |

**One setting to change before the release, owner only.** In Supabase, open the
[integration settings](https://supabase.com/dashboard/project/krpnvhygxvupniurqytj/settings/integrations) of the production project, and turn off **Deploy to production**. With it on, a merge that
changes `supabase/` can start the database updates before their backup is proven. Until it is off, merge
nothing that changes `supabase/`. The checks on the last four such merges, all on 2026-12-18, were skipped and production
did not change. Nobody has found out why, so it is not a protection.

## No longer open

| Was open | Evidence |
|---|---|
| Account emails | 2026-12-22: a reset email from production was delivered from `mail.sorensadr.cloud`. Read on 2026-12-23, its link opens `https://ironvane.sorensadr.com/#/account`. A new sign-up is still tested right after the release, because the live site cannot sign anyone up today |
| Way to deploy the web app | The [Cloudflare workflow](../deployment/CLOUDFLARE-RELEASES.md) passed two staging rehearsals. Its production path has not run |
| Opening the app offline | Fixed on `main` ([#342](https://github.com/sorensadrgit-art/openGym/pull/342)), with a browser test on three engines. Not tried on a phone |
| Donation links and "no subscriptions" in Settings | Replaced with the legal pages ([#343](https://github.com/sorensadrgit-art/openGym/pull/343)) |
| Privacy facts that depend on server settings | 2026-12-23: the API has no setting that turns on IP logging, trainer access or the shared library. See [the legal pages](../legal/HOSTED-LEGAL-PAGES.md#before-they-go-live) |

## Can wait until after a free launch

- **Sign-up limits:** Resend's free plan sends 100 emails a day, shared with staging, and Supabase starts at 30
  new users an hour with an own mail sender. Raise both before a big announcement.
- **Paid plans:** price, refund and cancellation terms, Stripe test mode, and the media licence for a paid product.
- **Content and device review:** 56 exercise guides, languages, Safari 15.5 sharing, and real Flex, Garmin,
  Health Connect and Gadgetbridge files. [Device checklist](../next/devices.md). The guides stay marked as drafts.
- **Old contact details in git history.** They are no longer in the current files
  ([evidence](RELEASE-GATE-EVIDENCE-2026-12-21.md)). The owner decides whether to rewrite history.

That these can wait is this page's proposal. The owner can move any of them back up.

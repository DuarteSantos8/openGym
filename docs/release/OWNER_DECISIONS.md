# What is still open after the release of 2026-12-24

Read again on 2026-12-24. **`ef3174f92` is live** ([record](final-acceptance-2026-12-23/PRODUCTION-RELEASE-2026-12-24.md)),
and the gates below are still open. This is the short list: the current state of each gate and who can move it. The gate
numbers are the ones older records use; the full list is the [gate matrix](final-acceptance-2026-12-23/RELEASE-GATE-MATRIX.md),
and the exact procedures are in the [owner action packet](final-acceptance-2026-12-23/OWNER-ACTION-PACKET.md). Nothing here is
a go to merge, deploy, migrate or spend money.

## Decided by the owner

- The first release is the latest `main`, not a rebuild of the live version (2026-12-22).
- Free at launch, Pro later. Accounts in the United States only (2026-12-22).
- Operator Soren Sadr, an individual. Contact `sorensadr@gmail.com`. Delaware law (2026-12-22). A lawyer may still advise otherwise.
- Staging access stays separate from production (2026-12-22).
- No production deploy, migration or data change without an explicit go, and not before the lawyer's review and
  both restore tests (2026-12-22). On 2026-12-24 the owner approved `ef3174f92` in writing before those were done. That
  approval covers this one commit only.

## Open gates

| Gate | Prepared | Still needed | Who |
|---|---|---|---|
| **O1. Restore tests** | [Scripts, steps and pass criteria](../deployment/restore-tests/README.md), rehearsed on made-up data | Part B, the workouts: copy the live disk to the owner's computer. Free | Owner |
| | | Part A, the accounts: restore a Supabase backup to a new project. **Costs money** while the project exists | Owner creates and deletes it, an agent compares |
| **O1. Staging** | [Checks 1 and 3](RELEASE-CHECKS.md). The site runs an older build | Access in an environment of its own, two test users, approval of the staging deploy | Owner, then an agent |
| **O2. Real phones** | [Check 4](RELEASE-CHECKS.md#check-4-real-phones) | One iPhone and one Android phone, after staging runs the candidate | Owner |
| **O3. Legal** | Pages are built, and hidden until a build sets their date | A lawyer answers every open mark in [the legal pages](../legal/HOSTED-LEGAL-PAGES.md) | Lawyer, through the owner |
| **O4. Go** | Given and used on 2026-12-24 for `ef3174f92`. [Release order and way back](../deployment/restore-tests/README.md#order-for-the-release) | For any later release: one named commit, approved in writing | Owner |
| **G15. Performance** | [Measured on the live site](final-acceptance-2026-12-23/LIVE-EVIDENCE-2026-12-24.md): it misses its lab targets | A fix, or written acceptance of the figures | Owner |
| **G24. Monitoring** | Health addresses answer | Yes or no to an uptime check from outside | Owner |

## Your steps, in order

**Step 0 comes first**, because production has run since the release without the backups that were due before it. Steps 1 to 4
do not wait for each other. Start the lawyer early, because that takes longest and can change the app.

| # | Step | Waits for | Done when |
|---|---|---|---|
| 0 | Take the backups: copy the training data, and confirm a Supabase backup dated 2026-12-24 or later ([A0](final-acceptance-2026-12-23/OWNER-ACTION-PACKET.md)) | nothing | The copy is on your computer and you have the backup's date |
| 1 | Send [the approved text](https://claude.ai/artifact/ENT6ZihpHSFaWFtuCDZGQf) and the three questions in [the legal pages](../legal/HOSTED-LEGAL-PAGES.md#before-they-go-live) to a lawyer. The text is private, so share it or export it first | nothing | Every mark and question has an answer |
| 2 | Run the [workouts restore test](../deployment/restore-tests/README.md#b-training) on your computer. Free | nothing | Both commands print `PASS` |
| 3 | Decide on the [accounts restore test](../deployment/restore-tests/README.md#a-accounts). It needs a paid copy for a few hours, [a few cents by the list price](../deployment/restore-tests/README.md#a-accounts) | nothing | Yes: the copy exists and an agent has the backup's date. Then the comparison passes and you delete the copy |
| 4 | Set up [staging access](RELEASE-CHECKS.md#set-up-staging-access-once) | nothing | An agent can read staging |
| 5 | Approve the staging deploy, and any database update staging lacks | 4 | Checks 1 and 3 pass there |
| 6 | Do the [phone steps](RELEASE-CHECKS.md#check-4-real-phones) on one iPhone and one Android phone | 5 | Every row passes on both |
| 7 | For the next release: give the go in writing, with the full commit | 1 to 6 | An agent starts the [release order](../deployment/restore-tests/README.md#order-for-the-release) |

**The commit in step 7 cannot be `main` as it is today.** The lawyer's answers go into the app's text, and that makes a
new commit. Steps 5 and 6 are still worth doing before that, because they find faults early. Afterwards, compare the tested
commit with the final one, using the command at the top of [the release checks](RELEASE-CHECKS.md):

- Only the legal text changed: deploy the final commit to staging, run the public check and read the pages.
- Sign-up changed, for example with a consent step: repeat check 3 and phone rows 1, 2 and 13 as well.
- Anything in `supabase/` changed: repeat the accounts restore test too.

Keep changes to `supabase/` out of pull requests until the release all the same. On 2026-12-23 one such pull request made
Supabase create a temporary preview database, which may be billed.

## No longer open

| Was open | Evidence |
|---|---|
| Supabase deploying to production by itself | 2026-12-23: the owner found **Deploy to production** off in the [integration settings](https://supabase.com/dashboard/project/krpnvhygxvupniurqytj/settings/integrations), and again after reloading the page. So a merge does not start the database updates. Look once more on the release day |
| Account emails | 2026-12-22: a reset email from production was delivered from `mail.sorensadr.cloud`. Read on 2026-12-23, its link opens `https://ironvane.sorensadr.com/#/account`. The live site could not sign anyone up then. Since the release its sign-in form reaches the production project, but nobody has tried a new sign-up or a full signed-in session yet ([A9](final-acceptance-2026-12-23/OWNER-ACTION-PACKET.md)) |
| Way to deploy the web app | The [Cloudflare workflow](../deployment/CLOUDFLARE-RELEASES.md) passed two staging rehearsals and deployed production on 2026-12-24 ([record](final-acceptance-2026-12-23/PRODUCTION-RELEASE-2026-12-24.md)) |
| Opening the app offline | Fixed on `main` ([#342](https://github.com/sorensadrgit-art/openGym/pull/342)), with a browser test on three engines. Not tried on a phone |
| Donation links and "no subscriptions" in Settings | Replaced with the legal pages ([#343](https://github.com/sorensadrgit-art/openGym/pull/343)) |
| Privacy facts that depend on server settings | 2026-12-23: the API has no setting that turns on IP logging, trainer access or the shared library. See [the legal pages](../legal/HOSTED-LEGAL-PAGES.md#before-they-go-live) |

## Can wait

- **Sign-up limits:** Resend's free plan sends 100 emails a day, shared with staging, and Supabase starts at 30
  new users an hour with an own mail sender. Raise both before a big announcement.
- **Paid plans:** price, refund and cancellation terms, Stripe test mode, and the media licence for a paid product.
- **Content and device review:** 56 exercise guides, languages, Safari 15.5 sharing, and real Flex, Garmin,
  Health Connect and Gadgetbridge files. [Device checklist](../next/devices.md). The guides stay marked as drafts.
- **Old contact details in git history.** They are no longer in the current files
  ([evidence](RELEASE-GATE-EVIDENCE-2026-12-21.md)). The owner decides whether to rewrite history.

That these can wait is this page's proposal. The owner can move any of them back up.

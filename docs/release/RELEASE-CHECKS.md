# Release checks: staging, restore, two accounts, phones

One short check for each gate that [OWNER_DECISIONS.md](OWNER_DECISIONS.md) and
[FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md) leave open. **All four are still open.** The local
half of each has passed. That does not clear the hosted or physical half.

**Version under test:** the full commit of `main` that gets deployed to staging. Write it in the record at
the end, and use the same one in every command below. The local results here are for
`972184de2828a77d9b178b19720aa5e818c64be9` (2026-12-23). To see whether they still apply:

```sh
git diff --stat 972184de2828a77d9b178b19720aa5e818c64be9 <release-sha> -- api frontend mcp supabase cloudflare web catalogue
```

No output: they apply. Only test files listed: rerun the tests, and the rest applies. Anything else:
repeat every check that the change can affect.

## Set up staging access, once

Only the owner can do this. Names and places of every setting are in
[STAGING-VARIABLES.md](STAGING-VARIABLES.md). Nothing here goes into the production cloud environment.

1. **Make two test users** in the staging Supabase project (`bdcxmnjcohvufgzweuzt`): Authentication >
   Users > Add user > Create new user, with "Auto Confirm User" on. Use made-up addresses and passwords
   used nowhere else. Give them no subscription.
2. **Make a Railway project token** in project `54b731ec-d1fc-45e4-bf53-27d17b5d8def`, Settings > Tokens,
   for its only environment. Railway calls that environment `production`; it is staging. This token can
   also deploy, because Railway has no read-only kind.
3. **Make a scoped Supabase access token**, for `bdcxmnjcohvufgzweuzt` only, with read permission for project
   settings, database, migrations, auth config, edge functions, advisors, backups and API keys.
4. **Make a separate cloud environment**, for example "IronVane staging":

   | Kind | Name or host | Value |
   |---|---|---|
   | Allowed host | `ironvane-staging.sorensadr.workers.dev`, `bdcxmnjcohvufgzweuzt.supabase.co` | |
   | Network secret | `backboard.railway.com`, header `Project-Access-Token` | the Railway token |
   | Network secret | `api.supabase.com`, header `Authorization` | `Bearer`, a space, the Supabase token |
   | Variable | `LIVE_USER_A`, `LIVE_USER_B` | `email:password` of each test user |
   | Variable | `LIVE_SUPABASE_URL`, `LIVE_SUPABASE_KEY` | the staging address and its publishable key |

5. **Approve two things when asked:** the staging deploy, and any database update staging turns out to lack.

## Where each check stands

| Check | Passed so far | Still needed | Who |
|---|---|---|---|
| 1. Separate staging | The staging site answers, names itself as its own web origin and sends sign-in to its own Supabase project | Read access, proof that its data is separate, and this version deployed there | Owner gives access and approves the deploy |
| 2. Hosted backup restore | Local backup, restore and restart, and the billing recovery rehearsal | A real hosted backup restored to a disposable place | Owner, or an agent with staging access |
| 3. Two-account privacy | 12 of 12 local API checks, the 11 browser steps on a local copy, and the database rules on local PostgreSQL | The same separation on hosted staging, with real sign-in | Owner, or an agent with staging access |
| 4. Real phones | Emulated phones in CI, on Chromium and WebKit | One iPhone and one Android phone in someone's hands | Owner only |

## Evidence

On `972184de`, 2026-12-23, Linux, Node 26, synthetic data only:

| Command or source | Result |
|---|---|
| `api`: `npm test` | 1,333 passed, 0 failed, 0 skipped |
| `mcp`: `npm test` | 277 passed |
| `node scripts/acceptance/two-account-isolation.mjs --spawn api` | 12 passed, 0 failed |
| `frontend/e2e/cloud/staging-check.e2e.mjs`, Chromium | 11 of 11 staging steps passed against a local API and a stand-in for Supabase |
| [CI run 51232080650](https://github.com/sorensadrgit-art/openGym/actions/runs/51232080650) | `tests-ok` passed |

On `ed91b4ec`, 2026-12-22. `api`, `mcp` and `supabase` have not changed since:

| Command or source | Result |
|---|---|
| `node --test api/test/server-ops-drill.test.js` | 3 passed: restart and full restore kept both accounts and their sessions |
| Archive, extract, `data-manifest.mjs --compare`, boot the copy | `equal: true`; the copy was healthy and each account read only its own workout |
| `supabase/tests/run-rls-local.sh`, PostgreSQL 16 | All expectations held, on both grant setups |
| `docs/deployment/billing-review-recovery/test/check.sh`, PostgreSQL 16 | Passed. The earlier rehearsal used 17.12 |
| Offline Supabase tests | 72 passed |

What staging runs, read from public pages on 2026-12-23:

- **Web:** build `1.4.5+034397635`. No commit with that name exists in this repository.
- **API and MCP:** Railway last deployed `c46faeecf` on 2026-12-17, the tip of `staging/ironvane-release`.
  `main` is 368 commits ahead of it, and that branch has no commits of its own. MCP answers 0.4.0; this
  version's is 0.5.1.
- **Settings:** no new environment variable is needed to go from that API and MCP to this version.
- **Data:** a made-up `/data` folder written by the `c46faeecf` API opened on this version and again on the
  old one, on 2026-12-23. Every workout, picture and API token still worked both ways. So going forward,
  and back if needed, is not blocked by the stored files.
- **Database:** one update was added after that commit,
  `20261218151000_billing_reservation_confirmation.sql`, so staging probably lacks it. Nobody has been
  able to look yet.
- **Offline:** its worker file lists three scripts that answer 404. That fault is fixed on `main`.

**A hosted pass today would be a pass for an older build.** Deploy first.

## Check 1: separate staging runs this version

Staging already exists, so this needs no new hosted resource. Look at the Railway plan's remaining
credit before deploying.

1. Finish [the setup](#set-up-staging-access-once), then run
   `node cloudflare/ironvane-preview/settings.mjs --sign-in`. Fix what it names before going on.
2. Compare the API and MCP addresses in the `preview` section of
   `cloudflare/ironvane-preview/wrangler.toml` with that Railway project's services.
3. Confirm the API's `/data` volume belongs to that project and was created empty or with synthetic
   data. If nobody can show that, stop and do not sign in.
4. Confirm the staging Supabase project's users are all synthetic. List its applied database updates and
   its functions, and compare them with `supabase/migrations` and `supabase/functions`. Name what is
   missing and ask the owner before applying anything.
5. After the owner approves a staging deploy, follow
   ["Stage a release"](../next/HOSTED-RELEASE-OPERATIONS.md#stage-a-release): API first, then MCP, both at
   the version under test. Then the web app: GitHub > Actions > Cloudflare deploy, target `staging`,
   operation `deploy`, and the full commit. Note the earlier Railway deployment ids and the Worker
   version it prints, to be able to go back.
6. Run the public checks. They need no account:

   ```sh
   node scripts/acceptance/staging-check.mjs public --commit <release-sha>
   ```

7. Read the source commit of both Railway deployments. The MCP version alone does not name a commit.

**Pass:** steps 2 to 4 are each confirmed from the provider's own page, both Railway deployments name the
version under test, and step 6 reports 0 failed.

**Fail:** any production address, project, volume or real user appears in staging.

## Check 2: a hosted backup restores

Run it on staging first. Repeat with a fresh production backup just before promotion. That second run
holds real user data, so the owner runs it and keeps the files private. For production, follow
[the restore tests](../deployment/restore-tests/README.md): the same steps as two commands, with the backup
encrypted.

1. From a checkout of the version under test, record what the API holds. `<shell>` is the provider's
   command that runs a program in the API container and passes input through.

   ```sh
   <shell> node --input-type=module - /data < api/scripts/data-manifest.mjs > before.json
   <shell> tar -C /data -czf - . > backup.tgz
   <shell> node --input-type=module - /data < api/scripts/data-manifest.mjs > after.json
   node api/scripts/data-manifest.mjs --compare before.json after.json
   ```

   If the last command does not say `"equal": true`, someone wrote during the copy. Start again.
2. Restore into a new, empty folder on a private computer, never onto the live volume.

   ```sh
   mkdir restored && tar -C restored -xzf backup.tgz
   node api/scripts/data-manifest.mjs restored > restored.json
   node api/scripts/data-manifest.mjs --compare before.json restored.json
   sha256sum backup.tgz
   ```

3. Open the copy with the version that is live and with this one. Do not start the API on it by hand:
   the copy still holds people's notification addresses and reminders, and the server would send them again.
   This script blocks every outgoing connection:

   ```sh
   node api/scripts/restore-check.mjs --data restored --live <api folder of the live version> --next api
   ```

4. On staging, restore the same copy to a disposable service or local stack and open one synthetic
   account's workout.
5. Restore a Supabase backup to a disposable project and compare the user count. The API backup does
   not contain Supabase accounts. A new Supabase project may cost money, so ask the owner first.
6. Delete the restored copy when finished.

**Pass:** both comparisons say `"equal": true`, `restore-check.mjs` prints `PASS`, a known
synthetic workout opens with the right sets, and the Supabase user count matches. Record the checksum,
the time and the counts only. Manifests contain account ids.

**Fail:** any file is missing or changed, or the workout does not open. No restore, no promotion.

## Check 3: two accounts cannot see each other

Run only after check 1 passes.

1. Run the browser steps with the two test users:

   ```sh
   node scripts/acceptance/staging-check.mjs accounts --commit <release-sha>
   ```

   It signs A in, logs workouts online and offline, opens them in a second browser, signs out, signs B in
   there and looks for anything of A's. It leaves four workouts dated between 1980 and 2009 and one tiny
   picture in A's profile. Wait a minute between runs: the server allows 30 sign-in requests a minute.
2. Run the hosted account tests:

   ```sh
   node --test supabase/tests/live.test.mjs supabase/tests/live-account.test.mjs
   ```

3. By hand, as A, create an API token in Settings > Integrations. Sign in as B and look at the same page.
4. Connect an assistant to A with read access only. Ask it for workouts, then ask it to log one. Revoke
   the access and ask again.

**Pass:** step 1 reports 0 failed. Step 2 reports 0 failed and 0 skipped, or 1 skipped without
`LIVE_USER_DISPOSABLE`. B does not see A's token. The assistant reads only A's workouts, its write is
refused, and after the revoke it reads nothing.

**Fail:** any item crosses over, even briefly. Stop the release and keep the screenshots.

## Check 4: real phones

Only a person holding the phones can do this. Use the staging site after check 1 passes, a synthetic
account, one iPhone and one mid-range Android phone. Record results in
[devices.md](../next/devices.md) with the app version, phone, system version, name and date.

| # | Do this | Pass |
|---|---|---|
| 1 | Open the staging site and add it to the home screen. Open it from the icon | It opens full screen, with no blank page |
| 2 | Sign in and log a workout with three sets | The same sets show on a desktop browser within a minute |
| 3 | Turn on airplane mode, close the app and reopen it. Log another workout | The first workout is there and the second one saves |
| 4 | Turn airplane mode off and wait a minute | The second workout shows on the desktop once, not twice |
| 5 | Start a rest timer and lock the phone until it ends. Unlock | The timer shows the right time |
| 6 | Turn the phone sideways, then set the system text size to large | Nothing important is cut off, and the buttons still work |
| 7 | Open the Movement lab, allow the camera and do 10 squats | It counts 9 to 11 |
| 8 | Repeat 7 but refuse the camera | A clear message, not a blank screen |
| 9 | Open the 3D map, turn it, switch apps for a minute and come back | The map still draws |
| 10 | Turn on VoiceOver or TalkBack and start a workout | Each button is read with a name that makes sense |
| 11 | Share a workout picture at Story size | The picture arrives complete |
| 12 | In Settings, turn on notifications and allow them. Tap "Send test notification" and lock the phone | The notification arrives |
| 13 | Close the app fully, open it signed out and tap "Sign in or create account". Do this five times | "How old are you?" shows every time |

Row 12 needs the app on the home screen on an iPhone. Row 13 is there because an automated iPhone check
missed that question once on 2026-12-22 and the cause was not found.

**Pass:** every row passes on both phones. A failed row becomes an issue, and the owner decides whether
it blocks the release.

These rows do not cover Safari 15.5, the oldest iPhone version the app supports. If nobody has such
a phone, the owner either accepts that as a recorded risk or raises the minimum version.

## Record of hosted and phone runs

Add a row for each run. Leave a check open until its row says pass.

| Check | Version | Date | Who | Result |
|---|---|---|---|---|
| 1. Separate staging | | | | not run |
| 2. Hosted restore, staging | | | | not run |
| 2. Hosted restore, production backup | | | | not run |
| 3. Two accounts, hosted | | | | not run |
| 4. iPhone | | | | not run |
| 4. Android | | | | not run |

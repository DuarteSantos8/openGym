# Release checks: staging, restore, two accounts, phones

One short check for each gate that [OWNER_DECISIONS.md](OWNER_DECISIONS.md) and
[FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md) leave open. **All four are still open.** The local
half of each passed on 2026-12-22. That does not clear the hosted or physical half.

**Version under test:** `ed91b4ecd356b27143e85aabb0995711ecf90d76` (`main` on 2026-12-22).
If the release moves to another commit, compare it first:

```sh
git diff --stat ed91b4ecd356b27143e85aabb0995711ecf90d76 <release-sha> -- api frontend mcp supabase cloudflare web catalogue
```

No output: these results still apply. Only test files listed: rerun the tests, and the rest applies.
Anything else: repeat every check that the change can affect, and record the new SHA.

## Where each check stands

| Check | Passed on `ed91b4ec` | Still needed | Who |
|---|---|---|---|
| 1. Separate staging | The staging site answers and names itself as its own web origin | Read access, proof that its data is separate, and this version deployed there | Owner gives access and approves the deploy |
| 2. Hosted backup restore | Local backup, restore and restart, and the billing recovery rehearsal | A real hosted backup restored to a disposable place | Owner, or an agent with staging access |
| 3. Two-account privacy | 12 of 12 local API checks, and the database rules on local PostgreSQL | The same separation on hosted staging, with real sign-in | Owner, or an agent with staging access |
| 4. Real phones | Emulated phones in CI, on Chromium and WebKit | One iPhone and one Android phone in someone's hands | Owner only |

## Evidence from 2026-12-22

Linux, Node 26.15.1, clean checkout of the version above, synthetic data only.

| Command or source | Result |
|---|---|
| `api`: `npm test` | 1,333 passed, 0 failed, 0 skipped |
| `mcp`: `npm test`, `npm run check:node-loadable` | 277 passed; loadable |
| `node scripts/acceptance/two-account-isolation.mjs --spawn api` | 12 passed, 0 failed |
| `node --test api/test/server-ops-drill.test.js` | 3 passed: restart and full restore kept both accounts and their sessions |
| Archive, extract, `data-manifest.mjs --compare`, boot the copy | `equal: true`; the copy was healthy and each account read only its own workout |
| `supabase/tests/run-rls-local.sh`, PostgreSQL 16 | All expectations held, on both grant setups |
| `docs/deployment/billing-review-recovery/test/check.sh`, PostgreSQL 16 | Passed. The earlier rehearsal used 17.12 |
| Offline Supabase tests; Worker tests | 72 passed; 27 passed |
| [CI run 51061374066](https://github.com/sorensadrgit-art/openGym/actions/runs/51061374066) on this commit | Frontend 12,187 passed; browser tests 782 passed, 6 skipped |

The path filter skipped the API and MCP suites in that CI run, so the two local runs are the evidence
for those suites on this exact commit.

Public pages, read at about 15:13 UTC with signed-out `GET` requests:

| | Staging | Production |
|---|---|---|
| Web build | `1.4.5+034397635`, not this version | `1.4.5`, no commit recorded |
| MCP version | 0.4.0 | 0.3.0 |
| Supabase address in the web build | `bdcxmnjcohvufgzweuzt.supabase.co` | `preview-placeholder.supabase.co`, which is not a real project |
| `/api/health` | ok, writable | ok, writable |
| HSTS header | yes, one day | no |

This version's MCP package is 0.5.1, so **neither site runs the version under test**. A hosted pass
today would be a pass for an older build.

The connected Railway account lists one project, which is not the staging project. The connected
Supabase account lists none.

## Check 1: separate staging runs this version

Staging already exists, so this needs no new hosted resource. Look at the Railway plan's remaining
credit before deploying.

1. Owner: give read access to Railway project `54b731ec-d1fc-45e4-bf53-27d17b5d8def` and Supabase
   project `bdcxmnjcohvufgzweuzt`.
2. Compare the API and MCP addresses in the `preview` section of
   `cloudflare/ironvane-preview/wrangler.toml` with that Railway project's services.
3. Confirm the API's `/data` volume belongs to that project and was created empty or with synthetic
   data. If nobody can show that, stop and do not sign in.
4. Confirm the staging Supabase project's users are all synthetic.
5. After the owner approves a staging deploy, follow
   ["Stage a release"](../next/HOSTED-RELEASE-OPERATIONS.md#stage-a-release) with `APP_BUILD` set to
   the full SHA. API first, then MCP, then web.
6. Read the version in the app and the source commit of both Railway deployments.

**Pass:** steps 2 to 4 are each confirmed from the provider's own page, all three parts report the SHA
under test, `/api/health` and `/mcp/health` answer `ok: true`, and `/mcp/health` says 0.5.1.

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

Run only after check 1 passes. Use two synthetic accounts, A and B, in two separate browser profiles.

1. Sign in as A. Log a workout named `PRIVATE-A`, add a photo to a custom exercise, and create an API
   token.
2. Sign in as B in the other browser. Look through History, Progress, the exercise library and
   Settings. Log `PRIVATE-B`.
3. In B's browser, open the address of A's photo.
4. Reload both. Then sign B out and sign A in **in B's browser**.
5. Run the hosted account test. Put the passwords in the shell only, never in the repository.

   ```sh
   LIVE_SUPABASE_URL=https://bdcxmnjcohvufgzweuzt.supabase.co LIVE_SUPABASE_KEY=<publishable key> \
   LIVE_USER_A=<email>:<password> LIVE_USER_B=<email>:<password> \
   node --test supabase/tests/live.test.mjs
   ```

6. Connect an assistant to A with read access only. Ask it for workouts, then ask it to log one.

**Pass:** B never sees `PRIVATE-A`, A's photo or A's token. A's photo address answers 404 for B. After
step 4 the browser shows only A's data. The hosted test reports 0 failed and its account tests are not
skipped. The assistant reads only A's workouts and its write is refused.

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

**Pass:** every row passes on both phones. A failed row becomes an issue, and the owner decides whether
it blocks the release.

Rows 1 to 11 do not cover Safari 15.5, the oldest iPhone version the app supports. If nobody has such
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

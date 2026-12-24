# openGym Next: next development steps (as of 2026-12-16)

## 0. Release takeover, 2026-12-12

### 2026-12-24 · The age question on a second device

Open, for the owner: signing in to the Cloud edition on a new device shows "How old are you?" to an account that
has answered it before. The app is let in before the account's profile has arrived (`boot` in `store/useStore.js`,
`ageAsk` in `App.jsx`), so the question stays up until it has, then closes by itself. An answer given in
between is dropped for the account's own, except "Under 13": that leaves the stop screen up in the tab, even
for an adult's account.

This is what stopped the "ten guest workouts" browser test: the question closed between the check and the click.
The three cloud specs now share `e2e/cloud/in-app.mjs`, which allows for that and notes it in the run's
annotations. When the app is fixed, take that allowance out again.

### 2026-12-24 · Year in review, as one plate

The year's stories (`components/Wrapped.jsx`, open from Home in December and January and from Progress) now
follow the look. Glass rolls its hexagon one face for each card, with no blur; Blocks gives each card a flat
colour; Bold and Refined keep the soft light. `lib/year-plate.js` draws the year as a plate: a tick for each
week, lit when it was trained, and a notch for a week with a record. The intro, the longest run, the records
and the summary use it, and the share pictures draw the same marks. The total hangs on a bar as one plate
for each month, and the favourite day shows its week. The month story shares the styles. No route, stored
field, API or interface text changed.

Fixed on the way: the body weight card had lost its margins, since its class was also the name of the
part that holds the words. On Safari before 16.2 the chart bars other than the highest painted nothing, since a
plain colour written before a `color-mix()` with a `var()` in it is never used; there is an `@supports` rule now.

Left: a real phone (Safari 15.5, a low-end Android) and a screen reader. The share pictures still carry the
openGym logo and address, as every share card does; changing that is a brand decision for the owner.

### 2026-12-23 · Test-only Node-RED dependency mitigation

The Node-RED E2E lockfile upgrades node-red-admin to 4.1.9 and axios to 1.21.1 without changing runtime packages. Local audit high-severity package findings fell from 19 to 17; moderate findings remain, including axios, and major transitive upgrades need separate compatibility review. All 22 signature/flow tests and 17 isolated E2E cases passed.

### Production Cloud build output

The production guard accepts only the reserved, unlinked `frontend/dist` with standard Vite
output settings. It refuses custom or shared destinations before cleanup. Build from a fresh
checkout and stop on any build failure before packaging or deploying; see [hosted release
operations](HOSTED-RELEASE-OPERATIONS.md). Hosted verification and release approval remain open.

### Workout set-save feedback

A locally saved, completed set shows a brief PulsoIcon check. Reduced motion keeps the check static.
The pinned PulsoIcon dependency’s full license and accompanying notices are emitted unchanged by the
frontend build, with byte-for-byte assertions in the default and Cloud build integration tests.
### 2026-12-23 · Iron you can move

One rule: if it is iron, you can move it, and a button always does the same. `kinetic/lift-set.js` is the
first piece: pushing the bar up calls the function behind Complete set, in the card view and Focus view.
It reuses the First Rep lift (`first-rep/lift.js`). The gesture commits only on release at lockout; lowering or cancelling avoids a log. With reduced motion the bar is only a drawing and does not capture scrolling. Both card and Focus views leave per-side logging to their explicit controls. The rest visualization subscribes only to its own timer and memoizes equipment art. The integrated candidate is in draft review; full CI, measured logging latency and physical device acceptance are pending.

Lift start clears stale button focus after pointer capture while preserving focused weight/reps inputs, the decorative handle, and explicit accessible completion controls. A regression covers focus retention for rejected gestures and release-only completion.

Next, each tried on a phone before the one after it starts:
1. Start: lift today's bar off the rack, in 3D, with a tap to skip.
2. Finish: rack the bar, then the total stacks up as plates.
3. Records: the bar bends and the number is stamped, once per exercise. No moment for a first-ever log.

Also agreed: Motion as Full, Reduced and Off, and iron sounds that are off by default.

Open: logging a set takes about 220 ms with the CPU slowed 4 times, over the 200 ms target. It did before
the gesture too. Per-side sets in both views have no push, since each side is logged on its own.

### 2026-12-23 · Kinetic iron redesign

`kinetic/iron.css` is the new visual layer. It loads after `kinetic.css` in one chunk (`kinetic/skin.js`)
and restyles it for both looks and both themes. `NEW_ACCENT` is `ironvane`; `DEFAULT_ACCENT` is
unchanged, so existing profiles keep their colour. `kinetic/HeatBar.jsx` draws the plates of the set in
hand and follows the rest timer in the store. `kinetic/TrainingHeader.jsx` names the day and shows its
muscles. No route, stored field or API changed, and no interface text was added.

Left to do:
- Check on real phones: Safari 15.5, a low-end Android, and a screen reader.
- The bar shows in the roomy card view and Focus view, not in the compact list, and it is hidden on
  screens up to 740px tall so the log button stays in view.
- `kinetic.css` still holds the older colours that `iron.css` overrides. Fold them together once the look
  is accepted.

### 2026-12-23 · What is left before launch

[OWNER_DECISIONS.md](../release/OWNER_DECISIONS.md) is now the current list of open gates, and the
[release order](../deployment/restore-tests/README.md#order-for-the-release) is the only one to follow. Older
orders point to it. Recovery steps no longer say to start the API by hand on a copy of real data.

### 2026-12-23 · Restore tests

[The restore tests](../deployment/restore-tests/README.md) cover the Supabase accounts and the API's `/data`
disk: scripts, pass criteria, the owner's steps, the release order and the way back. The tools passed on
made-up data. Neither test has run on a current production backup, so both stay release blockers.

### 2026-12-22 · Legal pages of the hosted service

The privacy policy, terms and health data policy are in the Cloud edition but stay hidden until a build
sets `VITE_LEGAL_EFFECTIVE`, and cannot take effect while a point is open for the lawyer.
[HOSTED-LEGAL-PAGES.md](../legal/HOSTED-LEGAL-PAGES.md) lists what is left. Sign-up now asks people to
say they live in the United States, and Settings no longer asks for donations to openGym.

### 2026-12-22 · Cloudflare deploys through GitHub Actions

[CLOUDFLARE-RELEASES.md](../deployment/CLOUDFLARE-RELEASES.md) has the setup, the rollback and the
checks after a deploy. The token stays in GitHub. The two environments (`cloudflare-staging`,
`cloudflare-production`), their Cloudflare secrets and the variables were created on 2026-12-23 and
read back the same day, names only, no values. No production deploy has been made with it.

### 2026-12-22 · Release checks

[RELEASE-CHECKS.md](../release/RELEASE-CHECKS.md) has the steps and pass conditions for staging, backup
restore, two-account privacy and real phones. The local halves passed on `ed91b4ec`. The hosted and
phone halves have not run: staging serves an older build, and the connected accounts cannot read it.

### 2026-12-22 · Offline opening

The service worker's file list named a chunk that Vite removes late in the build, so its install failed
and a closed app could not open without a network. The list is now taken after that step, and
`check-bundle-syntax.test.mjs` fails if a listed file is missing from a real build. The browser suite
runs over http, where the app does not register the worker, so `e2e/offline-reopen.e2e.mjs` serves the
built app over a throwaway local https server (a one-day self-signed key), installs the worker as a
guest, and reopens a page with the network fully off: the shell must boot from the worker's precache.
It fails against the pre-fix build and passes on all three browser projects. A physical phone has not
been tried.

### 2026-12-21 · Account deletion and the delivery queue

Two review findings on PR #326 are pinned by regression tests. A queue file that cannot be
read makes the delete refuse and name the failure instead of reporting a clean one, so a
profile's queued training payloads are never left on disk behind a delete that said it was
complete. And a delivery hold is rechecked when each job starts, not only when the pass
chooses its work: a pass already under way when the deletion is refused no longer sends the
refused profile's payload after the account is gone, while other profiles keep delivering.
### 2026-12-21 - IronVane Forge preview: six review findings on PR #324

The six open findings on the Forge branch are fixed here, and all six are about a flight that
mistakes a slow or interrupted media for a broken one.

A playback that takes its time to begin is no longer told the media stalled. The stall clock ran
from the moment `play()` was asked for, but the media clock is not expected to move before the
browser starts the media, so a slow start after a seek stopped the tour. The start has a budget
of its own now, and the stall clock runs only once the playback has begun: the browser saying so
is one way to know, and the media clock moving is the other.

A play rejection that belongs to an older claim no longer takes the flight down. The guard
counted playback attempts, but a claim whose seek is still in flight has not started one yet, so
an earlier rejection passed the guard and removed the video and the cinematic layout under the
reader. The captured claim is checked as well now, and a claim the reader has moved on from
cannot end the flight they are watching.

The manual seek timeout no longer counts the time the reader spent away. The hidden-tab and
frame-gap branches restarted the other watchdog clocks but not this one, so a scrub seek that was
still in flight when the reader came back was marked broken on the first visible frame, and the
camera froze for good even when that seek later landed. The seek clock starts again with the
others.

A scroll the browser clamps is no longer taken for the reader's. The flight compares the scroll
it is at with the scroll it asked for, and those differ whenever the page clamps the scroll or
the viewport moves under the flight, so the tour paused itself near the end of the page without
the reader having scrolled at all. The flight now tracks the scroll it was actually given.

The explorer's reverse watchdog stays alive until the tween finishes and its final seek has
landed. An intermediate seek could land within tolerance of the target while the tween was still
running, which stopped the watchdog, but the tween's own last write starts another seek, and a
final seek that never lands left the frozen video over the station's still frame for ever.

Six unit regressions cover them, and each one fails against the head without the fix.

### 2026-12-20 - IronVane Forge preview

The [48 fps flythrough](forge-preview/README.md) carries the prior cinema work onto main with responsive framing and reversible navigation. Verify physical phone playback before release.

Two input findings on that retimed flight are fixed here, and both are about the reader's hands rather than about the retiming. The play button's own press is excused only while it stays a press: the exemption used to cover the whole gesture that began on the button, so a finger that went down on the button and dragged was ignored and the flight kept driving the scroll under it. A press that moves past eight pixels is a drag now, and it pauses the playback and lets the reader's scroll through; a scroll the flight did not ask for pauses it too, since the flight's own scroll is the one it drove. And a turn of the phone is a reset with the geometry changed under the flight: the document's height and the viewport have changed, so the scroll no longer maps onto the same timeline point. A flight that is built again comes back to the scene the reader was on (the stop nearest to the position before the reset), a turn of the phone among them: the flight's class comes off while it is taken apart, the page gets shorter and the browser clamps the scroll, so the scroll the reader was on does not mean the same place in the new page. The resets that take the flight away for good (reduced motion, the data saver, a media error) keep the scroll they have, the hash correction is still applied once per page load, and a reader who never asked for a scene is not moved to one. Three unit tests and two browser checks cover them, and each one fails against the retimed head without the fix.

Six more findings came in on that head, and they are all in the retiming code, which is why they only appeared now. A flight that is built again used to come back to the scroll the shorter page left behind, and the reader was dropped out of the later scenes; it comes back to the scene they were on instead, through the same mechanism the turn of the phone already used. A scrub that was still seeking when the reader pressed play used to be overridden by the running flight, and the camera snapped back to an older frame: the media is settled on the timeline before the playback takes over. A play attempt that was rejected after a newer one had started used to take the whole flight down, and the reader lost the tour: every attempt carries a token now, and only the current one can end the flight. A media whose clock stops moving used to leave the flight and the explorer waiting for it for ever: the flight stops and says so, the explorer falls back to its still frame, and a seek that never lands is that same stall. The explorer's watcher also had no way to stop: the error state is part of the effect's life now, so a video that fails takes its watcher and its tween with it. And the strength scene could not be bookmarked: the link to it puts `#strength` in the address, without the browser's own jump to the fragment, and the hash correction still applies once per page load, so a hash the reader sets themselves is not undone by a later reset.

The eight flight journeys that only ran on Chromium now run in the iPhone WebKit project as well: the codec is there, and the tour had never been tested on it. A browser without the codec cannot have the flight, so it gets the ordinary page with its stills and its links, and that is what those journeys assert there. A browser that leaves the media request pending gets the flight's own answer to it, the stall and the word that goes with it: the headless WebKit on a loaded machine does that now and then. Mobile WebKit has no wheel, so the reader's scroll is a finger on the page there, and the flight listens for the touch. The Forge spec is 54 checks and no skips, up from 37 and 8.

Play tour now blocks the pointer click produced by a drag without blocking a separate keyboard or click-only activation. The unit and browser regressions replay a touch drag that releases without clicking, then focus the button and activate it with a click alone. Verify drag, first tap and TalkBack/VoiceOver activation on physical Android Chrome and iPhone Safari before release; desktop browser profiles do not close that check. Footage and camera timing are unchanged.

Three findings on the merge of `main` into this branch are fixed here, and all three are about a media that is asked to do two things at once. A guided playback used to start from any `seeked` event, including one queued by an earlier seek: the playback began while a newer seek was still in flight, and the camera snapped when it landed. The press now starts the playback only when the media is settled where the reader left the flight and nothing else is in flight. A tab in the background used to stop the flight with a message about a stalled video, or leave it frozen: a hidden frame returned without asking for the next one, and the stall clock ran on wall time, so the time the reader spent away counted against the media. The frames are far apart when the tab is in the background, and that gap is the evidence: a hidden frame asks for the next one, and the stall clock starts again. The recovery no longer depends on the `visibilitychange` event, which can be missed. And the explorer's last write on the forward path used to stop its watchdog before the seek it started had finished: a final seek that never lands left the frozen video over the station's still frame for ever. It hands over to a seek watchdog of its own now, and the still frame is the answer when that seek does not land, the same one a media error gets. Four unit regressions cover them, and each one fails against the merge without the fix.

The import path of the e2e suite was the one sheet in the app that navigated away without waiting for its history entry, and it is the same race the units menu in that file already waits for: the sheet's close walks the history back, and that walk lands in a later task, so the navigation it undoes leaves the reader on Settings instead of the page they asked for. WebKit schedules the walk later than Chromium does, so the test failed there. The path is byte-identical to `main`, so the flake was inherited by the merge rather than caused by it.

Optional [gym tour and explorer](forge-preview/README.md) on the Forge branch. Review device behavior and integration before release. Existing workout entry and release queue remain in place.

### 2026-12-20 - The IronVane Forge is a module

The Forge is registered in `frontend/src/lib/modules.js` as `forge`, off by default (`optIn`), so
the route, the Home entry and the navigation entry follow the switch and Settings → Modules turns
it on. The owner may delete `optIn: true` to have it on for everyone. The public tour page
(`public/forge/index.html`) is a static file in the build and stays reachable by its address: a
runtime flag cannot gate it. The Forge's five new strings are in all 25 packs, pt-BR with explicit
overrides, so the pt-PT inheritance fingerprint is unchanged.

The three review findings on the pushed head are fixed here, and the first one changed shape when the
AI Coach was removed from the app (PR #287, merged into `main`): the Forge has no Coach station
at all, because `/coach` is not a route any more and a station whose action leads to a route that
does not exist is a dead end. `lib/forge.js` takes the gym check-in flag and nothing else, so no
profile finds a Coach station and no argument can bring it back. The public tour watches the data
saver and not the connection, so a network-quality change no longer restarts the video. The
tour's "Enter Forge" link lands on the app's `/forge/enable` route, which writes the module switch
through the module rule and opens the explorer: the page is still a static file and cannot reach
the store, so the intent travels through the hash. The module stays off by default, and `/forge`
on its own still falls through to Home.

### 2026-12-20 · Release records: current assistant access

`docs/release/DATA_INVENTORY.md` and `LEGAL_COMPLIANCE.md` no longer cite the removed built-in AI
Coach (`api/coach/core/payload.js` is gone). They now describe scoped API tokens and the MCP
connector: the categories a person ticks, the settings and measurement tools, the token activity
log (writes, refused writes, create and revoke; not reads, which are noted instead in the member's
separate sharing log, `DATA_DIR/share/<uid>.json`) and the leftover Coach files that
account deletion still removes. `BASELINE_REPORT.md` keeps the baseline command as it was run and
notes that the script is now `scripts/build-domain-assets.mjs`. Counsel and owner approval are still
required; nothing here is legal advice.

### 2026-12-19 · IronVane gap closure

See the [release report](../release/FINAL_RELEASE_REPORT.md) and [verification matrix](../release/TEST_MATRIX.md). Local fixes cover legacy workout volume on unit changes, fractional progression, estimated max fallback, desktop Progress, crawler behavior, audited development locks and concurrent test previews. Use the locked toolchain. No schema, provider or billing changes. Hosted isolation, restore, physical devices, rights, legal and publication gates remain open. The overlapping Overview and Coach/MCP branches were merged on 2026-12-20; the release report carries the refreshed status. A summary row (no entries, a saved volume, `volumeOnly`) keeps its number through unit switches, backups, server conflict snapshots and cards; older clients still show it as 0, so ship the frontend before importing legacy backups.

### 2026-12-19 · Cloud sign-in focus

Fixed the first-input race in Account. The step heading receives focus before paint so it can’t interrupt someone already typing. The regression test selects the email field immediately and checks that switching to sign-up still focuses its heading. Keep the existing browser timeouts and focus checks.

The guest transfer test now checks the uploaded file against its saved hash before reloading. The server can receive workout metadata while the photo is still queued.

### 2026-12-18 · Rep Buddy live camera

Implemented on `next/rep-buddy-live`. Tools → Rep Buddy → Live camera uses the bundled pose engine. See [Rep Buddy](REP-BUDDY.md) for setup, optional workout logging and physical-device checks still needed.
### KineLab replay browser validation

The synthetic camera test uses 480p, the Lite model and adaptive precision. Independent movement-only and video replay cases each keep the original 90-second limit. In the #314 browser trace, the saved clip had 20 frames and playback advanced after the original 90-second test expired.

### 2026-12-18 · Concurrent Stripe webhooks

The pending reservation confirmation migration now removes table-wide UPDATE before granting changes to the expiry column. The SQL tests check that the service cannot change either reservation identifier. Check migration history on each target first. If the original version already ran, reconcile its grants separately because reapplying an edited file cannot update an applied migration.

The same migration supplies the service permissions needed by the profile, billing and webhook handlers on new projects without automatic table grants. The local RLS runner exercises both sets of defaults. On installations where this version is already recorded, check effective permissions before any targeted repair. Keep browser grants unchanged.

Follow-up to #313 on `fix/webhook-lease-confirmation` — webhook inserts reserve the account only through the acquisition deadline. Only a confirmed reservation gets the full lease. Apply migration 20261218151000 before deploying the webhook. It checks expiry after locking the row and grants the service role permission to update only the expiry column. Verify staging can update `billing_operations.expires_at` and repeat the hosted payment checks. No change to client permissions or payment settings.

Follow-up to #312 on `fix/stripe-webhook-deadline` — retries recheck lease expiry and share a single acquisition deadline. If an insert times out, cleanup targets only this request's lock. This follow-up has been tested locally. The staging result below covers the original fix.

Webhooks now wait briefly for the account billing lock and read the current subscription after acquiring it. A persistent conflict still returns HTTP 503 for automatic retry. On isolated staging, both delayed-payment outcomes passed with 11 first-attempt deliveries and no manual resends. The two test sessions enabled ACH individually. Keep the default payment settings unchanged. Only the staging `stripe-webhook` function was updated.

### 2026-12-18 · Overview and Add-ons

The combined frontend brings the five Overview groups and Home changes forward onto the load, video and muscle tools. Progress → Video · Rep Buddy opens the same review screen as Explore → More ways to train → Rep Buddy. The shortcut also appears in Search.
### 2026-12-18 · IronVane muscle dashboard visual update

Implemented on `next/premium-muscle-dashboard`. Open `#/stats?focus=weekly-muscle`. Chart rows select and clear muscles, recovery details precede the ETA list, and the Progress viewer uses camera-relative studio lighting. Exercise selection and extension views keep their existing lighting. No changes to saved data or recovery calculations. Verify touch rotation and contrast on physical phones before release.

### 2026-12-17 · Rep Buddy video review

Implemented on `next/ironvane-repbuddy`, stacked on the exercise load preview. Open Tools → Rep Buddy or More ways to train → Rep Buddy. See [Rep Buddy](REP-BUDDY.md) for the local clip workflow, supported signals, optional analysis cache and validation limits. No data migration or camera permission.

### 2026-12-17 · Exercise load preview and rep goals

Implemented on `next/ironvane-load-and-rep-tools`. Exercise detail → Est. 1RM now previews the selected percentage alongside the loadable total and per-side or single-stack plates. Exercise history → Set a goal → Rep records drafts an editable target one step beyond the selected record. Existing goals retain their own settings. Both use local data and the current exercise unit. No migration or external assets. Inspired by [GymMane](https://github.com/InlitX/GymMane).

### 2026-12-17 · IronVane Progress muscle dashboard

Implemented on `next/muscle-insights`. Progress → More → Muscles shares one optional 3D scene across Sets, Fatigue and Strength. The 2D map and muscle selector work without WebGL. The comparison and recovery calculations are unchanged. Open `#/stats?focus=weekly-muscle` to review. Check physical phones before release.

### 2026-12-16 (UTC) · Home, Progress and the feature overview

Home keeps gym check-in first and the body map directly after the four shortcuts when those modules are enabled. The seasonal invitation and weight card have left Home. Seasonal themes still offers the Advent calendar in season. Progress now owns weight logging, goals, trends and history, including the first weigh-in. Older profiles retain their saved preferences and records.

The grid beside Search opens Overview. Its five groups use the same available destinations as Search. The tour, Help, search results and desktop shortcuts lead to the new weight location. Settings, Tools, Progress and Add-ons use illustrated option groups. Keep the six extra images in the station asset check. Browser verification used local fixtures, with separate December, first-entry and repeat-navigation checks. Physical screen readers and hosted acceptance remain open.

### 2026-12-16 (UTC) · Universal interactive experience

The [frontend review](UNIVERSAL-EXPERIENCE.md) covers Home shortcuts, the five existing navigation destinations, direct exercise and plan search, larger set controls, accessible feedback, local rendering and rollback. The ten synthetic touch paths took 20 taps before and 14 after. Continue with older-adult usability sessions, physical screen readers and hardware checks before drawing field conclusions. The draft changes neither hosting nor account data.

### 2026-12-16 (UTC) · Assistant sign-in shortcuts

Implemented on `next/ironvane-assistants`, based on the exercise visual engine. The Assistants screen opens ChatGPT, Claude and Grok sign-in pages separately. Only the existing connector consent flow grants access to IronVane training data. Grok is an external link only. The network model and server setup rows are gone from this screen. Account sign-in, OpenRouter and the API key option remain separate.

The local production build, bundle checks, translated copy and narrow-screen keyboard and contrast tests passed. External logins and hosted connector authorization were not exercised.

### 2026-12-16 (UTC) · Exercise visual engine

Local pilot complete on `next/ironvane-visual-engine` above the Kinetic interaction branch. See [exercise media review and verification](EXERCISE-VISUAL-ENGINE.md) for the three HD defaults, movement studio, preflight and local checks. Keep video 1204 out of the one-arm exercise until the match is confirmed. Resolve the eight outstanding Commons reviews, verify rights and technique per source, and test seeking on physical devices before broadening coverage. Keep protected media out of captures, models and paid builds.

### 2026-12-16 (UTC) · Kinetic interaction refinement

The [journey audit and verification report](KINETIC-UX.md) covers session priority, workout preparation, saved features, equipment and muscle discovery, plate loading, rest adjustment, goal feedback and Cloud membership. Changes are frontend-only. The billing contract follows #298 with default-edition gating and legacy responses retained. Payment verification stays with the backend owner in an approved synthetic test environment. Physical screen reader, camera and hosted checks remain open. The staging data restriction below still applies.

### 2026-12-16 (UTC) · IronVane 2.0

The [Kinetic frontend implementation](KINETIC.md) is complete for local review.
The five destinations retain the established routes and account permissions.
Physical accessibility, camera and hosted checks remain separate acceptance work.
The release boundary for unverified staging data still applies.

### 2026-12-16 (UTC) · The First Rep

Implemented [the optional lift entrance](FIRST-REP.md) for signed-out visitors.
The existing sign-in form stays mounted. No provider, database or deployment changes.
Real-device GPU and hosted identity-provider checks remain outside the local browser run.

### 2026-12-16 (UTC) · KineLab Motion in Movement lab
### 2026-12-16 (UTC) · KineLab Motion on Today and in Movement lab

The Today training card now opens KineLab Motion directly, including during a workout.
The studio returns to Today from this shortcut and to More ways to train from Movement lab.

[The studio](KINELAB-MOTION.md) adds optional motion recording, local video and
synchronized replay beside the quick counter. [Acceptance notes](../acceptance/KINELAB-DEVICE-CHECKS.md)
separate local Samsung checks, simulated camera cases and outstanding hosted and iPhone work.
No migration, staging deployment or production action is included.

### 2026-12-16 (UTC) · Gear totals and billing recovery after PR #291

Read the [release-readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md) first. It holds the
status lines, the evidence, the promotion order, the rollback steps and the owner actions.
[RELEASE_BLOCKERS.md](../acceptance/RELEASE_BLOCKERS.md) lists what blocks promotion, and
[IRONVANE-COMPLETION.md](IRONVANE-COMPLETION.md) says what each slice holds.

- [PR #290](https://github.com/sorensadrgit-art/openGym/pull/290) merged to `main` at 00:03:25Z as a
  merge commit, `9c8c98c9a` (head `a283c4361`, 17 commits). It was not squashed. The owner's account
  merged it and auto-merge was off. Its last three commits were `87b56043c` (the workout tests unmount
  both replaced screens), `591bdafe4` (the Hevy preview tells new routines from replacements) and
  `a283c4361` (the billing recovery kit checks which transaction wrote each grant).
- [PR #291](https://github.com/sorensadrgit-art/openGym/pull/291) (`fix/gear-once-recovery-drift`)
  merged to `main` at 00:47:03Z as a merge commit, `bae13fe3b` (head `000dc99aa`, three commits). The
  owner's account merged it and auto-merge was off. `main` at `bae13fe3b` has the same tree as
  `000dc99aa`. `b6a3eac30` fixes the gear double count: a watch activity and a workout on the same
  gear count once when at least half of the shorter one lies inside the other. `2e947725f` makes the
  recovery kit restore skip accounts whose subscription changed, lists grants deleted before the
  second export and adds a read-only drift check, file 1b. `000dc99aa` rebuilds the capability
  manifest. It changes nothing under `supabase/`.
- Review `fix/gear-distance-recovery-guard` based on `bae13fe3b`. Commit `7689a128c` keeps
  time-only records from merging separate distances and ignores missing times when adding
  minutes. Commit `a58e6dd8b` makes both pre-migration scripts refuse a late run. On drift,
  preserve the original exports. Never refresh a backup after a migration has started.
- The [billing recovery kit](../deployment/billing-review-recovery/README.md) passed on local
  PostgreSQL 17.12. Three grants were restored, seven protected, and a repeated restore changed
  nothing. Use the four current CSV files, including the verified migration timestamp.
- GitHub Actions works again. Both workflows passed after PR #291 merged. The current PR
  needs its own successful `tests-ok` on the exact head.
- Nothing is deployed. A read-only check after the PR #291 merge found Supabase production unchanged
  (the four original migrations; the Supabase check on the merge was skipped), the Cloudflare Worker
  `ironvane-preview` still on its deployment of 2026-12-11, and Render `ironvane-api` and
  `ironvane-mcp` still on their deploys of 2026-12-06. The check after the PR #290 merge also found
  `delete-account` v4 and `export-account` v3.
- **Look at what a PR does to `supabase/` before merging it.** The Supabase GitHub integration is
  connected to production and skips a PR that has no change there. The next merge that changes
  `supabase/` can start a production sync that applies both pending billing migrations. The recovery
  kit stays outside `supabase/` for this reason.
- **Check auto-merge before any push.** [PR #286](https://github.com/sorensadrgit-art/openGym/pull/286)
  merged by itself on 2026-12-15 at 21:45:55Z (merge `821425d6e`): auto-merge had been enabled earlier,
  and a push of `87621398f` turned `tests-ok` green. It was not a separately approved merge.
  [PR #289](https://github.com/sorensadrgit-art/openGym/pull/289) merged at 21:47:10Z (`5370994b2`). See
  the [merge and push rules](HOSTED-RELEASE-OPERATIONS.md#merge-and-push-rules).
- **Deploy the API first, or together with the web app.** With an older API a deleted favourite or
  recipe comes back.
- An independent review of `e6b729a79..84e53027d` found no blocker and two should-fix items, both
  fixed and on `main`: the gear double count (PR #291, `b6a3eac30`) and a gap in the recovery kit
  (`a283c4361` in PR #290, `2e947725f` in PR #291). One minor item is open: sharing a large picture
  on an old iPhone may encode it twice. It needs a measurement on a Safari 15.5 device; the check is
  in [devices.md](devices.md#large-picture-share-on-safari-155).
- The weekly audit passed on `2e4153192` (run `49668888329`, all five jobs). Why the `six weeks ahead`
  job stopped on `87621398f` is still not known.
- Hosted acceptance is BLOCKED: the connected Railway and Supabase accounts have no access to the
  staging projects. Human acceptance is BLOCKED: it needs the owner, real files and devices.
- PR #285 (age policy) and PR #287 (Remove the AI Coach) conflict with `main`. #287 contradicts the
  instruction to keep the Coach. Both are owner decisions.

**Genuinely open (agent-executable, updated 2026-12-16; replaces the 2026-12-05 list in section 0b):**
1. Check the release branch with the commands in the
   [continuation checkpoint](IRONVANE-COMPLETION.md#resume-verification). Confirm the CI revision
   and leave merging to the owner.
2. When the owner gives access to the staging projects, run the staging steps in
   [HOSTED-RELEASE-OPERATIONS.md](HOSTED-RELEASE-OPERATIONS.md#stage-a-release) and the
   [hosted acceptance plan](HOSTED-ACCEPTANCE-PLAN.md).
3. When the owner provides real files, run the importers on them: a Flex `graphs.csv`, a Garmin
   strength `.fit`, a Health Connect export and a Gadgetbridge database.

**Owner-gated:** the owner actions in the readiness record, in priority order. They are staging
access for Railway and Supabase, the auto-merge check, the decision on the email address and Cloudflare
account id in [INFRASTRUCTURE-INVENTORY.md](INFRASTRUCTURE-INVENTORY.md), the decisions on PR #287 and
PR #285, review of the follow-up PR, the phone and desktop check of water units, real files, real phones
(with a large picture shared on a Safari 15.5 device), the 56 draft exercise guides, and written
approval of one final commit. Any production deployment stays separately approval-gated. Only the
owner merges or promotes.

### 2026-12-15, earlier: release-readiness closure (superseded)

The owner requested resolution of the remaining issues and preparation for publication, continuing
[PR #286](https://github.com/sorensadrgit-art/openGym/pull/286). The
[release-readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md) keeps the review fixes,
validation numbers and hosted inventory of that time under its History and Hosted state headings.

- Fixed the legacy nutrition Undo races, including pending saves from another tab and changes
  of account ownership; conditional restores use an opt-in guarded store update.
- Kept malformed timestamps in unsupported nutrition records opaque during sorting.
- Restored shared action styling for cold recap/year-card image sheets; import and workout-share
  code remains deferred, with real-browser regression coverage.
- Made incomplete dependency audits fail, and enforced the existing bundle and source-string
  budgets in required CI and the full local web gate.
- Corrected deployment/device instructions, including full-SHA `APP_BUILD` labeling and the
  two pending production migrations before revised functions/frontend.

Source verification at `eac7fc00e` passed 11,727 frontend tests, 1,659 API tests (three additional
permission cases passed unprivileged), 210 MCP tests, 60 selected browser cases across three
engines and all six database migrations with 59 additional SQL assertions. The
[record](../acceptance/RELEASE-READINESS-2026-12-15.md) keeps exact source identities.

Earlier that day both GitHub workflow dispatches failed with HTTP 422 (`Actions has been disabled
for this repository`). That is resolved: Actions works again, and `tests-ok` stayed required.

Staging routing is healthy but serves an older build. The connected Railway and Supabase accounts
still cannot read the staging projects, so active service SHAs, storage provenance, hosted
lifecycle/sync/MCP and recovery still require verification there. Physical devices and human review
remain distinct gates. Only the owner merges or promotes.

### 2026-12-15 — History, workout controls and Home

The [UI repair batch](../acceptance/IRONVANE-UI-REPAIRS-2026-12-15.md) is implemented
on `fix/ironvane-ui-repairs` for owner review. It covers text-import replacement safety,
narrow set controls, light Home contrast, the active workout indicator and starter
confirmations. Keep the optional weigh-in setting unchanged.

The [Windows API and WebKit follow-up](../acceptance/IRONVANE-UI-REPAIRS-2026-12-15.md#windows-api-and-webkit-follow-up)
is implemented on `fix/ironvane-windows-webkit`. It builds on
[PR #293](https://github.com/sorensadrgit-art/openGym/pull/293). Review that UI work
first. Check the follow-up PR's current Tests run and local Windows acceptance
result before merging. The separate Windows workflow triggers only for selected paths.
Recheck guest entry and shared sheets if #285 or #287 changes those paths.
Hosted acceptance and real-device checks remain separate. Only the owner merges.

### 2026-12-14: IronVane audit remediation

Owner-authorized implementation on `fix/ironvane-audit-remediation-20261214`, based on
`main` at `a5c7c86c858c70d55ff9933b65b0028cbe4e2a71` (PR #280). The
[remediation record](IRONVANE-AUDIT-REMEDIATION.md) documents the implementation, exact
validation evidence and remaining release gates. The [frontend handoff](IRONVANE-FRONTEND-HANDOFF.md)
now describes the combined nutrition read model and the extracted components.

- Shared canonical/legacy nutrition totals across Home, Nutrition, Add-ons and Coach, with
  unknown values and collection-specific Delete/Undo preserved.
- Coach proposals show weekday names, counts and ordered routine names before import.
- Deferred import/share components create first-load headroom under the unchanged budgets;
  account/navigation guards and a sheet-local error boundary protect the delayed paths.
- The disabled exercise-name setting explains its dependency, semantic motion tokens preserve
  reduced motion, and all 25 locale packs include the new copy.
- Browser coverage includes Settings, nutrition, Coach, workout and sign-in/profile flows.
  Firefox offline checks remove request interception after going offline so the real service
  worker handles the reload; no product offline behavior or test membership was removed.

The branch is a draft-review candidate. Exact-head CI, isolated hosted acceptance, physical
devices and owner release sign-off remain separate gates; see the remediation record and
[release blockers](../acceptance/RELEASE_BLOCKERS.md). Only the owner merges.

Draft review: [PR #286](https://github.com/sorensadrgit-art/openGym/pull/286), merged 2026-12-15 (see
above). At that time repository-level GitHub Actions was disabled: both Tests and Windows web
acceptance dispatches returned HTTP 422 (`Actions has been disabled for this repository.`). That is
resolved: Actions works again.
### 2026-12-14: the AI Coach was removed (newest; read first)

The fork removed the AI Coach ([ADR 0018](adr/0018-remove-ai-coach.md)): `api/coach/`, its 22 routes,
its job runner and prompts, the provider runtimes of the `coach` image target, and the `COACH_*`
settings. The code that was not AI moved to `api/domain/`. Assistants now connect through the MCP
server with scoped tokens. Every other mention of the Coach in this file, and in the other dated
documents in this folder, is the record of what was built and checked while it existed.

The same branch gave the MCP server full, revocable access: a `settings` token category (see,
change) checked against `api/settings-schema.js`, a Full access choice in Settings > API tokens
and on the connector consent page, a per-token activity log (`GET /api/tokens/activity`, shown
as Recent activity), and the tools `get_settings`, `update_settings`, `list_modules`,
`set_module`, `get_access` plus four resources ([API_TOKENS.md](../API_TOKENS.md),
[MCP_WINDOWS.md](../MCP_WINDOWS.md)). Open: server-side schema checks for
paired-session writes, a live test with Claude Desktop and ChatGPT, and the owner's call on
narrowing the CSP `connect-src` that was opened for the Coach.

### 2026-12-13: IronVane functional freeze

Branch `finalization/ironvane-functional-freeze`, cut from `main` at `1eb066493` (the merge of
PR #278). Goal: every advertised, enabled option is real or truthfully gated, so a frontend team
can redesign the UI without touching persistence. No merge to `main`, no deploy, no hosted or
production change, no paid service, no secrets; a draft PR on the fork only if the owner
authorizes it.

- [IRONVANE-FUNCTIONAL-FREEZE.md](IRONVANE-FUNCTIONAL-FREEZE.md): decisions, slices and their
  commits, independent review findings (all fixed and merged), final verification at 74ab93c83,
  read-only hosted inventory, deferred items, open owner gates and the three verdicts.
- [IRONVANE-FUNCTIONAL-MATRIX.md](../acceptance/IRONVANE-FUNCTIONAL-MATRIX.md): per-capability
  status by group, generated from
  [ironvane-capabilities.json](../acceptance/ironvane-capabilities.json) (the JSON is
  authoritative).
- [IRONVANE-FRONTEND-HANDOFF.md](IRONVANE-FRONTEND-HANDOFF.md): the contract the frontend team
  works against (routes, write paths, states, units, gates).

Final integrated verification ran at 74ab93c83; see section 7.3 of the freeze record. Verdicts:
FRONTEND_CONTRACT_READY yes, HOSTED_FUNCTIONAL_READY no, PRODUCTION_RELEASE_READY no (section 10).
PRs #275 and #263 were left untouched.

### 2026-12-12 takeover

See the [finalization ledger](FINALIZATION-LEDGER.md#takeover-checkpoint-2026-12-12) for current branch, integration and accepted Phase B work. [Release blockers](../acceptance/RELEASE_BLOCKERS.md#takeover-release-gate-2026-12-12) records which hosted checks still require isolation and owner approval. The context below is historical.

Read this first when you resume. Before it: `AGENTS.md` (first-session checklist), `START-HERE.md` (setup and the per-task loop) and `adr/`.

## Earlier state as of 2026-12-09

`main` is at the merge of PR #241 (`6750dde`). The feature integration roadmap
([OPENGYM_FEATURE_INTEGRATION_ROADMAP.md](../roadmap/OPENGYM_FEATURE_INTEGRATION_ROADMAP.md)) is built:
round 1 (O1 to O14) and round 2 (N1 to N23). What is left there is acceptance with real files and owner
decisions, listed below. Round 3 ([ROUND3_OPPORTUNITY_RANKING.md](../research/ROUND3_OPPORTUNITY_RANKING.md)): phases 12
and 13 are merged in #241; phases 14 and 15 are proposed only.

**Owner-requested adaptive UX implementation complete as a draft-PR candidate:** `next/ironvane-universal-adaptive-ux`,
based on `6750dde`. The change adds existing-feature search, complete navigation context,
central adaptive layout tokens, a DOM-order dashboard, loading feedback and accessible card names.
The source audit, implementation decisions, review corrections and acceptance record are in
[IRONVANE-ADAPTIVE-UX.md](IRONVANE-ADAPTIVE-UX.md); [paired screenshots](evidence/ironvane-adaptive/README.md)
cover the seven requested widths. Final frontend: 956 files / 10,822 tests passed; MCP: 192 tests
passed. Build, unchanged bundle budgets and all 13 supplementary gates passed. The 389-case
browser membership ran with 383 initial passes, three initial failures and three existing skips;
normal media staging resolved two failures, while tour replay passed in isolation but remains
an instability to review. All 81 directory/responsive checks passed. The complete local
`web-acceptance` gate remains blocked by two existing recovery-CLI Unix-socket tests in this
execution environment; the origin-log timing failure passed on targeted rerun. Local runtime
was Node 24, not CI's Node 26. Owner device/assistive-technology checks and release approval
remain outstanding. No deployment is implied.
and 13 are built (#241, merged); phase 14 is built and waits for review; phase 15 is proposed only.
and 13 are built (#241, merged); phase 14 is built (#242, merged); phase 15 (R12, R13, R14) and the wrap-up fixes are built and wait for review (#244); R11 waits for D19.

> **Superseded/clarified 2026-12-13.** The three statements above about Round 3 phases 14 and 15
> disagree (and the last two lines are fragments of earlier edits, kept as evidence). Checked
> with `gh pr view` on 2026-12-13: #242 (phase 14) and #244 (phase 15 and wrap-up) are both
> merged. "`main` is at the merge of PR #241" is also out of date: `main` is at `1eb066493`, the
> merge of PR #278. R11 still waits for D19.

**The full map of what the app does and what is left is [CAPABILITIES.md](../CAPABILITIES.md)** (2026-12-09). Its
section 4 is the current to-do list: open agent gaps, owner decisions, acceptance with real files and devices,
release and people tasks. The round 3 browser check is
[evidence/2026-12-09-round3-browser-acceptance.md](evidence/2026-12-09-round3-browser-acceptance.md).

**Merged from 2026-12-06 to 2026-12-09** (one line per group; the roadmap's tables say where each item lives)
- #204, #207, #208: the research behind the roadmap (feature inventory; repository, dataset, licence and
  component audits; matrix, ranking and roadmap).
- #210, #211, #215, #217: phases 1 to 3. Lighter after a break, RPE ceiling and hard-set weekly targets (off by
  default, D3); swap similarity, typed set shorthand, stalled lifts; the wave policy (O12); Compose for me (O14).
- #219 to #221: phase 4, the catalogue: `replacedBy` (O11), level and pattern (O6), a text source per exercise (O10).
- #222 to #226: phase 5, the rule-based plan generator (O7): design, Find my plan, the MCP `draft_plan` tool, the
  Coach starting from its draft.
- #227 to #235: equipment fixes: bar and suspension moves, the `dip bars` accessory (`ACC_V` 4), the Coach and the
  routines site reading accessories with the app's rule.
- #236, #237: phase 6, Garmin `.fit` strength sets (O9, `fit-file-parser` listed directly, D7) and Flex
  `graphs.csv` (O8); round 2 phases 7 to 10 (N1 to N13) and phase 11, the health-watch connection (N23: FIT,
  GPX/TCX, Apple Health, Health Connect, Gadgetbridge and CSV adapters into `S.vitals`).
- #238: N14 to N22: GZCLP-style stages, missed attempts kept out of records, body estimates (BMR, daily energy,
  waist ratios, D10), weigh-in insights, distance steps and yards, mobility and cool-down blocks, custom
  exercises as substitutes and in shared plans, routine variants, named cable stacks.
- Also: #206 (Start rows are buttons), #212 (sign-in skips deleted entries), #213 (EP12 anatomy lifecycle and
  2D fallback), #214 (guest weigh-ins join an account reading by reading), #216 (a warm-up added to a saved
  workout uses that workout's gym), #218 (hip thrusts need a bench).

**Verified on `main` at the merge of #238** (Linux, Node 22, 2026-12-09)
- frontend 944 files, 10,616 tests passed; api 1,509 passed, 0 failed, 3 skipped; mcp 191 passed, 1 skipped.
- Both locale checks: 25 packs, 6,030 keys each, in sync.
- On the PR head (abefdddf5) the Tests workflow passed `api`, `mcp`, `images` and `ui-layout`. Build, the Safari 15.5
  syntax check, the bundle budget, source strings and coach assets were checked locally on that head.
- Not run: `npm run web-acceptance` with WebKit on a local machine, the containers themselves, hosted QA.

**Things the next agent should know**
- New code that exists twice (keep both sides together, each has a parity test; `CLAUDE.md` lists them all):
  `STAGE_SCHEMES` (`lib/progression.js`, `api/coach/core/validate.js`), `blockOf` and `isRecoveryBlockEntry`
  (`lib/workout-model.js`, `api/coach/core/payload.js`), `isMissedAttempt` and `isMissedSet`, the `sum` policy's
  `sumTargetOf`.
- New synced fields with stamps on both sync sides: `exGoals` (N3) and `vitals` (N23); `periodGoals` (R3); `exStatsOff` (R10); `gear` (R13).
- A mobility or cool-down block (N19) is no main work: volume, records, stats, the exercise history's mode and
  the month and year stories skip it. Routine variants (N21) are `routine.variants [{id, name, ex}]`; anything that
  rewrites a routine's slots (unit switch, exercise merge) must rewrite each variant's `ex` too.
- The Coach's validator copies fields one by one: a new slot field must be added there or the Coach drops it.
- No deployment is recorded after 2026-12-06 (`docs/deployment/ROLLBACK.md`): the hosted API runs #201, the MCP
  service #203 and the web app #206. Nothing from #207 on is live.
  *Clarified 2026-12-13:* for the hosted state, the read-only provider inventory recorded on
  2026-12-12 in [RELEASE_BLOCKERS.md](../acceptance/RELEASE_BLOCKERS.md#takeover-release-gate-2026-12-12)
  is newer than this line. The functional freeze re-read hosted state read-only on 2026-12-13
  (freeze record section 8a) and deployed nothing.
  *Clarified 2026-12-15, repeated 2026-12-16:* a read-only check after PR #286 and PR #289 merged, and
  again after PR #290 and after PR #291 merged, found Render `ironvane-api` and `ironvane-mcp` still on their deploys of
  2026-12-06 and Supabase production unchanged. The Cloudflare Worker `ironvane-preview` is on a
  deployment of 2026-12-11, which is newer than the web app line above; the commit it holds is not
  recorded here. See
  [the readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md#hosted-state).

**Remaining, agent-executable:** none on the roadmap; the small gaps left after the wrap-up are in
[CAPABILITIES.md](../CAPABILITIES.md) section 4a. Round 3's R11 (common mistakes) waits for D19.

**Remaining, owner-gated**
- Real files to accept the importers: a Flex `graphs.csv` and a Garmin strength `.fit` (D5, for O8 and O9); a
  Health Connect export and a Gadgetbridge database (D17, for N23).
- D12: the masters (40+) age factors match neither published table. Keep, or re-source.
- Round 3: answer D19 (who reviews new "common mistakes" text) for R11. D18 and D20 are answered.
- The release verdict and the items in section 0a below (hosted QA, the old SSH key, production differing from
  the repo, legal text that mentions the store and watch apps, the baseline tag), plus section 3's people tasks
  (real phones, native-speaker review, the draft exercise guides, manual a11y, clips for EP10-T04).
- Any production deployment.

## 0a. State as of 2026-12-06 (superseded by section 0)

`main` is at the merge of PR #196. Everything an agent could do from the 2026-12-06 list is done and merged.

**Merged on 2026-12-06**
- #190: `coach-secrets.js` never reads a stale secret after a failed save (a key is either stored, read
  back exactly, or held in memory for the visit). `Access-Control-Allow-Origin` names only `ORIGIN`,
  `ORIGIN_ALIASES` and `MCP_PUBLIC_ORIGIN`; the connector's public OAuth client endpoints and
  `/.well-known/` still name any origin. The WebDAV texts say the browser's site storage. The gym-map CSS is gone.
- #191: the watch link code (`lib/watch-sync.js`, `watch-settings.js`, `watch-sim.js`, `garmin-snapshot.js`)
  and its bindings in `App.jsx`, `Workout.jsx`, `ErrorBoundary.jsx` and `useCircuit.js`.
- #192: the server endpoints only the native apps used: `/api/pair/*`, `/api/oidc/app/redeem` with the OIDC
  `mode=app`, `/api/watch/*` with `api/watch-relay.js`, the WebView origins and the Private Network Access
  grant, and `mcp/scripts/pair.mjs`. The MCP write tools use a scoped API token.
- #193: the animation packs feature (`lib/anim-packs.js`, `components/Animations.jsx`) and the last
  watch-only helpers.
- #194: the forgotten-workout feature, the phone health-store code (`lib/health-read.js`,
  `health-connect.js`, `health-segments.js`, `components/HealthBodyCard.jsx`) and 604 unused keys from each
  of the 25 locale packs.
- #196: a hardening pass. A timing-dependent test now waits for the write it checks; three phone-only
  helpers left the Coach core (`phoneMayCall`, `isPrivateHost`, `pastedCode`); 22 brand keep-list entries and
  24 more unused keys per locale pack are gone; the a11y baseline lost its `/plan` and `/stats` entries.

**Verified on the head of #196, the tree `main` now has** (Linux, Node 22)
- api 1,425 passed, 0 failed, 3 skipped; mcp 161 passed, 1 skipped; frontend 872 files, 9,703 tests passed.
- Build, the Safari 15.5 bundle guard, both locale checks (25 packs, 5,831 keys each), the catalogue, coach
  asset and API docs checks pass. `npm audit --omit=dev` reports 0 vulnerabilities for frontend and api.
- The Tests workflow on the head of #196 passed, with its four `e2e` jobs and the `images` job that builds
  both Docker images. Locally, on `main` just before #196, the `chromium`, `pixel-chromium` and
  `cloud-chromium` Playwright projects ran 224 tests: 223 passed, 0 failed, 1 skipped in the repo.
- Not run: `npm run web-acceptance` as one gate with WebKit on a local machine, the containers themselves
  (`docker compose up`), hosted QA.

**Things the next agent should know**
- Bar and suspension kit (2026-12-08): 19 body-weight exercises done hanging from a bar (skin the cat, the
  levers, the hangs, inverted rows under a bar) carry `needs: ["pull-up bar"]`, and 7 strap or ring moves
  (suspended row, ring dips, ...) have `equipment: "suspension trainer"`, the value every other ring and
  "suspender" row already uses. The Coach's `equipmentAllows` (`api/coach/core/library.js`) reads the
  accessories too since the PR after the dip bars: `gymAccessories(S)` (a copy of `profileEquipment`'s
  migration, held by `frontend/src/lib/coach-accessories-parity.test.js`) while the app filters by a profile,
  nothing otherwise, because the Coach's intake equipment answer has no accessory chips.
- Dip bars (2026-12-08, stacked on the PR above): `dip bars` is the fourth accessory (`ACCESSORIES`, catalogue
  `needs` only, never read off a name). 22 dips and parallel-bar moves carry it. `ACC_V` is 4: a profile saved
  before keeps its dips until saved again only if it has a pull-up bar, barbell, cable, leverage machine or
  Smith machine. The session builder's old "dips need a pull-up bar" name rule is gone. The routines site
  has a Dip bars kit too (`scripts/routines/lib.mjs` KIT, commit 0df2998de, tested in `routines.test.mjs`).
- A Bearer session an earlier pairing gave out is still accepted and renewed until it expires or the profile
  signs out everywhere. No route gives out a new one. Removing that support is a further breaking change.
- `watch-<uid>.json` files and `db.watchLinks` entries an older version wrote are left on servers. Nothing
  reads them; they are deleted with their account.
- A workout saved with `autoEnded` still shows "Ended by itself"; nothing sets the mark any more.
- `finishWorkoutNow` (`sheets.jsx`) is not called by the app; three test files use it to reach the finish path.
- The animation packs are gone from the app: `lib/anim-quality.js` and its tests went with B14b. The
  release script `scripts/media/make-pack-manifests.mjs` for the store packs stays and holds the pack rule
  itself now. Whether that script still has a use is an owner question.
- `lib/live-activity.js` and `lib/live-glance.js` stay: "Show a strip in the workout" uses them.
- About 119 exports are used only by tests (many are reset hooks), across 80 files that are mostly upstream's.
  They were left alone on purpose, to keep merges from upstream easy.
- The a11y baseline (`frontend/e2e/a11y.e2e.mjs`) holds one entry, `/home`: its card heading names the button
  by the title alone, by upstream's design. Fixing it means changing `components/CardHead.jsx`.
- Translations edited by rule on 2026-12-06 await native review: the WebDAV storage sentence (25 packs) and the
  two sentences that lost their mention of paired phones.

**Production on 2026-12-06 (owner-approved; details and reverts in `docs/deployment/ROLLBACK.md`)**
- The hosted API, MCP service and web app all run `main` at the merge of #199 (the API and MCP at #198, which differs only in docs and the web routing). The API still runs on Render:
  this was an update in place, not the Railway cutover.
- The production web build is now the Cloud edition and sign-in happens on the production domain. Checked
  there with a throwaway account: sign-up, confirmation, consent, a save read back in a second browser,
  sign-out, sign-in again, export and delete.
- Vercel automatic domain assignment is off again: a merge to `main` builds but does not go live.
- Connectors are on (#199): `/mcp` and the discovery documents are served on the production domain, and one
  full connector sign-in with a read-only grant was checked there. #199 also keeps an assistant's consent
  link across the Cloud sign-in (`lib/connect-resume.js`).
- #201 lets ChatGPT's client document through: the token endpoint auth method is negotiated from the
  document's list, public clients only (`api/oauth.js` `negotiateAuthMethod`). Deployed to the hosted API;
  the owner reports Claude connected.
- #203 adds six assistant tools to the MCP server (0.3.0), deployed to the hosted MCP service: recovery and a
  weekly summary to read; a weigh-in, the weight goal, a progression rule and a programme to write
  (`mcp/src/assistant-tools.js`, rules in `frontend/src/lib/assistant-write.js`). The owner reports Claude and
  ChatGPT both connected. Without a profile time zone (kept while reminders are on) the write tools ask for
  the user's date.
- Not done: no `/data` backup was taken before the update (Render's daily disk snapshots exist); the four
  write tools on production, a write grant and the Coach were not checked. A guest who opens a consent
  link sees the expired message instead of an offer to sign in.

**Owner-directed anatomy handoff (2026-12-07, draft):** existing Extension Lab 3D muscle map now has a stable SVG fallback, native front/back camera actions, bounded on-demand WebGL, cancellation and gesture ownership. See [handoff](../architecture/ANATOMY_RENDER_HANDOFF.md). Full CI, Chromium/WebKit device checks and production approval remain outstanding.

**Remaining, agent-executable:** nothing from this list. A new task needs the owner.

**Remaining, owner-gated**
- The release verdict is `BACKEND_AND_FUNCTIONAL_WEB_BLOCKED` until all of these clear:
  - isolated hosted QA has not been run;
  - an old SSH key is still listed on the account;
  - the production deployment differs from the repo (details are in the server's ops ledger, not here).
- Legal text that still mentions the store and watch apps: `website/privacy.html`, the README CLA paragraph and
  the Garmin paragraph in `NOTICE.md`.
- Baseline tag: not created. Point the proposal at current `main` (the merge of #194) before approving it.
- Production deployment and promotion: separately approval-gated.
- The items under "Owner-gated (unchanged)" below.

**Rules that still apply:** draft PRs on `sorensadrgit-art/openGym` only, agents never merge, never touch
upstream, run `npm run web-acceptance` (Chromium and WebKit) before asking for review, and never raise
timeouts or add skips to get a green run.

## 0b. Earlier state (2026-12-05, superseded by section 0)

PR #180 merged the web phase integration on `main` (`dea7c8c4a`). The combined PR head passed
the full [GitHub Tests workflow](https://github.com/sorensadrgit-art/openGym/actions/runs/46633272396).
[Web baseline](../acceptance/WEB-BASELINE.md) and
[release candidate](../acceptance/WEB-RELEASE-CANDIDATE.md) record the revisions they tested.

**Verified merged and working on main** (do not redo):
- Beginner core EP21-EP25: experience levels, Find my plan, load finder, glossary/Term on Workout,
  Plan and Progress, Learn with 8 playable sessions, 56 exercise guides (draft, ADR 0012), first
  wins, rest-day streak freeze.
- EP26: guided workout, weekly sets per muscle, workout feedback/haptics, skill ladders
  (`lib/ladders.js`, sheet from Learn), mannequin demos E5a+E5b (#130, #136, #137).
- The core-UX redesign series `redesign/0..6` (PRs #38-#46): Home, Library, Workout, History,
  exercise sheet, Plan, Progress, desktop sidebar.
- Cloud edition: Supabase auth, OIDC linking (ADR 0013), guest import ownership (#131-#133, #148),
  linked deletion (ADR 0014), account screens, cloud E2E against a pretend project.
- Coach B1-B4 (Home starters #101/#102, app help, recovery #146, quota guidance #161/#162).
- Nutrition: ONT import (#139), sync/portion settle (#152/#153), account isolation (#138).
- MCP connector: plans-only scope (#142), separate origin (#147).
- Deployment: explicit-promotion guard (#170) after the #164 routing incident (reverted by #169);
  cutover/rollback runbooks in docs/deployment/.

**Recorded baseline and deployment context:** PR #183 merged the acceptance baseline at c43489acdbee9cf9c694a88ebbdc397037ea1732; [Linux run 47392499545](https://github.com/sorensadrgit-art/openGym/actions/runs/47392499545) passed substantive suites. PR #184 advanced main to 40fe0df64d3437b83c696439a1b874d6dbca6258 with the Windows workflow. The previously recorded Vercel candidate was ready while the production alias still referenced deployment 593a7a4. That deployment observation was not rechecked during this publication task; no production promotion is implied.

**Genuinely open (agent-executable, updated 2026-12-05; superseded by the 2026-12-16 list at the top of section 0):**
1. Review next/ironvane-web-acceptance-final against main, then the stacked next/ironvane-web-ux-final. Both local full gates exited 0. The [final record](../acceptance/FINAL-PUBLICATION-2026-12-05.md) includes exact sources, failed attempts/corrections, independent review and nine-message privacy cleanup. Owners review and merge; agents do not merge PRs.
2. Read each draft's Linux and Windows checks and record their actual checkouts (Linux PR merge result; Windows PR head). Current-main Windows run [47555170577](https://github.com/sorensadrgit-art/openGym/actions/runs/47555170577) passed 26 cases; this is baseline evidence. Both final local gates include both Cloud browser engines.
3. Establish isolated hosted QA and execute two-account email/OIDC, workout/sync, persistence, backup/restore, scoped MCP and real-provider Coach journeys. Default/production resources do not establish isolation.
4. Review the residual development-tooling advisories in the fresh [audit table](../acceptance/FINAL-PUBLICATION-2026-12-05.md#dependency-audit) without forcing incompatible native-toolchain overrides.
5. Complete named production review, owner phone/desktop, physical-device, content and native-language evidence. Production remains unaccepted; see [release gates](../acceptance/RELEASE_BLOCKERS.md).

Hydration, FIT/GPX/TCX import-to-history, and the mannequin guide fallback landed in #180.
PRs #174, #175, #178 and #179 are superseded. The Advent search fix landed in #177 and #180.

**Do NOT merge (superseded or deployment-only):** `redesign/3-workout-logging`,
`redesign/5-exercise-sheet-accessibility-final`, `redesign/5-review-polish`,
`redesign/7-workout-accessibility`, `redesign/7-workout-accessibility-final` (stale branches
whose unique content is already on main or contradicts it, verified by scoped diff review; a
two-dot diff against current main shows ~129k deletions only because main advanced far past their
base, not because merging them would wipe the EP wave); `next/EP24-learn-sessions`,
`next/EP24-glossary-accessibility`, `next/EP19-account-follow-ups`, `next/EP06-nutrition-sync-review`,
`next/EP19-guest-privacy-followup`, `next/EP19-cutover-prep-4`, `next/integration-20261115`,
`next/ready-20261114` (patch-equivalent or historic); `next/cloud-preview` (deployment branch,
kept equal to main, never merged into main); `cla-signatures` (bot).

**Owner-gated (unchanged):** named review of the 56 draft guides and Learn content (ADR 0012),
native-speaker locale review, real phones, five-person usability study, media licence (ADR 0009)
and Stripe (parked), production domain and promotion, hosted QA resources.

**Contract reconciliation in these drafts:** the optional sync collection is importedActivities; the canonical per-session sport map remains S.activities. Updated data/API documents distinguish them without introducing a parallel store.

## Web phase integration review (2026-12-01)

The merged integration (#180) combines the changes from #174, #175, #177, #178 and #179.
The [combined Linux CI run](https://github.com/sorensadrgit-art/openGym/actions/runs/46633272396)
tested the combined tree. The follow-up for the remaining local Windows WebKit navigation
failure is #182.

**Superseded branches: do not merge (reviewed 2026-12-02).** PR #180 integrated #174, #175, #178 and #179, including their push-teardown, mannequin fallback, hydration, activity-import and Advent search changes. The two-dot comparison against `dea7c8c4a` compares branch snapshots, not the result of a three-way merge; it does not prove that merging would delete the main-only changes. The old branches are redundant or conflict with reviewed integration work. #174 also contains duplicate test declarations and must not be merged as-is. Preserve the two useful Advent search assertions in this PR; #177 is merged. Close superseded branches without deleting them after checking their remaining changes. #176 is the separate acceptance-documentation proposal; #182 carries the navigation-sync follow-up. No release or deployment is implied.

The earlier combined Windows QA run reported 11,315 frontend passes and 18 failures in portability-sensitive suites, and 227 browser passes, two WebKit failures and three skips. The guest sign-in and learn-ladders failures remain browser observations at that revision. The per-PR Linux runs and isolated retries do not establish an exact-candidate pass.

Hosted acceptance, physical Safari and phone/desktop sync, native-language review and core design sign-off remain open. The owner reviews the merged revision before deciding on a baseline tag or any production promotion.

## 1. State

- **Hydration logging (`next/hydration-logging`, prepared).** Water events (mL positive integers, stable ids, local-day keys) in a new registered optional collection `hydrationEntries`, beside the food diary, not a second nutrition subsystem. Quick-add/custom amounts, daily total, the person's own optional goal, delete/undo; sync/merge/reset/isolation via the existing contract. Module + API contract + component tests; 4 new strings in all 25 packs (machine-translated, native review pending). No fluid targets or medical advice. Review follow-ups: water joins the diary in every account transition (data presence, the adoption question, the pending-adoption split) and offline water deletes and undos count as owed without changing saved fingerprints for older collections (`useStore.hydration.test.jsx`); unreadable or undated rows render as unsupported/undated instead of as quantities; out-of-range input is refused with the field's own validity message. **Tier A (store/sync): blocked on the owner's manual phone + desktop journey.**
- **FIT/GPX/TCX activity import (`next/fit-activity-import`, prepared).** The on-device activity preview now offers an explicit Add to history: a cardio activity is saved into `S.activities` through the existing `mergeImportedActivities` path (ADR 0001/0002), never `S.workouts`, never a parallel store. The file fingerprint fixes the identity even when a TCX timestamp lacks an offset and two devices interpret it differently, so re-import never duplicates across days or time zones; a removed activity is not revived; unknown sport is 'other', shown honestly. The file never uploads. Module + UI tests; 4 new strings in all 25 packs (native review pending). Strength sets/reps are not converted. Review follow-ups: start and sport come from sports-lib's `startDate`/`type` properties (asserted against the real GPX importer); a multi-activity file says only the first is added (one new string, 25 packs, native review pending).
- **Push teardown rejection (`next/push-flush-catch`, prepared).** A push whose failure handling threw mid-teardown (WebKit cancelling the PUT on navigation) leaked an unhandled rejection through the dropped push promises (pagehide flush, debounce timer, the follow-up in `.finally`). The push boundary now keeps its never-throws contract; the copy stays owed. Found by the cloud-webkit guest-10 E2E during the 2026-11-30 baseline acceptance on `d06537760`; regression `useStore.push-teardown.test.jsx` (the queued follow-up PUT also throws in its failure handling and must settle), and that E2E passes with the change under Playwright WebKit emulation. Review hardening: the regression now also pins the `setSync` guard through the `online` revision check (the one caller with no boundary catch) and the `pushState` boundary catch (a throw before `doPush`'s own handling), each verified to fail with its line reverted; the web navigation regression verifies that a pending edit is saved and marked owed without starting a PUT during teardown. Web visibility loss also persists the owed marker before iOS can suspend the app without `pagehide`; hidden tabs keep the normal debounce, navigation cancels it, and native background flushes remain immediate. If iOS suspends before the PUT runs, server-side reminders may still use the previous schedule until reconnection; physical Safari and phone/desktop verification remain required. **Tier A, blocked on the owner's manual journey:** the owner's phone and desktop sync check (START-HERE evidence tiers) is not done yet; emulation does not count for it.
- **Advent calendar search (`next/advent-search-entry`, prepared).** The themes page shows an Advent calendar row all December, but the settings search had no entry for it, so the row-to-search test (`settings-pages.test.jsx`) failed every December (surfaced by CI on 2026-11-30/12-01). The Settings search result follows the row: December only, with Christmas active and the calendar openable. The regression types into Settings search with the date fixed at 1 December and checks that disabling Christmas or forcing Halloween hides the result. Fixes the date-triggered CI failure on the fork's open PRs.

- **Web image startup (prepared).** The nginx entrypoint can run outside Railway when its environment marker is unset. The ordinary Docker image smoke test covers this case.

- **Glossary locale review (06.03).** The coverage test checks glossary label presence in the active dictionary. Deleting the French bracing label triggered a failing test, and restoring it passed.
- **Offline workout durability (06.01, prepared).** Device write failures report a full device only when storage raises a quota error. The change remains available in memory.
- **Nutrition sync and import (09.01a).** Serving and amount fields move together when offline edits merge. Browser and API tests check every ordering of three copies, repeated sync and a legacy import with no creation timestamp. Merging restarts the API. Follow-up: every current-schema portion, including a cleared or malformed one, now settles whole by its newest stamp, so no sync order can mix members of different copies.
- **Separate connector origin (prepared).** The optional MCP_PUBLIC_ORIGIN setting advertises the connector address in discovery and Settings while sign-in and consent use the web app. The SDK regression follows discovery and exchanges the approved code with a shared base path. Hosted routing and connector acceptance await the domain decision.
- **Guest workout adoption (A5, prepared).** The local Cloud journey covers saving the tenth workout and attaching its photo from another tab, carrying both into the account, and decoding the photo from signed-out History after an offline reload. Hosted desktop and physical phone evidence is recorded separately.

- **OpenNutriTracker manual file import (09.01a, prepared).** Export a JSON or CSV ZIP in [OpenNutriTracker v2.7](https://github.com/simonoppowa/OpenNutriTracker/blob/5048a9b57f4ab08b17699af556c280f7f058e07c/docs/export-format.md), open Nutrition diary, select the file, review the destination and confirm. A second export refreshes matching intake IDs. The guest diary stays on this device. A signed-in diary uses its normal account sync. Only selected nutrition fields are saved. Photos, links, account settings, weight and raw exports are excluded. Blank IDs, unknown units and rows without enough information are counted as skipped. Native-language review of the import strings is pending.
- **Coach recovery (07.02, prepared).** A local Chromium test runs the provider timeout, API restart, retry, approval and reload on one disposable profile. Restart feedback can arrive on the next idle poll. Hosted MiniMax acceptance remains open.
- **Production domain (A4, prepared).** [Cutover and rollback checklist](CLOUD-SERVER.md#production-address-cutover-a4) awaits the owner’s choice of addresses and cutover window. Verify disposable signup and recovery emails after the API is live on the new origin.
- **Accessible workout controls (06.03, prepared).** Workout actions wrap on narrow phones. The rest timer and return-to-top button clear the raised Start control and enlarged labels. The progression control includes its displayed guidance and exercise settings in its accessible name. Resume has a stable visible label and a separate visual clock. Physical VoiceOver and TalkBack review remain pending.
- **Connector permissions (10.02, isolated).** The loopback acceptance test checks that a plans-only reader cannot log workouts and that revocation ends access. Hosted client verification remains open.
- Nutrition pairing now belongs to one profile on one device. Re-pair an old device-wide link. Hosted pairing, revocation and shared-device verification remain open.

- **Guest sign-in retry (#133, prepared).** Verify the original workouts and photo survive offline on phone and desktop, and account-only workouts stay private. Local HTTPS Chrome verified the ten guest workouts after sign-out and offline reload. Chromium and WebKit both kept a newer sign-in after the older tab received its logout response. Deliberately signing out the newer session then returned 401.
- **Skill ladders from Learn (11.02c / EP26-T04, prepared for review).** Learn → Skill ladders shows the existing exercise sequences from easier to harder. A completed set marks its step and all earlier steps as reached; the marks describe workout history, not technique or readiness. [Local browser evidence](evidence/EP26-T04/README.md). Independent and native-language review remain open.

- **Routine builder weekly sets (11.02b, prepared for review).** Plan → routine → Weekly sets per muscle estimates the whole recurring plan using the existing muscle weights. A saved personal range takes precedence for any goal; existing draft defaults appear only for muscle growth. The saved plan quiz goal takes precedence, with the saved Coach intake goal used when the quiz goal is absent. Other or missing goals show counts wherever there is no personal range. Cardio adds no strength sets, and an EMOM counts only the station visits within its configured duration. Default values are app adaptations of [RP Strength’s volume landmarks](https://rpstrength.com/blogs/articles/training-volume-landmarks-muscle-growth), not numbers validated for each muscle or personalized recommendations. Named source review and native-language review are pending.
- **Guest workout ownership follow-up (A5, prepared).** Verify signed-out History and guest attachments on the deployed build. The store regression suite covers account reset, profile creation, refused storage writes and a second guest tab.

- **Guided workout (E1, prepared).** During a workout, open Workout options > Layout > Guided workout. Read one exercise’s form cues at a time, or enable Spoken cues to hear them. Too hard switches this session to the guide’s easier exercise. [English phone view](evidence/EP26-T03/guided-workout-390-dark.png).

- **Movement patterns (11.02e / E5b, merged in #136).** The exercise sheet shows eight additional symbolic movement-family examples. Each has its own still and matching caption. The [pattern matrix](evidence/EP26-T01/patterns.md) records fixtures, sources and draft status. Named movement review and native-language review are pending.

- **Movement demo (E5a, merged in #130).** An exercise with a form guide now shows the movement it asks for: the mannequin rig on the exercise sheet, in a chunk of its own, with the words that go with the pose. With reduced motion, or on a device that cannot show 3D, the key pose is shown as a picture with the same words and nothing moves. [English phone view](evidence/EP26-T01/mannequin-rig-390-dark.png), [the still without WebGL](evidence/EP26-T01/mannequin-still-390-dark.png).

- **Workout feedback (E3, prepared).** Set checks, records, completed rest timers and confirmed workout saves use the profile’s sound and vibration settings. Reduced motion suppresses the optional cues. Configured rest alarms still announce when to resume.

- **Catalogue level and pattern (D6, prepared).** Rebuild the draft index with `node scripts/catalogue/seed-level.mjs`. All strength, calisthenics, isometric, olympic and plyometric entries count, including unclassified ones. Exercises in mixed categories also count unless text identifies a non-strength activity. The classifier uses the movement name, target and equipment. All 45 authored guides take precedence, and variants inherit their canonical entry. Unknown IDs stay absent. Review the sample before using draft levels in the app.
- **Rest-day mobility freeze (D8, prepared).** Two completed Learn mobility sessions started on scheduled rest days earn one freeze that week when the profile has room. The calendar explains the award. Earlier workouts retain their existing credit. Merging the shared streak code restarts the hosted API.

- **Hosted preview.** The API and Coach are live on the cloud preview. External MCP connector checks and the production-domain cutover remain open. See the [hosted server runbook](CLOUD-SERVER.md).

- **Beginner Settings and tour (D3 and D4, verified on the preview).** Settings starts with the shorter list for Beginners. The short tour walks through a practice workout, Plan, Learn and Settings. It can be replayed from Settings > About & updates.

- **Backups (A3).** One hosted disk snapshot was visible on November 26. The restore test requires disposable data and the owner’s approval. See [Backups](CLOUD-SERVER.md#backups).

- D2 includes keyboard-accessible definitions on Workout, Plan and Progress. All 49 glossary entries have translations in the 25 locale packs. Native-language review is pending (task 7).
- **Hosted account checks (A1, partial).** The owner opened the Admin dashboard. The disposable profile showed no Admin dashboard and the preview API refused access. Signing out removed access to the profile. After one tab signed in, both kept the same authenticated profile when the other regained focus. Confirm HTTP 403 for the disposable account and HTTP 401 after sign-out through the preview. See [Before real users](CLOUD-SERVER.md#before-real-users).

- **Cloud browser coverage (G1, partial).** A linked member opens Settings > Account on the first visit and after reload. Chrome and WebKit verify the Admin dashboard is absent and the local training server returns HTTP 403 for the admin OIDC endpoint. The hosted status checks remain open under A1.

- **Guest sign-in (A5, verified live November 26, 2026; ownership contract November 27).** Ten guest workouts reached the hosted server and appeared once each on their original dates in both browsers. **Add them** copies them into the account and leaves the device's guest profile intact: after sign-out guest History shows the originals again, and workouts logged inside an account stay private to it (regression `useStore.guest-import-ownership.test.jsx`, branch `next/EP19-guest-import-ownership`). See [Before real users](CLOUD-SERVER.md#before-real-users).
- **Starter plan cards (D5, prepared).** All eight lead with the goal and show weekly frequency, estimated minutes per session, level and equipment before loading. A device guest can fit a plan to local equipment offline. The translated hotel equipment label awaits native-language review. [English phone view](evidence/EP22-T03/starter-cards-390-dark.png).

- **Five-person usability study (G2, prepared).** The owner can run the [six-task script](usability/script.md), obtain consent and collect anonymous metrics on a disposable profile. Grades await participant results.

- **Beginner Coach entry (B3, merged in #101).** Home offers three starter questions when the Coach
  is available. A tap fills the editable chat box, including after first-time setup. The person
  chooses when to send. After #102, a fresh three-day profile confirmed Tuesday push and Wednesday
  pull on the preview. MiniMax returned three equipment-free exercises for the French starter.
  A French three-day plan also offered nine distinct substitutes. All 18 movements passed the catalogue check.
  See the [live Coach checks](CLOUD-SERVER.md#live-coach-checks-after-102) for the catalogue evidence.
  All 25 translations have simulated-provider coverage. The four new strings await native-language review.

- **App help (B4, prepared).** Coach and Settings can search local navigation help. The optional provider call shares the question and up to three visible results. Verify on the hosted preview after merge. The three new strings await native-language review.

- **Hosted Coach (B1, 2026-11-25).** A chat and a full plan succeeded on the hosted test
  account. See [The Coach](CLOUD-SERVER.md#the-coach) for the failed first plan attempt,
  successful retry and MiniMax's hourly subscription totals. Per-run billing remains unknown.

All openGym Next work so far is on `main` (44f837f23). CI is green there: the `Tests` workflow with every job, including `e2e`, passed on its first run on GitHub (run 43719512582, 2026-11-15).

| PR | Content | Status |
|---|---|---|
| #18 | Fork merged onto upstream 1.4.5 | merged |
| #19, #24 | Plan v2, ADRs 0001 to 0005, NEXT-STEPS, AGENTS.md | merged |
| #20 to #23, #25 | EP13, EP09, EP10, EP12 (#25 = all of them, with conflicts resolved) | merged |
| #26, #27 | EP16 (E2E + axe in CI, a11y fixes, rollback, ADR 0007). #27 also restored the add-ons page wiring that the #22 "Update branch" merge had dropped | merged |

Lesson from #22 and #26: pressing "Update branch" can re-resolve a conflict badly, and a PR whose base branch has already been merged goes nowhere. Merge each PR into `main` directly, and keep both sides in `Addons.jsx` / `addons.css` conflicts.

Epic status:
- **Done:** EP09, EP10 (squat), EP12, EP13, EP16-T01/T02/T04.
- **Closed by decision:**
  - EP14-T01: upstream already has local inference (ADR 0007).
  - EP08 and EP11: NO-GO after the spikes.
- **Done (2026-11-15):** emulated devices (WebKit/Chromium phone profiles in CI) and the EP14 real-model run.
- **Merged (2026-11-21, #52, #53):** Today's body picker (module `bodyfocus`, branch `next/today-body-focus`): tap the drawn body or your own photo, see the exercises for those areas. Photos stay in the browser; Reset everything and sign-out delete them. Still open: (1) try it on a real phone with your own photo, front and back; (2) the native apps: decide whether to keep the WebView's IndexedDB out of Android Auto Backup (`backup_rules.xml`, `data_extraction_rules.xml`) and iCloud, checked on a device; (3) add its 20 strings to the translation review (task 7); (4) iOS 15.x: if the bundled MediaPipe WASM needs SIMD (Safari 16.4+), photos there get the "can't look for the body" message and the drawn body.
- **In review (2026-11-21):** the web boot waits at most about 5 s for a server that does not answer, for someone signed out (branch `next/boot-server-wait`, Tier A: store). Before, a server held open behind the Vercel `/api` rewrite left new visitors on "Ironvane is taking too long to start" for 40 s. Needs the owner's manual journey: open the live site in a private window while the API is up, sign in, sign out.
- **Merged 2026-11-22 (#56, #57, #58): the beginner-first and Cloud edition groundwork, EP17 to EP27.** The plan, every task's status and the order from here are in `BEGINNER-CLOUD-PLAN.md`; the decisions are ADR 0008 to 0012. In `main`: experience levels, Find my plan (`/start`), Learn (`/learn`), First wins; the edition flag, the Supabase schema with RLS, the four Stripe functions and the API's token verifier. **Nothing of the Cloud edition has run against a real Supabase project or Stripe.**
- **Merged (#59):** Form guidance on the exercise sheet for the 45 exercises the starter plans use (cues, common mistakes, where to feel it, breathing, easier and harder), How to do it first in a Beginner's exercise menu, Find my plan at the top of the starter chooser, and a rest day that says why. Every guide is a `draft` until someone named has read it.
- **Merged (#60):** "Find my weight" on an exercise never logged (up to three test sets, the weight found fills the open sets), and a Beginner's Library opens on the exercises that have a form guide. Tier A: `Workout.jsx`, `Library.jsx`.
- **Merged (#61):** Five faults in the load finder that the reviews of #60 found after it merged: it could suggest less than the bar weighs, it ran the wrong way on assisted machines (now not offered there), it ignored owned dumbbells and machine stacks, it did not say whether a dumbbell number meant one or both, and a set logged from a watch while it was open could be written over. Tier A: `Workout.jsx`.
- **Merged (#62):** The Cloud edition's backend on a real Supabase project: schema and row level security applied, the app's own sign-in client and account screen (cloud build only), account export and deletion as deployed functions, and live tests that run against the project. Tier A: `App.jsx` (one route, cloud build only), `Settings.jsx` (one row, cloud build only).
- **Merged (#63):** Four faults the review of #62 found after it merged, in the cloud build's account screen and sign-in client: a token refresh could undo a sign-out, the word typed to delete one account carried over to the next, the name could be saved (as empty) before it had loaded, and the account screen had no way on into the app.
- **Merged (#64):** One fault the review of #63 found after it merged: a token refresh that outlived an account switch handed its caller the new account's token, so a request made for one account could act on another.
- **Merged (#66): `next/EP18-cloud-e2e`.** The E2E run now also builds the Cloud edition and drives its account screen against a pretend project on this machine (10 tests, two engines, axe on each step), and shows the default build has no such screen. It found and fixes two faults: a reset link did not lead to choosing a new password, and a dead link showed no message. Tier B: `playwright.config.mjs` (a third server and two projects).
- **Merged (#67): `next/EP19-reset-survives-reload`.** Found in review of #66: after a reset link, loading the page again skipped "choose a new password" and opened the account with the old password still in force, because the step lived in the page's memory while the session the link gave is kept. The step is now kept for the tab (`frontend/src/lib/cloud/pending-reset.js`): the account's id and nothing else, counted only for that account, gone on saving the password, signing out or a different sign-in. The cloud E2E reloads mid-reset on both engines. The same run showed a race in the dead-link E2E step (a reload that could arrive after the link was already spent); the step no longer reloads.
- **Merged (#68): `next/test-no-network`.** After #67 the test job on main failed once with every test passing: "Closing rpc while onUserConsoleLog was pending". Cause, traced: a unit test that opens an exercise sheet asks for the picture indexes with happy-dom's real fetch, which opens a real connection to localhost:3000; it is refused and the refusal is logged later, sometimes while the worker is closing (38 such refusals in one run). The test setup now refuses fetch at once in a DOM environment, with a TypeError that names the address, so no unit test opens a socket; a test's own stub still replaces it. On the real project the same day: leaked-password protection on, minimum password length 8, the stray `>` removed from the two email templates (`supabase/README.md`).
- **Merged (#69): `next/EP19-signup-existing-address`.** Found by the owner on the real project: signing up with an address that already has an account. The server answers exactly as for a new address and sends nothing, so that nobody can probe which addresses are registered; the screen said "we sent a link" and stopped. It cannot know either, so after a sign-up it now says what to do if no email comes (sign in, or reset the password), the same for everyone, with the reset one tap away and the address kept. One new string in 25 languages. Also recorded: custom mail is set up on the real project and checked with a real sign-up (`supabase/README.md`).
- **Merged (#70): `next/EP19-cloud-continue-into-app`.** Found by the owner on the real project: signed in to their account, Continue left them on the app's own sign-in screen, and "Create new profile" there failed with HTTP 401. Two causes. Continue only went to the app's address; and the deployment's `/api` rewrite (`frontend/vercel.json`) points at a host that answers every request with 401 and a password prompt for another project, so nothing that needs the app's own server can work there. Fixed in the cloud build: Continue now opens this device's profile for someone who is in neither (`lib/cloud/enter-app.js`), and where no server of the app's own answers, the sign-in screen offers the account and this device instead of server profiles. Where a server does answer, and in the default edition, nothing changes. **Open for the owner:** where the app's own server is meant to live; until then the `/api` rewrite should be removed or pointed at it (it is also the address ADR 0013's OAuth step waits on).
- **Merged (#71): `next/EP19-account-way-back`.** Found in review of #70: the first screen now sends people to the account, and an app installed to the home screen has no browser back, so someone who decided not to sign in could not return to "Continue without account". The signed-out sign-in and create-account steps now have a Back button to the app (an existing string).
- **Merged (#72): `next/EP19-account-back-returns`.** Found in review of #71: the account's Back always went to the app's front door, so someone who opened the account from Settings was sent to Home, with the account left behind in the history. Back now goes back where this session has somewhere to go back to (the app's own idiom, as in Settings and Add-ons) and to the app otherwise. For that the first screen's account button goes through the router, so the step is numbered in the session's history.
- **Merged (#73): `next/EP19-app-knows-the-account`.** Found by the owner on the real project, three things. (1) Save on the account screen showed nothing: the server log held eight accepted saves in a row. Save now says "Saved" and is off until the name changes again. (2) Signed in and past Continue, the app still said "Guest mode" and offered "Sign in". The app now hears who is signed in to the hosted account (`lib/account-badge.js`, which both builds ship and which names no provider; told by `lib/cloud/account-watch.js` through a dynamic import): the line under the status bar names them and says their training is on this device, its button goes to the account, and Settings shows who is signed in. A guest in the Cloud edition is offered the account, not a sign-in to a server. (3) The first screen and the signed-in account screen were redesigned: the first screen is its three-sentence statement set large and to the left; the account screen leads with the way into the app, then the name, then plain rows, with deleting folded away. One new string in 25 languages.
- **Merged (#74): `next/EP19-account-follow-ups`.** Four things found in review of #73, each with a test that failed first. (1) The card at the top of Settings still said "Guest" and "Sign in to sync" to someone signed in to the hosted account; in the Cloud edition it now gives their name and "Signed in as … Your training is stored on this device." (`badgeCard` in `frontend/src/lib/account-badge.js`), and is untouched in a default build. (2) A name typed while a save was under way was written over when the save landed; the field is now left alone and Save offers itself again. (3) A save that landed after signing out announced the previous account to the rest of the app; it is now dropped. (4) Stopping the account watcher did not stop a profile read already under way from announcing a name; it does now.
- **Merged (#75): `next/EP19-late-save-live-session`.** Found in review of #74: the check that drops a save landing after sign-out read a value the account screen keeps, which stays at the old person once the screen is gone. A save that landed after leaving the account and then signing out could still announce them to the rest of the app. The check now asks the client who is signed in.
- **Merged (#76): `next/EP19-cloud-server`.** The owner decided (2026-11-23) that the app's own server runs in the cloud, so that training can follow the account and the AI Coach and MCP, both already in the codebase and both switched off without a server, can be turned on. This adds `render.yaml` (one Docker web service for `api/`, a 1 GB disk at `/data`, sign-up through the hosted account only, project addresses typed into the dashboard and never committed), `api/test/render-blueprint.test.js` holding that file to the server it deploys, and the runbook `docs/next/CLOUD-SERVER.md`. Nothing is deployed by this: the account, the card and the Coach's provider key are the owner's steps.
- **Merged (#77): `next/EP19-cloud-server-admin`.** Found in review of #76, before anything was deployed: with `FIRST_USER_ADMIN` the first person to sign in would have owned the hosted server, and anyone can make a hosted account. The blueprint now names the admin by id (`ADMIN_UIDS`, typed into the dashboard after the owner's first sign-in) and the test refuses `FIRST_USER_ADMIN`. The runbook also records a limit confirmed in the code: behind the Vercel rewrite the server's per-address sign-in throttle sees the proxy, not the visitor, so everyone shares a few buckets. Open for the owner: `render.yaml` is not in the `api` path filter of `.github/workflows/test.yml`, so a change to that file alone does not run its test.
- **Merged (#78): `next/EP19-continue-links-server`.** The piece the hosted server needs from the app, built and tested before that server exists. Where the app's own server signs people in with the account (ADR 0013), the account's Continue now goes through that sign-in, so the person becomes a profile on the server and training follows the account; before, it opened a profile on the device and they stayed a guest. The Cloud first screen stays the account and this device when such a server answers (it used to fall back to the server's own sign-in page), shows a sign-in that came back with an error, and its line under the buttons says what an account then does (one new string, 25 locales). The Cloud E2E now runs against a real API whose one way in is an identity provider (`frontend/e2e/cloud/linked-server.mjs`, with the API tests' own small provider standing in for the hosted project), and walks the whole round trip on both engines. Not covered: the hosted provider itself, and someone with training already on the device (the app's own question about that data is upstream's and was not exercised here).
- **Merged (#79): `next/EP19-link-safety`.** Four findings from review of #78, all confirmed, none of them live (no hosted server exists yet). (1) A profile left open on the app's own server outlived the account it was opened through: sign out of the account, let someone else sign in and press Continue, and they were in the first person's training. The two sessions now end together: Continue notes whose account opens the server profile (`frontend/src/lib/cloud/server-link.js`), signing out of the account signs out of the server profile first, and the app does the same whenever the account changes under an open server profile, also over a reload (`link-watch.js`). The Cloud E2E walks this against a real API and fails without the watcher. (2) The Cloud first screen took an admin's passkey away on a provider-only server and hid the other ways in on a server that has them; it now stands only where the server signs everyone in with the account, with the admin's passkey beside it. (3) Deleting the account left the training on the server. With a server profile open, the account screen now says to delete the training first (the app's own Delete my account, with its own proof) and offers no delete until that is done. **Still open, and a blocker before real users:** an account deleted from a device where the server profile is not open leaves that profile on the server (`docs/next/CLOUD-SERVER.md`, "Before real users"). (4) Someone on this device's profile whose server sign-in was refused came back with no word about it; the app now says why.
- **Merged (#80): `next/EP19-link-across-tabs`.** Three findings from review of #79, all confirmed, none live. They share one cause: #79 reasoned about one tab. (1) A tab left open, signed out, went on believing nobody was signed in to the account, and when another tab signed in and opened the server profile it ended that profile for both. The account session now follows the browser's storage across tabs (`frontend/src/lib/cloud/auth.js`, `sync`), a refresh on its way when that happens is thrown away, and the watcher asks storage before acting. (2) A tab that saw no server profile threw away the note of whose profile is open, so a profile that arrived afterwards belonged to nobody and was never ended. A note is no longer dropped because one tab sees nothing; it names the server profile it is about, and a sign-in that never came back stops counting after fifteen minutes. The tab that ends a profile says so in the note for two minutes, so other tabs still showing that profile let go of it. (3) The delete guard named any open server profile as training to delete first, including one that has nothing to do with the account. It now applies only to the profile opened through this account. The Cloud E2E has a two-tab test for (1), which fails with the sync taken out.
- **Merged (#81): `next/EP19-unsaved-session`.** A regression from #80, found in its review: where the browser's storage will not keep the account session (private mode, a full quota) it lives in the page's memory, and following storage across tabs threw it away again, so signing in did nothing. A session that could not be written is now left alone by `sync`, as is everything where storage cannot be read at all.
- **Merged (#82): `next/EP19-session-must-last`.** Found in review of #81: in a browser that is not keeping the account session (private browsing, storage full) Continue still left for the server's sign-in, a full-page trip. The person came back signed out of the account, with the server profile open and noted as theirs, and the watcher ended it again, every time. The account client now says whether the session will outlive the page (`lasting`), Continue does not start the trip where it will not and opens this device's profile instead, and the account screen says why (one new string, 25 locales).
- **In review: `next/EP19-storage-refused`.** Two findings from review of #82, both about a browser whose storage refuses writes. (1) The fallback to this device's profile could not open there either: the app's store keeps that choice in storage and the write throws, so Continue ended in "Something went wrong". `enterApp` now answers `'refused'` and the account screen says the browser stores nothing for the site and what to do. (2) The line added in #82 said training "stays on this device", which is not true where nothing can be stored; it now says that what is logged there may not be kept either. Not changed, and not this fork's to change lightly: on a device profile with full storage the app itself keeps a finished workout only in the page (`persist` in `frontend/src/store/useStore.js`), in both editions.
- **Needs the owner before any paid deploy:** the media route (ADR 0009: replace or buy a licence), a Supabase project, a Stripe account, the price and the Pro list (ADR 0011).
- **Needs a person:** EP16-T03 on real phones, translation review.
- **Blocked:** EP15, which needs a named licensed PT reviewer.

- **Hosted API (2026-11-23):** The Render Blueprint is live with one Starter API service and a 1 GB disk. Direct health returns HTTP 200 with a writable data directory, and API config offers OIDC. The Vercel rewrite needs to reach the preview before the live sign-in and admin checks.
- **In review: `next/EP19-unlink-group-admins`** (Task A2 of `AGENT-DEVELOPMENT-PLAN.md`). The two findings left on #92. Unlinking takes away an admin role the provider's groups gave, but never the owner's; the unlink route judged both the same and refused an owner whose passkey would still have worked. It now asks whether the profile is still an admin once the link is gone, by the rule `applyRoles` uses. And a refused unlink on a provider-only server no longer tells the person to add a passkey that would not help. Server test first (409 where 200 was right), then the fix.
- **Merged (#93): `next/EP27-agent-development-plan`.** `docs/next/AGENT-DEVELOPMENT-PLAN.md`: everything still open in the plan and on the hosted service, as ordered tasks for a coding agent, each with its files, the names it adds, the tests that prove it and who must be present. Docs only.
- **Merged (#92): `next/EP19-oidc-review-fixes`.** The three findings left open on #88, each checked against the code first. (1) On a server where the provider is the only way in for members, a linked member with a passkey or password could unlink the provider; neither signs a member in there, so nothing opened the profile again. A server test showed it (the unlink answered 200). The unlink route now counts no other way in for such a member, an admin whose passkey does sign them in may still unlink, and the sheet says why with a sentence of its own in all 25 packs. (2) After an unlink the profile the app holds still said linked; it is updated. (3) The Cloud first screen, opened from an address that is not the server's own with no use on this device, now says sign-in works only on the server's own site. Also recorded: what was verified on the hosted service on 2026-11-24 (repeat sign-in, one linked deletion; ADR 0014, `CLOUD-SERVER.md`).
- **Merged (#91): `next/EP19-consent-already-given`.** Found by the owner on the hosted server: the first sign-in through the account worked, and every one after it stopped at "Allow" with "That email address is not accepted". The hosted OAuth server asks once; from then on it has approved the request by the time the consent page reads it and answers with where to go. The page showed Allow anyway, and the consent it then sent was refused as no longer pending, a refusal that carries the same code as a badly formed address. Now the browser is sent on at once, and a refused answer on that page gets the general line. Tests beside `cloud/auth.js` and `views/cloud/Account.jsx`, and one in `e2e/cloud/account.e2e.mjs` whose pretend project behaves as the hosted one does. ADR 0013's two open checks are filled in. Not checked on the hosted server until this is on the preview.
- **Linked account deletion:** `next/EP19-delete-fixes` implements ADR 0014 with
  a deletion-only proof, local-workout preservation and hosted subscription
  preflight. Deploy the Edge Function and verify the hosted issuer's
  `auth_time` before activating the preview build.

- **In review: `next/EP19-hosted-mcp`.** The optional hosted MCP service and preview routing are prepared. Provisioning needs owner approval and external connectors need a reachable HTTPS address.
- **Merged (#85): `next/EP19-oidc-origin-guard`.** The Render API advertises the browser OAuth callback origin. A frontend on a different origin keeps its device path and skips the provider sign-in it cannot complete.
- **OIDC follow-up:** Explain when the current website has no sign-in or guest path, and keep the provider row in native Settings.

### Coach chat acceptance (B2)

With a plan already open, a chat message goes to the ask job. A workout action is
offered for the person to start. New routine and weekday actions become a plan
preview. The routines and week are written when the person selects Import.
With no routines or with a proposed plan open, a message uses the plan builder instead.

- **Back workout with no weights:** the ask tests reject a trained cable movement
  and added load on a floor exercise. A full history of equipment-based movements
  still leaves room for new suggestions. A request that names resistance bands
  and rules out weights can use the bands without adding an external load.
  The repair reply proposes a reverse push-up and a floor T raise, both catalogue
  back exercises. The bodyweight tag alone does not guarantee floor-only movements:
  it also includes chin-ups and bench pull-ups. The test verifies those two floor
  movements. The Coach's catalogue should also carry accessory requirements from
  the app (see `accessoriesOf` in `frontend/src/lib/equipment.js`).
- **Add Tuesday push and Wednesday pull:** both routines preview on the requested
  weekdays. Confirming the chat proposal appends them to those days, keeping Monday,
  existing sessions on Tuesday and Wednesday, and per-date overrides. A repeat reuses
  routines with the same name and prescription. Undo restores the original week even
  after a repeat confirmation in the stubbed test. Full-plan imports keep their replacement behavior.
  In the live preview, the first confirmation added Push Day and retained Wednesday’s existing
  pull routine. The repeat produced a text reply with no changes. See [the schedule and restored daily limit](CLOUD-SERVER.md#live-schedule-check-after-99).

## 2. Merging (only the owner merges)

- **Target:** every PR targets `main`.
- **Merge method:** "Create a merge commit", not squash, so each change stays one revert point (`rollback.md`).
  PR #290 (`9c8c98c9a`) and PR #291 (`bae13fe3b`) merged that way on 2026-12-16.
- **Before merging:** wait for `Tests / tests-ok` to be green, and look at what the PR does to
  `supabase/`. The Supabase GitHub integration is connected to production and skips a PR that has no
  change there (see the [merge and push rules](HOSTED-RELEASE-OPERATIONS.md#merge-and-push-rules)).
- **Before any push to a branch with an open PR:** check that auto-merge is off. PR #286 merged by
  itself on 2026-12-15 because auto-merge was on and a push turned `tests-ok` green.

## 3. Next tasks, in order

> Historical (2026-11-15). The current agent queue is §0 "Genuinely open"; AGENTS.md points there. Owner-only rows here still stand unless §0 says otherwise.

| # | Task | Who | Done when |
|---|---|---|---|
| 1 | ~~Enable Actions; confirm `Tests / tests-ok` (with `e2e`) is green~~ **Done 2026-11-15**: run 43719512582 on `main`, all jobs green | owner | ✅ |
| 2 | **EP16-T03 devices.** **Emulated: done** (WebKit iPhone 13 + Pixel 7 projects in CI, `devices.md`). Still open: real phones, using the checklist in `devices.md` | owner | Real-phone table in `devices.md` filled |
| 3 | ~~EP14 real-model run~~ **Done 2026-11-15**: qwen2.5:7b on the RTX 4070. Test ok, review validated in 8 s, ask in 2.8 s; reasoning quality weak (`devices.md`) | none | ✅ |
| 4 | **EP10-T04 second movement** (hinge or lunge). Record 3 short clips on a phone first, then tune thresholds against them. | agent, after clips exist | Rep count within ±1 on the 3 clips |
| 5 | Report the upstream a11y baseline (`a11y.md`: label-in-name on /home, /plan, /stats) to DuarteSantos8/openGym. Drop each baseline entry once fixed upstream. | owner | Upstream issue linked in `a11y.md` |
| 6 | Manual a11y: VoiceOver/TalkBack, 200 % text, keyboard through the 3D map list | owner | Notes in `a11y.md` |
| 7 | Native-speaker review of the machine-translated strings (cs, da, fa, id, lt, vi + EP13 labels, the twelve EP24-T03 strings in all packs, and all 49 glossary entries in each pack including the derived Swiss German text) | reviewer | Reviewer named in a PR |
| 8 | EP09-T03 (apply a progression rule to a routine). Only if users ask for it. | none | none |
| 9 | EP15: start only after a licensed PT reviewer is named in writing | none | none |
| 10 | **Read the 56 draft exercise guides** in `frontend/src/content/exercise-guides.js`; correct them or set `review: 'reviewed'` with a name and date (ADR 0012). Then the 36 remaining distinct routine exercises (EP23-T03) | owner, then agent | No guide is `draft` that the owner has read; `lib/exercise-guide.test.js` passes |
| 11 | Named review of the eight EP24-T03 Learn sessions prepared on `next/EP24-learn-sessions`, EP24-T01 (the glossary on more screens), the remaining exercises of EP23-T03 | agent | Per the plan's acceptance column |
| 12 | Cloud, owner's dashboard steps (`supabase/README.md`, "What only the owner can switch on"): leaked-password protection, custom SMTP, the email templates' links, the OAuth server for ADR 0013, `APP_ORIGIN`, and the cloud build's three variables in Vercel | owner | Sign-up and reset emails arrive; the API's "Sign in with Ironvane" completes on a preview |
| 13 | EP18-T04 (media manifest) and EP26-T01 (mannequin demos). The squat rig (E5a) merged in #130; the eight draft E5b examples await independent and named movement review | agent | Before any live Stripe key |

## 4. Environment (WSL2 Ubuntu)

```bash
source ~/.nvm/nvm.sh                     # Node 22 locally; CI uses Node 26
cd ~/dev/og-<name>/frontend              # one git worktree per branch
npx vitest run --maxWorkers=8            # full suite; default workers flake under CPU load
npm run build                            # also stages MediaPipe (prebuild)
npx vitest run scripts/check-bundle-syntax.test.mjs   # Safari 15.5 guard: run before every push
npm run test:e2e                         # Playwright + axe; starts API and preview itself (needs a build)
```

- **E2E in WSL:** WSL can't run browsers (missing libs, no `sudo`). Run the E2E specs from Windows against servers started in WSL:
  ```
  E2E_BASE_URL=http://localhost:4173 E2E_CHANNEL=chrome npx playwright test
  ```
- **Seeding a guest:** a guest's state is only written on its first change. `e2e/fixtures.mjs` → `enterAsGuest(page, workouts)` handles that.
- **WSL restarts sometimes**, and that clears `/tmp`. Keep logs under `~/dev/.ogtools/`.

## 5. Rules (unchanged)

- **PRs and merging:** draft PRs on the fork only, with `--repo sorensadrgit-art/openGym`; never upstream. Nothing is merged without the owner.
- **Charter:** local-first; no telemetry; no third-party runtime calls (every E2E test fails on an external request); AGPL; respect media licences.
- **Before every push:** scan the diff for absolute personal paths, emails and secrets, because the fork is public.
- **Dependencies:** a new one must pass `check-bundle-syntax` (Safari 15.5). Pin the last compatible version (three 0.178.0) or strip the call with a build plugin that fails loudly.
- **Accessibility:** never add an a11y baseline entry for a screen this fork changed. Fix it instead.

## 6. Resume prompt for a coding agent

> Repo: `sorensadrgit-art/openGym`. Read `AGENTS.md`, then `docs/next/NEXT-STEPS.md`. Take the first unfinished task in section 3 that an agent can do. Create a worktree from `main`. Write the tests first. Then run the full suite with `--maxWorkers=8`, the build, `check-bundle-syntax` and `test:e2e`. Open a draft PR on the fork with a body that says what was verified and what wasn't. Follow section 5. Stop and ask before anything irreversible.

D2 follow-up bundles the 13 training-screen definitions for offline use and leaves the full Learn library on demand. The full-screen accessibility check covers Workout, Plan and Progress.

Coach App Help now shows when to retry after a daily limit. Check this on the hosted preview after merge.

D3 prepares a short Beginner Settings root; full search, App help and Account stay available. The two new navigation labels in all locale packs await native review.

- **11.02h, Learn ladders.** Cloud browser coverage follows progress across account linking, reload, a clean second browser and sign-out. Hosted and physical-device verification remain open.

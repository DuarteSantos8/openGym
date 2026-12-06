# Automatic reps from wrist motion (design note)

Status: Phase 3 implemented behind the off-by-default setting, in review. The three choices below
were accepted: keep the existing Apple Health workout session, the four exercises, and the
Settings -> Apple Watch switch. Real-watch accuracy and battery data are still missing; see
[Limits](../WATCH_AUTO_REPS.md#limits).

## The problem

Today a set on the Apple Watch is logged one of two ways: the lifter taps Done on the set page,
or the phone ticks it. Both are fine for a few sets. They are tedious for a five-set session,
and they are the reason people prop a phone on a bench or wear a second app on the wrist.

This note proposes an optional, off-by-default feature: during a normal openGym workout, the
watch uses its own motion sensor to count reps for a small set of supported strength exercises,
the lifter reviews the count, and the confirmed set travels through the existing watch, phone
and server paths. Manual logging stays exactly as it is.

It is not a replacement for the watch UI, not a new workout session, and not a claim of
Motra-level breadth. It is one input method for four lifts, with an honest "I could not count
that" path.

## What already exists (verified)

| Area | Path | What it does today |
| --- | --- | --- |
| Watch app | `frontend/ios/App/Watch/` | SwiftUI screens, `SessionStore.swift` keeps the session, sends events, drains the snapshot |
| Watch logic | `frontend/ios/App/WatchCore/Sources/WatchCore/` | Pure Swift: `SessionCore` (snapshot merge, tick, next, finish), `Outbox`, `RestMath`, `SetNav`, `SnapshotOrder` |
| Watch session | `frontend/ios/App/Watch/WorkoutManager.swift` | The only `HKWorkoutSession` on the watch, one `HKLiveWorkoutBuilder`, live heart rate, Apple Health save, sync id `opengym-w-<wid>` |
| Phone bridge | `frontend/ios/App/App/WatchBridgePlugin.swift` | `WatchConnectivity`, the on-disk event queue, snapshot stamps |
| Phone protocol | `frontend/src/lib/watch-sync.js` | Snapshot build, event apply, idempotence, outbox acks, rest rules, protocol 2 |
| Workout state | `frontend/src/lib/workout-model.js`, `frontend/src/lib/supersetFlow.js` | Set modes, per-side sets, drop sets, rest-pause, superset turns |
| Finish | `frontend/src/lib/finish-workout.js` | Reduces a session to the saved workout, records, session end |
| Health (phone) | `frontend/src/lib/health-sync.js` | Apple Health / Health Connect writes, dedupe by openGym id |
| Sync | `frontend/src/lib/sync-merge.js`, `api/sync-stamps.js` | Field-by-field merge behind the 409 retry; per-key stamps for settings |
| Watch settings | `frontend/src/lib/watch-settings.js` | Per-phone watch prefs in `gym_watch_v1`, sent as `settings` in every snapshot |

The important finding: **there was no CoreMotion code in the app before this feature.**
`Watch/Motion.swift` is SwiftUI animation (fades and the 3-2-1 ring), not the motion sensor.
`Watch/RepSensor.swift` is now the only CoreMotion code, so the sensor layer is additive, not a
change to an existing one.

The second finding: **there is already exactly one workout session.** `WorkoutManager` owns it
on the watch; `PhoneWorkoutPlugin.swift` owns the iPhone's session and the two are mutually
exclusive (docs/MOBILE.md explains the handshake). The feature must reuse `WorkoutManager` and
must never create a second `HKWorkoutSession`.

### Current watch behavior (Phase 1)

This is what the feature must preserve, function by function.

**Start a routine.** `HomeView` lists `ready.today` and `ready.others` from the snapshot. A tap
runs `SessionStore.start`, which asks the daily check-in first when it is due; answering it runs
`finishCheckin`. Either way the workout goes through `weighInOrCountIn` and `countIn` to `begin`.
`begin` makes the `wid = "watch-" + UUID`, calls `SessionCore.start` with it, and sends the
returned `start` event with `routineIds`, `wid` and `at`. `SessionStore` also calls `WorkoutManager.start` for the one
Apple Health session. A routine started on the phone arrives as `active` in the snapshot and does
not send a `start` from the watch.

**Advance an exercise.** `SessionCore.next(after:entry:set:)` decides where the set page goes:

- a per-side set with a side still open stays on the same exercise and starts no rest;
- a superset (`group`) goes to the next exercise of the group in turn, with a rest only after
the last member of a round;
- otherwise it stays on the exercise while another set is open, then goes to the next entry with
an open set, and after the last one to the Finish page (`index == entries.count`).

**Log a set.** `SessionStore.completeSet` takes the crown's weight and reps (or the held seconds),
builds the set with `SessionCore.tick`, and sends the `setDone` event *before* it assigns the new
state, so a crash between the two cannot lose the phone's copy. `tick` writes `w`, `r`, `sec`, the
row's `at` on the phone's clock (`at - off`), `sid` and an optional `restEnd`, and keeps a pending
copy keyed by `sid` so a stale snapshot cannot undo the tick. The event it returns keeps the
unmodified watch-clock `at` and `off`. The phone applies it through
`watch-sync.js` `applyEach`, and `Workout.jsx`'s `setDone` runs the screen's own toggle, which
starts the rest and does the high-water mark.

**Rest.** A tick may start a rest (`restEnd`). +15, -15 and Skip go through `SessionCore.rest` and
a `rest` event; the phone and watch follow only the newer `restAt` (protocol 2), so a late
snapshot cannot restart or undo a rest. The watch's countdown is `RestMath` plus `SessionStore`'s
`startRest`/`closeRest`/`restOver`; the phone's native rest alarm and Live Activity follow the
same events while its page sleeps (`WatchCore/PhoneRestAlarm.swift`, `RestAlertPlugin.swift`).

**Offline.** `Outbox` (150 lines of pure logic) stores every event on the watch before sending
it. An event leaves only when the phone acks it. The iPhone native side keeps the queue in
`Application Support/watch-events.json` even when its page is not loaded; the page drains it,
applies each id once, saves, then acks. Resends are therefore safe and duplicate-free.

**Merge.** A watch set lands in the active workout; saving that workout runs `stampWorkout`
(`log-workout.js`, `sync-merge.js`), which gives it `_ts` and per-field `_f` stamps, so
`sync-merge.js` keeps the watch's set against another device's older copy. `api/sync-stamps.js`
`stampPut` applies the same rules to a writer that does not stamp, so an older phone that
reconnects with an older copy does not drop the watch's set. A 409 merges the two copies; it does
not replace one with the other.

**Apple Health.** `WorkoutManager` owns exactly one `HKWorkoutSession` and one
`HKLiveWorkoutBuilder` on the watch, started when a workout starts and ended on finish or
discard. It saves the workout with `HKMetadataKeySyncIdentifier = opengym-w-<wid>`, and the
phone's post-hoc write skips that id, so one workout produces one Health workout. The phone's
own session (`PhoneWorkoutPlugin`) is used only when no watch is taking the workout.

**Finish.** `SessionStore.finish` calls `SessionCore.finish` and sends `finish` (or `discard`)
with the watch's end time. The phone runs its own `finishWorkoutNow`, which reduces the session
through `buildCompletedWorkout`; `finish-workout.js` uses the sets' `at` times to decide when the
session really ended. Apple Health is ended by `WorkoutManager.end(save:)`.

A correction on the watch uses the same path: `SetFix.correct` sends one more `setDone` with a
later `at`, and the phone's `Workout.jsx` handler already treats it as an overwrite. None of the
current behavior needs to change for auto reps; the feature produces the same `setDone` a finger
produces.

## Phase 1 evidence

| Observed in the repository | Inferred | Unknown |
| --- | --- | --- |
| The watch app, `WatchCore`, `WatchBridgePlugin`, `watch-sync.js`, `workout-model.js`, `supersetFlow.js`, `finish-workout.js`, `health-sync.js`, `sync-merge.js` and `api/sync-stamps.js` exist at the paths above; line counts and exports were read | The feature can reuse the `setDone` type and `SetFix.correct`, because the phone already treats a later `setDone` as an overwrite; only optional fields are added | Whether real wrist motion separates the four exercises well enough; no labelled data has been collected or licensed for this project yet |
| `WorkoutManager` owns the only watch `HKWorkoutSession`; `PhoneWorkoutPlugin` owns the iPhone's; no CoreMotion anywhere | A workout session is required for background motion, so auto reps depend on Apple Health being on | Whether a raw `CMMotionManager` stream prompts for permission on watchOS 10; whether App Review accepts a discard-only session if the dependency is lifted |
| `SessionCore.tick` sends `setDone` before saving state; `applyEach` applies by id once; `sid` names the row; `SetFix.correct` sends a later `setDone` | The event path is idempotent and already supports corrections, so the feature needs no new event type | Whether a 4 s stillness window is the right set boundary for real lifters |
| `settingsForWatch` is spread into every snapshot; Wear OS uses `ignoreUnknownKeys`; Garmin uses a settings whitelist | Adding one optional `settings.autoReps` key and two optional per-set markers is backward compatible | Whether a new watch's status version is enough to tell the phone the feature is supported |
| `watchSet` sends only `w`, `r`, `sec`, `done`, `warmup`, `sid`, `at`, `sides`, `band` and `m`; `SetRow` has no type or cluster | The straight-set gate needs `kind`/`cluster` in the snapshot and `SetRow`; Swift `Codable` ignores unknown keys, so old watches are unaffected | Whether any watch build has a custom decoder that rejects unknown keys (none was found) |
| A saved workout is stamped by `stampWorkout`; `sync-merge.js` merges edited workouts by `_ts`/`_f`; `api/sync-stamps.js` stamps an unstamped writer | The 409 merge keeps a watch's set; no server field or migration is needed | Whether a 409 during a very long offline watch session can lose the rest clock (the rest clock is local, so no) |
| Apple Health writes use `opengym-w-<wid>` and the phone skips its post-hoc copy | Auto reps will not create a duplicate Health workout as long as they use the existing session | Battery cost of 50 Hz device motion during a real 30 minute session |
| The watch strings are generated by `frontend/ios/ci/watch-strings.mjs` into 26 `.lproj` files; the header says to change the script, not the generated files | New watch-only words belong in the script's `OWN` table, and app words it already has should be reused through `FROM_APP` | How much of the review copy can reuse existing app words, so the watch-only translation burden stays small |

Motra was not observed. The public help pages and one public review describe visible behaviour; they
are vendor/reviewer claims, not measurements, and they say nothing about the algorithm that can be
verified here.

| Motra behaviour | What the public material says (vendor/reviewer claim) | Status |
| --- | --- | --- |
| Workout start | Start on the watch or the phone; the session mirrors on both; for auto-detected exercises, start exercising and reps and weight appear on the watch | Documented, not observed |
| Recognition | Wrist motion alone; 470+ exercises (180 on the free tier); a minimum of 3 reps; a public review reports detection about 5 s after starting; accuracy improves over about 5 workouts | Documented/reviewed, not observed; algorithm Unknown |
| Pauses | Auto-detection can be turned off for one workout or by default; heart rate, calories and workout time keep running | Documented, not observed |
| Corrections | Confirm the set and adjust the weight; rep and exercise errors can be corrected after the set; a public review describes a candidate list when detection misses | Documented/reviewed, not observed |
| UI | Reps and weight on the watch during the set; swipe for the exercise log; review on the iPhone | Documented/reviewed, not observed |
| Failure cases | Minor errors during the learning phase; the vendor lists factors that affect detection but publishes no per-exercise accuracy | Documented, not observed; per-exercise accuracy Unknown |

**Motra summary.** Observed: none. Inferred: the vendor and reviewer claims above. Unknown: the
algorithm, sensors, sample rate, training data, per-exercise accuracy and battery impact.

REA was later configured outside this repository for the Freebuff client only; "REA
investigation" below records that setup. It was used on this project's own compiled
`WatchCoreTests` binary, not on Motra. No Motra installation or authorized device was provided
here, so no Motra binary or runtime behaviour was examined; REA inspects binaries and apps, not
the sensor behaviour of a watch on a wrist.

## Rules that constrain this feature

Read from the repository's own documents:

- **Dependency-light is a hard constraint.** No new npm packages in `frontend/` or `api/`. On the
  watch, only Apple system frameworks (CoreMotion, HealthKit, WatchConnectivity).
- **New frontend files are `.ts`/`.tsx`, strictly typed** (`docs/dev/TYPESCRIPT.md`). The existing
  watch bridge files are JavaScript and stay JavaScript until they are converted; a new helper
  would be `.ts` with a test beside it.
- **Anything that decides or reads back logged training data is a pure helper with a unit test**
  (`CONTRIBUTING.md`). Watch logic is pure Swift in `WatchCore` with Swift tests.
- **The watch protocol is shared with Wear OS, Garmin and old clients** (`docs/WATCH_SYNC.md`).
  Changes must be additive and must not require a new phone or server.
- **Strings go into every locale**; `check-locales.mjs` and `check-source-strings.mjs --strict`
  must pass, and the pt-BR fingerprint test must be refreshed when its inheritance changes.
- **Plain human text, no em dashes.** No `CHANGELOG.md` edits, no `data/`, no `catalogue/media/`,
  no generated files by hand.
- **AGPL-3.0 with a CLA.** Any borrowed code or data must be licence-compatible and noted in
  `NOTICE.md`. Motra is a behavioural reference only, never a source of code, weights or data.
- **Modules** (`docs/MODULES.md`): decide whether this is a module or a setting. This is a
  setting under the existing Watch module, off by default (see "Opt-in").
- **If the API changes, `api/openapi.yaml` and its tests change.** This proposal does not change
  the API, so they do not.

## The first four exercises

The list is deliberately short. A wrist sensor sees the hand, not the muscle. These four have
large, repeatable wrist paths, and the first three have gravity signatures that a rule-based
detector can try to separate before anyone trains a model. The row is the least certain of the
four and the first candidate to drop if the data does not support it.

| Catalogue id | Exercise | Signal the wrist actually sees | Why it is in the first slice | Most likely confusion |
| --- | --- | --- | --- | --- |
| `0031` | barbell curl | Forearm rotates about the elbow through roughly 90 degrees; the wrist rises toward the shoulder and the gravity vector rotates with the forearm | Large range, slow tempo, a clear top and bottom, a rest position unlike the rep, and both arms move together | An EZ-bar curl or a dumbbell curl done with both arms has the same path; an alternating dumbbell curl does not, and stays manual in v1 |
| `0334` | dumbbell lateral raise | Wrist travels out and up in the frontal plane; shoulder abduction rotates the gravity vector sideways | The lateral direction is distinct from the sagittal lifts; the top pause is easy to see | Front raise and upright row; both move the wrist up but not out |
| `0405` | dumbbell seated shoulder press | Wrist starts near shoulder height and travels overhead; a strong vertical acceleration reversal at the top and bottom | The wrist goes above the shoulder, which curls and rows do not; seated removes leg drive | Overhead triceps extension (elbow, not shoulder) and the top of a lateral raise |
| `0027` | barbell bent-over row | The wrist travels toward the torso while the elbow flexes, over a shorter, more horizontal path than a curl; the forearm stays closer to horizontal at the bottom | It is a common lift and the planned context supplies the posture the wrist cannot see | A curl done with a bent-over torso, and a deadlift or Romanian deadlift with little elbow flexion; this is the weakest of the four and needs the most data |

All four are counted as **bilateral** reps: both arms move together. The detector cannot tell a
bilateral rep from an alternating one. If a bilateral entry is done one arm at a time, the watch
counts only the arm it is on, so the count is about half; Review shows it and the lifter can
adjust or discard. Per-side entries are excluded by the existing `sides` field, and the setting
copy says "both arms together". A true one-arm path is a later slice with its own left/right
aggregation rule; the dumbbell curl is the first thing to add once there is data.

Deferred on purpose:

- **Bench press (`0025`)**: the bar constrains the wrist, and the wrist moves little relative to
  the torso. The signal is there, but it is smaller and needs data before it earns a place.
- **Air squat (`3948`)**: the wrist mostly translates with the whole body. That is detectable,
  but it overlaps with standing up, sitting down and walking, which is exactly where a false
  positive is worst. It needs a body-worn reference or a much better walking gate.
- **Deadlift, machines, cables, unilateral dumbbell rows**: wrist paths overlap the four above or
  depend on a machine handle. Unilateral work also needs a left/right aggregation rule that the
  first slice should not invent.

The list can grow only with measured evidence. The acceptance gate is in "Validation".

## Recognition mode: planned exercise as context, classification as a check

Three options:

| Mode | How it works | Strength | Cost |
| --- | --- | --- | --- |
| Planned only | The current entry says "curl"; the detector only runs the curl template | Highest precision, simplest, least battery | A wrong plan or a swapped exercise either counts nothing or counts the wrong movement; no way to notice |
| Open classification | Classify every rep among all supported exercises, ignore the plan | Flexible; can notice a swapped exercise | More false positives, more compute, and it invites a 470-class promise the project cannot keep |
| **Hybrid (recommended)** | The planned entry selects the template and the arming rules. A small classifier scores the four supported classes as a check. A confident mismatch pauses and asks; it never switches by itself | Precision of planned-only, plus an honest "this does not look like a curl" path | One more score to calibrate; the classifier is only a check, so a bad score can be ignored safely |

The hybrid is the recommendation. The planned exercise is context, not a hard lock: if the user
is doing lateral raises while the plan says curls, the watch should say so rather than silently
logging lateral raises as curls. But the switch is the lifter's decision, because exercise
selection is the plan's job today.

The classifier is a rule-based scorer, not a neural model. It uses per-exercise gates (forearm
elevation from the gravity vector, frontal versus sagittal dominant axis, range, period and
waveform shape) and returns a score in 0 to 1 plus the best class. It does not claim to know
the trunk angle, which a wrist sensor cannot see. This is reproducible, testable on synthetic
signals, and has no training-data licence problem. A model is a later decision, only if
consented data supports it and the licence is compatible.

## How the detector works

All of this runs on the watch, in `WatchCore`, as pure Swift over sample arrays. The CoreMotion
adapter is a thin layer that feeds it.

### Samples

- `CMDeviceMotion` at **50 Hz**. The watch's device motion already fuses accelerometer and
  gyroscope; `userAcceleration` is gravity-free, `gravity` gives the wrist orientation, and
  `rotationRate` gives the turn.
- A **6 s rolling buffer of full samples**, enough for a slow rep and its baseline.
- No raw sample is written to disk, sent to the phone, or logged. The buffer is overwritten.

### Pre-processing

1. Project `userAcceleration` onto the gravity vector with a dot product. This keeps the part of
   the motion along gravity, not along the forearm: with a horizontal forearm the retained
   acceleration is vertical. It removes the arm's absolute heading; no attitude quaternion is
   needed.
2. Remove slow drift with an exponential baseline (alpha **0.02**) and smooth sensor jitter with
   a low-pass (alpha **0.25**). The implementation does not run a fixed 0.2 to 4 Hz band-pass;
   those two filters leave the rep cycle while rejecting the slow shift and the fine noise.
3. Keep the filtered scalar along gravity, the lateral magnitude, the rotation-rate magnitude
   and the elevation (`-gravity.y`). The vertical/lateral ratio is one of the strongest features.

### Rep segmentation

A rep is a positive-to-negative-to-positive cycle, not a single peak:

- Find the threshold as `max(0.05, median * 0.9)`, where `median` is the median absolute
  filtered signal over the last 5 s. There is no MAD term in the implementation.
- Refractory period **350 ms**, minimum rep length **0.6 s**, maximum **4.2 s**.
- Require symmetry of at least **0.25** between the two halves. A held stretch at the top is a
  pause, not a second rep.
- Reject the walking-shaped cycle and a half-cycle much smaller than its partner (a twitch, a
  shift, putting the weight down).

The output is a `Rep` with start, peak, end, amplitude, period and the features below.

### Features and scoring

Per rep, compute:

- the vertical and lateral energy, and the vertical/lateral ratio;
- forearm elevation from `-gravity.y` (whether the hand is above the elbow, and roughly overhead);
- the mean rotation-rate magnitude;
- rep amplitude and period;
- symmetry between the two halves.

The per-exercise gate returns a score. A score is not a probability; it is a bounded match
score. The constants below are provisional and uncalibrated until consented sets have been
measured. The detector constants live in `RepCounter` and the scoring constants in
`RepClassifier`, so a device test can change them without touching the state machine:

- **Good** at **0.80** or above;
- **Check** at **0.60 to 0.80**;
- **Unsure** below **0.60**.

These are review labels, not a gate: a count below 0.60 still reaches Review and is shown as
"Unsure", with the same Log and Discard actions. A low score never filters a set out. These
numbers are provisional and are not a claim about accuracy.

### Set boundaries

- **Open the set** after two reps within **4 s**. The first rep is a candidate that is not shown;
  the first two reps are included in the count, so a five-rep set reads five, not three. One
  stray movement does not open a set.
- **Set end** after **4 s** without a rep, or when the lifter taps Done. A rack spike can end it
  sooner. Done while counting ends detection and opens Review; it never calls the manual
  `completeSet` with the planned reps.
- A set with fewer than two detected reps does not open by itself. Done still opens Review with
  the one rep, and the Reps stepper is right there. This is the heavy-single case.
- **Review** appears with the count. Nothing is sent to the phone yet.
- **Rest starts after the set is confirmed**, not at the last rep. That keeps a discarded set
  from starting a rest nobody earned. The cost is a few seconds of delay; the review is quick.

Detection runs only on a **straight work set**: `entry.mode` is `reps`, the row has a `sid`, there
is no `warmup` flag, `kind` is nil (not a drop set or rest pause), there is no `cluster`, there are
no `sides` or `sideUp`, and (in v1) the entry is not part of a superset `group`. Warm-ups, drop
sets, rest-pause and cluster sets, per-side sets and supersets stay manual. A drop set's sub-sets
would otherwise be one set, and a warm-up would otherwise count as work.

The state machine, including every input the first implementation must handle:

| State | Input | Next state | Output |
| --- | --- | --- | --- |
| manual | the setting is off, the Watch module is off, Apple Health is off, the entry is not one of the four, or the row is not a straight work set | manual | none; the existing set page and keypad work as today |
| idle | a supported straight work set is current, the workout is running, auto is not paused | candidate on the first rep | none yet; the Auto badge is shown |
| candidate | a second rep within 4 s | counting | the count starts at 2, and the first two reps are included |
| candidate | 4 s without a second rep | idle | none; the stray rep is forgotten |
| candidate | Done | reviewing | Review with the one rep |
| counting | another rep | counting | count + 1 |
| counting | 4 s without a rep, or Done | reviewing | Review with the count so far |
| reviewing | Log set | logged | one `setDone`; the rest starts |
| reviewing | Reps stepper, then Log | logged | one `setDone` with the corrected count |
| reviewing | Discard | discarded | none; back to the set page |
| reviewing | Change exercise -> another supported entry with an open straight work set | logged | one `setDone` for that entry's next open straight work set; entries with no open straight work set are not listed |
| reviewing | the snapshot moves to another entry, or the workout ends | discarded | none; the candidate does not land on the wrong exercise |
| any | a rest starts | resting | sensor stops; no detection during rest |
| resting | the rest ends | idle | sensor starts only if the current entry is still supported |
| any | the phone pauses the workout (`pausedAt`) | paused | sensor stops; an open review is discarded |
| paused | the phone resumes | idle | sensor starts if the current entry is supported |
| any | the classifier is confident of another supported class for three reps | prompt | ask "Still training?"; no event |
| prompt | Keep going | counting, or candidate with one rep | the quiet window restarts on the next sample; sensor continues |
| prompt | Stop auto | manual | sensor stops for the rest of the workout |
| any | `WorkoutManager` loses the Health session | manual | sensor stops; the next set or rest that starts a new session can arm it again |
| any | Stop auto, or the motion sensor cannot start | manual for the rest of this workout | the sensor stops; the saved session keeps the stop across a relaunch, and a motion failure shows its notice once |
| any | the setting is turned off mid-workout | manual | none; the sensor stops |
| reviewing | the watch app is killed | idle once restored | the unconfirmed count is lost; the eligible set arms again |

A review left open does not start a second set. Detection is paused until the lifter resolves it,
and a snapshot that moves the workout on dismisses it as discarded. "Stop auto" and a motion
sensor that cannot start are kept in the watch's `SessionState` for the rest of the workout, so a
relaunch does not restart counting or repeat the notice; both clear when the workout ends.

### Who owns what

- `Watch/RepSensor.swift` starts and stops `CMMotionManager`, forwards `[RepSample]`, and does no
  interpretation.
- `WatchCore/RepCoordinator.swift` is pure. It owns the count, confidence, state and review, and
  returns `.show(RepReview)`, `.dismissReview`, `.log(RepDraft)`, `.askMismatch`, `.haptic` or
  `.stopSensor`. A `RepDraft` carries only `wid`, `entry`, `set`, `sid`, `reps` and `lastRepAt`;
  it does not build the event.
- `SessionStore` owns the workout, the event send, the rest, the Health session, haptics and
  navigation, and it is the only place that plays a haptic. On `.log(draft)` it calls
  `SessionCore.tick` with the draft's numbers and time, sends the resulting `setDone`, and starts
  the rest. On `.show` it presents the review; on `.haptic` it plays it.
- `Watch/RepReviewView.swift` is a modal sheet over `SetPage`, not a new `SessionTab`. It has Log
  set, the count stepper, Change exercise, Discard and Stop auto. A rest stops detection and
  discards an open review, so a review never sits over a running rest; Log lets the existing rest
  rules start the next one. The set page's Done forwards to the coordinator while it has a
  candidate or is counting; otherwise it runs `completeSet` as today.

### Exercise transitions

The detector only runs while the current entry is one of the four and its mode is `reps` (not a
hold, cardio or distance row). When the phone moves to another entry, the snapshot's `active.cur`
moves the watch to that entry as it does today; detection stops and restarts on the new entry if
it is supported.

If the classifier is confident (0.80 or above) that the motion is another supported class for
three consecutive reps, the watch pauses and asks "Still training?" with **Keep going** and **Stop
auto**. It does not switch the exercise. Switching is a plan change, and the plan belongs to the
phone. The lifter can switch on the phone; the next snapshot moves the watch.

### Rest and walking

Detection is stopped during a rest, so walking around the gym during a rest cannot add reps.
Inside a set, the walking gate rejects a steady 1.4 to 2.2 Hz vertical cadence with low wrist
rotation and low lateral energy. That gate is deliberately conservative: it may reject a very
fast, sloppy set, which is better than counting a walk to the water fountain.

## Confidence, review and correction

Uncertain motion is never silently logged. That sentence decides the UI:

1. The watch counts silently. It shows a small "Auto" badge on the set page so the lifter knows
   it is listening.
2. At set end, it shows **Review**: the count in large type, the exercise name, a confidence word
   ("Good", "Check", "Unsure"), a **Reps** stepper, and the actions **Log set**,
   **Change exercise**, **Discard** and **Stop auto**.
3. The **Reps** stepper corrects the count before it is sent.
4. **Log set** sends one `setDone` with the same fields a manual tap sends. The rest starts.
5. **Discard** sends nothing and returns to the set page. The false detection never reaches the
   phone.
6. After logging, the existing set fix path is the correction path: the rest screen's **‹** opens
   the set just logged while the rest runs on; the set page's **‹** does the same for a set in the
   current exercise, and a completed exercise opens from the Overview. If the Overview opens an
   open warm-up before the logged set, **›** steps forward to the logged work set; **‹** can open
   an earlier logged set, so it is not the correction control there. **Save** sends another
   `setDone` with a later `at`. The phone's set menu has Remove set (`removeSet`, protocol 2) for a
   set that should not exist at all.
7. **Change exercise**, on the review sheet, lists the supported exercises already in the current
   workout that have an open straight work set. Picking one logs the same count to that entry's next
   open straight work set, and the exercise list itself does not change. When no other supported
   exercise has an open straight work set, the action is disabled; the count is never attributed to
   the wrong lift.
8. **Switch to manual** is on the review sheet and the mismatch alert: **Stop auto** stops
   detection for the rest of the workout, so the watch does not fight a lifter who has decided to
   log by hand. The review's **Reps** stepper is the way to correct or enter a count; the set page
   keypad does not stop a candidate or a count from reaching Review.

There is no duplicate set and no duplicate Health workout:

- one event per confirmation, with one `id`; a correction is a later event for the same row;
- the event names the row by `sid`, so a snapshot from before the tick cannot move it;
- a retry is applied once by `applyEach`'s applied-id list;
- Apple Health is still written by the one `WorkoutManager` session, with the one
  `opengym-w-<wid>` sync id; motion never touches HealthKit.

## Backward compatibility: no new event type, only optional fields

This is the smallest compatible shape I could find.

### The event

Auto reps **reuse `setDone`**. The watch sends `wid`, `exId`, `entryIdx`, `setIdx`, `sid`, `w`,
`r`, `at`, `off`, `restEnd`, and one extra optional timestamp, `confirmedAt`. There is no new event
type and no new required field. `type` and `cluster` already exist on the phone's set; the
snapshot exposes them as `kind` and `cluster`. `confirmedAt` is transient and is not persisted on
the set. The
phone still cannot tell an auto-counted set from a tapped one once it is saved.

`at` is the **last detected rep's time** on the watch clock, not the confirmation time. `off`
moves it onto the phone's clock. The review delay therefore does not stretch the workout or move
the set in `finish-workout.js`'s session end. `confirmedAt` is the **confirmation time on the
watch clock**, present only on an auto set that starts a rest. `restEnd` is `confirmedAt` plus the
planned rest (watch clock), or 0 for none, because the rest really starts after the lifter
confirms. The phone's rest clock, the `restAt` that `restAtFor(wid)` reads and protocol 2
compares, is written from `confirmedAt`, not from `at`: `applyRestStep` gets `confirmedAt` as its
stamp while the set keeps `at`. `phoneClock` subtracts `off` from both. A correction later uses
`SetFix.correct`'s later `at`, as today.

`SessionStore.completeSet` passes `confirmedAt` into `SessionCore.tick`; the pending tick stores
it too, so a crash between the send and the state save cannot lose the rest stamp. `watch-sync.js`
`extraOf` carries it to the workout screen; `Workout.jsx`'s `setDone` destructures it and passes
it to `applyRestStep` as the rest stamp, while `at` still goes to the set. The `ensureSet` path
uses it for the rest stamp too. The manual tick path omits it.

Why not add `auto: true` or a confidence field to the event? Because the phone would have to
preserve it to make it useful after the session, which means a new set field, a new merge rule,
a new API shape and a new sync stamp. None of that is needed for the feature to work. If a later
slice wants provenance in history, it gets its own design note and its own server change.

### The setting

One optional key is added to the existing snapshot `settings` object:

```
settings.autoReps: boolean
```

It is written only when true. The watch's `WatchSettings` is `Codable` with optional fields, so
an old watch ignores it. Wear OS decodes with `ignoreUnknownKeys = true`
(`android/wear/.../Model.kt`), and the Garmin snapshot builds settings from a whitelist
(`frontend/src/lib/garmin-snapshot.js`), so neither sees it. The snapshot size impact is a few
bytes.

### The set marker

The snapshot also carries two optional fields per set, derived from `workout-model.js`:

- `kind`: `"dropset"` or `"restpause"`, absent for a straight set (`setType(s)`);
- `cluster`: `true` when `isClusterSet(s)`.

`watchSet` adds them; `SetRow` (`WatchCore/Model.swift`) gets optional `kind` and `cluster`. Old
watches and Wear OS ignore both (Wear decodes the shared snapshot with `ignoreUnknownKeys`), and
Garmin builds its own snapshot from a whitelist. This is what makes "straight work set" decidable
on the watch: `kind == nil`, `cluster != true`, `warmup != true`, `sides == nil`, and
`entry.group == nil`. Without these two fields the core gate in this design would not be
implementable; they expose data the phone already stores, so no migration is needed.

### What each side does

| Side | Behaviour |
| --- | --- |
| Old Apple Watch app (1.4.6 and earlier) | Receives `settings.autoReps` and the per-set `kind`/`cluster`, ignores the unknown keys, never detects anything. No new events. Exactly as today. |
| New Apple Watch app, old phone (1.4.6) | The old phone never sends `autoReps`, so the feature stays off. If a future watch-local override sends a normal `setDone`, the old phone logs it as a normal set; it ignores `confirmedAt` and stamps the rest from `at`. Before protocol 2 it also ignores `restEnd` and counts the rest from the tick, as documented in `docs/WATCH_SYNC.md`. |
| Wear OS | Setting ignored; no detector; it ignores the new optional set keys; its `setDone`, rest and outbox paths are untouched. |
| Garmin | Setting dropped by the whitelist; no detector; snapshot and events untouched. |
| Zepp OS relay | Separate relay, no snapshot setting of this kind; untouched. |
| Deployed API | No change. The phone applies `setDone` and saves an ordinary set row with existing fields; `confirmedAt` is consumed on the phone and never reaches the API. `api/sync-stamps.js`, `api/openapi.yaml` and the 409 merge are not touched. |
| New phone, old watch | The setting exists but has no effect until the watch app is updated. The Settings page can say so when `watchStatus.version` is older, using the version the watch already reports. |

Old watches keep working, old phones keep working, Wear OS and Garmin keep working, and a
deployed server needs no migration. The additions are one optional setting, two optional set
markers and one optional event timestamp.

## Sampling, CPU, battery, latency, offline, models

- **Sampling**: 50 Hz device motion, only while a supported `reps` entry is current, the workout
  is running, the rest is not running, auto is not paused, and the app is not in review.
- **CPU**: one small ring buffer and a few hundred floating-point operations per sample. It is
  small next to the existing HealthKit workout session, but it is not free, and it must be
  measured rather than asserted.
- **Battery**: the Apple Health workout session already keeps the app alive with the wrist down;
  the sensor adds a duty-cycled stream on top. The test plan measures a 30 minute session with
  and without auto reps and reports the difference. If the difference is visible, the first
  lever is 25 Hz, then a shorter feature window. No battery claim goes in the release notes
  before that measurement.
- **Latency**: a rep is reflected in the count within a few hundred milliseconds of its peak.
  The set review appears 4 s after the last rep, or immediately on Done. The phone hears of the
  set when the lifter confirms, not when the set ended.
- **Offline**: everything is on the watch. The outbox stores the confirmed `setDone` before it
  sends, exactly as a manual tick does. Raw motion never leaves the watch, so being offline
  changes nothing about detection. If the watch app is killed before a set is confirmed, that
  candidate is lost; the manual set page is still there.
- **Models**: none in the first slice. Signal processing and per-exercise gates only. A model
  would need a licence-compatible labelled dataset and a measured gain over the gates. Motra
  describes its NKP technology as proprietary; none of it is a candidate.
- **Supported watches**: any Apple Watch the app already supports. `WatchCore` builds for
  watchOS 10, and the app target is watchOS 10.0 (`frontend/ios/ci/add-watch-app.rb`), which
  covers Apple Watch Series 4 and later. Device motion is available on all of them. The feature
  must be tested on at least one physical watch; the simulator has no meaningful motion sensor.

**The Apple Health dependency.** The watch app only keeps running with the wrist down while an
`HKWorkoutSession` is active, and `WorkoutManager.make` only creates one when the phone's Apple
Health switch is on. Auto reps therefore require Apple Health on the watch. That is not a hidden
second session and not a second Health workout; it is the session the app already uses. The
setting is disabled with an explanation when Apple Health is off, and the user docs say why. A
future slice could start a discard-only session when Health is off, but that is a separate
decision with its own privacy and App Review questions, and it is not in this proposal.

## Opt-in, permission wording and privacy

**Where the setting lives.** Settings → Apple Watch → **Count reps from wrist motion**, under the
existing Watch module. Off by default. It requires "Send workouts to the watch" and Apple Health
on the watch. It is a setting, not a new module: it adds no screen of its own, no data of its
own, and it is meaningless without the Watch module. `docs/MODULES.md` says a module is for a
whole feature area; this is one input method inside one.

**Storage.** The choice is a watch preference in `gym_watch_v1`, like the rest of
`watch-settings.js`, not a profile setting. It belongs to the phone, so a phone paired with two
watches shares the choice, and it does not sync to a laptop. The watch receives it as
`settings.autoReps`.

**Phone copy (draft, plain, no em dashes).**

- Row title: "Count reps from wrist motion"
- Footer: "The watch counts reps for four supported exercises. Motion is processed on the watch
  and never leaves it. Only the rep count you confirm is saved. This uses the Apple Health
  workout session, so the watch keeps counting with your wrist down."
- When Apple Health is off: "Turn on Apple Health to keep the watch counting with your wrist
  down."
- When the Watch module is off: the page is not shown, as with the rest of the watch settings.

**Watch permission string.** Add `NSMotionUsageDescription` to `frontend/ios/App/Watch/Info.plist`:

> openGym reads wrist motion while a workout runs to count reps for supported exercises. The
> motion stays on this watch.

watchOS may not show a system prompt for raw device motion, so the in-app explanation on the
phone is the real consent step. If a prompt does appear, it says the same thing. This must be
verified on a device, not assumed.

**Privacy statement (user docs and the setting).**

> openGym reads motion on your watch only while a workout is running and only for the exercises
> it can count. The samples stay in a short buffer on the watch and are never saved, uploaded,
> or sent to your phone or server. The rep count you confirm is saved as a normal set. Turning
> the setting off stops the sensor immediately.

No raw motion in backups, exports, the Coach, MCP, widgets, Wrapped or analytics. There is no
analytics.

## What this deliberately does not do

- It does not infer load, RPE, RIR or which side was used. Those stay manual or use the planned
  value. The watch never guesses a weight.
- It does not auto-switch the exercise. It asks, and the phone's plan decides.
- It does not count holds, cardio, distance rows or per-side sets in the first slice.
- It does not claim Motra's exercise count, accuracy or learning behaviour.
- It does not upload motion, and it does not use HealthKit motion data.
- It does not change the server, the API spec or the sync merge.

## Validation

### Unit tests (must exist before the UI)

In `WatchCore/Tests/WatchCoreTests/`:

- rep segmentation on synthetic sine waves with noise, drift and a held top;
- a half rep, a twitch and a weight-setting movement produce no rep;
- a walking cadence at 1.4 to 2.2 Hz produces no set;
- set start after two reps, set end after the stillness window, one set per stillness period;
- classifier gates on synthetic curl, lateral raise, press and row signatures;
- low confidence produces `uncertain`, not `logged`;
- a confirmed set produces exactly one `setDone`, with the row's `sid` and the right numbers;
- a discard produces no event;
- a correction produces a second `setDone` with a later `at` and no `restEnd`;
- a paused detector produces nothing until resumed;
- the state machine survives a snapshot in the middle of a candidate (the pending tick rules).

In `frontend/src/lib/`:

- `watch-settings` round-trips `autoReps`, defaults to false, and `settingsForWatch` includes it;
- `buildSnapshot` carries it only when on; the snapshot stays under the size limit;
- an old watch model (no key) still decodes the snapshot;
- `watch-sim` with protocol 1 and 2: a new watch's normal `setDone` is applied once; an old phone
  behaves as before;
- no new event type is required: `WORKOUT_EVENTS` is unchanged, and the apply chain gains only
  the optional `confirmedAt` field.

### Data and real hardware

- **No dataset has been selected or licensed for this yet.** The first slice uses synthetic
  signals and on-watch debug counters (rep times, amplitudes and scores, never raw waveforms). A
  public dataset is acceptable only if its licence permits commercial and AGPL-compatible use
  and the provenance is recorded in `NOTICE.md`; "research only" is not enough.
- Recruit consenting testers with an Apple Watch. The ground truth is a manual count from a
  partner or a video the tester keeps; the watch reports its count and timing, and its scores stay
  in an on-watch debug view. No raw motion is exported, committed or uploaded. If a later slice
  needs labelled waveforms, it gets its own consent, storage and licence review first.
- Measure per exercise: exact-set rate, mean absolute rep error, signed error, precision and
  recall for detecting a set at all, false positives during rest and walking, latency, and
  battery over a 30 minute session.
- Acceptance before expanding the list: exact-set within one rep for at least 90 percent of sets,
  no more than one false set in 30 minutes of rest and walking, and a battery difference the
  tester does not notice. These are gates, not promises; if the data says otherwise, the list
  shrinks or the feature stays in TestFlight.

### The checks CI will run

```
(cd frontend && npm test && npm run typecheck)
(cd frontend && node scripts/check-locales.mjs)
(cd frontend && node scripts/check-source-strings.mjs --strict)
node frontend/ios/ci/watch-strings.mjs && test -z "$(git status --porcelain -- frontend/ios/App/Watch frontend/ios/App/WatchWidgets)"
node scripts/build-api-docs.mjs --check        # only if openapi changed; it does not
(cd api && npm test)                            # only if the API changed; it does not
swift test --package-path frontend/ios/App/WatchCore
```

Add the `watch-strings` no-diff check to `.github/workflows/ios.yml` in the same pull request,
so a forgotten regeneration fails CI. Plus the iOS workflow for the watch app build, and a
TestFlight build for a real watch.

## What ships first (the vertical slice)

Small commits, each reviewable on its own:

1. **Pure detector and coordinator**: `WatchCore/Sources/WatchCore/RepCounter.swift` (signal
   processing, gates, set segmentation) and `RepCoordinator.swift` (the state table above, with
   no CoreMotion and no UI). `Model.swift` gains `SetRow.kind`, `SetRow.cluster`,
   `WatchSettings.autoReps` and the `SessionState` stop flag. Tests cover all of it.
2. **Sensor adapter**: `Watch/RepSensor.swift` wrapping `CMMotionManager`, started and stopped by
   `SessionStore`, gated on the setting and the Apple Health session. `SessionStore` only
   forwards sample batches and user actions to `RepCoordinator`; it does not grow detection
   logic. No UI change yet.
3. **Review UI and logging**: `Watch/RepReviewView.swift`, the sheet for the count stepper, Log
   set, Change exercise, Discard and Stop auto; `SessionStore.completeSet` and `SessionCore.tick`
   gain the optional `confirmedAt`; the only output is the existing `setDone` type.
4. **Phone setting, set markers and strings**: `watch-settings.js`, `watch-sync.js` (adds
   `kind`/`cluster` to `watchSet`, `settings.autoReps`, and `confirmedAt` to `phoneClock` and
   `extraOf`), `WatchSettings.jsx`, every phone locale, the pt-BR fingerprint. Watch-only words go into
   `frontend/ios/ci/watch-strings.mjs`'s `OWN` table in all 25 languages, app words reuse
   `FROM_APP`, then the script writes the 26 `.lproj` files. Do not hand-edit the generated
   `.strings` files.
5. **User docs**: `docs/WATCH_AUTO_REPS.md` (supported exercises, setup, limitations, privacy,
   troubleshooting), linked from `docs/README.md`. The design note stays in `docs/dev/`.

No server deploy step. The client update is a TestFlight build first, because a watch on a wrist
is the only place this can be judged.

## Draft GitHub Discussions post (Ideas)

**Title:** Optional rep counting from Apple Watch motion for a few lifts

I am working on an optional feature for the Apple Watch app: during a normal openGym workout,
the watch counts reps from wrist motion for a small set of strength exercises, you review the
count, and the confirmed set syncs through the existing watch, phone and server paths. Manual
logging stays exactly as it is. This is off by default.

The first slice would cover four exercises: barbell curl, dumbbell lateral raise, dumbbell
seated shoulder press and barbell bent-over row, all counted as bilateral reps. These have large,
repeatable wrist paths. Bench
press and squats are deliberately out until there is data; their wrist motion overlaps with
walking or is too small to trust.

The design constraints I am working with:

- no new dependencies; CoreMotion, HealthKit and WatchConnectivity only;
- all processing on the watch, no raw motion uploaded, only the confirmed rep count syncs;
- one Apple Health workout session, never a second one;
- the existing `setDone` event, one optional confirmation timestamp and two optional set markers,
  no new protocol event, so old watches, Wear OS, Garmin and old phones keep working;
- uncertain motion is never silently logged; you review, adjust or discard;
- opt-in setting, off by default, with the permission and privacy explained.

The open questions I would like maintainers' views on:

1. Is depending on the Apple Health workout session acceptable for the first version, or should
   we explore a session that never writes to Health?
2. Is a phone-side setting under Settings -> Apple Watch the right home, or should this be a
   module?
3. Are those four exercises the right first list, or would you swap one for a more common lift?
4. Is there a preferred way to collect consented test recordings without putting motion data in
   the repository?

I have a design note with the protocol details and the validation plan. I am happy to keep it
behind a flag in TestFlight until there is real accuracy and battery data.

## REA investigation

REA (`rea-agents` 7.0.0) was installed from `/tmp` with `npx rea-agents setup --client freebuff
--yes`. It registered its local MCP server in `~/.agents/mcp.json` and installed the
`reverse-engineer-anything` skill in `~/.agents/skills`; no Hopper install was approved and no agent
configuration outside Freebuff was changed. The `native-macos` provider is available for Mach-O,
plist, signature and Swift demangling work.

No authorized Motra application is installed on this Mac (`mdfind -name Motra` returned nothing), and
the local Xcode install cannot build or launch a watch simulator (`IDESimulatorFoundation` fails to
load because CoreSimulator is missing). There was therefore no Motra watch binary to inspect. As a
pipeline check, REA inspected the compiled WatchCore test binary: `list-architectures` produced evidence
`ev_c4f32dca8e48288d1af149a09a5d9dfad151390ecaf36bcf1d21063cee4dbd2d` (one arm64 slice) and
`inspect-macho` produced evidence
`ev_fd1063bfa2b9a041aa943516752152647671560440d60394a2df1c940fdc90f4` (46 load commands,
25 dependencies, 657 imports, 2765 exports, complete within the inspection view). These are
observations of our own test harness, not Motra and not the watch app.

When an authorized Motra install or a signed watch build exists, the useful first commands are
`rea project-apple-application-graph <app>` for the inventory, then `rea inspect-macho` on the
watch extension and `rea trace-native-values` or `rea trace-native-ui-action` on the rep-count
paths. Raw motion and app data must stay local and out of the repository.

## Decisions taken for Phase 3

1. Apple Health dependency: keep the existing one-session design for v1. No second session.
2. Four exercises and bilateral-only: keep the list. Other exercises stay manual.
3. Setting location: Settings -> Apple Watch, off by default.

Test data needs its own consent and storage design; the first slice deliberately exports no raw
waveforms. The phone will show an auto-counted set as an ordinary set, because adding provenance
to the saved record would require a data-model and API change.

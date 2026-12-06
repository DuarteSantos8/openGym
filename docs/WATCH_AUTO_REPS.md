# Automatic reps on the Apple Watch

openGym can count reps from wrist motion during four strength exercises. It is off by default and
you review every count before it is logged. Manual logging and the sync paths are unchanged; the
set page adds an **Auto** mark, and a **Review** sheet opens when a set is counted.

## What it counts

- barbell curl
- dumbbell lateral raise
- dumbbell seated shoulder press
- barbell bent-over row

Only straight, bilateral work sets. Warm-ups, drop sets, rest-pause sets, cluster sets, per-side
sets, supersets, timed sets and cardio stay manual. The count has no idea of load, side or effort:
you still set the weight on the watch or phone, and the count is only the number of reps.

## Turn it on

First make sure the two prerequisites are on:

1. **Settings -> Apple Watch -> Send workouts to the watch** is on. Without it the **Automatic
   reps** section is not shown at all.
2. **Settings -> Modules -> Health** is on, and then **Settings -> Apple Watch -> Apple Health**
   is on and allowed. Without Apple Health, or with permission denied, the automatic reps switch
   is disabled and its footer says what to fix.

Then:

1. Open **Settings -> Apple Watch** on the iPhone.
2. Under **Automatic reps**, turn on **Count reps from wrist motion**.
3. If watchOS asks for Motion access, allow it. If the watch cannot read wrist motion, it says so
   once and automatic reps stay off for the rest of that workout, even if the watch app restarts.
4. Start a workout that has one of the four exercises. The Apple Health workout session must be
   running; Apple Health stays a separate switch under **Settings -> Apple Watch -> Apple Health**.

The set page shows a small **Auto** mark while the watch is listening. If the mark is not there,
the set is not eligible, the setting is off, the Apple Health session is not running, the watch is
resting or paused, **Stop auto** was tapped for this workout, or the watch could not read wrist
motion (it says so once and stops for the workout).

## Log a counted set

When you finish a set, the watch opens **Review** after a few seconds without another rep. You can
also tap **Done** while it is counting. The sheet shows the number and a word about how sure the
motion check is.

- **Log set** sends the count through the same `setDone` path as a manual Done. The last rep time
  stays the set's time; the rest timer starts from the moment you tapped Log set.
- The **+ / -** control changes the count before you log it.
- **Change exercise** logs the count shown in the sheet, including any adjustment, to the next
  open straight set of another supported exercise already in this workout. The exercise list
  itself does not change.
- **Discard** throws the count away.
- **Stop auto** stops counting for the rest of this workout. The next workout starts with your
  setting again.

If the watch detects no reps, tapping **Done** logs the number on the screen and moves on, so type
the count with the keypad first. A set already logged can still be corrected: on the rest screen,
tap **‹** to open the set just logged, change the number and tap **Save**. With no rest, tap the
exercise on the Overview. Use **‹** to open the set just logged. If an open warm-up comes first,
use **›** until the logged work set; **‹** can open an earlier set and overwrite it. Then tap
**Save**. If one
stray rep does not become a set, it is forgotten after four seconds. If the motion looks like a
different supported exercise for three reps, the watch asks **Still training?** and offers
**Keep going** or **Stop auto**. It never switches the exercise by itself.

## What stays on the watch

Raw motion samples are filtered and turned into features on the watch. They are not sent to the
phone, the server or Apple Health. Only the confirmed rep count travels, as part of the ordinary
set event. The Apple Health workout still records heart rate and the workout exactly as before;
this feature does not start a second workout session and does not write rep counts to Apple
Health.

## Limits

- The thresholds are provisional and were tuned on synthetic signals, not a labelled set of real
  wrists. Accuracy and battery use on a real Apple Watch are not measured yet.
- The four lifts were chosen because their wrist paths are large and repeatable. Other exercises
  remain manual.
- A set with very small range, a very slow grind, or a lot of walking between reps may be missed
  or undercounted. Review is always there; discard is one tap.
- Apple Health must be on, because the existing watch workout session is what keeps the app
  running with the wrist down. The feature does not create another session.
- This is an iPhone and Apple Watch feature. Wear OS, Garmin and Zepp keep their existing manual
  paths and ignore the new optional fields.

## For developers

The design and protocol details are in [the design note](dev/WATCH_AUTO_REPS.md). The detection
and review logic is pure Swift in `frontend/ios/App/WatchCore/Sources/WatchCore/RepCounter.swift`,
`RepClassifier.swift` and `RepCoordinator.swift`, tested with `swift test`. The watch adapter is
`Watch/RepSensor.swift`; the phone sends the setting in the snapshot and honours `confirmedAt` for
the rest clock.

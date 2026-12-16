# Importing and exporting data

Everything here lives in the app under **Settings → Data & backup**, except plan sharing, which is on the
**Plan** screen, and a workout written down as text, which is logged from **History**.

| You want to | Use |
|---|---|
| Bring your workout history from another app | **Import from another app** (CSV or JSON) |
| Bring plans over from Liftosaur or Liftoff | **Import from another app** with the JSON export |
| Pull workouts, routines and weigh-ins from Hevy Pro | **Import from Hevy** (API key) |
| Bring body weight over from an iPhone | **Import from another app** with the Apple Health export |
| Log one workout you wrote down (a notes app, a chat, openGym's own "Copy as text") | **History → Log a past workout → Log from text** |
| Give someone your routines | **Plan → share button (top right) → Export plan file** |
| Back up or move everything | **Export backup** / **Import backup** |

## Workout history from another app

Export a file from your old app, then pick it under **Settings → Data & backup → Import from another app**.
openGym works out which app it came from, matches exercise names against its library, and anything
it doesn't recognise becomes one of your own exercises, so nothing in the file is dropped. Days
that already have a workout in openGym are left alone, so importing the same file twice never
duplicates anything. You see a summary (workouts, sets, matched exercises, the unit) before
anything is written. A file that looks like one of the apps below but doesn't read as one is
refused with a message rather than half imported.

These exports work without any editing:

| App | Where to export |
|---|---|
| FitNotes (Android) | Settings → Backup/Export → **Spreadsheet Export** |
| FitNotes 2 (iOS) | Export workouts as CSV |
| Strong | Settings → Export Data |
| Hevy | Profile → Settings → Export & Import Data |
| Gravl | Profile → Export Data |
| Liftosaur | Settings → **Export history to CSV file**, or **Export data to JSON file** (see [Liftosaur](#liftosaur)) |
| Liftoff | No export of its own; use liftoff-export-cli (see [Liftoff](#liftoff)) |
| StrongLifts 5×5 | Settings → **Export** |
| Fitbod | Log → ⋯ → **Export Data** (`WorkoutExport.csv`) |
| JEFIT | jefit.com → Settings → Data Controls → **Export Data** |
| Flex | Settings → Data management → **Export data** → **Graphs** (`graphs.csv`, see [Flex](#flex)) |
| Garmin (strength activities) | Garmin Connect → the activity → ⚙ → **Export Original**, then the `.fit` inside (see [Garmin](#garmin)) |

Other files work too, as long as they have a date, an exercise name and something measured
(weight and reps, a time or a distance). See [your own CSV](#your-own-csv) below.

> [!NOTE]
> History is a log of what you did, so it's imported separately from your routines. Importing
> workouts doesn't create or change any plan.

## Liftosaur

Liftosaur has two exports under **Settings**, and openGym reads both:

- **Export history to CSV file** gives `liftosaur_<date>.csv`: your workouts, one row per set,
  with warm-ups, RPE, timed sets and each exercise's notes.
- **Export data to JSON file** gives `liftosaur-<date>.json`: the same history plus your
  programs. Each day of a program's first week becomes a routine ("GZCLP · Day 1"), with its sets,
  reps, weight, warm-ups, supersets and timed sets. openGym doesn't run Liftoscript, so a
  progression (`progress: lp(5lb)`) and anything the plain numbers leave out (a rep range, an
  AMRAP set, a weight in % of your 1RM or by RPE) come along as a note on the exercise. Routines
  you imported before are left alone. Programs from before Liftosaur's workout planner are skipped.

Times are read on your phone's clock, so a late session stays on the day you trained.
Exercises are matched with their equipment: Liftosaur's "Front Raise" is the dumbbell one.

## Liftoff

Liftoff has no export button. The unofficial, open-source
[liftoff-export-cli](https://github.com/quantcli/liftoff-export-cli) logs in with your account and
writes JSON that openGym reads:

```sh
liftoff-export auth login
liftoff-export workouts list --format json > liftoff-workouts.json
liftoff-export routines list --format json > liftoff-routines.json
```

Pick either file. Workouts bring their warm-ups, notes, cardio (distance and time) and timed sets;
routines become openGym routines. The file doesn't say whether a weight is kg or lb, so weights
are imported as written: use the same unit in openGym as in Liftoff. The summary will remind you.

## StrongLifts 5×5

In StrongLifts, go to **Settings → Export** and save the CSV. Each exercise's sets come from the
`Set 1 (Reps)` / `Set 1 (KG)` columns, in kg or lb as the file says; a set with 0 reps (skipped)
is left out, and Workout A and B on the same day stay two workouts.

## Fitbod

In Fitbod, open **Log**, tap **⋯** and choose **Export Data**; you get `WorkoutExport.csv`
(steps as the open-source [Fitbod to Hevy converter](https://github.com/sinan92/fitbod-to-hevy-converter)
describes them; the menu may be named a little differently in your version).
Warm-up sets, cardio (time and distance) and timed holds come along; weights are in kg in this
file, whatever your Fitbod setting. On Android there's no export button: Fitbod's support can send
you a data extract (`exercise_name`, `weight_kg`, ...), which openGym reads too.

## JEFIT

Sign in at [jefit.com](https://www.jefit.com/my-jefit/settings), open **Settings → Data Controls →
Export Data** and download the CSV (steps as [JeFit2Hevy](https://github.com/sondrealf/JeFit2Hevy)
describes them). openGym reads its exercise logs (`60x10,65x8` per exercise and
day) and takes the time of each workout from its session. JEFIT doesn't write the unit, so weights
are imported as written.

## Flex

In [Flex](https://github.com/brandonp2412/Flex), open **Settings → Data management → Export data** and pick
**Graphs**: that saves `graphs.csv`, the file to import here (Flex's **Backup** is its database and
isn't read). Each Flex workout comes in as one workout, with its start and end time; sets logged
outside a workout are grouped by day. Weights are in kg in this file, whatever unit an exercise
shows in Flex, and are converted to your unit. Set notes, timed holds and cardio (time, distance,
incline) come along. The body weights in the file are left out: import them with your body data.
Files from Flexify, Flex's earlier name, read the same way.

> [!NOTE]
> This reader was written from Flex's own export code (MIT), not yet tested with a file exported
> from the app. If yours doesn't import as expected, a sample in a
> [GitHub issue](https://github.com/DuarteSantos8/openGym/issues) helps.

## Garmin

A strength activity recorded on a Garmin watch keeps each set in its `.fit` file: the exercise,
the reps, the weight and how long the set took. In Garmin Connect open the activity, then
⚙ → **Export Original**; that downloads a `.zip`, and the `.fit` inside is the file to import. The
file can also be copied off the watch over USB (`GARMIN/Activity`).

One file is one workout, starting when the activity started. Rests are left out. A set without
reps (a plank) comes in as a timed hold. Garmin names exercises from its own list ("Barbell bench
press", "Goblet squat"); most common lifts match the catalogue, and the others come in as your own
exercises, which you can point at a catalogue exercise in **Check and choose**. A set the watch
could not name comes in as "Unknown exercise". Weights are stored in kg in the file and converted
to your unit. Cardio activities (a run, a ride) have no sets, so there is nothing to import from
them.

> [!NOTE]
> This reader was tested with files written to the FIT standard, including openGym's own
> **Export as .fit file**, but not yet with a file from a real watch. If a watch file doesn't
> import as expected, a sample in a [GitHub issue](https://github.com/DuarteSantos8/openGym/issues)
> helps.

## A watch or a health app

**Settings → Integrations → Watch or health app** reads runs, rides, sleep, resting heart rate,
HRV, steps, weight and body fat from a file your watch or health app exports. The file is read in
the browser and never uploaded; you see what it holds, and how much of it is new, before anything
is saved. Pick where the file is from:

| Source | The file |
| --- | --- |
| Garmin, Coros, Polar, Suunto, Wahoo | A `.fit`, `.gpx` or `.tcx` file of one activity (Garmin Connect: ⚙ → **Export Original**) |
| Apple Health | Your picture → **Export All Health Data**; choose `export.zip`, or `export.xml` from inside it |
| Health Connect (Android) | Export your data from Health Connect in Android's settings, then choose the `.zip` it saves |
| Gadgetbridge | **Data management → Export DB**, then choose the database file (it may have no extension) |
| Any app | A CSV: you tell openGym which column is which, and the next file with the same columns is read the same way |

Activities land in your activity history, weigh-ins and body fat where the rest of yours are, and
one entry per day of sleep, resting heart rate, HRV and steps feeds the Daily form card. The same
run read twice, or read from two sources (a Garmin file and Health Connect's copy of it), is kept
once: two activities starting within two minutes of each other and about as long are one. A day of
vitals you removed is never brought back.

Your server can also take the files for you: with an **upload address** (Settings → Integrations,
where the server's owner turned it on), FitoTrack or another app sends each finished run there and
your device brings it in the next time you open openGym, through this same reader and dedupe
([INTEGRATIONS.md](INTEGRATIONS.md#upload-address)).

Those daily values sync to your server like the rest of your data (one number per day, never the
raw samples). **Keep vitals on this device only**, on the same screen, keeps them in this browser
instead and clears the synced copy.

A run or a ride from a `.fit` or `.tcx` file with two laps or more (a manual lap button, or
auto-lap every kilometre or mile) keeps its laps: open the activity in History to see each lap's
time, distance, pace (speed for a ride) and average heart rate, in kilometres or miles as your
profile shows distances. Up to 50 laps are kept per activity; a file with more keeps none, so a
table never stops partway, and the activity's own totals are the same either way. The laps sync
as part of their activity and go when it is removed. A GPX file has no laps. An Apple Health
export marks laps with a start and a length only, so its laps show their time and no distance or
pace; where a workout has no laps marked, its segments count as laps, unless they overlap (the
watch's kilometre and mile splits side by side), then it has none. A Health Connect export keeps
each lap's time and, where the app that wrote it gave one, its distance. An activity imported
before laps were kept stays as it is, and so does one imported again from the same file.

Opening a zip needs a browser that can decompress one (Safari 16.4 or later, any current Chrome,
Edge or Firefox). On an older one, unzip the export first and choose the file inside it.

> [!NOTE]
> The Health Connect and Gadgetbridge readers were built from their open source database schemas
> and tested with files made to those schemas, not yet with an export from a real phone. If one
> doesn't import as expected, a sample (with your numbers changed) in a
> [GitHub issue](https://github.com/DuarteSantos8/openGym/issues) helps.

## Not supported (yet)

Boostcamp, GymBook and Alpha Progression don't document an export format openGym could read
safely, and wger has no export of its workout log (its API names exercises by number only). If you have one of these files, a sample
(with your numbers changed) in a [GitHub issue](https://github.com/DuarteSantos8/openGym/issues)
is the fastest way to get it added. A CSV with a date, an exercise and a weight or reps column
usually works already, see [your own CSV](#your-own-csv).

## A workout written down as text

For a session logged after the fact, or several at once, or moved over from a notes app:
**History → Log a past workout**, pick the day, start and length, then **Log from text** and paste or
type it, one exercise per line:

```
Squat 140x5x3
Bench 80x8, 80x7, 75x8
Pull-up 10, 8, 7
Dips +10x8x3
Plank 0:45, 0:40
```

Under the text, every line shows what it was read as: the exercise and its sets, or why it was left
out. A name that matches no exercise, or more than one, can be given one from the exercise picker;
otherwise that line is left out. Nothing is saved yet: **Continue** opens the session on the usual
workout screen with every set ticked, and **Finish** saves it like any past workout.

A text can hold several sessions: a second dated heading starts another one, and each is reviewed
on its own tab with its own day. **Log all workouts** then saves them all in one submission, asking
about each day that already holds a workout and reporting what was saved, what failed and what was
skipped. A session that failed can be tried again without writing the others twice.

- **Names** match your own exercises, the other names you gave an exercise, every exercise's name as
  the app shows it (in your language too), then the same match the importers use ("Squat" is the
  barbell back squat, "Bench" the bench press).
- **Weights** are in your profile's kg or lb unless the line says otherwise (`140kg x 5`,
  `225x5 lb`). On a bodyweight exercise a plain number is the reps and `+10x8` adds weight.
- **Also read:** a set to failure (`100x5 F`), effort (`(RIR 2)`, `RPE 8`, `@8`), a drop-set
  (`100×8 ↘ 80×6`), a dumbbell weight that says `each` or `total`, a "Superset" line, a note line
  under an exercise, and the name and note of a workout copied with **Copy as text**, which reads
  back whole. Its line with the length and volume is read and dropped without a word, in any
  language.
- **Traindown** (traindown.com) works for the simple part: `Squat:` then `225 5r 3s`, `bw` and
  `bw+25`, failures (`1f`), `# unit: kg` or `lbs`, `* note` lines and a `+` superset.
- **Not read:** cardio and distance, rest-pause bursts, sets logged per side, bands, Traindown's
  date line (the day is the one you picked), its other metadata, and more than one session in one
  text. Such a line says it was left out, so nothing is dropped without a word.

## Hevy, directly

With **Hevy Pro** you can skip the CSV:

1. In Hevy, open [Settings → Developer](https://hevy.com/settings?developer) and create an API key.
2. In openGym, go to **Settings → Data & backup → Import from Hevy** and paste the key. It's used for this
   import only and isn't saved.
3. Choose workouts, routines, weigh-ins or any mix, then confirm.

Routines arrive as new plans, with one exception: a routine you imported from Hevy before is
replaced in place with Hevy's current version. Its name and exercises are read again from Hevy and
any edit you made to them since is lost; its place in your week and its other settings stay. The
summary says so before you confirm, and turning routines off leaves it as it is. Nothing else you
already have is overwritten. A workout's description becomes its note and an exercise's notes the
entry's note. A routine keeps each exercise's rest timer, and a rep range ("8 to 12") becomes a
double-progression range (#815).

## Check and choose before you import

Every summary, for a file from another app and for the Hevy API, has a **Check and choose** row
(#931, #849). Open it to see every exercise name in the file and what it becomes: a library
exercise, one of your own, or a new exercise of your own. Tap one to pick it from the library,
keep it as your own exercise, or go back to the automatic match. Untick an exercise to leave its
sets out, narrow the dates, or leave the notes or the RPE and RIR ratings behind. The tiles show
what Import will do, and nothing is written before you tap it.

A pick is remembered as another name of that exercise (Edit → Other names), so the next import of
the same name lands there too, and you can take it back there. Names you gave an exercise yourself
steer an import the same way. An openGym export names exercises by id, so it has nothing to check.

## Body weight from Apple Health

In the Health app on your iPhone, tap your profile picture, then **Export All Health Data**. Unzip
the result and pick `export.xml` under **Import from another app**. The file is often hundreds of
megabytes; openGym reads only the body-weight records and the workouts (as activities) from it. It takes each
weight in whatever unit it was saved in, and keeps every one with its time, so a morning and an evening weigh-in are both there (#859).
A record at a time the day already has is skipped, so importing the same file twice adds nothing.
Charts and the trend use one value per day, the one **Settings → Units & language → Daily weigh-in
value** picks: the morning (first) one, which is the default, the day's average, or the last one.

A CSV with a date column and a weight column works the same way: a date with a time
(`2026-10-28 07:12`) keeps the time, and a date alone keeps one weigh-in for that day (the file's
last), added only to a day that has none yet. The body CSV openGym exports itself writes one row per
weigh-in that way and reads back the same. So does Strong's
measurements export (Settings → Export Data, the file with *Measurement Type* and *Value*
columns): only its weight rows are read, each in the unit it was logged in.

## Sharing a plan

On the **Plan** screen, tap the share icon:

- **Export plan file** writes your routines and weekly schedule to a small JSON file. It contains
  no workouts and no weigh-ins.
- **Import a plan file** adds someone else's plan to yours. It merges, so your own routines are
  never overwritten.
- **Print / Save as PDF** gives you a clean printout.

An export always contains every routine. To share only some of them, import the file into the
[demo](https://opengym.ch/demo/), delete what you don't want, and export again. The
demo keeps everything in your browser; nothing is uploaded. The same trick works for building a plan
on a computer and then importing it on your phone.

Writing a plan file by hand is possible but fiddly, because the exercise ids have to match the
library.

## Backups

- **Export backup (JSON)** saves your whole profile as one file. **Export with photos & videos
  (.zip)** includes your media as well.
- **Import backup** restores such a file and *replaces* everything currently in the app.

If you host openGym yourself, backing up the `./data` folder covers every profile at once; see
[backups](SELF_HOSTING.md#6-backups).

## Your own CSV

The smallest file that works:

```csv
workout name,exercise,date,weight kg,reps
Leg Day,Squat,2026-08-21,120,5
Leg Day,Squat,2026-08-21,125,4
Leg Day,Leg Press,2026-08-21,200,1
```

One row per set. Column names are matched ignoring case and punctuation; the first match wins.

A date with no start time puts the workout at 18:00 on that day. When the file gives its length,
the workout keeps it, and Stats ("When you train") and Wrapped's time of day leave that made-up
18:00 out. Setting another start time on the workout makes it count.

| Field | Accepted headers |
|---|---|
| exercise | `exercise`, `exercise name`, `exercise title` |
| date | `date`, `workout date` |
| start time | `start time`, `start date` |
| end time | `end time` |
| workout name | `workout name`, `title`, `workout` |
| category | `category`, `body part`, `muscle group` |
| weight in kg | `weight kg` |
| weight in lb | `weight lbs`, `weight lb` |
| weight, unit in another column | `weight` |
| weight unit | `weight unit`, `unit` |
| reps | `reps`, `repetitions` |
| RPE | `rpe`, `rpe rating` |
| RIR | `rir`, `reps in reserve` |
| distance in km | `distance km` |
| distance, unit in another column | `distance` |
| distance unit | `distance unit` |
| duration in seconds | `seconds`, `duration seconds`, `set duration sec` |
| duration | `time`, `duration` |
| set type | `set type` |
| note | `comment`, `comments`, `notes`, `note`, `workout notes` |

## For developers

The CSV parser is `frontend/src/lib/import-csv.js`. The apps whose export isn't a plain one-row-per-set
CSV (Liftosaur, Liftoff, StrongLifts, Fitbod, JEFIT, Flex) are read in `frontend/src/lib/import-apps.js`,
which turns each file into the same rows and hands them to the CSV parser; each reader names the
public source its format was taken from. A Garmin `.fit` file is decoded by the hand-written
reader in `frontend/src/lib/fit-decode.js` and turned into the same rows by
`frontend/src/lib/import-fit.js`. The exercise names come from `frontend/src/lib/fit-exercise-names.js`,
generated from the FIT profile that ships with the `fit-file-parser` dev dependency by
`frontend/scripts/fit-exercise-names.mjs`; a test fails when the package moves and the file is
stale. The app itself loads neither `fit-file-parser` nor `sports-lib`.

The watch and health-app import is `frontend/src/lib/health-import.js`: each adapter reads its
file into the records of `health-records.js` (FIT `fit-health.js`, GPX and TCX `track-files.js`,
Apple Health `apple-health.js`, CSV `health-csv.js`, Health Connect `health-connect.js`,
Gadgetbridge `gadgetbridge.js`), which previews and writes them. The two database exports are read
by `sqlite-read.js`, a read-only SQLite reader, and zips by `unzip.js`; neither is a dependency. Exercise names are matched through the curated alias
table in `import-csv.js` (`ALIAS_EX`, plus `NO_MATCH` for names that must stay custom), then by
words. The Hevy API import and a detected Hevy CSV
resolve exercises through the same generated lookup, `frontend/src/lib/hevy-id-map.js` (template id
for the API, English title for the CSV). To regenerate it, set `HEVY_API_KEY` in the environment or
`.env` and run `node scripts/build-hevy-id-map.mjs`. Localised (non-English) Hevy titles fall back
to name matching.

# Friends and ranks (`SOCIAL=on`)

Friends on the same server, strength ranks from Iron to Legend, and a board to compare with
your friends. Off by default. With it off every `/api/social` route answers
`404 social-off` and the app shows none of it.

```bash
# .env
SOCIAL=on
```

Then, in the app, the last tab of the bottom bar becomes **Friends** (in place of Exercises; the
exercise library then opens from the dumbbell button at the top of Stats). It is also in
**Settings → Account → Friends and ranks**. Switching the module off in Settings → Modules puts
Exercises back in the bar.

## Feed

Your friends' sessions from the last 30 days, newest first, from friends who share workouts with
you, and your own: the name, day, length, sets, volume, PRs and each exercise's best set. Tap a
friend's for their page, your own for its comments.

### Fist bumps and comments

- **A fist bump** is the one reaction: one per person per workout, tap again to take it back. Not
  on your own workouts.
- **Comments** are plain text, up to 280 characters, oldest first. No editing, no replies, no
  pictures. You can delete your own, and any comment on your own workout. A card shows the bumps,
  whether you bumped it, how many comments and the newest one; tap it for the comments sheet.
- **Who sees and writes them**: the workout's owner, and friends who see that workout, meaning a
  friendship where the owner has **Workouts** on for them, and only on the sessions a friend sees
  (the last ten). Turn Workouts off for a friend and from the next request they can neither read
  nor write on your workouts. Comments from your other friends show with their name.
- **A friend you remove**: their bumps and comments on your workouts are **hidden, not deleted**,
  and come back if you are friends again. While hidden nobody sees them and nobody can delete
  them. A deleted profile takes its bumps and comments, and everything on its own workouts, with it.
- A workout is named by a key the server makes (the workout's own id, or a hash of its day, start
  and name), and checked against what you may see on every request: a phone never names a
  workout it may not see.
- Stored in `data/social-activity.json` (with `social-activity.json.bak`), beside `friends.json`.
  At most 200 comments a workout, and 30 comments an hour per account.

## Friends

- Every profile has a friend code, `FR-XXXXX-XXXXX`. Give it to a friend on the same server; they
  add you with it and you accept. If you both ask each other, you are friends at once.
- **What a friend sees is up to you, per friend**, in three switches (the trainers' consent model,
  cut down): **Ranks** (on by default), **Workouts** (on: your last ten sessions with their sets),
  **Body weight** (off: with it on, a friend also sees the numbers behind your ranks, the set,
  the estimated one-rep max and your weight that day; without it only scores and tiers, since a
  ratio and a lift give your weight away).
- Either side can remove the friendship; from the next request nothing is shared.
- A new code makes the old one stop working; friends you have stay.
- Stored in `data/friends.json` (with `friends.json.bak`), apart from `db.json` and `org.json`.
  A deleted profile takes its code and friendships with it. Back it up with the rest of `data/`.

## Ranks

Worked out **on the server** from the profile (`api/social/rank.js`), so a friend's rank or a
board place is never a number a phone sent. **Every exercise you log can rank**, from the
barbell squat to a cable kickback, a pull-up, a plank or a 5 km run, each against a published
standard where one exists and against the nearest one where it does not.

- **A score from 1 to 1000 per exercise**, from its best qualifying set, along the five levels of
  its standard for your sex, age and body weight that day:

  | level | Beginner | Novice | Intermediate | Advanced | Elite | Elite × 1.25 |
  |---|---|---|---|---|---|---|
  | share of lifters you beat | 5% | 20% | 50% | 80% | 95% | |
  | score | 150 | 250 | 400 | 600 | 800 | 1000 |

  linear in between, capped at 1000.
- **What a set measures** depends on the standard:
  - **load**: Epley estimated one-rep max ÷ your body weight that session, from finished work
    sets (no warm-ups) of 1 to 12 reps with a weight. Dumbbell standards are per dumbbell (a set
    logged as the total of two bells is halved); one-arm sets count side by side.
  - **body** (pull-ups, dips, push-ups, squats, crunches...): your body is the load. One rep moves
    a share of your body weight (push-ups 64%, Ebben et al. 2011; hanging and dipping 100%; the
    rest rounded body segment shares); a logged weight adds to it (a belt, a vest) and on an
    assistance machine takes off it. Up to 100 reps count, read with the same Epley step the
    reps tables are read with, so a weighted set and an unweighted one compare.
  - **hold** (planks, hangs, wall sits, levers): seconds, times how much harder the hold is than
    the table's own; a weight on top makes a second count for more. No weigh-in needed.
  - **pace** (runs, the rower, the SkiErg, rides, walks): distance and time together, read
    against the level times **for that distance**. Where the session sits between the levels at
    its own distance is where it sits at the reference distance (5 km running, 2000 m rowing), and
    that time is the score. So the same distance in less time scores more, and a longer distance
    at the same pace scores more, by as much as the tables say: 10 km at the pace of a 22:41 5 km
    (a man's Intermediate) scores like a 21:15 5 km. Between two table distances the times follow
    a straight line on a log-log plot; past the longest or shortest, Riegel's formula
    (T2 = T1 × (D2 / D1)^1.06). At least 1 km (500 m rowing) counts. No weigh-in needed.
  - **bands**: the resistance of the bands the set names (Settings, your bands, kg per band); a
    band with no resistance set is not a weight. Band-assisted pull-ups take the band off.
- **Nine tiers**: Iron (1 to 199), Bronze, Silver, Gold, Platinum, Diamond, Master,
  Grandmaster, Legend (900+), 100 points each after Iron. Gold is a typical lifter, Grandmaster
  the top 5%.
- **Per muscle**: the muscles each exercise trains come from the app's own muscle map (the one the
  body map draws). A muscle is the weighted average of its **three best** exercises, each weighted
  by how much it trains the muscle (main mover 1, helper 0.4) and how sure its standard is
  (sourced and derived 1, estimated 0.6, guessed 0). So a lighter extra exercise does not pull a
  muscle down, and a guessed standard ranks only itself.
- **Cardio**: runs, rows and rides rank on their own and do not count toward a muscle (that is
  strength). Your cardio rank is your best of them on a sourced, derived or estimated standard.
- **Overall**: the average over ten board muscles (chest, front delts, lats, upper back, biceps,
  triceps, lower back, glutes, quads, hamstrings), an untrained one counting 0, so nobody tops the
  board on bench alone. The ranks screen lists the muscles not ranked yet.

### Where the numbers come from

All in `api/social/standards.js`, with the source on every row.

- **Strength Level** (strengthlevel.com/strength-standards, about 95 exercises): one-rep maxes or
  reps from tens of millions of logged lifts, Beginner to Elite, per sex. Each row is the table's
  line at a man of 80 kg and a woman of 60 kg, read on 7 December 2026: the barbell lifts, the
  dumbbell lifts, the common machines and cables, and the bodyweight tests (pull-ups, chin-ups,
  dips, push-ups, muscle-ups, pistol squats, crunches, sit-ups, hanging leg raises, burpees,
  plank...).
- **Body weight.** Strength does not grow in step with body weight: in the same tables a heavier
  lifter needs a lower multiple of their weight, differently at each level. The engine fits that
  curve (load ∝ body weight ^ b, one b per level and sex) by least squares to the bench, squat,
  deadlift and shoulder press tables at four body weights each; the pull-up tables give nearly the
  same curve, so it is used for every standard. It reproduces the bench table at 100 kg within 2%.
- **Age**, from 40: McCulloch's masters coefficients (1.13 at 50, 1.30 at 60, 2.03 at 80), as the
  Strength levels module uses them. Running and rowing use Running Level's own age table, which
  falls more slowly.
- **Running Level** (1 mile, 5 km, 10 km, half and full marathon) and **Rowing Level** (500 m,
  2000 m, 5000 m and 10,000 m on the ergometer), all-ages tables, read on 7 December 2026.
- **Machines in a rower's terms.** Concept2 pegs a BikeErg metre at half a RowErg metre for the same
  power, so a ride's distance counts half against the rowing tables (4 km in 7:19 is a 2000 m row
  in 7:19). SkiErg records run about 6% slower than RowErg records from 500 m to 5 km, so a SkiErg
  kilometre counts 1.06. A treadmill run is a run.
- **Walking** has no published percentile table. Ours is an estimate: 5 km at 4.5, 5.2, 6.0, 6.8
  and 7.8 km/h for men (Beginner to Elite), 5% slower for women, built on everyday walking speed
  being about 5 km/h (Bohannon and Williams Andrews 2011, 41 studies: 1.34 to 1.43 m/s under 60).
  It counts as guessed: a walk ranks itself, not your cardio rank.
- **Wall sit**: Topend Sports single-leg wall sit norms (Wood 2005). **Dead hang**: Marathon
  Handbook's levels. Both are rating bands rather than percentiles, so each level sits in the
  middle of its band.

### Every exercise

`api/social/classify.js` decides the standard of each exercise from its name, equipment and target
muscle; `scripts/social/build-rank-specs.mjs` runs it over the catalogue into
`api/social/exercise-specs.js` (a test fails when it is out of date), and
[docs/dev/rank-standards.csv](dev/rank-standards.csv) lists every exercise with its standard,
factor, body share, confidence and source. Your own exercises are classified the same way when
they are ranked, and count as estimates at best.

| confidence | catalogue exercises | what it means |
|---|---|---|
| sourced | 644 | the exercise's own Strength Level table |
| derived | 919 | the same movement with a factor read off two Strength Level tables: incline against flat bench (0.89), decline (1.06), Smith machine (0.97), floor press (0.93), dumbbells against the barbell (0.41 per bell pressing, 0.48 curling, 0.49 rowing, 0.35 shrugging, 0.40 for legs), seated against standing press (1.15), or a push-up's share changed by the hands' height (Ebben et al.: knees 49%, hands raised 41%, feet raised 74%) |
| estimated | 2,045 | the same movement on other equipment, a variation, one arm or leg of a machine or cable (half, plus the 10% bilateral deficit: × 0.55, Škarabot et al. 2016), or the nearest movement with a judged factor |
| guessed | 511 | nothing names the movement: the standard of its main muscle on its equipment; and the machines whose distance is the machine's own guess (gym bikes, air bikes, cross trainers) and walks. Ranks the exercise itself only |
| not ranked | 1,513 | stretches, mobility, yoga and pilates (1,097), jumps (height is not logged, 185), boxing and conditioning drills (174), holding a weight still (23), stair machines and arm bikes, which show no distance worth comparing (5), balance (12), walking backwards or on the spot (2), a partner's or a jump's help (3), and 12 nothing fits |

That is 4,119 of the 5,632 catalogue exercises ranked. Machines differ between makers, so a
machine standard is the population's machine, not yours; the board compares friends on the same
exercise fairly either way, since both read the same standard.

## The ranks screen

A front and back body map, each ranked muscle in its tier's colour and the rest dark. Below it,
six groups (Chest, Shoulders, Back, Arms, Core, Legs) that open into their muscles. A group's
score is the average of its muscles, an unranked one counting 0, the way the overall rank counts
the board. Each tier has three steps, I to III, a third of its points each ("Gold II"). The list
of exercises says what each rank was read from (the set, the reps, the hold or the run) and marks
an estimated standard. Runs, rows, rides and walks have their own Cardio section, led by your
cardio rank.

## After a workout

When you finish a workout that has a ranked exercise, the summary shows "Your ranks": your overall
rank (and your cardio rank after a run, row or ride) and the exercises and muscles you trained, each with a bar that fills toward the next tier and
the points you gained. Anything that moved up a tier gets an arrow and the new tier name. The
numbers are worked out on the device with the same engine as the server (`api/social/rank.js` and
the files it imports, copied into the web image and loaded only for that card), so no request is
needed. Without a recent weigh-in it asks for one. Above it, a card shows the points the workout
earned, your day streak and your points this week (`api/social/effort.js`, the same way).

## Streak and points

Ranks only say how strong you are. Streak and points reward showing up, and stay out of the ranks.
Both are read back from the workouts on the server (`api/social/effort.js`), stored nowhere, and
seen by a friend only when you share workouts with them.

- **Day streak**: the days from the first workout of a run to the latest one, rest days inside it
  included. It ends after **3 days in a row without a workout**: train Monday and it lives through
  Thursday. Two sessions on one day are one training day. It is separate from the app's own week
  streak on Home, which counts weeks and has freezes.
- **Points** for every workout with a working set done (warm-ups count for nothing): 10 for showing
  up (once a day), 1 for each working set (up to 40), and up to 50 for the volume: 1 for each
  250 kg lifted (lb turned into kg), 4 for each km run, rowed or ridden, 1 for each minute of a set
  with only a time. So at most 100 a workout. Lifts done with body weight alone earn their sets only.
- The feed shows your streak and points this week on top, and each friend's session with the points
  it earned. A friend's page shows theirs. The finish screen shows what the workout earned.
- A week is the week of whoever looks (their Monday, Sunday or Saturday), so the points board
  compares the same seven days for everyone.

## Board

You and every friend who shares ranks with you, sorted by **Overall**, one **Lift** (any exercise
someone on the board has ranked, most people first), one **Muscle**, **Cardio**, or
**Points** (effort points this week, with each person's day streak and sessions, for friends who
share workouts; a friend who shares workouts but not ranks is on this board only). A weigh-in older than 14
days is marked "not current" on the strength boards. A friend who hides their body weight still
shows the distance and time of a run: they say nothing about it.

## API

`GET /api/social`, `POST /api/social/code`, `/request`, `/accept`, `/decline`, `/remove`,
`/share`, `GET /api/social/ranks`, `/friend?id=`, `/leaderboard`, `/feed`, and for bumps and comments
`POST /api/social/react`, `/comment`, `/comment/delete` and `GET /api/social/comments?owner=&workout=`.
All need a session and spend a per-account budget (`social.read` 600 an hour, `social.write` 60 an
hour; a comment also spends `social.comment`, 30 an hour). See `api/openapi.yaml`.

## Not yet

Push notifications for a friend's PR, and seasons. Imported workouts are not told apart from logged ones yet,
so they count toward ranks.

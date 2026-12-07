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
you: the name, day, length, sets, volume, PRs and each exercise's best set. Tap one for that
friend's page. Reactions and comments come later.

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
  - **pace** (running, the rowing machine): a session of at least 1 km (500 m rowing), its time
    brought to 5 km or 2 km with Riegel's formula. No weigh-in needed.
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
- **Running Level** (5 km) and **Rowing Level** (2000 m ergometer), all-ages tables.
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
| derived | 918 | the same movement with a factor read off two Strength Level tables: incline against flat bench (0.89), decline (1.06), Smith machine (0.97), floor press (0.93), dumbbells against the barbell (0.41 per bell pressing, 0.48 curling, 0.49 rowing, 0.35 shrugging, 0.40 for legs), seated against standing press (1.15), or a push-up's share changed by the hands' height (Ebben et al.: knees 49%, hands raised 41%, feet raised 74%) |
| estimated | 2,041 | the same movement on other equipment, a variation, one arm or leg of a machine or cable (half, plus the 10% bilateral deficit: × 0.55, Škarabot et al. 2016), or the nearest movement with a judged factor |
| guessed | 494 | nothing names the movement: the standard of its main muscle on its equipment. Ranks the exercise itself only |
| not ranked | 1,535 | stretches, mobility, yoga and pilates (1,097), jumps (height is not logged, 185), boxing and conditioning drills (177), holding a weight still (23), cardio machines whose settings differ from one machine to the next (17), balance (12), walking (9), a partner's or a jump's help (3), and 12 nothing fits |

That is 4,097 of the 5,632 catalogue exercises ranked. Machines differ between makers, so a
machine standard is the population's machine, not yours; the board compares friends on the same
exercise fairly either way, since both read the same standard.

## The ranks screen

A front and back body map, each ranked muscle in its tier's colour and the rest dark. Below it,
six groups (Chest, Shoulders, Back, Arms, Core, Legs) that open into their muscles. A group's
score is the average of its muscles, an unranked one counting 0, the way the overall rank counts
the board. Each tier has three steps, I to III, a third of its points each ("Gold II"). The list
of exercises says what each rank was read from (the set, the reps, the hold or the run) and marks
an estimated standard.

## After a workout

When you finish a workout that has a ranked exercise, the summary shows "Your ranks": your overall
rank and the exercises and muscles you trained, each with a bar that fills toward the next tier and
the points you gained. Anything that moved up a tier gets an arrow and the new tier name. The
numbers are worked out on the device with the same engine as the server (`api/social/rank.js` and
the files it imports, copied into the web image and loaded only for that card), so no request is
needed. Without a recent weigh-in it asks for one.

## Board

You and every friend who shares ranks with you, sorted by **Overall**, one **Lift** (any exercise
someone on the board has ranked, most people first), one **Muscle**, or sessions **This week**
(for friends who share workouts). A weigh-in older than 14
days is marked "not current" on the strength boards.

## API

`GET /api/social`, `POST /api/social/code`, `/request`, `/accept`, `/decline`, `/remove`,
`/share`, `GET /api/social/ranks`, `/friend?id=`, `/leaderboard`, `/feed`. All need a session and spend a
per-account budget (`social.read` 600 an hour, `social.write` 60 an hour). See `api/openapi.yaml`.

## Not yet

Reactions and comments on the feed, push notifications for a friend's PR,
and seasons. Imported workouts are not told apart from logged ones yet,
so they count toward ranks.

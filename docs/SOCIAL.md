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
board place is never a number a phone sent.

- **The grade** comes from the app's own strength standards (`lib/strength-level.js`, the
  Strength levels module): Beginner to Elite as bodyweight ratios per lift and sex,
  age-adjusted from 40. The server keeps a hand copy; a parity test holds the two together.
- **Per lift, a score from 1 to 1000**, from the best qualifying set: a finished work set (no
  warm-ups) of 1 to 12 reps, Epley estimated 1RM, divided by the body weight of that session (the
  one checked in with it, else the weigh-in log within 30 days). Along the standards:

  | ratio | Beginner | Novice | Intermediate | Advanced | Elite | Elite × 1.25 |
  |---|---|---|---|---|---|---|
  | score | 150 | 250 | 400 | 600 | 800 | 1000 |

  linear in between. Dumbbell lifts are per dumbbell.
- **Nine tiers**: Iron (1 to 199), Bronze, Silver, Gold, Platinum, Diamond, Master,
  Grandmaster, Legend (900+), 100 points each after Iron. Gold is a typical lifter, Grandmaster
  the top 5%.
- **Per muscle**: the weighted average of the graded lifts that train it (main mover 1, helper 0.5).
- **Overall**: the average over ten board muscles (chest, front delts, lats, upper back, biceps,
  triceps, lower back, glutes, quads, hamstrings), an untrained one counting 0, so nobody tops the
  board on bench alone. The ranks screen lists the muscles not ranked yet.
- The 13 graded lifts are the ones the Strength levels module grades: squat, front squat, bench,
  incline bench, dumbbell bench, deadlift, Romanian deadlift, hip thrust, overhead press, dumbbell
  press, barbell row, curl and dumbbell curl.

## The ranks screen

A front and back body map, each ranked muscle in its tier's colour and the rest dark. Below it,
six groups (Chest, Shoulders, Back, Arms, Core, Legs) that open into their muscles. A group's
score is the average of its muscles, an unranked one counting 0, the way the overall rank counts
the board. Each tier has three steps, I to III, a third of its points each ("Gold II"). Calves
and obliques are left out: no graded lift trains them.

## After a workout

When you finish a workout that has a graded lift, the summary shows "Your ranks": your overall
rank and the lifts and muscles you trained, each with a bar that fills toward the next tier and
the points you gained. Anything that moved up a tier gets an arrow and the new tier name. The
numbers are worked out on the device with the same engine as the server (`api/social/rank.js`,
copied into the web image), so no request is needed. Without a recent weigh-in it asks for one.

## Board

You and every friend who shares ranks with you, sorted by **Overall**, one **Lift**, one
**Muscle**, or sessions **This week** (for friends who share workouts). A weigh-in older than 14
days is marked "not current" on the strength boards.

## API

`GET /api/social`, `POST /api/social/code`, `/request`, `/accept`, `/decline`, `/remove`,
`/share`, `GET /api/social/ranks`, `/friend?id=`, `/leaderboard`, `/feed`. All need a session and spend a
per-account budget (`social.read` 600 an hour, `social.write` 60 an hour). See `api/openapi.yaml`.

## Not yet

Reactions and comments on the feed, push notifications for a friend's PR,
seasons, and ranks on the body map. Imported workouts are not told apart from logged ones yet,
so they count toward ranks.

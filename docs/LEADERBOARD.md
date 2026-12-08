# Friends' leaderboard

A small, friendly competition for people who share one openGym server: who trains the most, and
who gets stronger fastest. Off unless the server runs with `LEADERBOARD=on`.

## Turning it on

```bash
# .env
LEADERBOARD=on
```

Recreate the api container so it reads the new `.env` (`docker compose up -d api`; a plain
restart keeps the old environment). Each person then switches it on for themselves in **Settings →
Modules → Leaderboard** (off until they do, and not part of any preset), and gets a
**Leaderboard** tab in the bottom bar. The module is offered only where the server has it on, and
not in openGym Offline.

## What the tab shows

- **Ranking**: everyone by one number at a time (the metrics below), for the period picked.
- **Competitors**: a card per person with their workouts, streak, progress, and what changed
  most: "Bench press +5% · 100 kg → 105 kg", "Body weight -3 kg".
- **Latest records**: everyone's records in one feed, newest first.
- **One person**: tap anyone for every number, each lift's estimated 1RM before and now, and
  their records. **Compare with you** puts the two of you side by side: who leads each number,
  and every lift you both trained.
- **Kudos**: a heart on anyone else's record. The owner gets a notification and sees the count.
- **Charts**: everyone on one chart, a line each in their own colour, so you see who is where.
  Running workouts, running volume, one lift's best estimated 1RM, or the body weight change of
  those who share it. The legend lists where each line ends.
- **Challenges**: anyone on the board names a goal and the days it runs (at most a year,
  starting at most a month ago): most workouts, active days, volume, training time or PRs,
  biggest progress, or the biggest gain on one lift. Others join; the standings use the same
  numbers as the board over exactly those days, and a finished challenge names its winner. The
  maker or an admin can end one. At most 20 run at once.
- **Home**: a card with your place this week and the gap to the next person (Customize Home can
  hide it).
- **Settings**: what you share, which exercises stay off the board, the notifications, Leave.

## Notifications

Push notifications, each switchable under the board's Settings and on until switched off:

- **Someone passes you**: someone moved above you in this week's workouts (Monday to Sunday).
  Once per pair per week, and only between two people who both trained that week.
- **Weekly summary**: Monday from 09:00 server time, where you ended last week.
- **Kudos on your records**.

The server checks every 10 minutes (`LEADERBOARD_TICK_MS`). They are in English: the server has
no copy of the app's translations.

## Who is on it, and who sees it

- Nobody is on the board without joining. A profile that has not joined sees what the board is,
  how many people are on it, and a Join button. It never sees the rows.
- Only profiles that joined see the board. Nobody watches without taking part.
- Body weight is a second yes of its own, off by default: **Show my body weight change**, on the
  join screen and at the bottom of the board. Only the change in kg is sent, never the weight.
- The **strength ratio** (squat, bench and deadlift together over body weight) is a third yes,
  off by default. The switch says why: with your lifts on the board, others could work out your
  weight from it. It shows only with all three lifts and a weigh-in.
- **Exercises kept off the board**: any exercise you hide still counts in your workouts and
  volume, but its lift, its records (and their kudos) and its progress never leave the server.
- Leave any time from Settings; you are off it on the next request, and every sharing yes goes
  with it. The choices are stored per profile in `data/db.json` (`users[].leaderboard`,
  `leaderboardWeight`, `leaderboardRatio`, `leaderboardHide`, `leaderboardPush`).
- An admin can take someone off the board from their page; they can join again.
- Disabled profiles are never shown.

The server reads each joined profile's state file and sends only the numbers below, the best
estimated 1RM per exercise, and the latest records (exercise and day). Workouts, sets, notes,
photos, measurements and the body weight itself never leave it.

## The numbers

Each board covers a rolling window that ends today: the last 7 days (1W), 30 days (1M), 365 days
(1Y), or everything (All). Rolling windows mean friends with different week starts are measured
over the same days.

| Metric | What it counts |
| --- | --- |
| Workouts | Logged sessions in the window |
| Progress | How much stronger, in percent (below) |
| Volume | Weight × reps of done work sets, in kg on the server, shown in your unit |
| Streak | Your current week streak, as the app counts it (freezes and excused weeks included) |
| PRs | Personal records set in the window |
| Training time | Minutes between start and finish of each session |
| Strength ratio | Best e1RM of squat + bench + deadlift over the latest body weight (opt-in) |

**Progress** is the median gain in estimated 1RM (Epley) per exercise: for every exercise you did
in the window, your best e1RM there is compared with your best e1RM before the window. Only
exercises that have both count; sets over 12 reps, warm-ups, undone sets and sets without weight
are left out. With **All**, your first four weeks are the baseline and everything after is
compared with them. Someone with nothing to compare shows a dash and is listed last.

The median, not the average, so one exercise you just started does not swing the number.

## API

Session only, all under `/api/leaderboard` (see `api/openapi.yaml`): the board, `join`,
`settings`, `series`, `kudos`, `remove` (admins) and `challenges` (list, make, `join`,
`delete`). Every route but the board and `join` is for people on the board (403 `not-joined`).
With the switch off they answer 404 `leaderboard-off`.

Kudos, challenges and the notification state live in `data/leaderboard.json`, written
temp-then-rename; kudos and challenges older than a year are dropped.

The code is `api/leaderboard/` (numbers in `metrics.js`, charts in `series.js`, challenges in
`challenges.js` and `challenge-routes.js`, notifications in `notify.js`, storage in `store.js`,
routes in `routes.js`), `frontend/src/lib/leaderboard.ts`, `frontend/src/views/Leaderboard.jsx`
and `frontend/src/components/Leaderboard*.jsx`.

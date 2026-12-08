# Friends' leaderboard

A small, friendly competition for people who share one openGym server: who trains the most, and
who gets stronger fastest. Off unless the server runs with `LEADERBOARD=on`.

## Turning it on

```bash
# .env
LEADERBOARD=on
```

Restart the api container. Everyone signed in then finds **Stats → More → Leaderboard**.

## Who is on it, and who sees it

- Nobody is on the board without joining. A profile that has not joined sees what the board is,
  how many people are on it, and a Join button. It never sees the rows.
- Only profiles that joined see the board. Nobody watches without taking part.
- Leave any time from the bottom of the board; you are off it on the next request. The choice is
  stored per profile in `data/db.json` (`users[].leaderboard`).
- Disabled profiles are never shown.

The server reads each joined profile's state file and sends only the numbers below. Workouts,
notes, photos and body data never leave it.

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

**Progress** is the median gain in estimated 1RM (Epley) per exercise: for every exercise you did
in the window, your best e1RM there is compared with your best e1RM before the window. Only
exercises that have both count; sets over 12 reps, warm-ups, undone sets and sets without weight
are left out. With **All**, your first four weeks are the baseline and everything after is
compared with them. Someone with nothing to compare shows a dash and is listed last.

The median, not the average, so one exercise you just started does not swing the number.

## API

`GET /api/leaderboard?period=week|month|year|all` and `POST /api/leaderboard/join { join }`, both
for a session only; see `api/openapi.yaml`. With the switch off they answer 404
`leaderboard-off`. The code is `api/leaderboard/` (numbers in `metrics.js`, routes in `routes.js`)
and `frontend/src/views/Leaderboard.jsx`.

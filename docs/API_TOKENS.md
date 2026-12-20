# Scoped API tokens

A token is a key you make for **one program**: an AI assistant over [MCP](MCP_REMOTE.md), a
planner that writes your next week, a script that reads your weigh-ins. It sees, and if you allow
it changes, only the categories you tick, never more than your own profile can, and never another
profile.

Make them in **Settings → Integrations → API tokens**. A token is shown once; the server keeps
only its SHA-256.

## What a token can hold

Each category is **Off**, **See** or **Change directly**:

| Category | Covers in your profile | Most it can get |
|---|---|---|
| Workouts | the workout history, activities, your shoes and kit, confirmed weights, your own exercises | Change directly |
| Plans & routines | routines, the weekly plan, the floating week (`queue`), rotations, programmes, date targets, your own exercises | Change directly |
| Body weight | weigh-ins, goal weight, weekly rate | Change directly |
| Body measurements | check-ins and your own fields | Change directly |
| Notes | day notes, standing exercise notes | See |
| Settings | your preferences: rest timer, alerts, reminders, language, theme, layout, feature add-ons (modules), and the rest of Settings | Change directly |

Body measurements also cover your health readings (resting heart rate, sleep, steps: `vitals`).
Which exercise replaced which in your history (`replaceLineage`, `replaceConflicts`) is read with
Workouts and never written by a token.

### Settings

Every setting is in the Settings category: **See** reads them, **Change directly** changes them.
A handful ride along with any token that sees anything, because the other categories cannot be
read the way the app shows them without them: the weight and speed units, the unit for body
measurements (cm or in), the week start, the reminder's time zone, the progression defaults, your
gym's plates, dumbbells, bars and stacks, and which feature add-ons are on (the full list is
`DISPLAY` in `api/tokens.js`). They are still only changed with Settings at Change directly.
Plans readers also see the global rest timer for session previews. Changing it still requires Settings at Change directly.

A token at Change directly changes only the settings `api/settings-schema.js` lists, and only to
values that pass its check (a number in its range, one of the allowed choices, a time as `HH:MM`, a
real time zone). Anything else is a `400` with `{ "error": "bad-setting", "key": "…", "reason":
"…" }`, and nothing of that write is saved. Some settings stay read-only for every token, each with
its reason in the schema, for example the weight unit (switching converts every stored weight, and
the app asks how), the active gym and its equipment, and per-exercise lists that every device
merges entry by entry. The schema is also served to assistants as `opengym://settings/schema`
([MCP_REMOTE.md](MCP_REMOTE.md)).

Most feature add-ons (modules) only show or hide parts of the app, and a token at Change directly
may switch them. Three decide what leaves the server or who sees your data, so a token may not
switch, add or drop them (`TOKEN_LOCKED_MODULES` in the schema, each with its reason): **Integrations**
(off pauses every webhook, Strava and calendar connection and on resumes them, and it carries the
API tokens page), **Nutrition** (it lets the server look foods up at an outside food database) and
**Community** (the screens where you share with people on your server and take shared things back).
Changing one is a `400 bad-setting` on `modules`; you switch them in Settings → Modules.

Membership codes (`gymCards`, and which card the check-in showed last, `lastGymCardId`) are personal
data, not a preference: no token reads or changes them, Settings at See included.

### Measurements

A token at Body measurements: Change directly may write your check-ins (`measurements`). The
server checks each check-in a write adds or changes against `api/measurements-schema.js`: a list of
at most 40,000, one per day, each with a real date (`d`), readings that are empty (`null`) or a
number from 0 to 1,000,000 (body fat at most 100), a note of at most 500 characters, and your own
fields' readings (`other`) as `{ id, name, value, unit }` with a unit the app knows (`cm`, `in`,
`%`, `kg`, `lb`, `none`) and each field once. Keys like `__proto__` are refused anywhere in it.
Each such reading with a value has to be in a field you have after the write, and of its unit's type.
Anything else is a `400` with `{ "error": "bad-data", "key": "measurements", "reason": "…" }`, and
nothing of that write is saved. A check-in that was stored already and comes back unchanged is not
checked again. The app's own sync (`PUT /api/data`) is not checked this way.

The other keys such a token may write are checked by the same file, the same way (a `400 bad-data`
naming the key, nothing saved, the refusal in the activity log):

- Your own fields (`customMeasurements`): a list of at most 200, each `{ id, name, enabled, unit }`
  as the app adds them (and `origin` on a copy from the shared library, as the app gives it). The
  id is 1 to 80 letters, digits, `-` or `_` and in the list once; the name is 1 to 60 characters on
  one line and not the name of another of your fields or the English name of a built-in one (any
  case); `enabled` is true or false; the unit is one the app knows, or none for a field from before
  units (its readings are lengths). Nothing else, no `__proto__`.
  As in the app, a field with readings changes its unit only within its type (cm and in, kg and
  lb): a different type needs a new field. A field is deleted together with its readings in the
  same write (as the app deletes it), never leaving them behind.
- The built-in fields the logging form shows (`measurementEnabled`): `null` (the defaults) or a
  list of built-in field keys (`neck`, `waist`, `bodyFat`, `bpSys` and so on), each once. Your own
  fields are switched with their `enabled`, not here.
- Health readings (`vitals`): one entry per day, `{ "YYYY-MM-DD": { rhr, hrv, hrvKind, sleepMin,
  steps, src } }`, each reading optional and in the app's ranges (resting heart rate 25 to 140 bpm,
  HRV 3 to 300 ms of kind `rmssd` or `sdnn`, sleep 1 to 960 minutes, steps 1 to 150,000), `src`
  short text. A day with no readings is a removed day. With "Keep vitals on this device only" on,
  a token may not put readings on the server at all.
- The body facts: `heightCm` above 0 (at most 1,000), `birthYear` a whole year from 1900 to this
  one, `sex` `female` or `male`, `activityLevel` one of `sedentary`, `light`, `moderate`,
  `veryActive`, `extraActive`; `null` for none.

As with the check-ins, an entry stored already that comes back unchanged is not checked again, and
a list already past its size may stay as long as it is.

The MCP tool `log_measurement` writes one check-in the way the app's logging form does (canonical
cm, kg or percent, one check-in a day, a second call for the day changing only the fields it names)
and `get_measurements` reads them ([MCP_REMOTE.md](MCP_REMOTE.md)).

### Full access

Full access is every category at its most, Settings included: the assistant may then read and
change everything below except what is never exposed. You pick it yourself, category by category or
with the **Full access** switch under the category rows in the app; it is never the default, and an assistant cannot ask for
it with one word (there is no `full` scope: on the connector sign-in it asks for each scope, such
as `settings:apply`, and you see each one on the consent screen).

### Never exposed, and why

| What | Why |
|---|---|
| Sign-in and the account: passkeys, password, sign out, deleting the account | a program must never be able to lock you out or take the profile over |
| Making, listing or revoking tokens, and their activity log | a client must not widen its own access or hide what it did; these are session routes only |
| Instance administration and server settings (env vars) | they belong to whoever runs the server, not to one profile |
| Trainer and sharing grants, integrations (Strava, webhooks, the calendar feed) | each hands your data to a third party; only you set them up, in the app |
| Device-only secrets (the WebDAV password, a nutrition service token) | they never leave the device in the first place |
| Progress photos, form videos, the profile picture, your own sounds | privacy, and the exercise media are licensed separately (NOTICE.md); a workout may name a photo or video by its hash, the file itself needs a signed-in session |
| The workout in progress and the daily check-in form (`active`, `dayForm`) | device-local and mid-session; a write there would fight the phone in your hand |
| Nutrition: the food log, water, their targets (`foodLog`, `nutritionEntries`, `hydrationEntries`, `waterGoalMl`, `foodTargetKcal`) | not offered to programs; the diary stays on your device and in your own sync |
| Membership codes (`gymCards`, `lastGymCardId`) | personal data, not a preference |
| Activities imported from a linked service and the links themselves (`importedActivities`, `providerLinks`) | they came from a service you connected, not from openGym |
| What an earlier version's AI Coach left in the profile (`coach`) | the Coach is gone; its conversation is yours alone |
| The sync's own bookkeeping (`deleted`, `edited`, `_unstamped`) | the server and your devices keep it; a token reads only `_rev` and the few markers a write needs |

## The routes

All under `Authorization: Bearer ogt_…`. No other route accepts a token: not `/api/me`, not
`/api/data`, no admin, trainer or account route.

| Route | What it does |
|---|---|
| `GET /api/token/me` | whose profile, and the token's name, scopes and expiry |
| `GET /api/token/data` | the part of the profile the token may read, with `rev` and `wid` |
| `GET /api/token/data/rev` | just the revision, to read again only when it moved |
| `PUT /api/token/data` | `{ state, baseRev, baseWid? }`: the keys it may change, over the exact revision read |

The document a token reads carries the server's bookkeeping too: `_rev` (and `_wid`), which a
write sends back as `baseRev` (and `baseWid`), and the reset and unit-switch markers (`resetAt`,
`resetIds`, `unitSet`). A token reads them and never writes them; a write that sends them is not
refused, they are simply ignored.

A write takes every key the token holds at Change directly. A key it may only see has to come back
unchanged (send back the document you were given) and is ignored; any other key is `403 scope`. A
changed setting is checked against the settings schema first (`400 bad-setting`, above), changed
body measurements, your own fields, health readings and body facts against theirs (`400 bad-data`,
above). The rest
of the profile stays as stored, and the change is stamped like any API client's
(`api/sync-stamps.js`), so every device merges it. `baseRev` is required: a write over a revision
that moved is a `409` with the current scoped document, never a blind overwrite. After a write
the server may put the next revision one further than the one it answered (a writer that does not
stamp reads again when it moves): read `/api/token/data/rev` before the next write.

An MCP server may label a write with the tool that made it, `X-OpenGym-Tool: update_settings`
(lowercase letters and `_`, at most 40). It is a label for your activity log only; nothing is
allowed or refused by it, and any other value is left out.

A planner that writes your week (#566) holds Plans at Change directly, reads `/api/token/data`,
changes `queue` or `routines`, and PUTs it back with the revision it read.

## Tokens with one job

Two kinds of token are made elsewhere and hold no category at all. They show in the token list
and end like every token, but no route above takes them:

| Kind | Made in | The only route that takes it |
|---|---|---|
| `calendar` | Integrations → Calendar feed ([CALENDAR.md](CALENDAR.md)) | `GET /api/calendar/{token}.ics` |
| `inbox` | Integrations → Upload address, with `ACTIVITY_UPLOADS=on` | `POST /api/inbox/upload/{token}`, or `POST /api/inbox/upload` with the token as `Authorization: Bearer` |

An upload address token can only drop a GPX, TCX or FIT file into its own profile's waiting
folder; it cannot read, change or delete anything. One per profile, no end date, **Make a new
address** replaces it. Each stored file is a `token.write` line in the activity log. Details:
[INTEGRATIONS.md](INTEGRATIONS.md#upload-address) and
[next/adr/0017-activity-upload-address.md](next/adr/0017-activity-upload-address.md).

## Limits and logs

- Per token: `TOKEN_READS_PER_MIN` (120) and `TOKEN_WRITES_PER_HOUR` (60); past them, `429` with
  `Retry-After`. A refused token is not counted against an address (256 random bits are nothing
  to guess), only its audit lines are throttled.
- At most 10 tokens per profile. Each ends after 7, 30, 90 (default) or 365 days, or when revoked.
- Making and revoking one, every write and every refused change are in the admin activity log
  (never the token). Your sharing log (when trainers are on) shows each token's looks, once a day
  per category, and each change.

### Activity

Each profile has its own token activity log, always on (it does not need trainers or the admin
audit log): every write a token made (when, which token, the assistant of a connector, the MCP
tool when it said, the categories, the top-level keys it changed, and how many records a list
held before and after), every write it was refused (`scope`, `bad-setting` or `bad-data`, with the key),
and when a token was made or revoked. It does not list what a token only looked at.

A token cannot push its own writes out of the log by being refused over and over. Every refusal
from one token within ten minutes of its last one is one line, whatever the setting, the tool or
the reason: `n` counts them, `codes` counts each reason, and `code`, `key` and `tool` are the latest.
Refusals have their own cap of 50 lines and are the first to go when the log is full, so a write,
a make or a revoke never makes room for a refusal. A key is kept only when it is a plain key
(letters, digits and `_`, at most 40); anything else reads `(other)`. The count of a folded line is
saved to disk at most about once a minute (a write, a make, a revoke and a new line are saved at
once).

It is read with a session only: in Settings → API tokens (**Recent activity** for every token, or a
token → Recent activity), and under each connected assistant on the Use your subscription page:

| Route | What it does |
|---|---|
| `GET /api/tokens/activity?id=&limit=&before=` | `{ entries: [...], next, nextBefore }`, newest first; `id` keeps one token's lines, `limit` 1 to 200 (50), `before` pages |

To page, pass the `next` of the page before as `before` (a cursor, `<ts>.<id>`): the next page
starts right after that line, so lines that share a millisecond are never skipped. A time in ms
(`nextBefore`) is still taken; paged that way, a page never ends inside a millisecond, so it may
hold a few more lines than `limit`.

No token can read it, and no MCP tool shows it: `get_access` points the user to Settings. It is
kept in `DATA_DIR/token-activity/<profile>.json`, outside the synced document, 500 lines and 90
days at most per profile. Revoking a token leaves its lines; deleting the account deletes the log.

## When a token stops working

Revoked in Settings, expired, **Sign out everywhere**, a new password or an admin reset (the
session version moves), a disabled account, a deleted account. Each counts from the next request:
the HTTP MCP server asks `/api/token/me` again on every request (its cache keeps no token alive),
the stdio server reads the revision before every tool call, and a connector's refresh token ends
with its row, so it cannot mint a new access token.

## Server settings

| Variable | Default | |
|---|---|---|
| `API_TOKENS` | on | `off` removes the routes and the Settings page (404) |
| `TOKEN_READS_PER_MIN` | 120 | reads per token per minute |
| `TOKEN_WRITES_PER_HOUR` | 60 | writes per token per hour |
| `MCP` | off | `on` when the mcp container runs: Settings shows its address |
| `ACTIVITY_UPLOADS` | off | `on` lets each profile make an upload address (needs `API_TOKENS` on) |

# PLAN.md — Friends leaderboard (Phase 0)

Plan for adding a friends leaderboard to openGym. Data lives in Firebase Firestore
(free Spark plan), not in the openGym API, so standings work even when the home server
is off. No accounts or sign-in screens: Firebase Anonymous Auth is used silently, one
uid per install, plus an invite code and a display name.

Branch: `leaderboard`. One PR per phase. Never push to main.

## 1. What exists today (repo survey)

### Stats tab
- `frontend/src/views/Stats.jsx` (~1,157 lines) is the whole Stats screen. Route
  `/stats` in `frontend/src/App.jsx` (line 413).
- Its parts are built as an array of `{ id, node }` items grouped into sections
  (`overview`, `body`, `lifts`, `effort`), arranged by `lib/page-layout.js`
  (`arrange`, `sortSections`) and indexed by the `StatsIndex` segmented bar at the
  bottom of the page (top of render, ~line 1071: `sectionList`).
- Key values it already computes: `S = countedS(logS)` (workouts kept out of
  progression excluded), `lifetimeVolume(S)`, `streakInfo(logS)` (streak with best
  run, freezes, badges), `weekKey` / `weekStartOf` from `lib/format.ts`.
- `components/ui.jsx` exports `Segmented`, `Button`, etc. — the Me/Friends toggle
  can reuse `Segmented`.
- Tests live beside the code (`Stats.test.js`, `Stats.sections.test.jsx`, ...) and
  run with vitest (`cd frontend && npm test`).

### Workout data
- One Zustand store, `frontend/src/store/useStore.js`, holds the profile doc `S`
  (typed in `frontend/src/types/model.ts`), persisted to `localStorage`
  (`gym_state_v1`) and debounce-pushed to the server when signed in.
- `S.workouts: Workout[]` — each workout has `d` (the day it counts for, ISO date),
  `start`/`end` (ms), `entries[]` (exercise sets: `w`, `r`, `sec`, `min`, `done`,
  `phase`, per-side `sides`, drops, clusters), and `vol` (volume as Finish stored
  it, in the profile's unit).
- `workoutDay(w)` (`lib/history/volume.ts`) resolves the day tz-safely; use it, not
  `w.d` directly, when bucketing by day.
- The running session is `S.active`; completed sessions come back through
  `lib/finish-workout.js`.

### Volume
- `sessionVolume(w, S)` (`lib/history/volume.ts`, re-exported from `lib/history.ts`)
  is the correct per-session tonnage: it honors the `volumeWarmups` setting (#719),
  per-side rows, drops, dumbbell per-bell factors, bodyweight counting (#794) and
  resistance bands. `lifetimeVolume(S)` sums it over all workouts.
- Sets store weights in the profile's unit (`S.unit`: `'kg' | 'lb'`), so session
  volume is in the profile's unit too. The saved `w.vol` is work-sets-only and does
  not pass bands/bodyweight, so the leaderboard should recompute with
  `sessionVolume(w, S)`, not read `w.vol`.

### Streak
- `lib/streak.ts` `streakInfo(S, today)` computes the week streak from workouts;
  nothing about it is stored (the walk is `api/coach/core/streak.js`, shared with
  the server). Weeks follow the profile's own week start (`S.weekStart`: 1 Monday
  default, 0 Sunday) via `weekKey(iso, ws)` in `lib/format.ts`.
- For the leaderboard we store the streak number as of the last upload; the spec
  says stale members keep their stored streak but show 0 for weekly values.

### Units
- `S.unit` is `'kg' | 'lb'` (Settings → Units). `lib/units.js` has
  `convertWeight(value, from, to)`, `LB_KG = 0.45359237`, `convertStep`, and
  `exUnitOf`/`exView` per-exercise unit pins (`lib/ex-unit.js`, display-only;
  storage stays in the profile unit). `fmtVol(n, unit)` in `lib/format.ts` formats
  tonnage for display.
- Cardio speed has its own unit (`kmh`/`mph`) but that does not touch volume.

### Calories — NOT STORED (decision needed)
- openGym does not save calories anywhere in the profile. `lib/active-energy.js`
  `workoutKcal(S, w)` *estimates* active kcal on the fly (MET x body weight x time)
  and that estimate is what gets written to Apple Health / Health Connect
  (`lib/health-sync.js`, `lib/health-connect.js`) and shown in the workout detail.
  The Apple Watch app measures its own and saves those to Health, but openGym's own
  state never keeps a per-workout calorie number. Imported sessions can carry
  `caloriesBurned` only from third-party imports (test fixtures), not stored.
- Per the rules ("first check whether openGym actually stores calories; if it
  doesn't, SKIP that board"), **Phase 1–3 ship without the Calories board.**
- **DECIDED (Evan, after Phase 0): no calorie board.** The `workoutKcal` estimate
  was offered as an option and declined; `caloriesWeek` is not part of the data
  model and the field is not uploaded.

### i18n and CI constraints
- New user-facing strings go through `t()` and must be added to **all 29 locale
  packs** in `frontend/src/locales/` — `scripts/check-locales.mjs` fails CI on a
  key missing from any pack. Keep new strings few and plain (no em dashes).
- `scripts/check-source-strings.mjs --strict` guards hardcoded strings.
- `frontend/scripts/bundle-size.mjs` / `check-mobile-bundle.mjs` watch the bundle —
  the Firebase SDK must be code-split and lazy (see §3).
- CONTRIBUTING.md: dependency-light is a hard constraint; new deps are "a hard
  sell". `firebase` is one dep, lazy-loaded, zero bytes in the main bundle until
  Friends is first opened. That is the mitigation; the PR description should say so.
- New files are `.ts`/`.tsx` (docs/dev/TYPESCRIPT.md), checked strictly by
  `npm run typecheck`. Imports carry real extensions.
- The root `.gitignore` ignores `.env` but **not** `.env.local`; Phase 1 adds it
  (with a committed `frontend/.env.example`).
- The Firestore emulator needs a Java runtime; the sandbox has none yet. Phase 1
  installs a JRE (apt) or the rules tests run via `firebase emulators:exec` with a
  documented manual step.

### What does NOT change
- `api/` is untouched: no leaderboard endpoints, no openapi.yaml changes.
- The Me view is the existing Stats page, unmodified in behavior.
- Sync, passkeys, modules, customize: untouched.

## 2. Data model (Firestore)

```
leagues/{inviteCode}                      // doc id = the invite code (the secret)
  createdAt: timestamp
  name: string (optional league name)
  members/{uid}
    name: string            // display name
    weekKey: string         // 'YYYY-MM-DD' first day of the ISO week of the data
    streak: number          // weeks, as computed at upload time
    workoutsWeek: number    // workouts in that week
    volumeLbsWeek: number   // tonnage in lbs (canonical), converted on display
    lastWorkoutDate: string // ISO date
    updatedAt: timestamp    // when the member doc was written (client clock)
    // no caloriesWeek: decided off (openGym does not store calories)
```

- Invite code: >= 8 chars from a non-guessable alphabet
  (`crypto.getRandomValues`, Crockford base32, no lookalikes), generated client-side.
- Each client writes **only its own** member doc (`members/{auth.uid}`).
- Weekly values are computed from local workouts; `weekKey` comes from the workout
  date (`workoutDay`), never upload time.
- Display rule: a member whose `weekKey` is older than the viewer's current week
  shows weekly values as 0 and keeps the stored streak; dim the row.
- Volume canonical unit: **lbs** (field name says so). Viewers see it converted to
  their own `S.unit` via `lib/units.js`. (Flagged: if Evan prefers "store in the
  member's own unit", it's a one-line change in Phase 2 — but cross-league
  comparison stays simpler with one canonical unit.)
- weekKey is **ISO week** (Monday first) per the spec. Flagged: profiles that set
  `weekStart: 0` (Sunday) will see leaderboard weeks that differ from their own
  Stats weeks. Known limit, documented in Phase 4; no code workaround.
- Lost uid (cleared Safari data / reinstall): rejoining with the code creates a
  new member doc; the old one lingers until it goes stale. Duplicate-name cleanup
  is out of scope; documented in `docs/LEADERBOARD.md` (Phase 4).
- League identity (invite code + display name + own uid) lives in a small
  separate `localStorage` key (`gym_leaderboard_v1`), **not** in the synced
  profile `S`: different devices have different anonymous uids, and pushing
  league state through `pushState`/sync-merge would fight itself.

## 3. File-by-file plan

### Phase 1 — Firestore module, rules, emulator tests
- `frontend/.gitignore` (+ root): add `.env.local`; commit `frontend/.env.example`
  with `VITE_FIREBASE_API_KEY=`, `VITE_FIREBASE_AUTH_DOMAIN=`,
  `VITE_FIREBASE_PROJECT_ID=`, `VITE_FIREBASE_STORAGE_BUCKET=`,
  `VITE_FIREBASE_MESSAGING_SENDER_ID=`, `VITE_FIREBASE_APP_ID=` (all blank).
- `frontend/src/lib/leaderboard-config.ts` — reads the `VITE_FIREBASE_*` vars;
  exports `firebaseConfig()` (null when unset) and `friendsEnabled()`. Everything
  else gates on this; with no config the app behaves exactly as before.
- `frontend/src/lib/leaderboard-firebase.ts` — lazy module: `await import('firebase/app')`
  etc. inside an init function so Vite code-splits it; `initializeApp` with
  `persistentLocalCache` (IndexedDB) + `persistentLocalCache` for auth;
  `signInAnonymously()` silently; functions: `createLeague(name)`,
  `joinLeague(code, name)`, `leaveLeague()`, `renameSelf(name)`,
  `subscribeMembers(code, cb)` (snapshot listener, works offline via cache),
  `writeMemberDoc(stats)` (Phase 2 calls it). No custom offline queue: the SDK's
  cache does it.
- `frontend/firestore.rules` (+ minimal `frontend/firebase.json` for the emulator):
  - `leagues/{code}`: `get` allowed for signed-in users; **no list**; create allowed
    only with a valid-format code and small `name`; update/delete denied (rename
    league is out of scope).
  - `leagues/{code}/members/{uid}`: read allowed only when the reader's uid is in
    that league (`members/{request.auth.uid}` exists in the same league — via
    `firestore.get()` in the rule); write/update/delete only by `request.auth.uid == uid`
    itself; field type + size validation (name <= 40 chars, numbers finite, weekKey
    `/^\d{4}-\d{2}-\d{2}$/`, `updatedAt` server-or-client timestamp within reason).
- `frontend/src/lib/leaderboard.rules.test.ts` — `@firebase/rules-unit-testing`
  (devDependency) against the emulator (`firebase emulators:exec --only firestore`):
  stranger cannot list or read; own-doc write ok; other-doc write denied; bad field
  types denied; oversized name denied. npm script `test:rules`, kept out of the
  default `npm test` (needs the emulator binary); CI wiring decided in Phase 4.
- `frontend/package.json`: add `firebase` (dependency) and
  `@firebase/rules-unit-testing` + `firebase-tools` (devDependencies).

### Phase 2 — client stat computation + upload (pure functions, unit-tested)
- `frontend/src/lib/leaderboard-stats.ts` (new, `.ts`, pure):
  - `leaderboardStats(S, today)` -> `{ weekKey, streak, workoutsWeek, volumeLbsWeek,
    lastWorkoutDate }` built from `workoutDay`, `weekKey` (ISO week), `streakInfo`,
    `sessionVolume` + `convertWeight` to lbs. Warm-up/bodyweight/band settings
    honored exactly as Stats honors them.
  - `displayMember(member, S, now)` -> view-model: zeroed weeklies when stale,
    streak as stored, `fmtAgo(updatedAt)` for "updated <time ago>", dim flag.
  - `inviteCode()` generator + `isValidCode()` check (shared with rules shape).
- `frontend/src/lib/leaderboard-stats.test.ts` — unit tests beside it: week bucketing
  across week boundaries, stale-week zeroing, kg/lb conversion, streak passthrough,
  empty history.
- Upload wiring in `leaderboard-firebase.ts`: after finishing a workout (hook where
  `finish-workout.js` results land / store change) and once on league join, compute
  and `set` own member doc; Firestore offline cache queues it automatically.

### Phase 3 — UI
- `frontend/src/components/FriendsView.tsx` (new): league create/join screens
  (invite code + display name only), board chips row, ranked list (rank, name,
  value, highlight own row, "updated <time ago>", dimmed stale rows), league actions
  (copy/share code via clipboard, leave league, rename self).
- `frontend/src/views/Stats.jsx`: small diff — a Me/Friends `Segmented` at the top
  when `friendsEnabled()`; when Friends is picked, render `<FriendsView/>` instead
  of the existing parts array. Me path returns the untouched render. Toggle pick
  persisted in the same small localStorage slice (not the synced store).
- `frontend/src/components/FriendsView.test.tsx` + toggle test beside Stats tests:
  hidden with no config (app identical to before), chips, ranked rows, own-row
  highlight, stale dimming, create/join flows mocked at the lib boundary.
- i18n: every new `t()` string added to all 29 locale packs (check-locales gate).

### Phase 4 — docs
- `docs/LEADERBOARD.md`: Firebase project setup, `.env.local` values, rules deploy
  (`firebase deploy --only firestore:rules`), emulator test instructions, known
  limits (lost uid duplicates, ISO vs profile week, Spark plan read/write budget,
  client-clock `updatedAt`, no list = code is the secret, dependency note).
- List what remains for deployment (create project, enable services, paste config,
  deploy rules, push branches / open PRs).

## 4. What Evan must do manually

1. Create a Firebase project at console.firebase.google.com on the **Spark** plan.
2. Enable **Firestore** (start in default/test mode; we ship real rules).
3. Enable **Anonymous** auth (Authentication → Sign-in method).
4. Create a **Web app** in the project and copy the config values
   (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`,
   `appId`) — these go into `frontend/.env.local`, never committed.
5. For rules deploy later: `npm i -g firebase-tools` + `firebase login` (or hand me
   the rules file and run the two commands yourself).
6. **Push access**: this sandbox has no `gh` and no GitHub credentials. Either Evan
   pushes the `leaderboard` branch commits himself (`git remote` is already the
   fork), or provides a fine-grained PAT for me to push/open PRs. Until then I keep
   committing locally on `leaderboard` and summarize each phase here.

## 5. Open questions (answered defaults unless Evan says otherwise)

- Calories board: **OFF by decision** (Evan, after Phase 0): openGym does not store
  calories and the `workoutKcal` estimate option was declined. No `caloriesWeek`
  anywhere in the feature.
- Volume canonical unit: lbs stored, converted per viewer. (Alternative: member's
  own unit.)
- weekKey: ISO week per spec; Sunday-week profiles will differ from their own Stats
  weeks (documented limit).
- Rules tests: run via emulator npm script, not in default `npm test` (no Java in
  CI image by default); CI integration decided in Phase 4.
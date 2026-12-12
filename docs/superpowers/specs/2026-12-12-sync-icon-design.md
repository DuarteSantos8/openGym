# Sync status icon (replaces the connection banner)

Date: 2026-12-12. Status: approved 2026-12-12, with the syncing state added. Size: small change.

![Mockups](2026-12-12-sync-icon-mockups.png)

## Why

The connection banner takes a line off every screen, cannot be closed, and nags on a gym floor
with patchy signal. A lifter still needs to see at a glance that sync is fine, and to find out
what is wrong when it is not. A round icon in the header does both and gives the line back.

## Goals

- A round cloud icon in the header of the five tab screens: Home, Plan, Start workout, Stats,
  Exercises.
- Always there when the device uses a server. Quiet when all is synced; on trouble the whole
  button fills red or yellow.
- A tap opens a bottom sheet with the full sentence, "Last synced", the server's host, and the
  one action (Try again, Pair again, Sign in).
- The banner is deleted, with the room it reserves (`--conn`).

## Non-goals

- No icon inside the headers of deeper screens. They keep the dot on the Home tab.
- No change to the sync logic, its states or its wording (`connectionView`, `statusOf`).
- No change to the link sign on the running workout (`LinkSign`, `useDeviceLink`).
- No motion that loops for decoration. The turning arrows run only while a sync is in flight.
- Motion beyond that is proposed by a `/find-animation-opportunities` pass and picked by hand.

## Anti-goals

- A problem that goes unnoticed: nothing syncing for days behind a quiet icon.
- An icon that flickers on every normal save.
- State told by colour alone.

## States

| State (`sync.status`) | Icon | Colour | Sheet action |
|---|---|---|---|
| `ok` | cloud | same as the other header icons (`--label`) | Sync now |
| a push or "Sync now" in flight for 400 ms or more, while `ok` or `pending` | reset, turning | same | none ("Syncing…") |
| `pending` past 5 s, `held` | reset | button filled yellow, black glyph | Try again |
| `offline` (device or server) | cloudSlash | same | Try again |
| `error` | warning | button filled red, white glyph | Try again |
| `auth` | lock | button filled red, white glyph | Pair again / Sign in |
| guest in a browser | lock | same | Sign in |
| phone kept local, openGym Offline, public demo, onboarding | no icon | | |

- "Waiting" keeps the 5 s grace the banner has (`PENDING_GRACE_MS`): a normal save never
  changes the icon.
- The first time a session enters `auth` or `held`, one toast says so. Nothing syncs until the
  person acts, so the icon alone is not enough.
- The button's accessible name is the state's short line ("All synced", "Offline. The server
  can't be reached"...), and a change is announced politely, as the banner does now.

## Approaches

1. **One floating icon drawn once for the whole app.** Smallest diff, but it would sit on top
   of header buttons on some of the ~25 screens.
2. **Icon in the five tab headers, dot on the Home tab elsewhere.** Picked. It sits in a real
   header, reuses the dot that exists, and lets the banner's spacing go.
3. **Icon in every screen's header.** About 25 files and many conflicts with open PRs.

Look: cloud glyph (A) over a plain dot (B) or a badge on the gear (C). The shape tells the
state, it reuses the banner's five icons, and it is a full-size button.

## What changes

- New `components/SyncIcon.jsx`: the button and its sheet. Reads `connectionView`, the same
  actions the banner calls, `fmtAgo`, `hostOf`. Uses `.iconbtn` and the house sheet.
- The five tab headers get `<SyncIcon />` before their other buttons.
- `SyncBanner.jsx` is deleted. `usePendingWaited`, `PENDING_GRACE_MS` and the trouble hook move
  to `ServerSync.jsx`; `useDeviceLink`, `TabBar` and `Home` import from there.
- The Home tab's dot now shows on any trouble (it used to need the banner switched off). The
  dot on the Settings gear goes: the icon sits right beside it.
- Settings loses "Show connection status". `connStatus` and `connLocal` are no longer read;
  stored profiles may still carry them, and nothing deletes them.
- CSS: `.conn*` rules and every `var(--conn)` go (index.css, coach.css, the two seasonal sheets,
  Workout.jsx and its superset-scroll test).
- Locales: the banner's sentences stay (the sheet shows them). "Show connection status" and its
  subtitle go from every pack; any new string goes into every pack.

## Calls I made (say so if wrong)

- **Signed out on the web after the server ended the session:** that screen has no header, so
  the sentence becomes a plain line on the sign-in screen itself.
- **Synced sheet offers "Sync now"**, so the sheet is never a dead end.
- **Syncing right now** (asked for on 2026-12-12): the store gains `sync.busy`, true while a
  push or a "Sync now" is in flight. Background checks of the server's copy do not count, or the
  icon would turn at every poll. The icon turns only once `busy` has lasted 400 ms, so a normal
  save still never changes it. With reduced motion the arrows show but do not turn. Only the
  icon reads `busy`; `connectionView` and the link sign stay as they are.
- Branch from `release-1.4.7`.

## Left to the builder

- Exact sizes and tints, from `.iconbtn` and DESIGN.md (Measured Ink: text and icons use
  `--acc-ink`-style inks, both themes at 4.5:1).
- Where the toast for `auth`/`held` fires so it shows once per occurrence, not per render.

## Checks

- Unit test beside `SyncIcon.jsx`: one case per row of the states table, the grace, and each
  sheet action calling the right function.
- Existing tests that mention the banner, `--conn` or the setting are updated, not dropped.
- `check-locales`, `check-source-strings --strict`, `npm run typecheck`, the full vitest run.
- By eye and by a real tap: dark and light, German, Arabic (right-to-left), 320 px wide, a
  phone build.

# How openGym fits together

A map of the code for people about to change it. For running an instance, read
[SELF_HOSTING.md](SELF_HOSTING.md); for phones, [MOBILE.md](MOBILE.md).

## The big picture

One React app runs everywhere: in any browser against your server, installed on a phone's home
screen as a web app, and as the browser-only demo. There are no native shells
([ADR 0016](next/adr/0016-universal-web-app.md)). The server is small on purpose: plain `node:http`,
JSON files on disk, passkeys for sign-in.

```mermaid
flowchart LR
  subgraph Devices
    B[Browser or installed web app<br/>desktop, Android, iPhone, iPad]
  end

  subgraph Server["Your server (docker compose)"]
    N["web: nginx<br/>app files, 180 px media"]
    API["api: node:http<br/>server.js"]
    D[("./data<br/>db.json, state-&lt;user&gt;.json,<br/>uploads/, audit.log")]
  end

  B -- HTTPS, cookie --> N
  N -- /api --> API
  API --> D

  MCP["mcp/ (optional)<br/>stdio, reads data, logs via API"] -.reads.-> D
  AI["AI provider<br/>(optional Coach)"]
  API -.Coach jobs.-> AI
```

## The repository

| Path | What lives there |
|---|---|
| `frontend/src/` | The app. `App.jsx` routes to `views/` (one file per screen), `sheets.jsx` holds the bottom sheets, `components/` the shared UI, `store/` the two Zustand stores, `lib/` the logic |
| `frontend/src/lib/` | Pure helpers, each with a `*.test.js` beside it: progression, 1RM, recovery, sync merge, imports, media |
| `frontend/src/locales/` | One pack per language. The key is the English text, English itself has no pack |
| `frontend/src/{instr,exercise-names,exercise-desc}/`, `lib/exercises-data.js` | Generated from `catalogue/` by `scripts/catalogue/build.mjs`. Don't edit by hand |
| `api/` | `server.js` (routes, sessions, storage), plus small modules split out so they can be tested alone: `media.js`, `sync-stamps.js`, `queue.js`, `nudge.js`, `rate-limit.js`, `durable.js`, `password.js`, `passkeys-store.js`, `device-link.js` |
| `api/coach/` | The optional AI Coach. `core/` has no server state |
| `api/integrations/` | Settings → Integrations on the server: providers (the webhook first), sealed per-profile connections in `DATA_DIR/integrations/`, a durable outbox with idempotency, backoff and rate limits ([INTEGRATIONS.md](INTEGRATIONS.md)) |
| `web/` | The nginx image: builds the frontend, adds `catalogue/media`, proxies `/api` |
| `catalogue/` | The exercise database: one JSON per exercise, translations, the licensed 180 px media |
| `mcp/` | Optional MCP server for AI clients: reads the data folder, `log_workout` saves through the API |
| `scripts/` | Build and release helpers, see [scripts/README.md](../scripts/README.md) |
| `website/` | opengym.ch, plain HTML |
| `helm/`, `kubernetes/`, `contrib/nix/` | Other ways to deploy |

## Frontend

```mermaid
flowchart TB
  V["views/ and sheets.jsx<br/>(screens and bottom sheets)"] --> S["store/useStore.js<br/>persisted state S"]
  V --> U["store/useUI.js<br/>modals, toasts, timers"]
  V --> L["lib/ (pure logic)"]
  S --> L
  S -- "debounced push, pull, merge" --> API["lib/api.js<br/>the only fetch wrapper"]
```

- **State.** `useStore.js` holds everything a profile owns (`S`): routines, workouts, weigh-ins,
  settings. It is saved to `localStorage` and pushed to the server when signed in. `useUI.js` is everything that should not
  survive a reload.
- **Logic in `lib/`.** Anything that decides what you lift next, or reads a logged session back, is
  a pure function with a test beside it. Views stay thin.
- **Build switches.** The `VITE_DEMO` flag for the demo is the only one; every other build is the
  same web app.

## Sync

Each profile is one JSON document with a server revision. A device sends the revision it last
saw; if someone else wrote in between, the server answers 409 with the current document, and the
device merges and tries again.

```mermaid
sequenceDiagram
  participant P as Phone
  participant S as Server
  participant L as Laptop
  P->>S: PUT /api/data (baseRev 7)
  S-->>P: 200, rev 8
  L->>S: PUT /api/data (baseRev 7)
  S-->>L: 409 + document at rev 8
  L->>L: merge field by field (lib/sync-merge.js)
  L->>S: PUT /api/data (baseRev 8)
  S-->>L: 200, rev 9
```

Every change carries its own timestamp, down to one setting or one field of a routine, so the merge
keeps the newest edit of each and a deletion stays deleted. The server applies the same rules for
writers that don't stamp (older apps, API scripts) in `api/sync-stamps.js`.

## Code that exists twice on purpose

The API image only contains `api/`, so a few rules are hand-copied from the frontend instead of
imported. When you change one side, change the other in the same pull request:

| Frontend | Server | Held together by |
|---|---|---|
| `lib/sync-merge.js` | `api/sync-stamps.js` | `lib/sync-stamps-parity.test.js` runs both on the same cases |
| `lib/glyphs.js` | `api/domain/glyphs.js` | `lib/glyphs-parity.test.js` |
| `lib/nudge.js` | `api/nudge.js` | mirrored cases in `lib/nudge.test.js` and `api/test/nudge.test.js` |
| `lib/queue.js` | `api/queue.js` | mirrored cases in `lib/queue.test.js` and `api/test/queue.test.js` |

The last two have no test that compares the code itself, so a change on one side only is not
caught automatically.

Equipment per gym (#808) needed no new rule on either side, on purpose. Each equipment profile
carries its gym's `plates`, `dumbbells`, `barDefaults` and `stackWeights` as ordinary entry fields
(merged field by field like any other, and put back by the server when an older app leaves them
out), and the top-level fields of the same names stay the active gym's copy, which every reader and
every older app keeps using. `frontend/src/lib/gym-inventory.js` keeps the two in step on each
change; its header says how and why.

Some code goes the other way: the app imports `api/domain/` directly (the streak walk, the starter
plans, the plan generator and validator, the exercise library), so both sides run the same rules.
That is why the web image copies `api/domain/` into its build stage (and, while the Coach exists,
`api/coach/core/`).

## Server

`api/server.js` is a single `node:http` server. Routes are keys of one object
(`routes['GET /api/health']`), matched on method and path. Storage is two kinds of JSON file under
`DATA_DIR`: `db.json` for users, passkeys, invites and push subscriptions,
and one `state-<uid>.json` per profile. Every write goes to a temp file first and is renamed over
the old one (`durable.js`), so a crash never leaves half a file.

Sign-in is a passkey (`@simplewebauthn/server`), optionally a password, plus a signed session
cookie. Phones get the same signed session as a bearer token, made by pairing with a one-time code
(`device-link.js`). Every route is listed in `api/openapi.yaml`, and `openapi-routes.test.js` fails
when the two disagree.

## Exercise media

The animations are licensed from Gym visual and not covered by the AGPL (NOTICE.md). The licence
decides where each size may go, and the build follows it:

```mermaid
flowchart LR
  C["catalogue/media<br/>180 px stills + clips"] --> WEB["web image, demo, self-hosted"]
  C --> CI["CI builds (tests)"]
```

Nothing larger than 180 px is ever committed, served by a server, or uploaded to CI.

## CI and releases

```mermaid
flowchart LR
  PR[Pull request] --> T["GitHub Actions<br/>test.yml"]
  T --> MAIN[main]
  MAIN --> MIR["mirror.yml"] --> GL["GitLab mirror CI<br/>tests, image checks, scans, SBOMs"]
  MAIN --> PG["pages.yml<br/>demo"]
  REL[Published release] --> DP["docker-publish.yml<br/>GHCR images"]
```

GitHub is the home of the project. GitLab is a fast-forward-only mirror. A release is the Docker
images; the [changelog](../CHANGELOG.md) format is described at its top.

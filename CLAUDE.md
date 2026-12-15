# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.
For people, the same map with diagrams is [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> **openGym Next fork: first session?** Read [AGENTS.md](AGENTS.md) first. It says where to start,
> which task to take ([docs/next/NEXT-STEPS.md](docs/next/NEXT-STEPS.md)) and the fork's hard rules
> (draft PRs on the fork only, no telemetry, Safari 15.5 bundle guard). The rest of this file is upstream's.

## What this is

openGym is a self-hosted gym and body-weight tracker. Two containers (`api` + `web`) plus a
`./data` folder the user owns: no third-party account, no telemetry. Passkey (WebAuthn) login,
installable as a PWA. One web app for every screen: desktop, Android, iPhone and iPad (there are no
native shells; docs/next/adr/0016-universal-web-app.md). License: AGPL-3.0-or-later; the exercise
media are licensed separately (NOTICE.md).

## Project layout

```
frontend/   React 19 + Vite app (src/views, src/components, src/store, src/lib, src/sheets.jsx).
api/        Backend: server.js (plain node:http) plus small testable modules beside it.
            domain/ is runtime-neutral domain code (streak walk, starter plans, plan generator and
            validator, exercise library) that the app and the MCP server import too.
            openapi.yaml documents every route.
web/        Multi-stage Dockerfile (builds frontend, adds catalogue/media, serves with nginx) and
            nginx.conf.template (serves the app, proxies /api).
catalogue/  The exercise database: exercises/<id>.json, i18n/, licensed 180 px media/.
mcp/        Optional MCP server: stdio (src/index.js, reads DATA_DIR or the api) and Streamable
            HTTP (src/http.js, the opt-in `mcp` container behind /mcp, scoped tokens only).
            Write tools (log_workout, routines, settings, modules) save through the api. docs/MCP_REMOTE.md.
scripts/    Build, CI and release helpers (scripts/README.md).
website/    opengym.ch, plain HTML/CSS/JS, deployed separately.
helm/, kubernetes/, contrib/nix/   Other ways to deploy.
docs/       Guides indexed in docs/README.md; docs/dev/ holds feature design notes.
```

## Commands

```bash
# Local stack (api + web, prebuilt or built from source)
cp .env.example .env
docker compose up -d --build

# Frontend dev server (hot reload), proxies /api to :3000
cd frontend && npm install && npm run dev

# Tests (Node 26, the version CI and the api/web images use; the mcp image pins node:22)
cd frontend && npm test                          # vitest run, the whole suite
cd frontend && npx vitest run src/lib/progression.test.js   # one file
cd frontend && npx vitest run -t "some test name"           # one test by name
cd api && npm test                               # node --test
cd mcp && npm test

# Checks CI runs besides the suites (run `npm ci` in the repo root once, for js-yaml)
cd frontend && node scripts/check-locales.mjs && node scripts/check-source-strings.mjs --strict
node scripts/catalogue/build.mjs --check
node scripts/build-domain-assets.mjs --check
node scripts/build-api-docs.mjs --check

# Builds
cd frontend && npm run build
```

There is no linter/formatter config and no TypeScript; match the existing style by hand.

GitHub (`github.com/DuarteSantos8/openGym`) is the home of the project; `.github/workflows/mirror.yml`
pushes `main` and `v*` tags to the GitLab mirror (fast-forward only, never push or merge there).
Pull requests are gated by `.github/workflows/test.yml`. A release is the Docker images.

## Architecture

### Frontend (`frontend/src`)

- **`store/useStore.js`**: a single Zustand store holding the client-side app state (`S`),
  persisted to `localStorage` (`gym_state_v1`) and debounce-pushed to the server when signed in
  (`pushState`, see `lib/api.js`). On the phones it is also mirrored to a file via `lib/mobile.js`
  (`nativeSave`), since WebView storage can be evicted. `store/useUI.js` holds ephemeral UI state
  (modals, active sheet, rest timer) separately from persisted data.
- **`lib/`**: pure, framework-free helpers, each paired with a same-directory `*.test.js`. The
  domain logic lives here, most importantly:
  - `progression.js`: the progression-rule engine (linear, Greyskull LP, double and triple
    progression, time-based). Rules implement a shared policy interface.
  - `onerm.js`: estimated 1RM from logged sets (several formulas).
  - `finish-workout.js`: reduces a completed session back into state (weights advance, PRs).
  - `recovery.js` / `recovery-view.js`: the fatigue and muscle-recovery model.
  - `warmup-ramp.js` (+ `warmup-snap.js`): automatic warm-ups by load, a slot's own warm-up rows,
    rounded to the active gym (plates.js dropGrid); history.js rerampWarmups keeps them aimed.
  - `workout-model.js`, `supersetFlow.js`: the in-session workout state machine.
  - `sync-merge.js`: the field-by-field merge behind the 409 retry (see "Sync" below).
  - `exercises.js` / `exercises-data.js`: the exercise library (5,632 catalogue exercises plus
    user-defined ones). `exercises-data.js`, `instr/`, `exercise-names/` and `exercise-desc/` are
    generated from `catalogue/` by `scripts/catalogue/build.mjs`; never edit them by hand.
  - `api.js`: the only place that talks to the backend (`fetch` wrapper, session flows).
  - CONTRIBUTING.md is explicit: **anything that decides what you lift next, or reads a logged
    session back, is a pure helper here with a unit test beside it.**
- **Body measurements (`lib/measurements.js`, `views/Measurements.jsx`)**: one check-in per day.
  Built-in circumferences and legacy custom fields store cm and follow the profile's cm/in
  display. Custom definitions may specify `unit: 'cm' | 'in' | '%' | 'kg' | 'lb' | 'none'`; that
  display choice stays fixed when the profile switches kg/lb. Custom values store canonical cm, kg
  (to 0.001 kg so a tenth of a pound round-trips), percent (0 to 100) or a plain number. Each
  custom reading also carries its unit, preserving its meaning in backups without definitions.
  Once values exist, the unit selector permits cm/in or kg/lb conversions within the recorded
  type; a different type needs a new field. The body CSV names a custom column with its unit,
  "Muscle ratio (%)", and the importer reads those columns back (only from our own header).
- **`views/`**: one file per screen, routed by `react-router-dom` from `App.jsx`.
- **`sheets.jsx`**: the bottom sheets (exercise picker, exercise config, workout detail, plan
  import...). It is large; a new sheet can go into `components/` as its own file.
- **`components/`**: shared UI (charts, modals, timers, media).
- **`locales/`**: one i18n pack per language, keyed by the English string (`lib/i18n.js`,
  `i18n-core.js`). A new `t()` string goes into every pack; pt-BR inherits from pt and has a
  fingerprint test (`frontend/scripts/pt-br-inheritance-fingerprint.mjs`).

### API (`api/server.js`)

Plain `node:http`, no framework. Requests are dispatched through a `routes` object keyed by
`'METHOD /path'` (e.g. `routes['GET /api/health']`); add an endpoint by adding a key and its entry
in `openapi.yaml` (`openapi-routes.test.js` compares them). State is JSON under `DATA_DIR`:
`db.json` (users, credentials, push subscriptions, invites) and `state-<uid>.json` per user,
written temp-then-rename (`durable.js`). Custom-exercise photos and videos live in
`DATA_DIR/uploads` (`media.js`). Auth is WebAuthn passkeys (`@simplewebauthn/server`), an optional
password, and a signed session cookie (HMAC with `DATA_DIR/secret`); a session token from an
earlier pairing is still accepted as a bearer token, but no route gives out a new one. Optional pieces are gated by env vars: `ADMIN_UIDS`, `INVITE_ONLY`,
`ALLOW_GUEST`, `PASSWORD_LOGIN`, `AUDIT_*`, `API_TOKENS` (scoped `ogt_` tokens, `tokens.js`,
docs/API_TOKENS.md: never a session, only `/api/token/*`), `INTEGRATIONS` (`api/integrations/`: providers, sealed
connections in `DATA_DIR/integrations/`, the outbound webhook; docs/INTEGRATIONS.md), `ACTIVITY_UPLOADS` (the
upload address for activity files, an upload-only `inbox` token, files in `DATA_DIR/inbox/`; ADR 0017). Web Push (`web-push`, VAPID keys in `data/vapid.json`)
drives rest-timer and reminder notifications.

### Sync

Each profile is one document with a server revision. A device PUTs with the revision it last saw;
if another device wrote in between, the server answers 409 with the current document and the
client merges (`lib/sync-merge.js`) and retries. Every change carries its own stamp, per setting
and per field, so the newest edit of each wins and deletions stay deleted.

### Code that exists twice on purpose

The API image cannot import the frontend, so some rules are hand-copied. Change both sides
together: `lib/sync-merge.js` and `api/sync-stamps.js` (parity test), `lib/glyphs.js` and
`api/domain/glyphs.js` (parity test), `lib/nudge.js` and `api/nudge.js`, `lib/queue.js` and
`api/queue.js` (mirrored test cases only, nothing compares the code), `lib/equipment.js` eqAvailable
and `api/domain/plan-kit.js` kitFits (parity test `lib/plan-kit-parity.test.js`), `lib/equipment.js`
profileEquipment's accessory migration and `api/domain/library.js` gymAccessories (parity test
`lib/accessories-parity.test.js`), `lib/equipment.js` accessoriesOf and `scripts/routines/lib.mjs`
kitOf's accessories (the routines submit service ships that file alone; parity test in
`scripts/routines/routines.test.mjs`), `lib/progression.js` POLICIES and its copy in
`api/domain/validate.js` (parity test `lib/policies-parity.test.js`), `lib/progression.js`
STAGE_SCHEMES and its copy in `api/domain/validate.js` (parity test in `api/test/validate.test.js`), `lib/programmes.js`
programmeStatus (the running week, by the calendar or by sessions) and `api/domain/programme-week.js` programmeWeek
(parity test `lib/programme-week-parity.test.js`), `lib/stats-exclude.js` isStatsExcluded and its copy in
`api/domain/stats-exclude.js` (parity test `api/test/stats-exclude.test.js`), the built-in measurement keys and labels, custom units and vital ranges (`lib/measurements.js`, `lib/vitals.js`) and the activity level ids (`lib/body-derived.js`) with their copies in `api/measurements-schema.js` (parity test `api/test/measurements-keys-schema.test.js`). The routine glyphs' parity test is `lib/glyphs-parity.test.js`. The other way round,
the app imports `api/domain/` directly (the streak walk, the starter plans, the plan generator, the
plan validator, the exercise library), and so does the MCP server (`draft_plan`).

### MCP server (`mcp/src`)

MCP bridge (`@modelcontextprotocol/sdk`) over stdio (`index.js`: the data folder, or the api with a
token) and Streamable HTTP (`http.js`: scoped tokens only, `/api/token/me` asked on every request).
`state.js` loads and derives the data, `tools.js` defines the read tools (zod schemas), `labels.js`
maps keys to readable labels, `server.js` registers the tools and resources a token's scopes allow
(`TOOL_NEEDS`). The write tools never write the file: they build the change with the frontend's
pure helpers (`log-workout.js`, `routine-write.js`, …) and save it through the api with a scoped
token (`api-client.js`, which labels each write with `X-OpenGym-Tool`), the way a device syncs.
`settings-tools.js` reads and changes settings (each value checked against `api/settings-schema.js`,
which the api checks again), switches feature add-ons (`frontend/src/lib/modules.js`) and says what
the connection may do (`get_access`); a token's activity log is the app's, never a tool's. Tokens
have six categories, `settings` included (`api/tokens.js`, docs/API_TOKENS.md). See `mcp/README.md`.

### Passkeys and self-hosting constraints

WebAuthn passkeys are bound to an exact hostname (`RP_ID`) and need HTTPS (localhost excepted).
Read `docs/SELF_HOSTING.md` before touching auth, session or notification code; it documents the
env-var contract (`RP_ID`, `ORIGIN`, `PORT`, `WEB_PORT`, `NGINX_PORT`, `BACKEND`, `SESSION_DAYS`,
`ADMIN_UIDS`, `INVITE_ONLY`, `ALLOW_GUEST`, `AUDIT_*`, `VAPID_SUBJECT`) that real deployments
depend on.

### Docker / deploy

`docker-compose.yml` has two services, `api` and `web`. The web image builds `frontend/`, copies
`catalogue/media` into it as `/exercise-media/`, and nginx proxies `/api` to the api (one origin,
which passkeys require). `web/nginx.conf.template` is rendered from env vars at start
(`NGINX_PORT`, `BACKEND`, `PORT`), so remapping works against prebuilt images.

### Exercise media (licence, read before touching media)

The stills and animations are licensed from Gym visual, not AGPL. Only 180 px files may be in the
repository, CI, the web image, the demo or a self-hosted server (`scripts/catalogue/check-media.mjs`
enforces it). Never commit, upload or serve anything larger, and never feed the media to an AI
tool.

## Guidelines from CONTRIBUTING.md worth knowing before changing code

- **Dependency-light is a hard constraint.** Frontend: React + Router + Zustand at the core, plus
  `three`, `echarts`, `motion`, `@mediapipe/tasks-vision`, `jsqr` and `lean-qr` for specific screens. `api/`: three
  dependencies. New dependencies are a hard sell either side.
- Don't commit `data/`. Don't add or replace anything in `catalogue/media/`.
- Training-logic changes (progression, 1RM, session read-back) need a unit test in `src/lib`
  beside the code.
- User-facing text: plain and human, no em dashes. CHANGELOG.md is written at release time.

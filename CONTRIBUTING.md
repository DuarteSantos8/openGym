# Contributing to openGym

Thanks for taking a look. openGym is deliberately small and light on dependencies, and the aim is
to keep it that way: easy to read, easy to self-host.

## Project layout

```
frontend/   React + Vite app (src/views, src/components, src/store, src/lib). Builds to static files.
            android/ and ios/ are the Capacitor shells for the phone apps, with the Wear OS app in
            android/wear and the Apple Watch app and widgets in ios/. garmin/ is the Garmin app.
watch-zepp/ The Zepp OS (Amazfit) watch app.
api/        Backend: server.js on plain node:http, three dependencies (@simplewebauthn/server,
            web-push, undici). coach/ is the optional AI coach; openapi.yaml documents every route.
web/        Multi-stage Dockerfile (builds the frontend, serves it with nginx) and the nginx template.
mcp/        Optional MCP server for AI clients (Claude, ChatGPT, Cursor, ...): a local process, or
            the opt-in `mcp` container behind /mcp. See mcp/README.md.
catalogue/  The exercise catalogue: one JSON file per exercise, translations in i18n/, and the
            licensed 180 px stills and animations in media/ (catalogue/README.md).
routines/   Routines the AI coach can suggest and import (docs/ROUTINES_LIBRARY.md).
website/    The static project site at opengym.ch.
helm/, kubernetes/, contrib/nix/   Other ways to deploy.
docs/       User and operator guides (index: docs/README.md); docs/dev/ has feature design notes.
scripts/    Build and release helpers (scripts/README.md).
```

The [architecture overview](docs/ARCHITECTURE.md) explains how the pieces talk to each other.

## Running for development

CI runs Node 26, the version in the web and api images.

```bash
cp .env.example .env
docker compose up -d --build      # api + web on :8080

cd frontend && npm install && npm run dev   # hot reload, proxies /api to :3000
cd frontend && npm test                     # training logic, locales, components
cd api && npm test
cd mcp && npm test
```

On Windows the api suite passes as well, with a few checks it cannot make there: file modes
(reported as "not checked" lines) and the tests that need a read-only directory or the Unix admin
socket (skipped, with the reason). CI runs them all on Linux. Text files check out with LF
(`.gitattributes`); a checkout made before that rule, with `core.autocrlf=true`, keeps CRLF until
it is refreshed: commit or stash first, then `git rm -r --cached -q . && git reset --hard`, or
clone again.

## Guidelines

- **Keep it dependency-light.** The frontend uses React, React Router and Zustand (plus the
  Capacitor plugins for the phone apps); `api/` has three dependencies. A new dependency on either
  side is a hard sell.
- **Match the style.** Small components, clear names, comments only where the *why* isn't obvious.
  State lives in the Zustand store (`src/store`), pure helpers in `src/lib`. There is no linter or
  formatter config, so follow the surrounding code. New frontend files are TypeScript
  ([how that works](docs/dev/TYPESCRIPT.md)).
- **Don't commit** `data/`; it is gitignored. Don't add or replace anything in
  `catalogue/media/`: the stills and animations are licensed from Gym visual, 180 px at most, and
  not open to contributions (see [NOTICE.md](NOTICE.md)).
- **Exercise fixes and translations go through `catalogue/`**, one JSON file per exercise and one
  per language. [catalogue/README.md](catalogue/README.md) explains the fields and how the app is
  built from them; don't edit the generated `frontend/src/lib/exercises-data.js` by hand.
- **Click through what you touched**, including the workout flow, in a browser before opening a
  pull request.
- **Training logic gets a unit test.** Anything that decides what you lift next, or reads a logged
  session back, belongs in a pure helper in `src/lib` with a test beside it. These rules are easy
  to get subtly wrong and nearly impossible to check by clicking; the progression engine has had
  real bugs that only a test caught.
- **Some rules exist twice on purpose**, once in `frontend/src/lib/` and once in `api/` (sync,
  queue, nudge, routine icons), because the API image can't import the frontend. Change both in the
  same pull request; [the list is here](docs/ARCHITECTURE.md#code-that-exists-twice-on-purpose).
- **Leave CHANGELOG.md alone.** Release notes are written at release time, from the merged pull
  requests.
- **New UI strings go into every locale** in `frontend/src/locales/`. English is the source
  language and has no file. `cd frontend && node scripts/check-locales.mjs` (run in CI) flags a
  key that is missing, blank or has lost a `{n}` placeholder. Portuguese (Brazil) inherits from
  Portuguese (Portugal) and has its own guard test: a new Portuguese string either gets a Brazilian
  override or is accepted as shared, then `node scripts/pt-br-inheritance-fingerprint.mjs` prints
  the numbers the test expects.

## Using AI tools

openGym itself is developed with Claude Code (see
[How openGym is built](README.md#how-opengym-is-built)), and [`CLAUDE.md`](CLAUDE.md) holds the
project context for it. You're welcome to use whatever tools you like for a pull request. The bar
is the same either way: you understand the change, it's tested, and you can answer questions about
it in review.

## What CI does with your pull request

GitHub Actions looks at what you changed and runs only that: the frontend, API and MCP tests, the
exercise catalogue and routine checks, the Docker images (built and started), or the Android build.
A docs-only change skips them all. The iPhone and Apple Watch build (`frontend/ios`) runs on a Mac;
ask in the pull request if it should be started.

Signed apps are made at release time. If your change needs a phone build to be judged, say so and
you'll get an APK or a TestFlight build. On your first pull request the workflows wait until I approve
them, so "no checks yet" just means nobody has pressed the button.

What happens after the merge is in the
[architecture overview](docs/ARCHITECTURE.md#ci-and-releases).

Merge requests still open on the GitLab mirror are reviewed too and land on `main` here. New work
should come as a GitHub pull request.

## Good first issues

- More starter plans
- Exercise translations: any language in `catalogue/i18n/` with gaps, or a new one
  (see [catalogue/README.md](catalogue/README.md#translating))
- Accessibility passes on the workout and chart screens

## Where to ask what

| You have | Goes to |
| --- | --- |
| A quick question, or you'd rather chat | [Discord](https://discord.gg/e62jY6fwVb) |
| A question, or self-hosting that won't behave | [Discussions → Q&A](https://github.com/DuarteSantos8/openGym/discussions/categories/q-a) |
| An idea you're not sure about yet | [Discussions → Ideas](https://github.com/DuarteSantos8/openGym/discussions/categories/ideas) |
| A reproducible bug | [Issues](https://github.com/DuarteSantos8/openGym/issues) |
| A change you've already built | [A pull request](https://github.com/DuarteSantos8/openGym/pulls) |
| A security problem | [Private report](https://github.com/DuarteSantos8/openGym/security/advisories/new), see [SECURITY.md](SECURITY.md) |

An answered question in Discussions is worth more than the same answer in a chat log, because the
next person searching "passkey login fails behind my reverse proxy" finds it. If a Discord answer
turns out to be worth keeping, it belongs in Discussions afterwards.

## Reporting bugs

Open an issue with what you did, what you expected, what happened, and your browser and OS. For
login or passkey problems, include your `RP_ID` and `ORIGIN` (not the contents of `data/`); most
login issues are an origin mismatch.

## Contributor License Agreement

Before your first pull request is merged, you sign the [Contributor License Agreement](CLA.md) once,
by commenting the sentence the CLA check asks for on your pull request. It covers all your past and
future contributions. You keep the copyright in your work; openGym may use and relicense it, which
is what keeps the app possible in the App Store and Google Play long term. Every version released
under the [GNU AGPL v3.0](LICENSE) stays available under it.

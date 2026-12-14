# ADR 0018: Remove the AI Coach, let assistants connect through MCP

**Status:** Accepted. Implemented on branch `feat/remove-coach-mcp-full-access`.

## Context

openGym had an optional AI Coach. The server built an allowlisted payload from a profile, sent it to
a model provider that an admin had connected, checked the answer against a closed list of change
types and showed it as a proposal the person could accept or refuse. It grew into most of what
`api/coach/` held: a job runner and queue, 22 routes (13 under `/api/coach/*` for people, 9 under
`/api/admin/coach/*` for admins), provider adapters, prompts and schemas, consent and daily caps, a
credential store per instance and per profile, a scheduled review cadence, local-model discovery,
and, in a separate `coach` image target, the Claude Agent SDK, the Codex CLI and bubblewrap.

The app itself needs no AI. The Coach was opt in twice: an admin had to enable it, and each person
accepted a consent screen before anything left the server. It was still the reason for the api's
largest optional runtime, for its widest outbound surface (the `connect-src` of the
Content-Security-Policy was opened for it) and for a large part of its test suite. Meanwhile the
MCP server (stdio, and Streamable HTTP at `/mcp`) with scoped API tokens already lets an assistant
that the person picked read their data, and change it where a token allows
([MCP_REMOTE.md](../../MCP_REMOTE.md), [API_TOKENS.md](../../API_TOKENS.md)), without openGym holding a
provider credential at all.

## Decision

Remove the AI Coach. An assistant works with openGym through MCP, with a token the person made and
scoped, in the assistant they already use. openGym no longer calls a model provider on anyone's
behalf.

## What goes

- `api/coach/` and everything in `api/server.js` that mounted it: the 22 routes, the scheduled
  reviews and their warm-up, and the `coach` block of `GET /api/config`.
- The `COACH_*` settings, `API_TARGET` and the `coach` image target with its `coach` user, the Claude
  Agent SDK, the Codex CLI, bubblewrap, the `/coach-auth` volume and the `undici` dependency. The api
  has two dependencies now, `@simplewebauthn/server` and `web-push`. The api image is one stage, and
  CI still checks that the published image has no AI runtime in it.
- `scripts/build-coach-assets.mjs` and `scripts/build-coach-library.mjs`, the Coach's test files, the
  Coach paths and schemas in `api/openapi.yaml`, the Coach capabilities in the capability manifest
  and `docs/AI_COACH.md`.
- In the web app, in the same branch: the Coach's screens, libraries, routes, its module, its
  Integrations card and its admin section. The optional provider call of App help went with them;
  App help ([ADR 0015](0015-coach-app-help.md)) stays as local matching on the device.

## What moved to `api/domain/`

Some code lived under `api/coach/core/` and is not AI: the streak walk, the starter plans, the plan
generator and its inputs, the plan validator, the exercise library and its generated data, the
glyphs, programme progress and week, the routine library and session minutes. The app, the MCP
server (`draft_plan`) and the api import it. Commit `cbf05f055` moved it to `api/domain/`, with
`isStatsExcluded` in its own file, `api/domain/stats-exclude.js`. `scripts/build-domain-assets.mjs`
generates the library and the plan-pool data, and CI runs its `--check`. Parity tests stay where the
copy they compare lives in one of those files, and went with the Coach where it did not.

Two names were left alone so that this stays a removal and not a rename: `toCoachPlan` in
`api/domain/plan-names.js`, and the `coach_contract: 1` field it stamps on a generated plan. Only
their comments changed. One behaviour changed: a plan that arrives without a name is no longer named
"Coach plan" by the validator. It stays empty, and the app words it.

## Data left on disk

Nothing a person or an operator stored is destroyed by the upgrade.

- A profile's own state may still hold a `coach` entry (the Coach's chat and settings). Nothing reads
  it. It merges like any other unknown top-level key, no API token or MCP tool can read or write it,
  and it goes with the profile.
- A server that ran the Coach may still hold `./data/coach.json`, `./data/coach/`,
  `./data/coach-auth-<profile id>.json` and `./coach-auth`. They are not read. They held the
  provider credential, so [SELF_HOSTING.md](../../SELF_HOSTING.md) tells operators they can delete
  them. Deleting a profile still removes its `coach-auth-<profile id>.json` and
  `coach/<profile id>.json`.

## Consequences

- The app has no AI feature of its own. Which assistant someone uses, and what it may see or change,
  is their choice and their token's scope, not a setting of the server.
- The web image's `connect-src` still allows any https or http address, as it did for the Coach's
  provider calls. Narrowing it is a separate security decision. The policy is kept equal in
  `web/Dockerfile`, `frontend/vercel.json`, `frontend/public/_headers` and the Cloudflare preview
  router by `csp.test.js`.
- "Coach week", the rotation in `S.queue`, is not AI and stays. So does a trainer's "coach" in the
  Trainers copy.
- Earlier records keep describing the Coach as it was: the changelog, the earlier ADRs, the
  evidence, research and legal folders, and the dated plans and ledgers under `docs/next/`. ADR 0005
  (the Coach audit), ADRs 0004 and 0007 (local inference) and the "server's Coach" row of
  [ADR 0016](0016-universal-web-app.md) are superseded where they describe the Coach.

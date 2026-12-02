# Web baseline acceptance — candidate d06537760

Date: 2026-11-30. This is the historical verification record for `d06537760`.
GitHub CI passed at that revision, and the local browser run still reported two failures.
For the merged integration and its sync follow-up, see [Web release candidate](WEB-RELEASE-CANDIDATE.md).

## Candidate and CI

- Revision: `d065377604e0b40e2c4fb3dfda005abafc02bd28` (merge of PR #173; reviewed head
  `77a424da071815811e56c651591e67ec2b76b42e`).
- GitHub `Tests / tests-ok`: **success**, run 46403469637
  (https://github.com/sorensadrgit-art/openGym/actions/runs/46403469637). CI (Linux, Node 26)
  is the integration authority and covers the cloud WebKit E2E project.
- Historical 226-browser-pass evidence belongs to `6387bdc48`, not this revision; it was not
  reused as fresh evidence.

## Local acceptance (Windows host, Node 24, bundled Chromium + WebKit)

Full battery run on the exact SHA, then a rerun after working-tree EOL normalization. Totals:

| Suite | Result |
|---|---|
| frontend vitest | 11237 / 11269 pass; 18 remaining fails in 5 files, all Windows portability artifacts (below) |
| api `node --test` | 1392 / 1404 pass; 12 fails, all Windows portability artifacts |
| mcp vitest | 158 / 159 pass; 1 fail (POSIX permission simulation) |
| mcp `check:node-loadable` | pass |
| supabase `node --test` | 51 pass, 10 skipped (live `LIVE_*` tests; never counted as pass) |
| `build` + bundle budget | pass; first load 918.5 kB script / 58.5 kB styles gz (limit 950 / 62) |
| Safari 15.5 `check-bundle-syntax` | 8 pass |
| `check-locales` / `check-source-strings --strict` | 25 packs in sync; all strings present |
| `build-api-docs --check` | pass (after EOL normalization) |
| E2E (5 projects, Chromium + WebKit) | 224 pass, 3 skipped, 2 failed (see below) |

### Windows portability artifacts (not product defects)

The local checkout had `core.autocrlf=true` (system gitconfig); generated files checked out CRLF
while tests regenerate LF. Normalized the working tree to LF per-invocation (no persistent git
config change). Remaining local failures are environment-only:

- Path-separator assertions: tests compare `path.relative` output (backslash on Windows) against
  forward-slash expectations (`color-mix-fallback`, `Seasonal.lazy`, `android-asset-packs`,
  `dockerfile-copies`/`dockerfile-copy`, `check-mobile-bundle`).
- POSIX shell spawns: `api-base.test.js` `spawnSync('sh', ...)` returns `status=null` (no `sh`).
- POSIX permission bits: `credential`, `durable`, `integrations`, `server-db-unreadable`,
  `trainers-core`, `server-media` assert `statSync(file).mode & 0o777` (e.g. 0o600 = 384,
  0o666 = 438); Windows does not implement POSIX modes. The 0600 credential-file guarantee is
  therefore untestable on this host (CI Linux covers it).
- POSIX chmod simulation: mcp `state.test.js` permission-failure case.

These are recorded honestly, not skipped silently; CI green on the exact SHA is the authority.
A small test-portability PR (normalize separators in test helpers, guard POSIX-only cases) is a
backlog proposal for the owner, not started.

### E2E failures

1. `iphone-webkit` learn-ladders "marks a rung reached": timeout under load; **passed on isolated
   rerun**. Classified flake; both runs recorded, no retry-hiding.
2. `cloud-iphone-webkit` account "ten guest workouts survive linked sign-in": reproducible
   uncaught page error "Fetch API cannot load .../api/data due to access control checks."
   PR #180 added the push boundary guard and the merged tree passed Linux CI. A later Windows
   WebKit run still reported the cancellation with that guard in place. PR #182 changes the web
   teardown path and passed the affected guest journey on Windows WebKit in a fresh local run.

## Independent review

Claude Code CLI (reviewer != implementer) reviewed the acceptance record and triage. First pass:
CHANGES REQUIRED on the historical record. It required the CI run ID, corrected the
permission-bits label and asked for the guest-sign-in failure to stay open until verified.
The original Linux run and newer follow-up evidence are cited separately.

## Hosted acceptance — BLOCKED (owner resources)

Pack Task 1.2 (disposable hosted QA: auth/sync/MCP/AI on staging) is BLOCKED pending the owner's
protected-preview access and synthetic accounts. The owner approved reusing the existing preview
and hosted Coach; execution awaits a session. Live Supabase tests are skipped locally (no `LIVE_*`
env) and never counted as passes. Hosted assertions are not claimed PASS.

## Not verified

Real phones; a screen reader by hand; Stripe; sign-up/reset emails end to end; a sign-in through
the API's OIDC on the hosted preview; the native apps. Android (pack Phase 6) is DEFERRED by owner
instruction; Stripe/paywall parked.

## Gate

The owner approves the baseline tag `ironvane-baseline-1` after the follow-up is merged. Attach the
full SHA of the exact merged revision, a passing GitHub run in which the full frontend suite and
browser matrix actually ran and passed (not skipped), the passing cloud guest-sign-in journey on
Windows-hosted Playwright WebKit and Chromium, and a passing full local frontend suite for that
exact revision. Record the tested SHA, host, browser/project, command and result. A Linux-only
pass is not a substitute for the Windows WebKit reproduction gate. Keep hosted acceptance and
real-device sync evidence in the release record.
Production promotion requires its own approval and preflight.

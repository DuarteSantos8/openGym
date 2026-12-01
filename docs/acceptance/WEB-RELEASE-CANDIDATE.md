# Web release candidate — combined QA record (pack Phase 5/6) — 2026-11-30

**Verdict: NOT READY for production.** The local web scope is green; hosted acceptance is BLOCKED
pending owner resources, and the PRs are not yet merged. READY ≠ release authorization; production
promotion is separate and owner-executed (`docs/deployment/CUTOVER.md`, `release-preflight` NO-GO).

## Candidate

- Source: `main` `d06537760` (PR #173) plus open PRs #174 (push teardown), #175 (mannequin guide
  fallback), #176 (docs + baseline), #177 (Advent search December fix), #178 (hydration), #179 (FIT
  activity import). None merged yet; the owner merges.
- A **local-only** integration branch (`qa/integration-local`, not pushed) merged all six for QA.
  It is a test artifact, not a release artifact. The release artifact must be the exact tested
  production build promoted explicitly after merge.

## Local regression (integration candidate, Windows host, Node 24)

| Suite | Result |
|---|---|
| frontend vitest (full) | 11288 pass / 18 fail — the 18 are the documented Windows test-portability artifacts (path separators, POSIX `sh`/permission simulations) in 5 files; CI Linux is the authority |
| pt-BR locale | pass (European-term overrides added for the new strings; inheritance fingerprint reviewed) |
| store + sync (parity/fuzz/characterization/contracts) | pass |
| API `node --test` contracts | pass (incl. hydrationEntries collection) |
| build + bundle budget | 918.5 kB script / 58.5 kB styles gz (limit 950/62) |
| Safari 15.5 `check-bundle-syntax` | 8 pass |
| `check-locales` / `check-source-strings --strict` | 25 packs, 6474 keys in sync; all strings present |
| E2E (5 projects, axe, no-external-request guard) | 228 pass / 3 skip / 1 fail (12.8m) |

### The one E2E failure (environment artifact, not a target-platform defect)

`cloud-iphone-webkit` › "ten guest workouts survive linked sign-in and reach a clean browser":
a WebKit fetch-cancellation race on **Windows** WebKit only. Timing-dependent (passes in isolation
and ~1/3 under load); CI **Linux WebKit is green** on the candidate; every recorded GET/PUT
`/api/data` returned 200 (no data loss). Protective fixes applied (push/pull boundary catches,
`setSync` survives a throwing subscriber). Tracked as a Windows-WebKit residual; real-device Safari
verification is the owner's Tier A journey (still outstanding).

## Browser verification (integration dist, chromium)

- Guest first screen, Home (incl. Advent calendar Door 1 in December), bottom nav render; no
  horizontal overflow at 760 px.
- **Hydration**: Water card quick-add 250 mL ×2 → "Daily totals: 500 mL" (2 events); delete → 250 mL
  + "Water deleted" + Undo; undo → 500 mL. Verified end-to-end.
- **FIT/GPX import**: Activity preview parses a synthetic GPX (0.6 km / 10 min / Other sport);
  "Add to history" saves one `S.activities` record (src: import); a second click reports "Already in
  your history." (idempotent); the activity appears in History. The file never uploads.
- Evidence screenshots: hydration card, 500 mL total, FIT import (private evidence dir).

## Hosted acceptance — BLOCKED (owner resources)

Auth/sync/MCP/AI on the protected preview, A/B isolation, restart/restore, and one consented real
Coach answer require the owner's preview session and synthetic accounts (approved in principle,
session pending). Live Supabase tests are skipped locally and never counted as passes.

## Not verified

Real phones / real Safari (owner Tier A journey); a screen reader by hand; Stripe (parked); native
Android (deferred); sign-up/reset emails end to end; hosted OIDC sign-in.

## Next action (owner)

1. Merge #177 first (December CI fix), then #176, then rebase #174/#175/#178/#179 onto main and merge.
2. Approve the `ironvane-baseline-1` tag on the merged candidate.
3. Provide a protected-preview session for hosted acceptance; confirm credential rotation.
4. Then re-run this record on the merged candidate for a READY verdict and the release preflight.
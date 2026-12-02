# Web release candidate — combined QA record (pack Phase 5/6) — 2026-11-30

**Verdict: NOT READY for production.** Hosted acceptance and physical device and sync checks remain
open. Production promotion requires the owner's explicit approval under
[`CUTOVER.md`](../deployment/CUTOVER.md).

## Candidate

- PR #180 merged the hydration, activity import, mannequin, Advent search and sync boundary
  changes into `main` at `dea7c8c4a`. The combined PR head `0d8314a6b` passed the required
  Linux gate in [run 46633272396](https://github.com/sorensadrgit-art/openGym/actions/runs/46633272396).
- Follow-up #182 preserves pending sync across reload and corrects the Windows test path assertions.
  The Windows WebKit and Chromium guest sign-in journeys passed with the fix against fresh
  local APIs. The exact merged revision still needs its own release evidence.
- The local-only branch below records earlier QA. The candidate for production must be the exact
  tested deployment that the owner approves for promotion.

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

### Windows WebKit guest-sign-in failure

The earlier local run reported a cancelled `/api/data` request during reload. The Windows trace
placed the request in the visibility/pagehide sync flush, and an isolated retry reproduced the
error. The earlier per-PR Linux runs did not exercise that local-only tree. The #182 implementation
persists the pending edit for the next active page and does not start a new PUT during unload.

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

1. Review and merge #182 after the required checks pass. #174, #175, #178 and #179 were superseded by #180.
2. Supply the protected-preview QA sessions and confirm credential rotation. Complete hosted and
   real-device acceptance against the candidate.
3. Review the exact merged SHA's baseline evidence before approving its tag.
4. Re-run the production preflight against the exact deployment before any promotion.

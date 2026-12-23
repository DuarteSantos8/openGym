# Staging acceptance checklist

Use this with [hosted release operations](../next/HOSTED-RELEASE-OPERATIONS.md) after the owner approves an isolated staging run. It defines evidence and stop conditions, not deployment authority. Record `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN` per row. A public health response, a historical local drill, and an emulated device are different evidence.

The short version, with the owner's setup steps and the phone steps, is [RELEASE-CHECKS.md](RELEASE-CHECKS.md). `scripts/acceptance/staging-check.mjs` runs the parts of sections 2 and 3 marked with it below. Settings are in [STAGING-VARIABLES.md](STAGING-VARIABLES.md).

## 1. Pin the candidate and prove isolation before writing

- Record UTC, reviewer, authorized full Git SHA and tree, CI and check-attempt URLs, API/MCP deployment IDs and their source SHAs, Worker version and traffic split, and its artifact digest and served full `APP_BUILD`. The staging branch tip and a matching short build label are not deployment receipts. Recheck all identities after a redeploy or a candidate change.
- Require a Railway/Supabase viewer, the exact provider project and environment IDs, matching Worker API/MCP origins, evidence MCP uses the private staging API, and the staged issuer/client/callback and frontend Supabase origin. Require a sanitized volume provisioning or fixture receipt, not a sample of production data. The Railway environment label `production` is not the project identity. Confirm an empty or synthetic-only `/data` volume, synthetic-only auth, no production snapshot lineage, and enough Free-plan credits, storage and backup/restore capacity. If any cannot be proved, stop before signing in, deploying, creating fixtures or restoring anything.
- After separate staging approval, follow the existing order: API at the pinned SHA, MCP at the same SHA, then Cloudflare `--env preview` only. Verify the dry-run target and bindings and record the previously active Worker version and both previous deployment IDs for rollback. Do not use a bare Worker deploy, a production environment or a production backup in this checklist.

## 2. Public smoke and privacy

`node scripts/acceptance/staging-check.mjs public --commit <full SHA>` checks the JSON values, the sign-in destination, signed-out refusals, headers, the build's commit, every listed script, an offline reopen and requests to other hosts. The quick manual version follows.

Run only against the verified staging public origin. The following uses no sessions or keys, requires HTTP 200 on all four paths, and refuses redirects. `STAGING_ORIGIN` is the exact approved HTTPS origin with no trailing slash.

```bash
set -euo pipefail
: "${STAGING_ORIGIN:?set to the approved staging HTTPS origin}"
for route in /api/health /mcp/health /.well-known/oauth-authorization-server /.well-known/oauth-protected-resource; do
  status=$(curl -q --silent --show-error --globoff --proto '=https' --max-time 15 \
    --output /dev/null --write-out '%{http_code}' "$STAGING_ORIGIN$route")
  printf '%s %s\n' "$status" "$route"
  test "$status" = 200
done
```

- Check JSON: API `ok:true` and `writable:true`; MCP `ok:true` with version; OAuth `issuer` equals the approved public origin and `resource` is that origin plus `/mcp`. Match the served JS build and auth origin to the candidate and the verified staging configuration. Do not use OAuth discovery as evidence that browser sign-in works.
- Fetch the served app shell and a normal SPA fallback route using the browser's User-Agent and an HTML `Accept` header. A plain `curl` response can miss CDN-injected scripts. Also capture a clean browser network log through boot, sign-in and sync. Check response headers, including HSTS and CSP on applicable routes. For the separately authorized production read-back, repeat the browser-UA HTML check on the real production hostname; a `workers.dev` staging run cannot exercise production zone rules. An unexpected external script, telemetry beacon, request or redirect is a stop: record only sanitized origin, path/role and whether it was requested or blocked; have the owner attribute it and verify the approved policy before rerunning. Do not publish raw HARs, cookie headers, public-config values or tracker IDs.

## 3. Synthetic hosted journey and isolation

Only after §1. Use three fresh fixture profiles, A (source), B (isolated control) and C (empty import target), and separate fresh browser profiles. Record fixture labels, expected set values and revisions, not credentials or personal identities.

`node scripts/acceptance/staging-check.mjs accounts --commit <full SHA>` covers the first two rows with A and B, except activity files and scoped tokens. The other rows are done by hand.

| Step | Expected evidence / stop condition |
|---|---|
| Sign in as A, log a distinctive set, finish, open History; sign out and sign in from a clean second browser. | Exact workout, set values and saved revision survive; no previous profile remains when signed out. Do not count cached data from the same profile as cross-browser sync. |
| Sign in as B. Compare B's own distinct fixture and A's before/after revision. If enabled, check synthetic photo/activity separation and scoped tokens with the approved endpoint flows. | A markers are absent, B's own are visible, neither can see the other's scoped records, and no unauthorized change occurred. Stop on any cross-profile visibility, mutation or provider mismatch. |
| With an A token scoped to Workouts: See, use the [MCP client flow](../MCP_REMOTE.md) and run `list_workouts`; revoke it in the UI and repeat the read. | A fixture visible before revocation, no write tool offered, old token denied afterward. Verify a fresh independently authorized read after the API restart below. |
| Export A from Settings → Data & backup, import into empty C, then restart the verified staging API once, if authorized. | C matches A's sets/weights; A revision unchanged by import; A and B markers and scoped reads survive restart; deployment and volume IDs still match. |
| **After the backup/restore drill**, delete only the agreed synthetic deletion fixture via the product UI and its normal proof flow. Keep the nondeleted control separate. | Successful completion, old account session/token denied, no residual-cleanup warning, control account's data and revision unchanged. Verify deletion separately for each approved edition/identity store in scope; API tests are not hosted Supabase auth or RLS proof. Stop on partial cleanup; do not retry blindly. Never put a restored pre-deletion copy back in service without an approved process for reconciling deletions. |

The repo's `scripts/acceptance/two-account-isolation.mjs --spawn api` is **loopback only** and refuses hosted URLs/cookies. `api/test/server-account-delete.test.js`, `api/test/durable-account-gone.test.js`, `api/test/server-ops-drill.test.js` and `api/test/data-manifest.test.js` are synthetic local controls, not substitutes for the steps above. Reuse exact-tree evidence rather than rerun them just to populate this checklist.

## 4. Backup, disposable restore, and code rollback

1. Record point-in-time and expected fixture counts, revisions and representative workouts independently, before copying. Pause synthetic writes for the capture. Follow the [staging snapshot procedure](../next/HOSTED-RELEASE-OPERATIONS.md#encrypted-staging-volume-snapshots) for the staging-only provider/archive; protect the manifest and key custody. The manifest can contain identifiers in paths. Store only sanitized counts and comparisons in the acceptance record. If the selected method uses KV, measure the actual upload value with `wc -c` on the final encoded file, not the raw tar; stop if it exceeds the [25 MiB per-value limit](https://developers.cloudflare.com/kv/platform/limits/) or the account lacks current quota. Check that the receiving and restore operators can recover the key before writing a backup.
2. Run the pinned manifest tool from a checkout of the candidate SHA on the operator's computer. The API image does not contain `api/scripts`, so the live volume is read by piping the tool into the container, where only Node is needed. Save the block below as a script outside the checkout, run it from the repository root, and pass the phase first. For `before` and `after`, follow it with the provider command that runs a program in the staging API container and passes standard input through; prove that command with the first `before` run. `restored` reads a local copy and takes no command. `SOURCE_DATA`, `RESTORED_DATA`, and `PRIVATE_EVIDENCE` are operator-supplied paths; `SOURCE_DATA` is the path inside the container, such as `/data`. `RESTORED_DATA` is an empty disposable target **before** verified extraction and never an active volume. Capture `before.json` before snapshot and `after.json` after it; capture `restored.json` after verified extraction but **before boot**. `PRIVATE_EVIDENCE` is a private directory on the operator's computer with no shared access.

   ```bash
   set -euo pipefail
   umask 077
   phase=${1:?use before, after, or restored}
   shift
   tool=api/scripts/data-manifest.mjs
   receipt=${PRIVATE_EVIDENCE:?use a private off-volume directory}/$phase.json
   case "$phase" in
     before|after)
       : "${1:?add the provider command that runs a program in the staging API container}"
       "$@" node --input-type=module - "${SOURCE_DATA:?use the verified staging-only volume}" < "$tool" > "$receipt" ;;
     restored) node "$tool" "${RESTORED_DATA:?use the extracted disposable copy}" > "$receipt" ;;
     *) exit 2 ;;
   esac
   node -e 'const m = JSON.parse(require("node:fs").readFileSync(process.argv[1])); if (m.dbReadable !== true || !m.counts?.stateFiles) process.exit(1); console.log(JSON.stringify(m.counts))' "$receipt"
   if [ "$phase" != before ]; then
     node "$tool" --compare "$PRIVATE_EVIDENCE/before.json" "$receipt" > "$PRIVATE_EVIDENCE/compare-$phase.json"
   fi
   ```

   Require `dbReadable:true`, the independently expected counts for the seeded fixtures, matching digest on the encrypted round trip and authenticated extraction, and compare exit 0 with `equal:true` both times. Compare exit 1 means differing bytes/paths; exit 2 means no trustworthy comparison. Matching hashes can describe equally unreadable data; they are not evidence of a usable restore.
3. Boot the pinned API on an isolated listener over the disposable copy, with outgoing connections blocked: a copy still holds push subscriptions and due reminders, and the server would send them again. `node api/scripts/restore-check.mjs --data <copy> --live <api folder of the live version> --next api` does this for the training data. Then prove writable health, login and both exact fixture records/revisions. Record the separate Supabase restore receipt if that store is in scope: API `/data` and client workout export cannot recover the auth database. Stop if a disposable restore is unavailable on the plan, a provider target differs, the key cannot be recovered, manifest/behavior differs, or a rollback target is missing. Preserve the active copy.
4. For an authorized **code-only** rollback rehearsal, select the recorded known-good Worker version at 100%; switch API/MCP only if needed, using their recorded deployment IDs and the same verified volume. Check compatibility first (no opaque rollback across a schema change). Re-read active IDs, the served entry/build, both health routes, OAuth and the existing synthetic workout/MCP read. Failure or ambiguity means isolate the target and escalate to the owner, not restore over the active volume or touch production. Record the return to the candidate separately and re-read revisions and health.

## 5. Final acceptance, not inferred from CI

- Phone and desktop Tier A: device/OS/browser/build and reviewer, installed PWA reopen/background/offline, sign-in → save and undo/delete a set → repeat/auto-advance → History/reload → desktop sync, screen rotation, large text/zoom/reflow and reduced motion. Use the [PR #330 verification scenarios](../verification/pr-330/VERIFICATION.md) as a guide, not physical evidence. This remains deferred until final acceptance.
- Run real Safari 15.5 Story-size share and water-unit cases, physical touch/camera permission and error handling, and VoiceOver/TalkBack per [device checks](../next/devices.md). On desktop verify keyboard-only traversal, visible focus, Escape/focus return, accessible names and spoken Saved/Undo status; check relevant contrast, narrow viewports, 200% zoom and RTL. Log exact device and user-visible result; [existing browser evidence](ACCESSIBILITY_AUDIT.md) is not conformance or physical acceptance.
- Keep hosted recovery, security/privacy and [owner/counsel decisions](OWNER_DECISIONS.md) open until evidence or an explicit applicable scope decision exists. Verify the intended production auth origin and its affiliation separately; keep billing, paid provider calls and any media without confirmed rights out of the run. Neither this checklist nor staging acceptance authorizes production deployment.

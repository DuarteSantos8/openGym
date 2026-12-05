# Security and privacy acceptance (draft)

## Final publication checkpoint - 2026-12-05

Current [executed audit and publication checks](FINAL-PUBLICATION-2026-12-05.md#dependency-audit) supersede earlier tooling counts below. Historical deployment observations have not become hosted acceptance.

This record separates synthetic/local checks from public deployment observations. No production writes, credential changes or hosted authenticated tests were made. Never reuse an exposed, revoked or quarantined credential, including for read-only validation.

| Area | Observed evidence | Boundary or next check |
|---|---|---|
| Session, CSRF, CORS, isolation and throttling | IV-W2 API and synthetic Cloud browser checks covered profile ownership, isolation, logout ordering and delayed sync; IV-W3 covered malformed input, proxy/rate-limit contracts, log redaction, and CORS on a shutdown response. See the [worker evidence](FEATURE_TEST_MATRIX.md#worker-evidence). | Verify real hosted session lifecycle, account boundaries, email/OIDC and trusted-proxy configuration separately. |
| Browser build secrets | IV-W2 `check-cloud-bundle-config.test.mjs` reproduced a privileged Supabase key being accepted in public build configuration. The guard rejects privileged values; the browser uses a public key. Fixture values only. | Verify actual QA/production public build configuration without disclosing values. Do not infer a historical credential leak from the test. |
| MCP scope and expiry | IV-W6/IV-W7 local `mcp/test/http.e2e.test.js` verified cross-user token rejection, expiry while a grant is still listed, and core API behavior with the MCP address unavailable. Controlled expiry mutation failed as expected; 14 focused tests and 162 full MCP tests passed. | This does not establish hosted discovery, grants, expiry, revocation or isolation. |
| Coach data minimization | IV-W5 `coach-robustness.test.js`: 15 local tests passed after positive controls proved actual in-scope health and workout data can exercise the sharing and media boundaries. IV-W7 sent only a synthetic help question and help text in its one live request. | No hosted privacy or production provider certification; no claim about freeform inference. |
| OAuth and graceful shutdown | IV-W3 verified readable JSON `413` from token and revoke above 16 KiB and a readable drain `503` with CORS for a late request. Cold restore and `db.json.bak` fallback used synthetic records. | Eight-second forced exit with a deliberately stalled connection, and in-flight push at shutdown, not exercised. Production CSP, log policy, backup encryption and retention are not certified. |
| Public deployment drift | Recorded production `/api/health` included `users` (the candidate returns only `ok` and `writable`); public `oidc.webOrigin` did not match the canonical origin; `/mcp` and the checked OAuth well-known routes returned 404. | Read-only observations, not proof of current candidate behavior. No count was retained in the repo. See the production config manifest in ops records. |
| Dependency advisories | IV-W1 orchestrator audit: zero shipped advisories across frontend/API/MCP. Frontend residuals were `tar` **high**, `glob` **moderate**, `minimatch` **moderate**, in Capacitor CLI development tooling. The offline helper also exited 0 with transport failures; that run is not a valid advisory result. | Re-audit with registry access and remediate compatibly. No web runtime exposure is established by those dev-only findings. |
| Repository and credentials | GitHub CLI authentication restored; PR #183 CI evidence belongs only to the recorded head. SSH key ID `171263448` remains listed in the recorded public metadata, with no key use attempted. | Owner revokes the key and verifies public removal. |

Reference: [remaining release gates](RELEASE_BLOCKERS.md). The isolated QA target and synthetic identities must be ready before any hosted auth or writes.

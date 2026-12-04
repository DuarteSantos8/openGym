# Release blockers for backend and functional web acceptance

This draft lists gates for `BACKEND_AND_FUNCTIONAL_WEB_ACCEPTED`, not a verdict. Local tests, historical PR CI and a read-only production observation are separate evidence.

| Gate | State | Evidence or owner action |
|---|---|---|
| Isolated hosted acceptance | BLOCKED (owner setup; not run) | Create the exact-SHA preview, isolated API and MCP services, fresh persistent storage and separate disposable Supabase identity environment per `HOSTED-QA-OWNER-STEPS.md` (ops records). Verify isolation before login; run the hosted journeys with two synthetic accounts, including real email/OIDC, sync, scoped MCP and restart/restore. No production clone or credentials. |
| Outstanding SSH key revocation | OPEN (owner) | Public metadata still listed SSH key ID `171263448` at the recorded check. Revoke it and confirm its absence via public metadata. Registration is not proof the key works; do not use it to check. |
| Production health schema | OPEN (deployed drift) | Production `/api/health` returned `users`; the candidate returns only `ok` and `writable`. Owner deploys the reviewed candidate only under separate promotion approval, then confirms the public response. |
| Production OIDC origin | OPEN (deployed drift) | Public config advertised OIDC but `oidc.webOrigin` differed from the canonical web origin. Align the deployment and provider callback settings, then verify against the isolated QA target. |
| Production MCP routing | OPEN (deployed drift) | Public `/mcp` and the checked OAuth authorization/protected-resource well-known routes returned 404. Verify ingress, discovery and grants before claiming hosted MCP availability. See `PRODUCTION-CONFIG-MANIFEST.md` (ops records). |
| IV-W8 secondary feature changes | MERGED / APPROVE | Lazy views retain state without losing prefetched first render. Secondary-features E2E is included at `8a10576d2` (`EXECUTION-LEDGER.md`, ops records). |
| IV-W11 seasonal asset failure | MERGED / APPROVE | At `923393aaa`, an unavailable seasonal module or stylesheet no longer takes down the app. `SeasonalLayer` draws nothing and `openSeasonal` resolves `false` (see [worker evidence](FEATURE_TEST_MATRIX.md#worker-evidence)). |
| IV-W10 browser follow-up | IN PROGRESS | The `8a10576d2` gate passed all non-browser steps; browsers finished 303 passed, 8 failed, 3 skipped (`INT/web-acceptance-8a10576d2.log`). The eight original failures passed after the IV-W10 fixes; full-matrix verification is still in progress (`IV-W10.md`). |
| GitHub and exact-head evidence | PRIOR HEAD VERIFIED | CLI authentication restored; PR #183 green at `ca5e35595` (run `47342276201`). Do not reuse it as CI proof for the later integration head. |
| Final regression | PENDING (orchestrator) | Reconcile exact-head API, MCP, frontend, build and browser results including configured skips, then obtain final independent review. |

Residuals: one high (`tar`) and two moderate (`glob`, `minimatch`) frontend development-only advisories; zero shipped advisories in the recorded audit. The stalled-connection 8-second shutdown deadline, in-flight push during shutdown, real-device rotation, and production write/restore behavior were not exercised. Native apps/devices, billing, deployment and production promotion are separate from this web scope.

Non-blocking follow-ups: the test reloads around the `Modals.jsx` `history.go` race are test-only, and the Settings Advent row still gives no feedback when its theme cannot load offline (`EXECUTION-LEDGER.md`, `IV-W12a.md`, ops records).

**Final verdict:** PENDING (orchestrator)

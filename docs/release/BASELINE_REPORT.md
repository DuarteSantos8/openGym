# Baseline | 2026-12-19

Clean pinned revision in [release plan](RELEASE_PLAN.md). Windows, Node 24.23.0, npm 12.2.3. WSL timed out before nvm; Node 26 parity needs CI. Start each row in the indicated directory. No separate lint or type-check script in the four JS packages.

| Directory | Command | Result (exit) |
|---|---|---|
| root, frontend, api, mcp | `npm ci --prefer-offline --no-fund --no-audit` | 2, 144, 139, 156 installed respectively (all 0) |
| frontend | `npx --no-install vitest run src/lib/onerm.test.js src/lib/progression.test.js --maxWorkers=8` | 186 passed (0) |
| frontend | `npm test -- --maxWorkers=8` | 12,443 passed, 9 failed (1). No `sh` on PATH; all failures in `api-base.test.js` spawning the container entry script. |
| frontend | `npx --no-install vitest run src/lib/api-base.test.js --maxWorkers=8` | 48 passed (0) after prepending the installed Git for Windows bin directory to process PATH, no test edits |
| frontend | `npx --no-install vitest run --maxWorkers=8` with Git's `sh` | 12,452 passed in 1,058 files, no failures/skips (0) |
| api, mcp | `npm test` (MCP adds `-- --maxWorkers=8`) | 1,714 and 231 passed, zero failures/skips (both 0) |
| root | `node --test cloudflare/ironvane-preview/worker.test.mjs cloudflare/worker.test.mjs` | 23 passed (0) |
| frontend | `npm run build`; `npx --no-install vitest run scripts/check-bundle-syntax.test.mjs --maxWorkers=8`; `node scripts/check-bundle-budget.mjs` | 0 each, 8 syntax tests passed; 84 first-load files, 878.5 kB scripts and 61.6 kB CSS gzip. Large chunks and ineffective dynamic imports warned. An initial `check-bundle-size.mjs` invocation failed (1): nonexistent filename, corrected to budget above. |
| frontend | `node scripts/check-locales.mjs`; `node scripts/check-source-strings.mjs --strict` | 25 locales × 6,358 keys, 5,055 translated strings (both 0) |
| root | `node scripts/catalogue/build.mjs --check`; `node scripts/build-coach-assets.mjs --check`; `node scripts/build-api-docs.mjs --check`; `node scripts/build-capabilities.mjs --check` | all 0; 5,632 exercises, 1,209 plan exercises, nine prompts, 178 endpoints, 46 schemas. At baseline the second script was named `build-coach-assets.mjs`; on current `main` it is `scripts/build-domain-assets.mjs`, which generates `api/domain/` and no longer builds prompts. |
| root, api, frontend, mcp | `npm audit --json` | 0, 0, 1, 1 respectively. Both failures: Vite critical and semver moderate, development only. `node scripts/ci/deps-audit.mjs frontend api mcp` exits 0 because shipped counts are zero. |

The [main Tests](https://github.com/sorensadrgit-art/openGym/actions/runs/50479862024) and [Windows acceptance](https://github.com/sorensadrgit-art/openGym/actions/runs/50479862110) successes are not checks on this branch. The older manifest counts (66 local, six partial, four externally blocked, one disabled and one not applicable) describe a prior assessment. In particular they do not cover all recent Rep Buddy and billing changes.

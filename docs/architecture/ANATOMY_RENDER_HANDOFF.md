# Anatomy rendering and interaction handoff

Scope: the existing Extension Lab muscle map, not a replacement workout interface. React/Zustand,
the current theme tokens, the existing SVG BodyMap and the same workout-derived levels are retained.
No schema, network origin, dependency, media licence or production change.

## Command contract

| Requirement | Implementation |
| --- | --- |
| webglhandoff | Single lazy Three.js renderer. Abort same-origin model fetch on close/unmount, release geometry/material/context on success, failure or context loss. |
| motionhandoff | On-demand frames only; one coalesced request, pause when hidden/offscreen, no automatic camera travel, live OS reduced-motion preference. Stage reveal 160ms opacity only. |
| interactionstates | React owns closed/loading/ready/error, selected muscle and time window. Camera commands and pointer tracking stay in the scene; stale callbacks cannot mutate a new session. Native buttons and the list remain keyboard accessible. |
| assetbudget | Existing self-contained GLB: 471,036 bytes, 22 meshes/primitives, 96,612 triangles, zero textures/external asset references (parsed GLB metadata). Budget 512 KiB / 100,000 triangles. Framebuffer ≤ 1,000,000 pixels, DPR ≤ 2. |
| staticfallback | SVG map and equivalent textual list use the same data and selection while closed/loading/error. The 3D chunk/model remains opt-in; no third-party requests. |
| visualqa | Add browser acceptance with WebGL disabled, reduced motion, keyboard selection, widths 320/768/1440 and attached stage screenshots; existing WebGL happy-path test retained. |

## Verification and limits

Pure frame-budget, scheduler and gesture policies are independently executable; the repository tests
also cover load cancellation, stale callbacks, context loss, orientation controls, GLB budget and
fallback responsive behavior. The remote machines were offline and the working container cannot
reach GitHub or npm, so actual repository build, bundle-size delta, full Vitest and browser results
must be obtained from the draft's CI. No measured FPS, real GPU time or real-device claim.

Review gates: `cd frontend && npm test -- --maxWorkers=8`, `npm run build`,
`npx vitest run scripts/check-bundle-syntax.test.mjs`, `node scripts/check-locales.mjs`,
`node scripts/check-source-strings.mjs --strict`, then root `npm run web-acceptance`.
Do not weaken checks or merge/promote without owner approval.

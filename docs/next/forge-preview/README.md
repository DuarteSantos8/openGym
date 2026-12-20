# IronVane Forge preview

Open the public tour at `/forge/index.html` under the frontend base path. In a guest or signed-in session, choose IronVane Forge on Home or use `#/forge`. The public page is optional and does not replace the normal app entry.

[Phone walkthrough](IronVane-Forge-Phone.mp4) · [Tour](tour-390.png) · [Narrow phone](Rep-Buddy-320.png) · [Tablet](Strength-768.png) · [Desktop](Gym-floor-1440.png)

## Scope

The scene buttons open the existing workout picker, plan, library, Rep Buddy, muscle map, optional gym check-in, stats, history and tools. There is no Coach station: the AI Coach is gone from the app, so /coach is not a route and a station pointing at it would be a dead end. Existing account gates and workout state remain in the app. Motion is disabled during active sessions in Forge. A tab remembers its selected station. The device remembers the motion switch. Browser reduced motion and data saver take precedence. No telemetry or new runtime services.

## Media

Original procedural gym built for this branch with Three.js geometry, local lighting, a camera moving down the aisle, a rack turn and a rise to the floor overview. Rendered offline through Chromium and encoded with FFmpeg. No template footage, logos, fonts, exercise media or external assets were imported. Two H.264 renditions at 24 fps, 540x960 and 1280x720. Each contains 101 frames. WebP stills supply static station views. The browser seeks the local video with requestAnimationFrame. There is no JavaScript frame cache or runtime 3D requirement. The walkthrough uses a synthetic guest account.

## Verification and limits

The Forge Playwright spec covers station selection, six viewport sizes, axe on the explorer, workout picker, Rep Buddy routing, rotation, camera inactivity on the explorer, manual motion preference, missing media and reduced motion. Forward/reverse media time is asserted on Chromium with MP4 support. Use FORGE_PROOF=1 for additional per-project screenshots. Run from frontend after staging media per the existing project instructions.

    npx vitest run --maxWorkers=8
    npm run build
    node scripts/check-bundle-budget.mjs
    npx vitest run scripts/check-bundle-syntax.test.mjs
    npx playwright test forge.e2e.mjs --workers=1

The browser runs emulate device dimensions. Physical phones and foldable hinges, production cache behavior, all locale translations, perceived motion quality on low-memory devices and sustained frame rate still require review. The public page uses English copy. Verify app deployment serves the standalone HTML and video byte ranges before enabling a marketing link.

## Rollback

Revert the isolated feature commit and rebuild. No migrations or server configuration are involved. The two local UI preferences can remain inert.
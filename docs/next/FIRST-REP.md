# The First Rep

Use the app root with a fresh, signed-out browser. Drag the weight up, focus the
grip and press Space or Enter, or activate the instruction. **Skip to sign in**
is available before graphics load. The real controls also follow the hero in
document order, so scroll, Tab and assistive navigation work independently.
Completing a lift only reveals choices. It cannot create an account or session.

[Desktop](evidence/first-rep/1440.jpg) · [Mobile](evidence/first-rep/390.jpg) ·
[Mid-lift](evidence/first-rep/390-lifting.jpg) · [Sign-in](evidence/first-rep/390-auth.jpg)

## Routing and privacy

- The signed-out shell in `frontend/src/App.jsx` wraps the existing `Login` only
  at the root and Today. Demo, deep links, provider returns, Cloud account
  screens and restored app sessions keep their existing paths.
- `Login.jsx` continues to decide which passkeys, passwords, registration,
  recovery, device codes, guest access, server OIDC and Cloud account actions
  are available. No authentication requests, credentials or provider settings
  are handled by the scene. Sheets and redirects still belong to the app.
- A local preference, `iv_first_rep_seen`, is set to 1 after skip, completion
  or selecting an authentication control. Existing local profile owners also
  go straight to sign-in. Blocked storage does not prevent access. To repeat
  the first-visit test, use a fresh temporary browser profile.
- Reduced motion avoids loading graphics entirely. If a graphics chunk or
  context fails, the same form appears with a small static weight. No telemetry,
  camera, audio, external asset host or new network service is required.

## Implementation

`frontend/src/first-rep/lift.js` owns the transition table and physical tuning.
The lift uses 158 CSS pixels or 23% of the stage height, whichever is smaller.
The completion point is 90% of that distance. Resistance uses measured pointer
speed, and a closed-form critically damped spring drives the mesh. An early
release, pointer cancellation, capture loss or window blur returns the weight
to the floor. The meter tracks the gesture directly. It does not advance with
elapsed time.

`FirstRep.jsx` owns the active pointer, focus and accessible live feedback.
`scene.js` uses the existing Three.js 0.178 renderer and GSAP 3.15.1 for the
lighting and lens timeline. The existing Motion library controls the form
slide and button stagger. The form becomes usable as the reveal starts.
The scene is loaded separately from the login controls. Rendering stops at
rest, offscreen and in a background tab. The canvas uses a 2.4 million pixel
budget, capped pixel ratio and a lower resolution after sustained slow frames.

`model.js` sweeps a rounded hexagon through the profile of a moulded head with
an inset end face. Both ends share geometry and materials. Procedural surface
maps generate the rubber, recessed markings and steel crosshatch locally.
The sweep and contact shadows use generated textures. No imported GLB,
photographs, additional physics engine, postprocessing or React renderer are
needed. The display type is the Latin subset of Anton 5.3.1 from Fontsource.
See [third-party notices](../../NOTICE.md). The functional labels use all 25
locale packs. The campaign title stays in English.

## Review and reproduction

In `frontend`, run `npm ci`, `npm test -- --maxWorkers=8`, `npm run build`,
`node scripts/check-bundle-budget.mjs` and
`npx vitest run scripts/check-bundle-syntax.test.mjs`. Run `npm run test:e2e`
with the repo's API dependencies and Playwright browsers installed. To exercise
only this flow use `npm run test:e2e -- first-rep.e2e.mjs`. All test identities
and services are local fixtures. Check the PR for counts and limitations.

The signed-out production preview was checked at 15 viewport sizes from
320 × 568 through 2560 × 1080, including landscape, tablet and foldable widths.
For each size the layout check measured the header, meter and instruction,
checked for page overflow, then scrolled to the last authentication action and
verified that the browser could tap it. The screenshots use desktop Chrome and
a touch-enabled mobile viewport.

### Local performance sample

Windows Chrome 159 with an RTX 4070 Laptop GPU, empty browser contexts, local
loopback and no network throttling. Each pass moved the pointer upward in 50
steps, then crossed the threshold. The sample counts frames containing a
WebGL draw, not physical display refreshes. The mobile rows use the same PC
with a 2× device scale factor.

| Viewport | CPU slowdown | Draw frames/s | p95 interval | Reveal starts | Ready |
| --- | --- | --- | --- | --- | --- |
| 1366 × 768 | 1× | 143 | 13 ms | 389 ms | 1046 ms |
| 390 × 844 | 1× | 166 | 7 ms | 385 ms | 1052 ms |
| 390 × 844 | 4× | 35 | 53 ms | 757 ms | 1544 ms |

These measurements ran alongside the full test suites. The throttled run under
load missed the 1.25 second target. No extra draw frames were observed over
500 ms at rest or 450 ms after reveal. The loading layout shift score was zero
in all three samples. A stalled-chunk test separately verifies immediate skip.
Playwright WebKit and phone viewports cannot establish frame rates on physical
phones. No hosted sign-in, physical-device performance check, provider change
or deployment is part of this patch.

# IronVane Forge preview

Open the public tour at `/forge/index.html` under the frontend base path. In a guest or signed-in session, choose IronVane Forge on Home or use `#/forge`. The public page is optional and does not replace the normal app entry.

[Mobile walkthrough](Forge-Flow-390.mp4) | [Desktop walkthrough](Forge-Flow-1440.mp4)

Playwright captured Chrome at 390 by 844 and 1440 by 900 with synthetic guest data. These screen recordings run at 25 fps. For the full frame rate, open the tour and select Play tour.

Earlier procedural preview

[Phone walkthrough](IronVane-Forge-Phone.mp4) · [Tour](tour-390.png) · [Narrow phone](Rep-Buddy-320.png) · [Tablet](Strength-768.png) · [Desktop](Gym-floor-1440.png)

## Scope

The scene buttons open the existing workout picker, plan, library, Rep Buddy, muscle map, optional gym check-in, stats, history and tools. There is no Coach station: the AI Coach is gone from the app, so /coach is not a route and a station pointing at it would be a dead end. Existing account gates and workout state remain in the app. Motion is disabled during active sessions in Forge. A tab remembers its selected station. The device remembers the motion switch. Browser reduced motion and data saver take precedence. No telemetry or new runtime services.

## Media

The camera follows an owner-supplied reference using generated Higgsfield Seedance 2.6 footage. The speed curve is baked into two silent local H.264 streams with FFmpeg motion interpolation. The original upload and credentials are excluded. Confirm usage rights before distribution.

Both streams use 470 frames at 48 fps. The 540 by 960 crop eases left during the turn and returns to center for the rise. The 1280 by 720 version preserves the full aisle. The turn settles at 4.3 seconds. The crane begins around 7.55 seconds and the closing view holds briefly. The hero clears by 1.2 seconds. Overhead signs pass by 1.65 and 3.4 seconds.

The guided flight uses the media clock at normal speed. Manual scrolling uses damped interpolation. Arrow keys step between scenes. The explorer plays forward and uses a GSAP seek for reverse movement. Static WebPs remain available when motion is disabled.

The play button's own press is the only input the guided flight excuses, and only while that press stays a press: a press that moves past eight pixels is a drag, and it pauses the playback like any other scroll. A scroll the flight did not ask for pauses it too, since the flight's own scroll is the one it drove.

A flight that is built again comes back to the scene the reader was on. The flight's class comes off while it is taken apart, the page gets shorter, and the browser clamps the scroll, so the scroll the reader was on does not mean the same place in the new page. Turning the phone changes the geometry under the flight as well. The resets that take the flight away for good (reduced motion, the data saver, a media error) forget the scene with it: the reader keeps the scroll they have, and a reader who never asked for a scene is not moved to one.

The guided playback starts from the frame the reader left the flight at: a scrub that is still seeking when the reader presses play is settled on the timeline first, so the camera cannot snap back to an older frame under the running flight. A play attempt that is rejected after a newer one has started does not take the flight down, and a media whose clock stops moving is a stall: the flight stops and says so. The explorer falls back to its still frame the same way a media error does, and a seek that never lands is that stall as well: the flight stops with the same word, and it does not ask the media for a frame any more.

The link to the strength scene puts `#strength` in the address, so a reload or the history finds that scene again. The hash correction still applies once per page load: a hash the reader sets themselves is not undone by a later reset, and the flight comes back to the scene they moved to.

## Verification and limits

The Forge Playwright spec covers station selection, six viewport sizes, axe on the explorer, workout picker, Rep Buddy routing, rotation, camera inactivity on the explorer, manual motion preference, missing media and reduced motion. The public tour has its own checks in the same spec: an invisible link is not a target, the hash lands on its scene, the arrow keys step from the destination, the reader's scroll pauses the playback, a drag that starts on the play button pauses it as well, a turn of the phone comes back to the same scene, a flight that is built again comes back to it too, the link to the strength scene puts it in the address, the flight keeps a native clock through the rack and crane, and the ordinary page keeps its links and its paragraphs. Use FORGE_PROOF=1 for additional per-project screenshots. Run from frontend after staging media per the existing project instructions.

The flight journeys run in every browser that can play the film, the iPhone WebKit project included: the codec is there, and the tour was never tested on it. A browser without the codec cannot have the flight, so it gets the ordinary page with its stills and its links, and that page is what those journeys assert there. A browser that leaves the media request pending gets the flight's own answer to it, the stall and the word that goes with it. The one gesture a phone browser does not have is the wheel, so the reader's scroll is a finger on the page in mobile WebKit, and the flight listens for the touch.

The Forge spec is 54 checks and no skips, up from 37 and 8.

    npx vitest run --maxWorkers=8
    npm run build
    node scripts/check-bundle-budget.mjs
    npx vitest run scripts/check-bundle-syntax.test.mjs
    npx playwright test forge.e2e.mjs --workers=1

The browser runs emulate device dimensions. Physical phones and foldable hinges, production cache behavior, all locale translations, perceived motion quality on low-memory devices and sustained frame rate still require review. The public page uses English copy. Verify app deployment serves the standalone HTML and video byte ranges before enabling a marketing link.

## Rollback

Revert the isolated feature commit and rebuild. No migrations or server configuration are involved. The two local UI preferences can remain inert.
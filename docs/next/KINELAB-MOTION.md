# KineLab Motion in IronVane

On **Today**, tap **KineLab Motion** below your workout or rest day. The shortcut
stays available during a workout. **Back to IronVane** returns you to Today.

You can also open the studio from **Library → More ways to train → Movement lab**.
That route returns you to **More ways to train**, where you can use the quick
squat counter on its own. Opening the studio leaves the camera off.

## A first session

1. Choose a movement. Start the camera and allow access when the browser asks.
   The live preview uses the camera without recording. The microphone stays off.
2. Choose **Record session** for movement data, including timing, joint positions
   and angles. To save a synchronized clip too, check **Include camera video**
   before starting that recording. The choice resets after each recording.
3. Stop recording and open **Sessions**. Select a session, scrub the timeline or
   change playback speed. Motion-only sessions use a skeleton and graphs. A session
   with video also plays its local clip.
4. Export a session or a local backup before clearing site data. Delete a session
   individually or use the studio's privacy settings to clear the library.

The studio UI is in English. The entry link and recording explanation use the
tracker's 25 language packs. The studio retains the original exercise modes, guided
range-of-motion controls, camera and overlay settings, comparison, local export,
import and device pairing. Pairing is a separate opt-in for sharing selected joint
coordinates and timing between devices. Camera frames stay local. Development-only
anatomy surfaces retain ClearCam's original availability rules.

## What is stored

The quick counter keeps the original [camera contract](../next/adr/0006-ep10-mediapipe.md).
The additional studio stores recordings only after an explicit action. Movement
sessions and settings use browser storage. Optional clips use IndexedDB. The tracker
does not add these records to workouts, cloud sync or the normal workout JSON backup.
Studio exports can contain sensitive motion data and, if selected, video.

Libraries are separated by active IronVane profile. Guest storage is shared by guests
in that browser profile. This separation prevents accidental mixing. Anyone with
access to the browser profile may be able to read its local data. Use separate
browser profiles on shared hardware. Signing out does not erase local recordings.
The library has up to 20 slots and is subject to browser quota. A full library
requires manual cleanup. Video storage failure falls back to a motion-only session
and displays a warning. Stop recording before closing the browser or terminating
the app. The in-app return link waits for the save to finish.

## Packaging and provenance

The source is adapted from [ClearCam KineLab Motion at a42ffb609](https://github.com/sorensadrgit-art/clearcam/tree/a42ffb609b06634704d381450b310c6b472378a4/apps/kinelab-motion).
The vendored runtime is in [frontend/kinelab](../../frontend/kinelab/). The separate
ClearCam monitoring server and its credentials are outside this integration.

- Retain the [ClearCam licence](../../frontend/kinelab/LICENSE.md),
  [Three.js notice](../../frontend/kinelab/src/anatomy/vendor/three-r160/LICENSE.txt),
  [BodyParts3D credits](../../frontend/public/kinelab/assets/anatomy/bodyparts3d-4-0/CREDITS.md)
  and embedded QR code notices.
- IronVane supplies the entry and return paths, local asset resolution, a video
  opt-in, profile-aware storage, durable media writes and deletion, and save-on-return
  handling. Review those differences when refreshing the upstream source.
- Run `npm ci` and `npm run build` in `frontend`. The standalone studio and export
  HTML are Vite inputs. Direct deployment of the source folder is unsupported.
- The build stages the existing Lite model and adds checksum-pinned Full and Heavy
  variants, about 40 MB extra in the distribution. Heavy is split into two static
  files. The main tracker does not fetch those models on startup. An offline build
  reuses verified files and warns about missing variants. The studio falls back to
  available models in order. The worker and main bundle share the local WASM runtime
  and both apply the MediaPipe telemetry removal plugin.
- Serve the build over HTTPS with an available camera. Use synthetic input for
  repeatable browser checks. Run the focused Playwright files `kinelab.e2e.mjs`
  and `studio-navigation.e2e.mjs` alongside the existing quick-counter tests.

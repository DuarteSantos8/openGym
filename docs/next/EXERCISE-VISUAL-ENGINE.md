# IronVane exercise visual engine

Local implementation and verification, 16 December 2026. Baseline `55a0ade83`, the Kinetic interaction branch. No changes to exercise IDs, saved sessions, routines, database, auth, API, MCP, hosting, or the media files themselves.

## What changed for a lifter

In Explore, open the exercise library and select Barbell Bench Press, Barbell Full Squat or Lever Leg Extension (Plate Loaded). The same detail sheet is available through How to do it during a workout. The initial choice on these three exercises is the credited HD poster when available. A personal photo or clip and an explicit choice of view still take priority. The first two lifts recur in the bundled [starter plans](../../api/coach/core/starter-plans.js). Program coverage is a proxy for usefulness. No individual workout logs or usage telemetry were sampled.

Press Play, select ¼, ½ or normal speed, use Restart, or expand the player. Drag the timeline or use the arrow keys to pause and inspect a position after metadata arrives. The three HD files use 1/30-second increments. Browser decoding, keyframes and timestamp rounding determine the displayed frame. Older sources have time-based seeking. GIFs have play/still switching only. Credit links stay alongside the demo. The muscle map reflects the exercise catalogue, with matching text and no inference from pixels.

For Dumbbell Biceps Curl (`0294`) and the bodyweight squat (`1197`), the movement studio adds selective lime highlights and, for the curl, hand-attached weights. The studio uses the existing pose skeleton, lighted procedural surfaces, camera presets, rotation and speed selection. Play, pause and position steps work without dragging. Unsupported WebGL or reduced motion gives a static sequence with descriptions. Illustrative patterns have a separate label when equipment or variants differ. No coach or clinician has certified these animations. Anatomical highlights are approximate.

## Why the original looked soft

The header audit found 6,554 H.264 files and as many lossless WebP stills, all 180 × 180. That comprises 5,632 canonical exercises and 922 variants. The median clip has 12 coded samples, a 3.9-second duration and an average 3.08 fps. Its median size is 21,640 bytes. The median still is 4,990 bytes. No shipped GIFs were found despite the historical setting name. Private Android animated WebP packs were unavailable.

The original full-size CSS used 260 px stills and 320 px videos, reaching 380 px on wide screens. A 320 px square stretches each axis 1.78 times. Low source resolution and sparse motion samples limit quality before CSS scaling. Neither headers nor file size establish how much blur came from an earlier encode. No resize or quality-changing CDN step was found in repository configuration. Hosted CDN behavior was outside this local review. Existing immutable caching makes versioned filenames important.

The stock player now caps the picture at 180 CSS pixels and scales it down on small screens. Compact and mini artwork is capped at 120 and 84 px respectively. Library cards use scale-down fitting. The visual surround is dark. Original white studio backdrops are intact. The [media notice](../../NOTICE.md) and [ADR 0009](adr/0009-media-licence.md) govern the restricted assets. No protected images were supplied to a model or placed in the evidence gallery. A labelled synthetic marker represents their layout. No upscaling, extraction, conversion or new distribution of those assets was performed.

## Which clips qualify

The [demo notice](../../catalogue/demos/NOTICE.md) records the existing silent H.264 transcodes and WebP posters by Your Move. The [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) terms and credit travel with each source. All four records below have 720 × 1280 video at 30 fps and 405 × 720 posters. Review sampled multiple positions in each clip for movement, equipment and framing. This provides a correspondence check only.

| Exercise ID and source | MP4 bytes | Poster bytes | Duration | Decision |
| --- | ---: | ---: | ---: | --- |
| [0025 Bench press](https://commons.wikimedia.org/wiki/File:Barbell_bench_press_exercise_demonstration.webm) | 319,467 | 8,242 | 14.83 s | Default when available |
| [0043 Back squat](https://commons.wikimedia.org/wiki/File:Barbell_back_squat_exercise_demonstration.webm) | 713,695 | 7,520 | 14.00 s | Default for barbell full squat |
| [1873 Leg extension](https://commons.wikimedia.org/wiki/File:Leg_extension_exercise_demonstration.webm) | 1,317,578 | 21,946 | 18.53 s | Default only for plate loaded |
| [1204 Lat pulldown](https://commons.wikimedia.org/wiki/File:Lat_pulldown_exercise_demonstration.webm) | 789,002 | 14,316 | 18.27 s | Withheld. A side view of a bar pulldown cannot confirm the one-arm variant. |

The supplemental index contains 14 MP4 files in all. Eight FitnessScape entries carry pending Commons review notes. They stay outside the pilot, as do the two SD clips. Existing nonpilot choices remain available except the uncertain pulldown mapping. The original index retains that row for review. The existing [photo notice](../../catalogue/photos/NOTICE.md) covers attributed Everkinetic steps. The [demo notice](../../catalogue/demos/NOTICE.md) separately identifies public-domain sequences. The source sites did not allow fresh Commons verification in this environment. The pilot uses the repository's prior records. No new external assets were admitted.

## Architecture and expansion

1. Add a fully credited record only after confirming rights, consent, equipment, movement variant, handedness and frame coverage. Keep review evidence with the source notice. Require an independent technique review for new movements. Keep a stock and text alternative. Never copy rights-limited media into a commercial build.
2. Use the same exercise key for alternative encodes of one reviewed movement. Provide `kind`, `f`, `w`, `h`, `author`, `license`, `source`, a WebP `poster` and measured `bytes`. Use a new filename for replacements. The metadata layer rejects unknown licences, invalid paths, conflicting embedded IDs and unusable dimensions. The preflight command `node scripts/catalogue/check-demo-assets.mjs --json` checks the index, catalogue, file inventory, attribution and dimensions, and emits video hashes. WebM preflight needs ffprobe. A passing file check cannot establish consent, rights or movement accuracy.
3. Add a pilot entry in `frontend/src/lib/visual-pilot.js` only with matching source URL, ID, dimensions, author, poster, licence and known frame rate. Confirm alternatives separately. `videoChoices` filters playable formats and prioritizes smaller alternatives on data saver or slow connections. The current three ship one encode each. The player uses preload none and a poster. Browser prefetch policy can vary. It pauses when hidden, offers retry, fails over to a credited alternative and keeps the poster if playback fails.
4. Keep supplemental indexes off the startup path. Local Vite serves approved extras and supports byte ranges. Paid Cloud development excludes catalogue mounts. Same-origin public file responses can enter the bounded media cache. Offline range playback needs a previously cached complete response. Indexes use network-first access. Confirm hosted WebM MIME types and caching before adding WebM to production. The current nginx media rule omits that extension.
5. Recheck the phone layout, keyboard playback, motion preferences, colour contrast, attribution, alternate encodes, variant isolation and real-device seeking. Existing IDs and user media must remain stable when the index is slow or unavailable.

## 3D, equipment and KineLab research

| Source | Decision |
| --- | --- |
| [Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy) and the [existing attribution](../../frontend/public/anatomy/ATTRIBUTION.md) | Keep the credited anatomical explorer for regional context. Its existing muscle meshes lack a verified exercise rig. |
| [MakeHuman licensing](https://static.makehumancommunity.org/about/license.html) and [Three.js skinning](https://threejs.org/docs/pages/SkinnedMesh.html) | Core MakeHuman assets are a CC0 option for a future skinned body. Review third-party rig and texture terms separately. Reuse the current Three.js renderer and [animation mixer](https://threejs.org/docs/pages/AnimationMixer.html). Require grip, bone length, contact, clearance and phase tests before introducing retargeting. |
| [CMU motion capture](http://mocap.cs.cmu.edu/faqs.php), [AddBiomechanics](https://addbiomechanics.org/) and [AMASS terms](https://amass.is.tue.mpg.de/license.html) | Evaluate specific recordings with their own rights, subjects, equipment and joint axes. Exclude restricted research-only material. A dataset label alone cannot license a movement demonstration. |
| [CreativeTrio dumbbell](https://poly.pizza/m/PW9q10xh5g) and [Poly Haven licensing](https://polyhaven.com/license) | CC0 geometry and lighting are candidates. The pilot uses local parametric weights for exact hand alignment and avoids additional model or texture downloads. |
| [MediaPipe landmarks](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) | A separate KineLab tab lets a user review an opt-in local recording alongside the reference. No frames, measurements, exercise history or account data pass through this link. |

KineLab continues to provide its local landmark display, recording and replay. No automatic alignment, joint scoring, recommended range, clinical assessment or rehabilitation cue has been added. Comparing joint tracks reliably would first require calibrated matching cameras, visible landmarks, synchronized movement phases and independently reviewed reference data. No physical camera was activated for this work.

## Local evidence and limits

The phone comparison used Chromium at 390 × 844, identical local builds apart from the branch changes, synthetic guest state, a fresh browser context per trial, blocked service workers and a routed, local copy of the same credited demo. One warm-up pair was excluded. Seven pairs alternated run order. The original flow selected Video explicitly and the new one opened the poster directly. Both waited for a decoded poster. Timings include browser automation and machine load. The test isolated interaction cost and local rendering. It did not measure a production CDN or a person's task completion time.

| Measure | Baseline | Visual engine |
| --- | ---: | ---: |
| Detail actions to see bench HD poster, from a matching search row | 2 | 1 |
| Median row click to decoded HD poster | 186.6 ms | 151.1 ms |
| Median play request to first presented frame | 21.6 ms | 55.3 ms |
| Demo MP4 requests before Play in these Chromium samples | 0 | 0 |
| Dropped / decoded frames over seven short samples | 0 / 174 | 1 / 175 |
| Phone stock fixture display size | 260 px | 180 px |
| Actual video resolution when HD is selected | 720 × 1280 | 720 × 1280 |

The median poster arrived 35.5 ms earlier. First frame arrival after Play was 33.7 ms later in this run. The same file is used in both players. There is no evidence of a decoder speedup. The larger quality gain comes from surfacing available HD, eliminating excessive enlargement elsewhere and providing review controls. The three HD clips total 2,350,740 bytes and their posters 37,708 bytes. These files were already present. The entry budget check measured 873.2 kB of script and 61.3 kB of styles gzipped.

- The local audit found no missing stock IDs. The demo preflight checked 63 IDs, 82 files and 14 videos. A synthetic VP8 WebM test pattern played at 320 × 180 under simulated data saver, ahead of a larger MP4. No synthetic demo shipped.
- A 16-case matrix covered Chromium and WebKit, 320–1280 px, portrait and landscape, light and dark, reduced motion, forced RTL direction with English content and 200% root text. No horizontal overflow. Player buttons measured at least 44 × 44 CSS px. Six scoped axe checks found no WCAG 2.0/2.1 A or AA violations. The 3D and reduced-motion spot checks also passed axe. Fullscreen entry, exit, playback, speed and keyboard seeking were exercised in both engines.
- The production build, bundle budgets, eight syntax checks, 25 locale packs, source string guard and 12,289 frontend tests passed. Some tests emitted React act warnings. The first full browser run passed 656, skipped five and hit one network-idle timeout in the practice ladder flow. The failed test passed on isolated rerun. The final rebuilt player, studio, accessibility, KineLab and ladder suites passed 110 cases with one skip. The full-run skips cover two mobile Coach recovery cases and three WebKit camera, recording or exit cases, including the KineLab replay skip in the focused run.
- The first WebKit screenshot harness cancelled intercepted video byte ranges. Serving the permitted MP4s through the local server resolved that harness issue. No protected stock media was used for screenshots. Browser automation does not certify screen readers, real iOS/Android codecs, low-power hardware, hosted caching, licensing or technique.

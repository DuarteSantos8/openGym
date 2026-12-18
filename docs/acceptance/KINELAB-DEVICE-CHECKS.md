# IronVane and KineLab acceptance, 2026-12-16 UTC

**Promotion is blocked.** The local phone and browser checks use synthetic records.
They do not certify the hosted release. No deployment, production action, staging
sign-in, access change or hosted write was performed.

## Physical Samsung

Codex ran the engineering checks on a Samsung SM-F976U with Android 17 and Chrome
159.0.8154.58. The device owner operated the phone for installation, reopening,
rotation and the initial camera prompt. The second browser was Windows Chrome
159.0.8154.59.

The starting build displayed `1.4.5+70fc3eef2ca1a7a777341180db7f851f4b657d23`.
It used the self-hosted edition on USB loopback with a disposable API.
The mobile test address was HTTP. The test explicitly registered the bundled service
worker on trusted loopback for offline checks. Automatic registration on a hosted
HTTPS build remains open.

| Check | Result |
|---|---|
| Install and reopen | The owner installed the PWA and reported a standalone reopen after backgrounding. |
| Synthetic sync | The phone saved one completed 60 kg × 5 squat set. The desktop received the same set. |
| Hydration | Logging 250 mL and 8 US fl oz on the phone gave 16.5 fl oz in both browsers. Switching the desktop back to mL showed 487 mL on both, with the two original quantities preserved. |
| Saved food | A synthetic favourite added and removed on desktop disappeared from the phone. The diary entry remained. |
| Offline | With the app’s USB route removed, the API was unreachable. Reload used the service worker. Navigation, the saved set, hydration entries and removal remained intact. |
| Keyboard and dialogs | The weight field stayed above the soft keyboard. The finish dialog contained focus and fitted the viewport. |
| 3D | A touch drag turned the map. It survived backgrounding, folding, unfolding and rotation. Closing removed the canvas. |
| Ten minutes | All 600 one-second samples saw a visible canvas and live WebGL context. Battery charge remained at 82% with USB connected. The battery sensor moved from 26.5 to 25.8 °C. This is not an unplugged endurance measurement. |
| Counter | The owner started the camera. A controlled ten-rep count was not completed. |
| Accessibility | Android Chrome exposed named headings, camera, knee and 3D controls. TalkBack was disabled. No spoken-navigation pass is claimed. |

## Changes tested on this branch

The follow-up test used the build of the source tree in this change. Enlarged text
formerly pushed several Add-ons cards past their boundaries. At twice the original
text size they fit on the Samsung after the fix. The phone opened
[KineLab Motion](../next/KINELAB-MOTION.md) with camera and video capture off.
A 640 × 480 generated moving pattern supplied 39 frames to the phone’s own
recording and replay pipeline. After a reload the video played, the timeline advanced
and the media element reported no error. Deleting the synthetic clip and reloading
left an empty library. No personal camera footage was recorded.

The browser tests exercise navigation, profile changes with an export tab open,
recording with and without video, replay after reload, and leaving during a save.
Chromium supplies the synthetic camera. WebKit covers navigation and layout.
Lite, Full and Heavy inference workers all reached ready in a local Chrome check.

## Remaining checks

- The isolated staging site still served `1.4.5+f43f62713`. Public health and discovery
  answered successfully. Cloudflare records a switch from placeholder origins to the
  staging Railway origins on December 12 at 17:26 UTC, followed by the latest deployment
  on December 13 at 10:30 UTC. The history does not establish data provenance.
- The connected accounts could not verify Railway or Supabase project metadata. The
  owner confirmed no sanitized receipt exists for the volume. Keep authenticated
  testing on hold under the [release guide](../next/HOSTED-RELEASE-OPERATIONS.md).
- The [remaining phone checks](../next/devices.md) include an iPhone, VoiceOver,
  Safari 15.5 Story image encoding, a mid-range Android, TalkBack and a controlled
  live count. No emulated result substitutes for them.

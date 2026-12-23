# Physical-device acceptance, 2026-12-23

**Status: BLOCKED (G18).** No iPhone or Android device was available to this session. Emulation ran and is recorded
below; it supplements and never replaces the phone rows.

## Emulated, this candidate (`eb87000f`, Windows 11, Playwright 1.65.1)

| Project | Engine | Result |
|---|---|---|
| `chromium` 390×844 | Chromium 1255 | see [VERIFICATION-EVIDENCE.json](VERIFICATION-EVIDENCE.json) `e2e` |
| `iphone-webkit` (iPhone 13 profile) | WebKit 2388 | same |
| `pixel-chromium` (Pixel 7 profile) | Chromium 1255 | same |
| `cloud-chromium`, `cloud-iphone-webkit` | Cloud edition build | same |
| `firefox`, `firefox-smoke` | not installed, opt-in (`E2E_FIREFOX=1`) | NOT RUN |

Eight widths from 320 to 1920 px, ten routes, axe WCAG 2.2 AA tags, reduced motion: [VISUAL-ACCEPTANCE.md](VISUAL-ACCEPTANCE.md).

## The owner's checklist

Exactly [RELEASE-CHECKS.md, check 4](../RELEASE-CHECKS.md#check-4-real-phones), rows 1 to 13, on one iPhone and one
mid-range Android, after staging runs the final candidate. Add, from PR #330, while logging the three-set workout in row 2:

| | Do this | Pass |
|---|---|---|
| 2a | Save a set | A check appears on the saved set, with no overlap of the top bar |
| 2b | Tap Undo | The check clears |
| 2c | Save a set, then delete that set | The check clears |
| 2d | Save three sets in a row | Each shows its check and the next set is selected by itself |
| 2e | Turn on Reduce Motion (iOS: Accessibility > Motion; Android: Remove animations) and repeat 2a | The saved state is still understandable |

Record results in [devices.md](../../next/devices.md) with app version, phone, OS version, name and date.

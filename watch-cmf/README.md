# openGym × CMF Watch 3 Pro (Standalone Watch Relay Client)

A zero-dependency companion bridge for **CMF Watch 3 Pro** (and **CMF Watch Pro 2**) that connects
to a self-hosted openGym server through the existing Watch Relay API (`/api/watch/redeem` and
`/api/watch/box`) — with **zero changes** to `api/` or `frontend/`.

## Why this works on a closed RTOS watch

The CMF Watch 3 Pro runs a closed RTOS with no third-party app store. Instead of flashing custom
firmware, this bridge reuses the stock BLE protocol (shared with Watch Pro 2 per Gadgetbridge) and
drives the watch's built-in screens as a live workout HUD:

| Watch surface | BLE opcode | How openGym uses it |
|---|---|---|
| Music player card | `FFFF:905C` | Silent in-place HUD: current exercise, set, load/reps, live HR, rest countdown |
| Media buttons | `FFFF:A05D` | `play/pause`: start routine / log set / double-press finish; `next`: skip rest or next exercise; `prev`: +15 s rest or previous exercise; `vol±`: adjust weight/reps |
| Contacts list | `00D5:0001` | Scrollable 20-row workout overview with completion markers |
| Weather tile | `FFFF:906B` | 32-byte workout/rest progress ticker |
| Notification + Motor | `0065:0001` + `AT SETMOTOR=1` | Rest-over alert and haptic tap |
| Heart rate | `00E0:0001` / `FFFF:A078` | Per-set average and max HR attached to `setDone` |

## Constraints and hardware verification notes

- **One BLE session at a time:** Disconnect the official **Nothing X** app while using direct BLE.
- **Requires a self-hosted openGym server:** Pair with the 12-character code from
  **Settings → Watches → Zepp OS watch → Pair a watch**.
- **Hardware verification status:** Frame layout (`0xF5`), AES-128-CBC crypto, `AT GETSECRET`
  pairing, and core opcodes follow `joshuapassos/CMF-Watch-Pro-2-BLE-Protocol` and Gadgetbridge
  `CmfWatchProSupport`. `MUSIC_BUTTON` byte codes and `SPORT_DATA_SYNC` are implemented from the
  Watch Pro 2 reverse-engineering spec with a configurable button map and live diagnostic log so
  Watch 3 Pro firmware differences can be verified directly on device.

## Running tests

```bash
cd watch-cmf && npm test
```

## Running the Web Bluetooth bridge

Serve `watch-cmf/` over HTTPS or `localhost` and open `/web/index.html` in Chrome (Android or
desktop). You can test the full encrypted protocol without a watch using **Use Built-in Simulator**.

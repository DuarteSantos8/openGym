# openGym × CMF Watch 3 Pro (Native Android BLE Bridge)

Native Android Bluetooth LE support for **CMF Watch 3 Pro** and **CMF Watch Pro 2** built directly
into `frontend/android` (`CmfWatchBridgePlugin.java` + `CmfBleProtocol.java` + `lib/cmf-watch.ts`).

## Highlights

- **100% offline & zero external dependencies:** Uses Android platform `BluetoothGatt` and
  `javax.crypto` (no Google Play Services, no cloud account, no root, works in `sideload`, `play`,
  `fdroid`, and `openGym Offline` builds).
- **Full openGym Watch Sync Protocol 2:** Plugs into `lib/watch-sync.ts` (`startLinkSync`) so
  workouts, sets, rest timers, and heart rate follow the same sync engine as Wear OS and Apple Watch.
- **Stock firmware surfaces used safely (zero custom firmware flashing):**
  - **Music player screen (`FFFF:905C`):** Live 2 × 64-byte workout HUD (exercise, set progress,
    load/reps, live HR, rest countdown).
  - **5 media buttons (`FFFF:A05D`):** `play/pause` (start routine / log set / double-press finish),
    `next` (skip rest / next exercise), `prev` (+15 s rest / previous exercise), `vol+`/`vol-`
    (adjust weight by the exercise's own step, or reps on bodyweight exercises).
  - **Contacts list (`00D5:0001`):** Scrollable 20-row workout overview.
  - **Weather tile (`FFFF:906B`):** 32-byte workout/rest progress ticker.
  - **Notifications + motor (`0065:0001` + `AT SETMOTOR=1`):** Rest-over alert + haptic buzz.
  - **Heart rate (`00E0:0001` / `FFFF:A078`):** Per-set `{ avg, max }` attached to `setDone`.

## Constraints & Watch 3 Pro hardware verification status

- **Single BLE central limit:** The watch serves one phone BLE session at a time. Disconnect
  **Nothing X** while using direct BLE.
- **Protocol verification:** Based on `joshuapassos/CMF-Watch-Pro-2-BLE-Protocol` and Gadgetbridge
  `CmfWatchProSupport`, which shares the Watch Pro 2 protocol with Watch 3 Pro. `MUSIC_BUTTON` byte
  mappings and `SPORT_DATA_SYNC` live HR frames include a live diagnostic readout in **Settings →
  Watches → CMF Watch** (`Last watch button`) and a configurable `buttonMap` override so Watch 3 Pro
  firmware variants can be verified and tuned directly on real hardware.

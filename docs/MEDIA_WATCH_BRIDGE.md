# Android Media Controls Watch Bridge (Zero-BLE)

An opt-in bridge for Android that publishes the active workout to the system `MediaSession` so
**any smartwatch or wearable with media controls** — including closed-RTOS watches like the
**CMF Watch 3 Pro** while still paired to **Nothing X**, Xiaomi/Amazfit bands, Fitbit, Huawei, or
Bluetooth headphones — can view and control openGym workouts without disconnecting the vendor app.

## What it does

- **Current set / rest display:** Mirrors the current exercise, set progress, load/reps, or live
  rest countdown onto the watch's media player screen.
- **Wrist controls (standard openGym Watch Sync Protocol 2 events):**
  - **Play / Pause:** Start today's planned routine when idle, log the next set during a workout,
    or press twice when all sets are done to finish and save.
  - **Next:** Skip the active rest timer, or advance to the next exercise when not resting.
  - **Previous:** Add +15 s to the active rest timer, or step back to the previous exercise.
- **Heart rate:** Pairs naturally with openGym's existing **Health Connect** integration (Nothing X
  writes heart rate to Health Connect and openGym reads per-set heart rate automatically).
- **Zero extra dependencies & F-Droid compatible:** Uses only standard Android `MediaSession` APIs
  (no Google Play Services, works in `sideload`, `play`, `fdroid`, and `offline` builds).

## Trade-off

Because Android shares media transport buttons with music players, this bridge is **off by default**
and opt-in under **Settings → Watches → Media controls watch** so it never overrides Spotify,
YouTube Music, or podcasts unless you enable it.

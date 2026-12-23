# openGym — offline Android APK fork

This fork targets **only the standalone offline Android app**, with local exercise catalogue,
built-in 180px still images and animations, local workout logging, plans and backup files.

**No backend/server deployment and no online Coach.** The offline Android flavor removes
`android.permission.INTERNET` and `ACCESS_NETWORK_STATE`. It uses
`ch.duartesantos.opengym.offline`, which can be installed beside the normal app.

## Build

Prerequisites: Node.js 26, JDK 21, Android SDK 36 and platform build tools.

```bash
cd frontend
npm ci
npm run build:offline
cd android
./gradlew :app:assembleOfflineDebug
cd ../..
bash scripts/android/check-offline.sh frontend/android/app/build/outputs/apk/offline/debug/app-offline-debug.apk
```

The generated debug APK is under `frontend/android/app/build/outputs/apk/offline/debug/`.
GitHub Actions (`.github/workflows/offline-apk.yml`) builds and uploads the APK.

### Built-in exercise media — DO NOT REMOVE

`catalogue/media/` contains the checked-in 180px stills and MP4 animations, plus a media
license notice. `scripts/catalogue/stage-media.mjs` copies them to
`frontend/dist/exercise-media/{still,clip}/` before `cap sync` packages them.
Do **not** set `APP_MEDIA_DIR` or `VITE_CLIP_EXT=webp` for this repository-only build;
those values are for private high-resolution release assets.

The mobile bundle check verifies that required catalogue exercise files are present.
The APK check verifies network permissions, ML Kit exclusion, and non-free/network SDK absence.

## Scope

This branch trims iOS, Garmin/Wear, server deployment, web publishing and documentation.
It disables AI Coach, remote integrations and online routes. Some local workout and
backup functionality reuses legacy state/sync helpers; those must be retained until they
can be removed without breaking on-device data.

License: AGPL-3.0-or-later. See `LICENSE`, `NOTICE.md` and
`catalogue/media/NOTICE.md` for terms and bundled-media restrictions.

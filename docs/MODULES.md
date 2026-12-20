# Modules

openGym can be a plain training log or the whole lot. **Settings → Modules** switches whole
feature areas on and off, so the app shows only what you use. The idea came from the community on
Discord (thanks seals187 and Shadowbyte): "it's important not to overload the app with 1000
functions and settings".

These are parts of openGym itself, not third-party plugins. Nothing outside the app can add code.

## What stays on

Logging a workout, your plans and routines, history, the exercise library and the basic stats
(workouts, the activity heatmap, exercise progress, muscles) are the core. They are not modules and
cannot be switched off.

## The modules

| Module | What it adds, and what disappears while it's off |
|---|---|
| **Effort** | The RIR or RPE column in a workout, the Effort part of Stats, effort on the exercise chart and in its day list, the Effort per set setting. Ratings you already logged stay in your history. |
| **Plates and warm-ups** | The plate line under each set (and the plate badge in Focus view), and automatic warm-ups. Warm-ups you planned yourself stay. Your plates, bars and dumbbells in Equipment stay, as they also round weights. |
| **Strength levels** | The Strength levels card in Stats, the level in an exercise's detail, the About you row. |
| **Form videos** | Filming a set, the video badge on a set row, the form videos in an exercise's detail. Videos you filmed stay. |
| **Gym check-in** | The check-in card on Home, the check-in screen with your membership codes, NFC stickers. Your cards stay. Before 1.4.4 this had its own switch in Look & Home, which still counts until you set the module. |
| **Body picker** | Ironvane. The "Tap where you want to get stronger" card on Home: the drawn body, or your own front and back photo, with a chip per area; Show exercises opens Explore muscles on the picked areas (any of them), Build a session the session builder. The photos and the picks are kept in this browser only (IndexedDB `ironvane-body`, localStorage `iv_body_focus`): never sent to the server, synced or put in an export. Reset everything, every sign-out and another account signing in on this browser delete them. The pose model runs on the device once, when a photo is added. Off hides the card; the photos and picks stay for when it is back on. In every preset. |
| **Body** | The body weight card on Home, the Body part of Stats (weight chart, goal, measurements, progress photos) and its Weight 30d figure, the weigh-in before a workout, the measurements and photos screens, the body weight settings. |
| **Nutrition diary** | Off by default. A Home tile and a link in Modules → Body and health open the local food diary. Log food per day and meal, reuse earlier foods, edit totals, delete and undo. Unknown nutrients remain unknown. Turning it off hides the route and links without deleting entries. Optional [Open Food Facts barcode lookup](INTEGRATIONS.md#open-food-facts-barcode-previews-food_lookup) is available to signed-in users when the operator enables FOOD_LOOKUP and the Nutrition choice has synced. Lookup previews; Save creates an entry with its original source snapshot. Manual logging remains available offline. No new Coach or MCP diary access is added. |
| **Health** | The daily check-in (its row in Settings → Workout and its card in Stats) and recovery tips on Home. |
| **Motivation** | The streak card on Home and in Stats, monthly challenges and the trophy shelf, the week and month recap, Your year (its Home card, its Stats rows and its December notification), Share as image. With it off, Weekly sets on Home gets a small card of its own. |
| **AI Coach** | The Coach button on Plan, Ask the Coach in a workout, the Coach screens, its Settings row and Integrations card, scheduled reviews. |
| **Integrations** | The Webhooks and MCP server cards and search hits. Webhooks pause (see below). Imports and the CSV export are core and stay. |
| **Seasonal themes** | Halloween, Christmas and the advent calendar, their colours and decorations, the Seasonal themes page. |
| **IronVane Forge** | Off by default. The Forge: a guided tour of the gym on Home, the `#/forge` explorer and its stations, and the link to the public tour page. It keeps nothing in your profile: the station you were on and the motion preference live in this browser only. With it off the Forge route falls back to Home. The public tour page (`/forge/index.html`) is a static page in the build and stays reachable by its address whatever the switch says. |

A module that is off is gone everywhere it shows: Home, Stats and its index, Settings pages and
rows, the Settings search, tour stops that point at it (they are passed over), notifications it
would send.

## Presets

The row at the top picks a preset for every module at once:

- **Just training**: Effort, Plates and warm-ups, Body picker. Everything else off.
- **Training and body**: Just training plus Strength levels, Body and Health.
- **Everything**: every module on, the IronVane Forge included.
- **Custom** is what the row says once you flip a switch away from a preset.

New profiles are asked once, on the first card after setup (the one that offers the tour).
Choosing Everything explicitly enables every module. Without an explicit choice, new opt-in
modules such as Nutrition diary and the IronVane Forge stay off; existing modules retain their
defaults.

## Nothing is deleted

Switching a module off only hides it. Your weigh-ins, photos, ratings, videos, challenges and the
rest are kept, backed up, exported and synced as always. Switch it back on and everything is where
it was. The IronVane Forge keeps nothing in your profile at all: the station you were on and the
motion preference live in this browser only.

A module that is connected to something asks once before it goes off and says what pauses:

- **Integrations**: your webhooks stop sending. They stay set up; events that happen while it's off
  are not sent later.
- **AI Coach**: scheduled reviews pause, on your server and on a phone with its own key. Your setup
  and chats stay.

## Sync

The modules are a setting of your profile and sync between your devices like other settings, one
module at a time: Body off on the phone and Seasonal themes off on the laptop both hold.

## The Coach and the MCP server

Modules are about what the app shows. The data is the same either way, so the AI Coach (when its
module is on) and the MCP server keep reading everything they read before, body weight included
when Body is off. That is a deliberate choice: hiding a part of the screen should not change the
advice you get or what your own assistant can answer.

## For developers

- `frontend/src/lib/modules.js` is the one source of truth: ids, groups, presets, `isOn(S, id)`,
  `presetOf`, `applyPreset`, `setModule`. Views call `isOn`, never `S.modules` directly. Its words
  are in `lib/modules-copy.js`, inside `t()` so the string checks see them.
- `S.modules` is `{ [id]: boolean }` with only the choices made; a missing key is on except for
  modules declared `optIn: true`, which default off. It is a
  per-key field in `lib/sync-merge.js` and `api/sync-stamps.js` (`PER_KEY`).
- Central gates rather than checks in every view where a helper already decides: `effortOf`
  (history.js), `warmupAutoOf` (warmup-ramp.js), `activeSeason` (seasonal.js), `challengesOn`,
  `recapOn`, Wrapped `notifyOn`, the Coach gate and
  schedule, `directory()` in lib/integrations.js, and the settings index (`mod` on `PAGES` and
  `SEARCH` entries in views/settings-pages.js).
- The server reads `S.modules` for the Wrapped push (`api/wrapped.js`), scheduled Coach
  reviews (`api/coach/core/due.js`), the webhook hub (`api/integrations/index.js`), and food lookup
  (`api/server.js` / `api/food-lookup.js`). Food lookup requires the stored choice
  `modules.nutrition === true`, alongside authentication and the operator's FOOD_LOOKUP switch.
- A new module: add it to `MODULES` (and to a preset), its words to `modules-copy.js` and every
  locale, its `MODULE_KW` search words, then gate its surfaces with `isOn`.

The IronVane Forge is the first module with a **public page outside the app**
(`public/forge/`). A runtime flag cannot gate a file in the build output: the flag governs the
route, the Home entry and the navigation entry; the static page stays reachable by its address and
says so.

New optional module entries declare `optIn: true`: `isOn` then returns false until the profile
explicitly stores `true`. Existing entries and the legacy check-in fallback keep their defaults;
unknown ids keep their historical behavior. Add no default values to existing profiles. A module
switch hides its surfaces and pauses work; it must never delete its records or sync tombstones.

# Friends on the same server

openGym can let people on the same server connect as friends to view each other's training plan,
recent workouts and progress. It is strictly read-only, opt-in at every layer, and off unless the
server runs with `FRIENDS=on` (see [SELF_HOSTING.md](SELF_HOSTING.md)).

## Privacy model

- **Server flag:** Off unless `FRIENDS=on` is set. While off, every `/api/friends/*` route returns
  `404 { code: 'friends-off' }`.
- **User opt-in:** Every account starts with Friends disabled (`enabled: false`). Nothing is shared
  or searchable until the user enables Friends themselves. Turning Friends off ends all active and
  pending friendships and revokes live invite codes immediately.
- **Discoverability:** A separate toggle (`discoverable: false` by default). Leaving it off
  prevents others from finding you through server search (they need an invite code/QR from you),
  while you can still search for other discoverable users and send them requests.
- **Mutual & read-only:** Both people accept a request and each picks what they share with the
  other (at least one category must stay on). Friend scopes are capped at `view`; a friend can
  never modify your data.
- **Allowed categories:**
  - `metrics` (default `view`): last workout, streak, sessions per week, 8-week chart, PR flags.
  - `plans` (default `view`): weekly schedule/rotation and routines (expandable and copyable).
  - `workouts` (default `view`): paginated workout history, volume, sets, PRs and best e1RM lifts.
  - `bodyweight` (default `off`): weight trend and recent weigh-ins (explicit opt-in).
  - Measurements, progress photos, notes and nutrition are never shared between friends.
- **Anti-enumeration:** Probing a non-friend, non-discoverable, disabled or blocked user returns
  `404`, never `403`.
- **Storage:** Stored in `DATA_DIR/friends.json` (+ `friends.json.bak`), written atomically with
  mode `0600`. Invite codes are stored only as SHA-256 hashes.
- **Blocking & cooldown:** Ends any friendship in both directions immediately, hides both users
  from each other, and logs `friend.block` in the member's sharing log whenever blocking ends an
  active or pending friendship (blocking a discoverable user without an existing friendship adds
  them to your block list without a sharing-log entry). Incoming requests can be blocked directly
  without accepting first. Declining a discoverable request starts a 24-hour cooldown before the
  same sender can send another request without an invite code. Unblocking never restores a previous
  friendship.
- **Sharing log & GDPR export:** While `FRIENDS=on`, `/api/sharing/log` and `/api/sharing/export`
  are available even when `TRAINERS=off`. The export includes your `friends` record (preferences,
  friendships, blocks, code metadata without hashes, consents, kudos and challenges).
- **Retention & pruning:** Ended friendships, revoked consents and declined/ended challenges older
  than 30 days are pruned on write, and repeated request/cancel loops are deduplicated per pair.
- **Account deletion:** Removing an account deletes its preferences, invite codes, friendships,
  blocks, consents, kudos and challenges from `friends.json`, and anonymizes peer sharing logs.

## Connecting

1. **QR / Invite code (`FR-XXXXX-XXXXX`):** One user generates a time-limited code (50 random bits,
   default 1 use, 7 days) and shares the code or QR link (`ORIGIN/#/friends?code=FR-XXXXX-XXXXX`).
   The other user scans the QR code (native ML Kit on iOS/Android, browser camera or photo import
   on web/PWA/F-Droid), types the code, or opens the link, reviews the consent screen and picks
   what to share, then sends the request.
2. **Server search:** If the target enabled both Friends and discoverability, users can find them
   by display name and send a request.

The recipient accepts (picking their own sharing scopes) or declines. Changes, removals and
blocks take effect on the very next request.

## Social extras (Phase 2)

- **Kudos:** React to a friend's workout with `fire`, `clap`, `muscle` or `trophy`
  (`POST /api/friends/kudos`). Requires `workouts` to be shared.
- **Head-to-head comparison:** Compare 30-day workouts, streak, volume, PRs and common lifts
  estimated-1RM curves over the last 180 days (`GET /api/friends/compare`), converted into your
  own display unit (`kg` or `lb`).
- **1:1 challenges:** Create challenges for most workouts, most volume or best estimated 1RM over
  a date window up to 90 days (`/api/friends/challenges*`). Both friends must share the required
  category; live scores are computed server-side from their logs.
- **Push notifications:** Non-blocking notifications in all 29 languages (generated from
  `frontend/src/lib/friend-notices.js`) for friend requests, accepted requests, kudos, challenge
  invites and accepted challenges. Clicking a notification navigates straight to `#/friends`.
  Controllable via `notifications` in Friends settings.

## Endpoints

All endpoints live under `/api/friends/*` and are documented in [api/openapi.yaml](../api/openapi.yaml).
Read projections reuse `api/trainers/projections.js`, and access checks go through
`api/permissions.js` (`friend:view`).

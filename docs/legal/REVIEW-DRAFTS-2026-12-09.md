# Legal wording review drafts, 2026-12-09

> REVIEW DRAFT. NOT IN FORCE. NOT APPROVED. DO NOT PUBLISH, MERGE OR QUOTE AS POLICY.
>
> Nothing in this file changes the app, the site or the licences. The owner must approve
> the wording before anything here replaces text in `website/privacy.html`, `README.md`
> or `NOTICE.md`. Each section shows the current text, the proposed text, why each change
> is proposed, and the questions that are still open.

Scope of this draft, exactly three places:

1. `website/privacy.html` (the privacy page).
2. The Contributor License Agreement paragraph in `README.md`.
3. The Garmin paragraph in `NOTICE.md`.

Evidence read before drafting: `website/privacy.html`, `README.md`, `NOTICE.md`, `CLA.md`,
`CONTRIBUTING.md`, `LICENSE` (AGPL v3 text), `docs/SELF_HOSTING.md`, `docs/DATA_IMPORTS.md`,
`docs/API_TOKENS.md`, `docs/INTEGRATIONS.md`, `docs/AI_COACH.md`, `docs/CALENDAR.md`,
`docs/MOBILE.md`, `docs/WEBDAV_BACKUP.md`, `mcp/README.md`, `catalogue/README.md`,
`frontend/package.json`, `api/package.json`. Checked by search: no `app/` directory, no
`scripts/android/`, no `frontend/garmin/`, and no `ConnectIQ`, `GarminLink` or
`GarminMessages` references anywhere under `frontend/src`, `api`, `scripts`, `web` or `mcp`.
Checked: the Umami analytics script is present on six website pages (about, api, brand,
docs, index, privacy). The project licences its own code under AGPL (`LICENSE`, and
`AGPL-3.0-or-later` in both `package.json` files); the exercise stills and animations are
licensed separately from Gym visual and are not under the AGPL (`NOTICE.md`, exercise
media section).

Style note: the proposed wording below uses plain, human language and no em dashes, to
match the current pages.

## 1. website/privacy.html

### 1a. Current text

The page head also loads analytics (lines 10 and 32-33): a preconnect to
`https://stats.duarte-santos.ch` and a deferred script from that host with the comment
"Umami web analytics for opengym.ch (self-hosted, cookieless)." The visible article text
(lines 130-279) reads as follows.

> Privacy
>
> This page covers the openGym apps for Android and iPhone (the APK from this site and
> GitHub, the Google Play and App Store versions) and this website. Last changed:
> 31 October 2026.
>
> The short version
>
> - No account. The app works without signing up anywhere.
> - No analytics, no ads, no crash reporting, no tracking. Not in the app, not by us,
>   not by anyone we work with. There is nobody we work with.
> - Your training log stays on your phone. Workouts, plans, body weight, photos, videos
>   and settings are stored in the app's own storage on your device. We never receive
>   them.
> - You decide what leaves the phone, and only these things can: a backup you export,
>   a server you connect, the AI coach if you set it up, Health Connect or Apple Health
>   if you switch them on, the address search of the gym reminder, and a YouTube video
>   you tap to watch.
>
> When the app goes online
>
> Only for these, and only once you set them up:
>
> - Your own server. "Connect to my server" syncs your log with an openGym server you
>   run or picked yourself. That server's operator, not us, is responsible for it; on
>   your own server, that's you.
> - The AI coach. Optional and off until you set it up with an API key from an AI
>   provider of your choice (for example Anthropic, OpenAI or Google). Before the first
>   request it shows which data it sends (your training history, plan, goals and the
>   answers you gave it) and to which provider, and asks you. The request goes straight
>   from your phone to that provider, under your key and that provider's privacy
>   policy. Your name and other account details are never part of it. Using the coach
>   of your own server instead, the request goes through that server to the provider
>   its admin picked, and the app asks you about that provider the same way. Your
>   answer is remembered on the device for that provider only: switch providers and it
>   asks again, and you can take it back anytime in the coach's menu under AI data
>   sharing. A model running on your own network is not a third party, so nothing to
>   ask there.
> - Health Connect (Android) and Apple Health (iPhone). Each part has its own switch,
>   all off until you turn them on. Writing puts finished workouts and weigh-ins into
>   the health store on your phone. Reading (since v1.4.3) takes two things back: the
>   heart rate your watch saved during a workout you logged (from the last day, while
>   the app is open) and weigh-ins other apps saved (from the last 30 days; on Android
>   up to a year back the first time, if you also allow Health Connect's "past data"
>   access). They go into your own workout log on the phone and never leave it, except
>   inside that log when you sync it to your own server. Nothing is read in the
>   background, nothing else is read, and no health data goes to us or to anyone else.
>   Health data is never sold, never used for advertising and never used to decide
>   anything about credit, insurance or work.
> - Apple Watch (iPhone). During a workout the Apple Watch app reads your heart rate
>   to show it next to each set. The watch talks to your iPhone directly. Health data
>   is never sent to us and never used for advertising.
> - Wear OS watch (Android, beta). The watch app and your phone talk through Google
>   Play services' Wearable Data Layer: directly over Bluetooth or Wi-Fi, or, when
>   they are apart, through Google's encrypted sync, under Google's privacy policy.
>   During a workout the watch reads your heart rate to show it next to each set and
>   puts it into the workout on your phone. Health data is never sent to us and never
>   used for advertising.
> - Sharper animations (store versions). A basic set of exercise animations comes with
>   the app. Sharper sets are optional downloads under Settings, Animation quality,
>   delivered by Google Play or Apple like the app itself (on Auto, only over Wi-Fi).
> - Missed-day reminder (only with your own server connected). In the background the
>   app may ask your server whether you already trained today, so it doesn't nag you
>   for nothing.
> - YouTube videos, only when you tap one. A YouTube link you put on an exercise you
>   added or in a routine's notes shows as a "Watch video" card, and nothing is
>   loaded from YouTube until you tap it. Then, on Android and in the browser, the
>   video plays in the app from youtube-nocookie.com, YouTube's privacy-enhanced
>   player: Google (YouTube's owner) gets your IP address and which video it is, and
>   the player may keep a little data of its own on the phone, under Google's privacy
>   policy. On the iPhone the tap opens the video in YouTube or Safari instead. The
>   app never tells YouTube anything else about you or your training.
> - Update check (only the APK from this site and GitHub). When you open Settings,
>   About, the app asks GitHub's public release list whether there is a newer
>   version, and downloads it from GitHub if you tap update. The store versions are
>   updated by their store and never do this.
>
> The built-in exercise animations are inside the app, so browsing exercises needs no
> connection. The camera is used only when you scan your gym membership code or take
> a photo or video of an exercise you add yourself; scanned images are read on the
> phone and never stored or sent. Notifications (workout reminder, end of a rest) are
> scheduled on the phone itself.
>
> Gym reminder (phone app, off until you switch it on). Where your gyms are stays on
> your phone: not synced, not in backups, not sent to us or to your server. The phone
> itself notices when you walk in (Android's location service or iOS region
> monitoring), so nobody, us included, learns where you go. We don't want to know,
> honestly. Two things do go out: what you type into the map's search, and the map
> itself. On the iPhone the map is Apple Maps, so a search (and the street address of
> a pin you drop) goes to Apple, like any search in Apple's Maps app. On Android it
> is OpenStreetMap: a search goes to OpenStreetMap's Nominatim (just the text you
> typed and the rough area the map shows, at most one request a second) and the map
> tiles come from OpenStreetMap's tile servers (under their tile usage policy). "Open
> in Google Maps" sends the pin's spot to Google only when you tap it. And if the
> phone is connected to your own server, it asks that server "trained today already?"
> when you arrive, so a workout logged on your laptop doesn't get you nagged. That
> question carries the date, not your location.
>
> Deleting your data: it's on your phone, so Settings, Reset or uninstalling the app
> removes it. A backup file you exported is yours to keep or delete. On a server you
> connected, Settings, Delete my account removes your profile there.
>
> openGym is not directed at children under 13.
>
> App stores
>
> If you install openGym from Google Play or the App Store, Google or Apple handle
> the download and may collect data about it under their own privacy policies (for
> example install counts or crash statistics you allowed them to share). We can see
> the aggregated numbers they show developers; nothing that identifies you.
>
> This website
>
> opengym.ch counts page views with a self-hosted, cookieless Umami: no cookies, no
> cross-site tracking, no personal profile. The demo runs entirely in your browser
> and is never counted.
>
> The legal part
>
> - Who is responsible. Duarte Santos, Switzerland, contact@duarte-santos.ch, is the
>   controller under the Swiss Federal Act on Data Protection (FADP) and, where it
>   applies, the EU General Data Protection Regulation (GDPR). For the app that is a
>   short job: your training log is processed on your device, and the services you
>   connect (your server, an AI provider, Google or Apple) handle what you send them
>   under their own terms.
> - What we do process, and why. This website: your IP address and the request, to
>   deliver and protect the pages, and anonymous page counts (see below). Legal
>   basis: our legitimate interest in a working, secure site and in knowing which
>   pages are read (Art. 6(1)(f) GDPR). Messages you send us by e-mail, GitHub or
>   Discord: to answer you. Legal basis: our legitimate interest in answering, or
>   the steps you asked for (Art. 6(1)(b) and (f) GDPR). We keep a conversation only
>   as long as it is useful for it, then delete it.
> - Who helps. The website runs on our own server in Switzerland behind Cloudflare
>   (Cloudflare, Inc., USA), which receives your IP address to deliver the pages and
>   keep attacks out. E-mail to contact@duarte-santos.ch is hosted by Zoho in its EU
>   data centre. Where data goes to the USA, the transfer rests on the EU-US and
>   Swiss-US Data Privacy Frameworks or the EU standard contractual clauses. We sell
>   no data and share none for advertising.
> - Health data. Body weight, heart rate and workouts count as health data under the
>   FADP and the GDPR (Art. 9). openGym keeps them on your device. They only leave it
>   when you switch something on yourself: sync with your own server, Apple Health or
>   Health Connect, an AI provider, or a watch. Switching it on is your explicit
>   consent for exactly that (Art. 9(2)(a) GDPR), and switching it off withdraws it.
>   Nothing of it reaches us.
> - Age. openGym is meant for people aged 13 and over. We do not knowingly collect
>   data from children, and the app itself collects nothing for us at any age. If you
>   are under 16 in the EU (or under the age your country sets), ask a parent before
>   you connect online services such as an AI provider or a server you do not run
>   yourself. If you think a child sent us data, write to us and we delete it.
> - Your rights. You can ask what we hold about you, have it corrected or deleted,
>   restrict or object to its processing, and get a copy to take elsewhere. Write to
>   contact@duarte-santos.ch. You can also complain to a data protection authority:
>   in Switzerland the Federal Data Protection and Information Commissioner (FDPIC),
>   in the EU the authority of the country you live in.
> - Changes. When the app starts doing something new with data, this page changes
>   first, and the date at the top says when.
>
> Questions
>
> openGym is made by Duarte Santos, Switzerland. Ask in GitHub Discussions or on
> Discord, or write to contact@duarte-santos.ch. The app is open source, so
> everything on this page can be checked in its code.

### 1b. Proposed text

> Privacy
>
> This page covers the openGym web app, which you use through your own server or a
> server someone runs for you, and this website, opengym.ch. Last changed: [set on
> approval].
>
> The short version
>
> - No account with us. You sign in on the server you use, with a passkey, a
>   password, or your own identity provider where the server offers them. We run no
>   accounts and receive no training data.
> - No analytics, no ads, no crash reporting and no tracking in the app.
> - Your training log lives on the server you use. Workouts, plans, body weight,
>   measurements, photos, videos and settings are stored there and on the devices
>   you sign in on, so your phone and your laptop show the same thing. The person
>   who runs your server is responsible for it. On your own server, that is you.
> - Guest mode keeps data in that browser only. Where the server allows guests,
>   "Continue without account" stores your data in that browser and never talks to
>   the server.
> - Optional external connections include the AI coach, Strava, webhooks, the
>   calendar feed, the upload address, a WebDAV backup, an identity provider you
>   sign in with, a Hevy import, a food lookup, and YouTube videos you choose to
>   watch. The details and controls for these connections are below.
>
> Where your data lives
>
> Everything is stored in the server's data folder: profiles and passkey data, each
> profile's plan, workouts, body weight and settings, and the activity log. Passkey
> private keys never reach the server; they stay in your device or password manager.
> Passwords are stored as hashes, never in plain text. Back up the data folder and
> you have backed up everything.
>
> Whoever runs your server can see what is on it. Admins of an instance can see who
> is training, each user's workout history and body weight, and the activity log of
> sign-ins and admin actions. The activity log records no IP addresses unless the
> server owner switches that on, and guests never appear in it because guest mode
> never talks to the server. Invite and password reset codes are shown once and
> stored as hashes.
>
> The exercise pictures and animations ship inside the app, so browsing exercises
> needs no connection. The camera is used only when you scan a membership code or
> take a photo or video of an exercise you add yourself; scanned codes are read on
> the device and the photo itself is never kept from a scan.
>
> When the app talks to someone else
>
> Optional services and connections include:
>
> - The AI coach. Optional and off until the server admin switches it on and you
>   agree. Before sending data, the app names the provider and describes the
>   data categories. Requests may include your routines, training history, body
>   weight, goals, Coach intake answers, preferences and messages. For reviews
>   and questions, the "What the Coach sees" switches also control strength
>   trends and body measurements (both on by default), health and nutrition
>   (both off by default). Health can include recent daily check-ins, available
>   vitals summaries and the latest blood pressure; nutrition includes daily
>   calorie and macronutrient totals, not food names. The request goes from your
>   server to the provider its admin picked, under your server's account and that
>   provider's terms. You can take back your agreement in the coach's menu under
>   AI data sharing. A model running on your own machine or network is not a
>   third party.
> - Strava. Finished workouts go up to Strava from your server once you connect it:
>   cardio as the activity it was, strength sessions only if you switch that on.
>   Nothing is read back from Strava.
> - Webhooks. Your server sends a small message to a tool you picked (Home
>   Assistant, n8n, ntfy and similar) when you finish a workout, set a record or
>   weigh in. The message holds the workout or weigh-in it is about, and a test
>   message is marked as a test.
> - Calendar feed. Your planned sessions (and finished workouts, if you switch that
>   on) get a private feed address you paste into your calendar app. Anyone with
>   the link can read it, so keep it to yourself. It holds no body weight, no
>   notes and no photos.
> - Upload address. Where the server offers it, an app such as FitoTrack can send
>   finished runs to a private address of yours. The server keeps each file until
>   one of your signed-in devices collects it, then deletes it.
> - WebDAV backup. A copy of your data, once a day, to a folder on a WebDAV server
>   of your own. Your browser talks to that server directly; no openGym server is
>   involved.
> - Signing in with your identity provider. Where the server offers it, you can
>   sign in through a provider the server owner connected. That provider sees your
>   sign-in, under its own terms.
> - Import from Hevy. With Hevy Pro you can paste a Hevy API key to pull in your
>   history. The key is used for that import only and is not saved. Every other
>   import reads a file on your device and uploads nothing.
> - Food lookup. Where both the server owner and you switch it on, typing a barcode
>   and choosing Lookup sends only that barcode to Open Food Facts to preview the
>   product. Nothing is saved unless you save the entry.
> - YouTube videos. A YouTube link attached to an exercise or routine loads
>   Google's privacy-enhanced player (youtube-nocookie.com) only after you tap
>   Watch video. Google receives the connection's IP address, the requested
>   video and the origin of your openGym instance as a referrer. The player
>   may use its own browser storage under Google's privacy policy. You can
>   also choose to open the video on YouTube itself.
> - API tokens and assistants. You can make keys for your own programs, so an
>   assistant or script can read or change parts of your profile. Each key sees
>   only the categories you tick, never another profile, and never photos, the
>   coach's conversation or the workout in progress. The list tells you what each
>   key may do, and you can end any of them at any time.
>
> Rest-over alerts come as web push from your server, where your browser allows it.
> The in-page timer, beep and vibration need no connection.
>
> The coach can suggest routines from a public routine index. The app reads that
> index from opengym.ch by default, or from an address the server admin sets, or
> not at all where the admin switched it off.
>
> There is no store app to install. You open your server's address and add the page
> to your home screen. No app store handles openGym data.
>
> Deleting your data: your profile on a server is removed there with Delete my
> account in Settings, which also deletes its waiting upload files and its queued
> webhook messages. A backup file you exported, or a WebDAV copy, is yours to keep
> or delete. A guest profile lives in its browser, so clearing that browser's data
> removes it.
>
> openGym is for people 13 and older. Accounts, sync and the Coach start at 16, and
> paid plans at 18. Under 16 the app works only on the device and sends nothing to us.
>
> This website
>
> opengym.ch counts page views with a self-hosted, cookieless Umami: no cookies, no
> cross-site tracking, no personal profile. The demo runs entirely in your browser
> and is never counted.
>
> The legal part
>
> - Who is responsible. [Keep only if still true; owner to confirm.] Duarte Santos,
>   Switzerland, contact@duarte-santos.ch, is the controller under the Swiss Federal
>   Act on Data Protection (FADP) and, where it applies, the EU General Data
>   Protection Regulation (GDPR). For the app that is a short job: your training log
>   is stored on the server you use, and that server's operator is responsible for
>   it. The services you connect (an AI provider, Strava, your calendar, WebDAV or
>   identity provider) handle what you send them under their own terms.
> - What we do process, and why. This website: your IP address and the request, to
>   deliver and protect the pages, and anonymous page counts (see below). Legal
>   basis: our legitimate interest in a working, secure site and in knowing which
>   pages are read (Art. 6(1)(f) GDPR). The routine index the app may read is an
>   ordinary page view on this site. Messages you send us by e-mail, GitHub or
>   Discord: to answer you. Legal basis: our legitimate interest in answering, or
>   the steps you asked for (Art. 6(1)(b) and (f) GDPR). We keep a conversation
>   only as long as it is useful for it, then delete it.
> - Who helps. [Keep only if still true; owner to confirm.] The website runs on our
>   own server in Switzerland behind Cloudflare (Cloudflare, Inc., USA), which
>   receives your IP address to deliver the pages and keep attacks out. E-mail to
>   contact@duarte-santos.ch is hosted by Zoho in its EU data centre. Where data
>   goes to the USA, the transfer rests on the EU-US and Swiss-US Data Privacy
>   Frameworks or the EU standard contractual clauses. We sell no data and share
>   none for advertising.
> - Health data. Body weight, heart rate and workouts can count as health data
>   under the FADP and the GDPR (Art. 9). They are stored on the server you use
>   and on the devices you sign in on. They go to anyone else only through the
>   integrations above that you switch on yourself. Switching one on is your
>   explicit consent for exactly that (Art. 9(2)(a) GDPR), and switching it off
>   withdraws it. Nothing of it reaches us.
> - Age. openGym is for people 13 and older. Accounts, sync and the Coach start at
>   16, and paid plans at 18. Under 16 the app works only on the device and sends
>   nothing to us. The app asks once for an age range and keeps only the range
>   (13 to 15, 16 or 17, 18 or older), never a birth date; under 13 it stops and
>   stores nothing. If you think a child sent us data, write to us and we delete it.
> - Your rights. You can ask what we hold about you, have it corrected or deleted,
>   restrict or object to its processing, and get a copy to take elsewhere. For
>   anything on your openGym server, ask whoever runs it. Anything we hold
>   ourselves: write to contact@duarte-santos.ch. You can also complain to a data
>   protection authority: in Switzerland the Federal Data Protection and
>   Information Commissioner (FDPIC), in the EU the authority of the country you
>   live in.
> - Changes. When the app starts doing something new with data, this page changes
>   first, and the date at the top says when.
>
> Questions
>
> openGym is made by Duarte Santos, Switzerland. Ask in GitHub Discussions or on
> Discord, or write to contact@duarte-santos.ch. The app is open source, so
> everything on this page can be checked in its code.

### 1c. Why each change is proposed

- Lead and short version rewritten for the web app. The current page describes
  Android and iPhone apps, an APK, and store versions. There are none any more:
  openGym is one web app on every screen (`docs/MOBILE.md`, `README.md` "On a
  phone"). "No account" and "stays on your phone" are no longer true, since a
  signed-in profile lives on a server and syncs between devices.
- Removed the obsolete native Health Connect, Apple Health, Apple Watch, Wear OS,
  gym reminder, animation downloads, missed-day reminder and APK update descriptions
  (`docs/MOBILE.md`). Kept YouTube disclosure for the web player: `CustomMedia.jsx`
  and `YouTubeVideo.jsx` mount the privacy-enhanced iframe only after a tap, with
  an origin referrer. Removed only the obsolete native-platform distinctions.
- Removed the App stores section. With no store versions, no store handles
  openGym data. One line in the proposal says so.
- Added "Where your data lives". Server-side storage, passkey and password
  handling, admin visibility and the activity log are the core of the current
  data model (`README.md` "Your data", `docs/SELF_HOSTING.md` section 4 and
  "The activity log"). Users of someone else's server should know the admin can
  see workout history and body weight.
- Rewrote the AI coach item. The request no longer goes from the phone under the
  user's key; it goes from the server to the provider its admin picked, after a
  consent screen that names the provider and the payload (`docs/AI_COACH.md`
  "Asking before it goes", "What actually leaves your server"). The switch defaults
  and transmitted categories are checked against `api/coach/core/categories.js`,
  `payload.js` and `context.js`: records and measurements default on, health and
  nutrition default off. The LAN model distinction is kept.
- Added Strava, webhooks, calendar feed, upload address, WebDAV backup,
  identity provider sign-in, Hevy import, food lookup, and API tokens. Each is
  documented behaviour with data leaving the server or browser
  (`docs/INTEGRATIONS.md`, `docs/CALENDAR.md`, `docs/API_TOKENS.md`,
  `docs/DATA_IMPORTS.md`, `docs/WEBDAV_BACKUP.md`, `docs/SELF_HOSTING.md` on
  OIDC). Each item states only what the docs support: Strava upload only,
  webhooks carry the event they are about, the calendar link is the key, the
  Hevy key is not saved, food lookup sends only the barcode on an explicit
  Lookup.
- Added web push and the routine index. Rest alerts arrive as web push from the
  server (`README.md`, `docs/MOBILE.md`); the coach reads a routine index from
  opengym.ch unless the admin changes or disables it (`docs/AI_COACH.md`
  "Routines library"). The legal part notes the index read is an ordinary page
  view on this site.
- Rewrote Deleting your data. Profile deletion on the server and its side
  effects (waiting upload files, queued messages) follow
  `docs/INTEGRATIONS.md` ("What is stored where"); guest data lives in the
  browser (`docs/SELF_HOSTING.md`).
- Health data section rewritten for server storage. The current "kept on your
  device" is no longer true. The proposal keeps the Art. 9 consent framing only
  for the opt-in integrations, where switching on is still an explicit act.
- Your rights now splits server data from our data. We cannot correct or delete
  what lives on someone else's server, so the proposal says to ask whoever runs
  it. This is new wording, not a quoted legal text; see the open questions.
- Website section unchanged. The Umami wording matches the script found on the
  site pages, and the demo wording matches `docs/DATA_IMPORTS.md` ("the demo
  keeps everything in your browser; nothing is uploaded").
- Controller, Cloudflare, Zoho and transfer wording carried over verbatim but
  marked "owner to confirm". These are operational facts no code in this
  repository can prove. They are kept because dropping them would remove real
  disclosures, not because they were verified.
- Age rewritten to the owner's decision (2026-12): the app is for 13 and older,
  accounts, sync and the Coach start at 16, paid plans at 18, and under 16 the app
  works only on the device. The app now asks for the age range and enforces these
  lines itself (frontend `lib/age-policy.js`), so the page states rules the code
  keeps rather than asking a parent to step in. The 1a text above is the page in
  force and is quoted unchanged.

### 1d. Unresolved legal questions

1. Controller and processors (owner to confirm): is Duarte Santos still the
   controller, is the site still on the owner's own server in Switzerland
   behind Cloudflare, is mail still with Zoho in the EU, and do the Data
   Privacy Framework and standard clause statements still hold?
2. Server operators as controllers: should the page say more plainly that each
   server operator (including hosted instances and family servers) is the
   controller for its own instance, with its own duties?
3. Legal basis for server storage of health data: the proposal keeps Art.
   9(2)(a) explicit consent only for opt-in sharing. What basis covers storing
   workouts and body weight on the chosen server in the first place, and does
   the page need to name it?
4. Web push: push messages pass through the browser vendor's push service to
   reach the device. Should vendors be named as recipients, and is the current
   one-line wording enough?
5. Calendar feed and proxies: the token sits in the URL and proxies log paths
   (`docs/CALENDAR.md` says so). Is the "keep it to yourself" line enough, or
   should the page warn about proxy logs?
6. OIDC: the identity provider sees each sign-in. Should the page name what the
   provider receives (beyond the sign-in itself), and does that need the
   provider's terms linked per server?
7. Age threshold. Decided by the owner (2026-12): 13 to use the app, 16 for
   accounts, sync and the Coach, 18 for paid plans; under 16 the app works only on
   the device. The age is self-declared and only the range is kept. Counsel must
   still confirm these thresholds for each launch country (the GDPR lets member
   states set the digital consent age between 13 and 16, and other countries set
   their own), whether a self-declared range is enough there, and whether a server
   the owner does not run needs its own wording.
8. Retention: the page promises conversations are deleted when no longer useful
   but names no periods for Umami counts, server logs or the activity log
   defaults (90 days or 5000 events). Should it?
9. Hosted instances: the README names a host that runs private instances.
   Should the privacy page mention that hosted instances exist and that their
   operator's terms apply?
10. Invite codes: the proposal says invite and password reset codes are shown
   once and stored as hashes. Password reset codes are hashed
   (`api/password.js`, `hashResetCode`, kept as `u.pwReset.h` in
   `api/server.js`). An invite code is not: it is stored as it was issued
   (`POST /api/admin/invites/new`), an admin can read it again from the
   invite list (`GET /api/admin/invites`), the profile that used it keeps it
   (`invitedBy`), and the activity log records it as the message of the
   invite, of its revocation and of the sign-up it allowed
   (`admin.invite.create`, `admin.invite.revoke`, `auth.register.ok`).
   Should the page say that invite codes stay readable, and where they are
   kept?
11. Camera: the proposal says the camera is used only to scan a membership
   code or to take a photo or video of an exercise you add yourself. The web
   app also takes progress photos with it (`PhotoCamera.jsx`, opened from
   `frontend/src/views/ProgressPhotos.jsx`), and the Movement lab reads it
   for the squat counter (`frontend/src/lib/pose-session.js`,
   `frontend/src/components/MovementLab.jsx`), whose frames stay on the
   device. Should the page name those two uses as well?
12. NutriTrace: the page lists a food lookup that sends a barcode to Open
   Food Facts, but not the NutriTrace connection. Where the server admin has
   enabled it (`INTEGRATIONS=...,nutritrace`, `docs/INTEGRATIONS.md`) and a
   profile has connected its own instance, the food search that is typed
   goes from your server to that instance (`nutritrace.js`, `GET
   /api/v1/foods?q=...`), so the words you search for reach it even though
   nothing is written there. Should the page name NutriTrace and say what
   the search sends?

## 2. The Contributor License Agreement paragraph in README.md

### 2a. Current text

`README.md`, License section, lines 374-376:

> **Contributing:** pull requests are signed off once with the [Contributor
> License Agreement](CLA.md): you keep the copyright in your work, openGym may
> use and relicense it (so the app can stay in the App Store and Google Play
> long term), and every version released under the AGPL stays AGPL.

Note: `CONTRIBUTING.md` (lines 126-132) carries nearly the same sentence. It is
outside the scope of this task, but if the README paragraph changes, that copy
should be updated to match in a separate change.

### 2b. Proposed text

> **Contributing:** before your first pull request is merged you sign the
> [Contributor License Agreement](CLA.md) once, with a comment on the pull
> request. You keep the copyright in your work and give the project a broad
> licence to use it, including relicensing under other open source or
> commercial terms, and a patent licence for your contribution. Every version
> released under the AGPL stays available under it. [CLA.md](CLA.md) has the
> full terms, including transfer to a successor of the project.

### 2c. Why each change is proposed

- "Signed off once" became "before your first pull request is merged you sign
  once, with a comment on the pull request". That is what `CLA.md` and
  `CONTRIBUTING.md` actually describe (the sign-off sentence posted as a PR
  comment, covering past and future contributions).
- "May use and relicense it" became "a broad licence to use it, including
  relicensing under other open source or commercial terms". The current words
  hide the scope a contributor agrees to: `CLA.md` section 2 grants use,
  reproduction, modification, sublicensing, sale, and licensing to others
  under any terms including proprietary and commercial licences. The proposal
  names that scope plainly instead of implying a narrow permission.
- Dropped "(so the app can stay in the App Store and Google Play long term)".
  There are no store apps any more (`docs/MOBILE.md`), so the stated reason is
  stale, and the grant in `CLA.md` is wider than store distribution anyway.
- Added "and a patent licence for your contribution". `CLA.md` section 3
  grants one, and the current paragraph never mentions it.
- "Stays AGPL" became "stays available under it". Same promise as `CLA.md`
  section 4 ("stays available under it"), quoted more closely.
- Added a pointer to the full terms including transfer. `CLA.md` section 2
  allows transfer of the licence to a successor of the project (for example a
  buyer), which is the kind of term a one-line summary should at least point
  at. Nothing is added that `CLA.md` does not already say.

### 2d. Unresolved legal questions

1. Should the summary also name the Swiss law clause (`CLA.md` section 8), the
   AI review confirmation (section 5), or the employer-rights confirmation, or
   is pointing at the full text enough?
2. `CLA.md` says "GNU AGPL v3" while both `package.json` files say
   "AGPL-3.0-or-later" and the README says "AGPL v3.0". Should the CLA and the
   paragraph be aligned on one licence tag, and if so which?
3. The paragraph says "give the project"; `CLA.md` defines "us" as Duarte
   Santos and any legal entity he forms or controls to continue the project.
   Is "the project" close enough for a summary, or should it name the holder?
4. If this paragraph is approved, who updates the matching sentence in
   `CONTRIBUTING.md`, which this task may not touch?

## 3. The Garmin paragraph in NOTICE.md

### 3a. Current text

`NOTICE.md`, lines 167-189:

> ## Garmin watches: the Connect IQ Mobile SDK
>
> The phone's link to the openGym Garmin watch app (docs/GARMIN.md) uses
> Garmin's **Connect IQ Mobile SDK**: on Android
> `com.garmin.connectiq:ciq-companion-app-sdk` (Maven Central), on the iPhone
> the `ConnectIQ.xcframework` Swift package from
> <https://github.com/garmin/connectiq-companion-app-sdk-ios>. It is **not open
> source**: Garmin licenses it under the *Garmin Connect IQ SDK License
> Agreement* and the *Connect IQ Application Developer Agreement*
> (<https://developer.garmin.com/connect-iq/sdk/>). openGym's repository does
> not contain it; the build fetches it.
>
> It is only in the builds that already carry other closed platform code: the
> GitHub APK and the Google Play build (beside Google Play services' Wearable
> Data Layer) and the App Store build. The F-Droid build leaves it out
> (`app/build.gradle`, checked by `scripts/android/check-fdroid.sh`), and there
> the Garmin page says the link is not in that build. openGym's own Garmin code
> (`frontend/garmin`, `GarminLink`, `GarminMessages`) stays AGPL.
>
> As an additional permission under section 7 of the AGPL v3.0, the copyright
> holder permits conveying the openGym mobile application, and works based on
> it, combined or linked with the Garmin Connect IQ Mobile SDK and with closed
> platform libraries the operating system or its app store requires for a
> feature (such as Google Play services' Wearable Data Layer or Apple's system
> frameworks), without the Corresponding Source of those libraries. Everything
> else stays under the AGPL: openGym's own source, including the code that
> talks to these libraries, must remain available as the license requires.

### 3b. Proposed text

> ## Garmin watches (historical note)
>
> The native phone apps released up to v1.4.5 linked to an openGym Garmin watch
> app through Garmin's Connect IQ Mobile SDK. That SDK is not open source: it
> is distributed under Garmin's own SDK and developer agreements, the
> repository never contained it, and those builds fetched it at build time.
> This project claims no permission from Garmin and none should be read into
> this note.
>
> Those native apps were removed in v1.4.6: openGym is now one web app with no
> phone-side Garmin link (see `docs/MOBILE.md`). The current app contains no
> Garmin SDK code. The only Garmin support left is file import: a strength
> activity exported from Garmin Connect (or copied off the watch over USB) can
> be read from its `.fit` file on your own device (see `docs/DATA_IMPORTS.md`).
>
> The section 7 additional permission below is kept for those earlier versions
> and the works based on them. As an additional permission under section 7 of
> the AGPL, the copyright holder permits conveying the openGym mobile
> application, and works based on it, combined or linked with the Garmin
> Connect IQ Mobile SDK and with closed platform libraries the operating
> system or its app store required for a feature (such as Google Play
> services' Wearable Data Layer or Apple's system frameworks), without the
> Corresponding Source of those libraries. Everything else stays under the
> AGPL: openGym's own source, including the code that talked to these
> libraries, must remain available as the license requires. This permission
> comes from openGym's copyright holder, not from Garmin or any platform
> vendor.

If the owner would rather remove the section outright than keep a historical
note, the alternative proposal is to delete the section and record the removal
in the changelog. The questions below still need answers first.

### 3c. Why each change is proposed

- Reframed as a historical note. Every path the current text names is gone
  from this tree: no `docs/GARMIN.md`, no `app/build.gradle`, no
  `scripts/android/`, no `frontend/garmin`, and no `ConnectIQ`, `GarminLink`
  or `GarminMessages` references under `frontend/src`, `api`, `scripts`,
  `web` or `mcp`. `docs/MOBILE.md` confirms the native shells were removed,
  and the README roadmap places that removal in v1.4.6. Present-tense wording
  ("uses", "the build fetches it") would misdescribe the current app.
- Kept the not-open-source and never-in-the-repo facts. Both are carried over
  from the current text unchanged, since they describe Garmin's SDK as
  distributed under Garmin's own agreements, not any grant to this project.
- Added "claims no permission from Garmin". The task forbids claiming any
  third-party permission, and a notice about combining with a closed SDK could
  otherwise be misread as one. The draft states the negative plainly, twice:
  here and at the end of the permission paragraph.
- Replaced the build matrix (APK, Play, App Store, F-Droid) with the removal
  fact. Those builds no longer exist in this tree, so per-build detail would
  be stale. The F-Droid carve-out goes with it.
- Added the `.fit` file import sentence. It is the only Garmin-related
  behaviour left, it runs fully on the user's device
  (`docs/DATA_IMPORTS.md`), and readers of the notice will otherwise wonder
  where Garmin went.
- Kept the section 7 additional permission, narrowed to the earlier versions.
  Removing a granted permission changes licence terms for people holding
  those versions, which is the owner's call, not a drafter's. The proposal
  therefore keeps it and says what it covers, while the alternative (delete
  the section) is offered below the text. The closing sentence makes clear the
  permission comes from openGym's copyright holder, so nobody reads it as
  Garmin's.
- No new claims about Garmin's current terms. The proposal names Garmin's
  agreements only as "Garmin's own SDK and developer agreements" without
  quoting or summarising them, because this task verified no Garmin licence
  text.

### 3d. Unresolved legal questions

1. Keep the historical note or delete the section? Keeping preserves the
   record for holders of the v1.4.5 and earlier apps; deleting is cleaner but
   removes the permission text those holders relied on. Owner to decide.
2. Is any shipped artifact still linking the SDK (a published APK, a store
   build still on sale, a container tag, release attachments)? This task
   checked the working tree only, not published artifacts. If any still ship
   it, the historical framing needs adjusting.
3. Should the kept permission stay limited to the earlier mobile versions, or
   stay written broadly in case a native app returns? A broad permission for
   code that does not exist invites confusion; a narrow one may need
   re-granting later.
4. The "App store exception" section just above the Garmin section in
   `NOTICE.md` is also written for store builds that no longer exist. It is
   outside this task's scope, but the owner may want the same historical-note
   treatment for it.
5. Does the `.fit` file import path need any notice at all (format, exercise
   names generated from the FIT profile)? This draft assumes no third-party
   permission is involved in reading a user's own exported file, but that is
   an assumption for the owner to confirm, not a verified fact.

## General notes (not proposals)

- Licence tag drift: both `package.json` files say AGPL-3.0-or-later,
  while `README.md`, `NOTICE.md` and `CLA.md` say AGPL v3.0 or GNU AGPL v3.
  The three proposals above keep each file's existing tag to avoid smuggling
  a licence change into a wording review. Aligning the tags is a separate
  owner decision.
- Nothing in this file grants, claims or implies any permission from Garmin,
  Google, Apple, OpenStreetMap, Strava, Hevy, Open Food Facts, Anthropic,
  OpenAI or any other third party. Where a service's terms govern data, the
  proposals say "under its own terms" and leave the terms themselves alone.
- End of draft. Awaiting owner approval before any of it is applied.

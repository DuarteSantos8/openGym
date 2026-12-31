# Everything openGym does

The long list. The [README](../README.md) has the short one, the
[changelog](../CHANGELOG.md) says what changed when, and the [demo](https://opengym.ch/demo/) lets
you try most of it.

Too much for you? [Modules](MODULES.md) switches whole parts of the app off, and nothing is deleted.

## Planning

- **Over 5,600 exercises** with animations, searchable and browsable by muscle on a body map. Filter
  by the equipment you own.
- **Starter plans** (Push/Pull/Legs, Upper/Lower, Full Body, 5×5, and ones for dumbbells, bands or a
  hotel room) that load as ordinary, editable routines.
- **A fixed week or a rotation.** Give each weekday a routine, or go A, B, C, A, where the next
  session is simply the next one you haven't done. Several routines can sit on one date.
- **Programmes**: routines over several weeks, with targets as %1RM or RPE per week and deloads.
- Folders and an archive for your routines, notes on them, and a tiny body map that shows what each
  one works.
- Move a session to another day without touching the weekly plan. The week starts on Monday,
  Saturday or Sunday.
- Supersets, circuits, AMRAP, EMOM, Tabata, warm-ups, drop sets, rest-pause, clusters, back-off sets,
  timed holds, carries, and cardio by time, speed or distance.
- Your own exercises, with your own photo, GIF or short video.
- Share a plan as a small file, or print it as a PDF.

## Training

- Today's workout opens with the weights from last time filled in, a rest timer runs between sets,
  and records are spotted as they happen.
- One menu per exercise, the set number as the set's own menu, and card, list or focus view. Switches
  in Settings add button rows if you prefer them.
- Effort as RIR or RPE, with a plain-language line per level.
- Plate math for barbell, EZ bar, trap bar and Smith machine, worked out from the plates you own. Each
  gym you train at keeps its own plates, dumbbells, bars and weight stacks.
- Reps per side for lunges and single-arm work, and dumbbells counted each or together.
- Swipe a set left to delete it (with Undo) or right to copy it.
- Machine taken? A planned backup exercise swaps in and keeps the slot's sets and reps.
- Went off script? After the workout you can take the changes into the routine, one by one.

## Progress

- **Progression rules** per routine or exercise: linear, Greyskull LP, double and triple progression,
  adding time, and more. 5/3/1 and accumulation/intensification run on a training max, per exercise.
  Each target explains why it is that number.
- Estimated 1RM with its range and its own curve, strength levels, Structural Balance ratios
  (Poliquin, Thibaudeau, ATG), key lifts pinned in Stats, and a year of activity as a heatmap.
- A muscle map in three modes: where your volume went, what is still recovering, and what has gone
  untrained.
- Body weight against a goal line, body measurements, body composition, and progress photos with a
  before/after slider.
- Edit any saved workout, log one you did on paper, or move it to the right date. Records are read
  again from the corrected history.
- Share a workout as a picture, up to one long image with every set.

## Accounts and data

- **Passkeys** (Face ID, Touch ID, fingerprint). Passwords and sign-in through your own identity
  provider (OIDC) can be switched on per server.
- Your devices sync, and two that edit at once merge field by field ([how](../README.md#how-sync-works)).
- **Import** from FitNotes, Strong, Hevy (file or API key), Liftosaur, StrongLifts, Fitbod, JEFIT and
  more, or from your own CSV. [The full list](DATA_IMPORTS.md).
- **Export** everything as one JSON file, or workouts and body data as CSV. Daily
  [backups to WebDAV or Nextcloud](WEBDAV_BACKUP.md).
- Several people per server, with invites, an admin dashboard and an activity log. Admins see counts,
  not other people's workouts.
- Optional on your own server: [trainers and gyms](TRAINERS.md), where each member decides what a
  trainer sees, and a [community library](SELF_HOSTING.md#the-community-library-library).
- English and 29 translations, with right-to-left Arabic, Persian and Hebrew. Exercise names come in
  25 of them.

## Phones

- iPhone, iPad and Android, on their own (no server, no account) or connected to your server.
- **Apple Health and Health Connect** both ways: workouts go out, weigh-ins, sleep and heart rate come
  in.
- Widgets, a Live Activity on the iPhone and a live notification on Android: log a set or skip the
  rest without opening the app.
- AirPods Pro 3 measure your heart rate on iOS 26, no watch needed.
- A gym reminder, off by default: walk into your gym and the phone nudges you to hit Start. Once a day
  at most, and your gyms stay on the phone.
- openGym Offline, an Android build that doesn't even have the internet permission.

## Watches

One design on the Apple Watch, Wear OS and [Garmin](GARMIN.md): today's routine, the sets, the rest
timer in step with the phone, and heart rate per set where the watch allows it. Sets you log away from the phone are kept until it
is back in reach. There is also an app for [Amazfit (Zepp OS)](ZEPP_OS.md), which you install yourself
and which needs your own server.

## Optional extras, off by default

- An [AI coach](AI_COACH.md) that drafts a plan, suggests changes from what you logged, and answers
  questions about your training. You approve every change. It runs on your server or on the phone
  alone, with your own provider key: Anthropic, OpenAI, Gemini, or anything OpenAI-compatible such as
  Ollama.
- An [MCP server](../mcp/README.md), so an assistant like Claude or ChatGPT can read your training and,
  if you allow it, log workouts and edit routines. It runs next to your data, or
  [over HTTPS](MCP_REMOTE.md) with a token that covers only what you tick.
- [Integrations](INTEGRATIONS.md): signed webhooks to Home Assistant, n8n or ntfy, Strava, and a
  [calendar feed](CALENDAR.md).

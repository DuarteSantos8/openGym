# FAQ

Short answers, with a link to the long one.

### What does it cost?

Nothing. openGym is open source under the AGPL: no subscription, no paid tier, no ads. If you'd like
to support it anyway, there's [Buy Me a Coffee](https://buymeacoffee.com/duartesantos).

### Do I need my own server?

No, there are three ways to use it:

- **Try it:** the [online demo](https://opengym.ch/demo/) runs entirely in your
  browser with example data.
- **Phone only:** the Android app needs no server and no account; everything stays on the phone.
  See [MOBILE.md](MOBILE.md).
- **Your own instance:** `docker compose up` on any machine with Docker gives you sync between
  devices and profiles for friends and family. See [SELF_HOSTING.md](SELF_HOSTING.md).

### Is there an iPhone app?

Yes: [openGym is in the App Store](https://apps.apple.com/app/id6822275400), for iPhone and Apple
Watch, in every App Store country. It works on the phone alone or connected to your own server.
You can also add a self-hosted openGym to your home screen from Safari (a full PWA that works
offline), or build the app onto your own phone with Xcode; both are in [MOBILE.md](MOBILE.md).

### Is it on Google Play?

In closed testing since November 2026: Google wants 12 testers for 14 days before it lets everyone
in. Join the [tester group](https://groups.google.com/g/opengym-testers/about), then
[opt in](https://play.google.com/apps/testing/ch.duartesantos.opengym). Until it is public the signed
APK is the way to go. It's published with a `.sha256` next to every release, comes in three sizes
(Standard, Plus, HD) and updates itself, plus openGym Offline, a build with no internet permission at
all. Get it from the [latest release](https://github.com/DuarteSantos8/openGym/releases/latest) or
[opengym.ch](https://opengym.ch).

### Which watches work?

Three, with one design: the Apple Watch (it comes with the App Store app), Wear OS watches (the
Play test, or `openGym-WearOS-watch-only-X.Y.Z.apk` from the GitHub release next to the phone APK (on the watch only: on a phone it replaces the phone app), see
[WEAR_OS.md](WEAR_OS.md)) and Garmin watches (the
[Connect IQ Store](https://apps.garmin.com/apps/62e66310-66de-4bdd-8e40-5d2c0d853a08), with openGym
1.4.5 or later on the phone, see [GARMIN.md](GARMIN.md)). The phone runs the workout and the watch
follows it. The F-Droid build and openGym Offline have no watch link.

### Where is my data?

On a self-hosted instance, in the `./data` folder next to `docker-compose.yml`: one JSON file per
profile plus the account list. Back up that folder and you've backed up everything. In the phone app
it's in the app's private storage. In guest mode it's only in that browser. You can export
everything as one file at any time under **Settings → Data & backup**.

### Does the app send anything anywhere?

Your instance has no telemetry and phones home to nobody. The exercise pictures and animations ship
inside the web image, so not even those are downloaded. The AI coach, if an admin turns it on, sends
the training data it needs to the provider you configured; [AI_COACH.md](AI_COACH.md) lists exactly
what. Push notifications go through your browser's push service, as all web push does.

### Was openGym written with AI?

It's developed with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent, and a
large share of the code, tests and docs is drafted that way. The maintainer decides what goes in,
reviews it, and tests every release on a staging instance and on real phones. The longer answer is in
the [README](../README.md#how-opengym-is-built).

### Does the app itself use AI?

Only if you turn it on. The default install calls no AI service. Two optional pieces exist: the
[AI coach](AI_COACH.md) (off until an admin enables it, runs with your own provider key, every
change needs your approval) and the [MCP server](../mcp/README.md), which lets an AI client on your
computer read your history. Neither is needed for anything else in the app.

### My passkey sign-in doesn't work.

Almost always one of two things:

1. You're opening it over plain `http://` on a LAN address. Passkeys only work over HTTPS (or on
   `localhost`). Use guest mode, turn on password sign-in, or put it behind HTTPS.
2. `RP_ID` and `ORIGIN` in `.env` don't match the address in your browser exactly.

[SELF_HOSTING.md](SELF_HOSTING.md#2-understand-the-passkey-requirement-important) explains both, and
its troubleshooting section covers the rarer cases.

### Can I use a password instead of a passkey?

Yes, if the instance allows it: set `PASSWORD_LOGIN=1`. It's off by default. See
[password sign-in](SELF_HOSTING.md#password-sign-in-optional).

### Can several people use one instance?

Yes. Everyone creates their own profile and sees only their own data. You can make signup
invite-only and give yourself an admin dashboard; see
[multiple users](SELF_HOSTING.md#4-multiple-users).

### How do I update?

`git pull && docker compose pull && docker compose up -d`. Your data is untouched. See
[updating](SELF_HOSTING.md#8-updating).

Then update the app on every device that syncs. A phone still on v1.3.9 or older keeps syncing,
and the server looks after what that phone doesn't know about, but it can't always tell what the
phone has seen. One case it gets wrong on purpose: if the old phone sets something back to exactly
what it was before, after another device changed it, the other device's change wins. Once every
device is updated, nobody has to guess.

### I'm moving from another app. Can I bring my history?

FitNotes, Strong and Hevy work out of the box, Apple Health for body weight, and any CSV with a date,
an exercise and something measured. See [DATA_IMPORTS.md](DATA_IMPORTS.md).

### How do I log a machine with several loading points?

Open **Plate loading** in the exercise details or from the **⋯** menu during a workout.
Turn on **Loading points**, name each point (for example Start, Middle and End), then tap
**Done**. This works for weighted machine and custom exercises logged in reps with both sides together.

The switch creates a separate exercise with its own history and records. Switching it off
returns to the original. Switching it back on reuses the same variant. In a workout, sets
you already logged stay with the exercise you logged them on. To use the variant every
time, select it in your routine.

Enter the weight on each point for each work set. For example, 20 kg, 10 kg and 5 kg
count as a 35 kg set. The next session with the variant starts with each set’s saved
split. Choose a point in **Exercise history** to see its highest weight each session.
Renaming a point keeps its history.

On a watch you can edit only the total. An increase goes on the first point. A decrease
unloads the first point down to zero before moving to the next. Use the phone to choose
which points to change.

<img src="images/machine-loading-points.png" width="300" alt="Chest press with Start, Middle and End weights and a total for each of two sets">

### Can I reuse the exercise images in my own project?

No. They are © Aliaksandr Makatserchyk, Gym visual, licensed for use in openGym only and not covered
by openGym's license. Anything outside openGym needs your own licence from
[gymvisual.com](https://gymvisual.com/). Details in [NOTICE.md](../NOTICE.md). The exercise text in
[catalogue/](../catalogue/README.md) is a different story: that's openGym's, and fixes are welcome.

### Where do I ask something that isn't here?

The [Discord](https://discord.gg/e62jY6fwVb) for a quick answer,
[Discussions](https://github.com/DuarteSantos8/openGym/discussions) if the next person should be
able to find it, [Issues](https://github.com/DuarteSantos8/openGym/issues) for a bug.

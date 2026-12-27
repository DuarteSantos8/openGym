# Roadmap

What is out, what is coming and what is still an idea. The working plan is the
[milestones](https://github.com/DuarteSantos8/openGym/milestones) and the issues in them; this page is
the short version. There are no dates on it, because openGym is built by one person and the dates would
be guesses.

A release bundles whatever has been merged and tested by then, and nothing waits for a slow feature.
Until something is under "Released", you can't download it yet.

## The next release

Done and in testing, not out yet. The full list is at the top of the [changelog](CHANGELOG.md).

- **An easier first day**: see a starter plan before you load it, pick your days and your equipment,
  and undo it if you change your mind
- **Tidier settings**, with the things you change most on top
- **Styles**: four new looks besides the classic one, and exercise animations on a dark background
- **Edit for today**: change today's workout without touching the routine
- **Stretching routines**, and a stretch block at the end of any workout
- **Rest-pause on the last set only**, and a rule that adds time before weight
  ([#1621](https://github.com/DuarteSantos8/openGym/issues/1621))
- **Choose the gym when you start**
  ([#2014](https://github.com/DuarteSantos8/openGym/issues/2014)) and search your routines
  ([#2108](https://github.com/DuarteSantos8/openGym/issues/2108))
- **Backup to iCloud Drive** or any folder in Files
  ([#1542](https://github.com/DuarteSantos8/openGym/issues/1542))
- **Better search** for exercises, in your own language too
- **Steadier watches** on all four platforms, with a connection check that says what is wrong
- A long list of fixes. Issues that are done carry the label
  [in next release](https://github.com/DuarteSantos8/openGym/issues?q=is%3Aissue%20label%3A%22in%20next%20release%22)

## Planned

Agreed work, in no fixed order.

**Training**

- More ways to say how heavy a set should be: a fixed weight, a share of your 1RM, or an effort
  ([#153](https://github.com/DuarteSantos8/openGym/issues/153)), and rep ranges that work with every rule
  ([#154](https://github.com/DuarteSantos8/openGym/issues/154))
- A nicer superset screen ([#293](https://github.com/DuarteSantos8/openGym/issues/293))
- Parts of a session, such as mobility, work and cool-down
  ([#57](https://github.com/DuarteSantos8/openGym/issues/57))
- Your own weighting for weekly set counts
  ([#771](https://github.com/DuarteSantos8/openGym/issues/771))
- A redesign of the workout layouts ([#533](https://github.com/DuarteSantos8/openGym/issues/533))

**Exercises and equipment**

- Built-in exercises you can edit like your own
  ([#199](https://github.com/DuarteSantos8/openGym/issues/199))
- Weight per stack on dual-cable machines
  ([#671](https://github.com/DuarteSantos8/openGym/issues/671))
- More icons ([#188](https://github.com/DuarteSantos8/openGym/issues/188))

**Watches and phones**

- Mark warm-up, failure and drop sets from the wrist
  ([#1139](https://github.com/DuarteSantos8/openGym/issues/1139),
  [#1185](https://github.com/DuarteSantos8/openGym/issues/1185))
- Double Tap and the Action Button on the Apple Watch
  ([#1071](https://github.com/DuarteSantos8/openGym/issues/1071))
- The rest timer in Xiaomi's HyperIsland
  ([#727](https://github.com/DuarteSantos8/openGym/issues/727))
- openGym on F-Droid ([#325](https://github.com/DuarteSantos8/openGym/issues/325)). Their review decides
  when

**Servers and assistants**

- The MCP server correcting logged workouts and equipment
  ([#116](https://github.com/DuarteSantos8/openGym/issues/116))
- Sign-in through a `Remote-User` header from your proxy
  ([#522](https://github.com/DuarteSantos8/openGym/issues/522))
- **Storage in a database** instead of one JSON file per person
  ([#191](https://github.com/DuarteSantos8/openGym/issues/191)). It gets a release of its own, because it
  changes how a server keeps its data. The move has to run by itself on the first start,
  `docker compose up` stays one line, and backups keep their format.

## Ideas

Being talked about, not promised. A comment with how you'd use it helps more than a +1.

- Skins beyond colours and styles ([#129](https://github.com/DuarteSantos8/openGym/issues/129),
  [#135](https://github.com/DuarteSantos8/openGym/issues/135))
- The Liquid Glass look on iPhone ([#1028](https://github.com/DuarteSantos8/openGym/issues/1028))
- Friends on the same server ([#2229](https://github.com/DuarteSantos8/openGym/issues/2229))
- Strength goals per exercise ([#1714](https://github.com/DuarteSantos8/openGym/issues/1714))
- Variants of a routine per gym ([#1022](https://github.com/DuarteSantos8/openGym/issues/1022))
- Step markers in exercise videos ([#1015](https://github.com/DuarteSantos8/openGym/issues/1015))
- Watches from Fitbit, Pebble and Huawei
  ([#2275](https://github.com/DuarteSantos8/openGym/issues/2275),
  [#2060](https://github.com/DuarteSantos8/openGym/issues/2060),
  [#1070](https://github.com/DuarteSantos8/openGym/issues/1070))

Got one of your own? Start in
[Discussions](https://github.com/DuarteSantos8/openGym/discussions/categories/ideas).

## Released

| Version | Published | In one line |
|---|---|---|
| v1.4.7 | 2026-12-13 | Training max plans such as 5/3/1, updating a routine from the workout you did, three more languages |
| v1.4.6 | 2026-12-02 | The daily check-in on the watch, your own warm-up ramp, routine folders in Start and on the watches, Strava archive import |
| v1.4.5 | 2026-11-14 | The watch redesign, Garmin, circuits, routine folders, a Coach that acts, trainers and gyms, OIDC sign-in, a community library |
| v1.4.4 | 2026-11-03 | Programmes, Modules, a tour, AirPods heart rate, a first Wear OS app |
| v1.4.3 | 2026-10-26 | Gym reminder, CSV export, heart rate and weigh-ins read back from the health apps |
| v1.4.2 | 2026-10-23 | The App Store, the Apple Watch, widgets, three APK sizes |
| v1.4.1 | 2026-10-10 | Bug fixes for v1.4.0 |
| v1.4.0 | 2026-10-09 | The new exercise database with 5,632 exercises |

openGym has been on Google Play for everyone since December 2026. Older versions, and who helped with
each one, are in the [changelog](CHANGELOG.md).

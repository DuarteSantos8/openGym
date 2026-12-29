# Home Assistant

openGym runs happily next to Home Assistant, and there are two ways to connect them.

| You want | Use |
|---|---|
| A message to Home Assistant when you finish a workout, set a record or weigh in | openGym's own [webhooks](INTEGRATIONS.md#webhooks) (`INTEGRATIONS`). Built in, nothing to install. |
| openGym **inside** Home Assistant: in the sidebar, already signed in, with sensors and services | The community add-on below. |

## The community add-on

[**opengym-ha**](https://github.com/Amantux/opengym-ha) is a Home Assistant add-on and a HACS
integration for openGym. It is maintained by a community contributor, not by this project, and is
not tested or supported here: problems with the add-on or its sensors belong in
[its issues](https://github.com/Amantux/opengym-ha/issues); problems inside the app belong in
this repository's issues, as always.

What it adds:

- **openGym in the Home Assistant sidebar, with no second sign-in.** A passkey cannot be created
  inside Home Assistant's frame, so the add-on signs each Home Assistant user in to their own
  openGym profile (made the first time they open it). The first profile on the instance becomes
  the admin, so open it yourself first.
- **Sensors per profile:** body weight, last workout, workouts this week and in the last 7 days,
  today's routine.
- **Services and an event:** `opengym.log_body_weight` (for a smart-scale automation),
  `opengym.get_summary`, and `opengym_workout_completed`.

It builds on your own machine at install from the official `opengym-api` and `opengym-web`
images, pinned by digest, so the exercise photos and animations are never re-hosted
([NOTICE.md](../NOTICE.md)). Each openGym release is tested against the add-on. If every test
passes, the release reaches the add-on as an update. If a test fails, the add-on keeps its
previous version.

### What it changes, so you can judge it

The add-on does not fork openGym. What it needs from the api is Home Assistant mode, below, which
is part of openGym and off unless it is switched on. (Before openGym had the mode, the
add-on carried the same thing as a patch to `api/server.js`.)

**Taking someone's access away.** Home Assistant decides who can open the panel, so removing the
person from Home Assistant is the first step. In openGym, use **Disable account** (Admin) on their
profile: it ends their sessions and keeps them out, and **Enable account** brings them back. Do
not use **Delete account** for that: the next time a Home Assistant user opens the sidebar, the
add-on makes them a new, empty profile.

**Admins** cannot be disabled (openGym answers "cannot disable an admin"). To remove one, the
owner first takes their admin role away (**Remove admin**, owner only), then disables the account.
If the person leaving is the owner, make another admin the owner first (**Make owner**).

Direct access from outside Home Assistant is off by default; when it is turned on, openGym's own
sign-in (passkeys, or a password if `PASSWORD_LOGIN` is on) applies as usual.

## Home Assistant mode (`HOME_ASSISTANT`)

```
HOME_ASSISTANT=on
```

Off by default, and then nothing here exists: no listener, no file read, no change to any request
or to anything the Coach is sent. The add-on switches it on for itself. You only need it in `.env`
if you run a gateway of your own between Home Assistant and openGym. It can also be built into an
image: `docker build --build-arg HOME_ASSISTANT=on ./api`.

It adds two things to the api.

**A sign-in for the gateway.** A second listener on a Unix socket (mode 0600) finds or creates the
profile of a Home Assistant user and hands out a one-minute session for it. The sessions are
openGym's own, so "sign out everywhere", disabling and deleting a profile end them as they end any
other. The public listener, its routes and its CSRF and origin checks stay as they are.

| Request on the socket | Answer |
|---|---|
| `POST /internal/ha-session` `{ha_user_id, name}` | `{user, created, token}`; `token` is `null` for a disabled profile |
| `POST /internal/session` `{uid}` | `{token}` for a profile that exists |
| `GET /internal/users` | every profile, with its Home Assistant user and since when it is training |
| `POST /internal/coach-profile` `{handle}` | `{uid}` of the profile a Coach request is for |

Whoever can open the socket can sign in as anybody, the same as whoever can read `data/secret`.
Keep it between the api and the gateway, and never on a volume something else can reach.

**The Coach reads a person's own notes.** The gateway keeps them per profile:
`<dir>/<profile id>/MEMORY.md` (up to 8000 characters) is what the person wants the Coach to know,
and `SOUL.md` (up to 4000) is the tone they asked for, used only when `settings.json` beside it
says `{"soul": true}`. They go with that person's Coach requests to the provider the instance uses,
and a deleted account takes its notes with it. The rules a Coach answer is checked against stay the
same.

| Variable | Default | What it sets |
|---|---|---|
| `HOME_ASSISTANT` | `off` | the mode; the three below do nothing without it |
| `HA_INTERNAL_SOCKET` | `home-assistant.sock` next to the admin socket | where the socket goes; the folder has to exist |
| `HA_COACH_MEMORY_DIR` | `coach-memory` in the data directory | where the Coach notes are |
| `HOST` | every interface | the address the public listener binds, `127.0.0.1` behind a gateway on the same machine |

## Install the add-on

1. In Home Assistant: *Settings → Add-ons → Add-on store → ⋮ → Repositories*, add
   `https://github.com/Amantux/opengym-ha`, install **openGym** and start it.
2. For the sensors and services, in HACS add the same repository under *Custom repositories*
   with type **Integration**, download **openGym**, restart Home Assistant, then accept the
   discovered openGym under *Settings → Devices & services*. If you do not use HACS, follow the
   add-on's Documentation tab instead.

For a standalone openGym that you run yourself, keep following [self-hosting](SELF_HOSTING.md).

# Security policy

You run the server and you hold the data. This page says which versions get fixes and how to report a
problem. If you host openGym for other people, read the [security model](docs/SECURITY_MODEL.md) too:
it says what the app protects and what it leaves to you.

## Supported versions

Only the **latest release** gets fixes. There is no long-term branch, and older versions are not
patched. A fix ships in the next release, in the `latest` images on `ghcr.io` and in the phone apps.

To update a server:

```bash
docker compose pull && docker compose up -d
```

If you run it from a clone, do a `git pull` first. If you build the images yourself, the
[self-hosting guide](docs/SELF_HOSTING.md#8-updating) has the command.

## Reporting a vulnerability

[Report it privately on GitHub](https://github.com/DuarteSantos8/openGym/security/advisories/new). Only
you and I can see the report. No GitHub account? Ask for an e-mail address on the
[Discord](https://discord.gg/e62jY6fwVb), without any details, because that room is public.

Please keep anything that could be used against someone else's server out of public issues. A crash on
your own machine or a scanner warning is fine as a normal issue.

These help a lot:

- the version or commit, and whether you use the published images or your own build
- your `RP_ID` and `ORIGIN`, and what sits in front of the app
- the steps to reproduce it
- what an attacker gets out of it

## What to expect

openGym is one person, Duarte Santos, next to school. There is no guaranteed response time and no
bounty.

- Expect an answer within days, and longer during exams.
- No reply after a week? Comment on the report. I probably missed the notification.
- Once a fix is released, the report can be published, with credit to you if you want it.
- If a report stays unfixed and you want to publish it, tell me there. I won't ask you to wait forever.

## In scope

- **The server** (`api/`): getting around sign-in, using someone else's session, reading or changing
  another person's data, reaching admin or trainer functions without the role, creating a profile
  without an invite when one is needed, getting past the password throttle, or a token that does more
  than it was given.
- **The web app**: script injection, or another site reading or changing a signed-in person's data.
- **What ships for hosting**: the Compose files, nginx template and Dockerfiles, when a default exposes
  something you wouldn't expect, and the images at `ghcr.io/duartesantos8/opengym-{api,web,mcp}`.
- **The phone and watch apps**: getting the pairing token or a Coach key out of secure storage, another
  app or a web page reaching openGym's data, or the APK's updater installing something that isn't a
  signed openGym release.

## Out of scope

- Anything that needs access to the host, to `./data` or to the Docker socket. Whoever runs the server
  is trusted.
- Sending so many requests that the server gets slow. Only password sign-in and one-time codes are
  throttled, the rest is a job for your reverse proxy. One small request that causes unbounded work is
  in scope.
- A missing header with no attack behind it. HSTS is left to your reverse proxy on purpose.
- Running over plain `http://` on your own network. The [security model](docs/SECURITY_MODEL.md) says
  what that costs you.
- Scanner output without a working exploit, and `npm audit` findings in build tools that never reach a
  running server.
- The demo on the website. It has no server, everything stays in your browser.

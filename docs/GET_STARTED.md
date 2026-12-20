# Get started: run your own openGym

This page gets you from nothing to openGym on your phone in three steps. Pick the path that fits,
follow it, and stop there. Everything else (more users, password sign-in, a NAS, backups to
WebDAV, notifications) is in the [full self-hosting guide](SELF_HOSTING.md) for when you need it.

You need a computer that stays on (a home server, a NAS, a spare laptop, a small VPS) with
[Docker](https://docs.docker.com/get-docker/) installed.

| Your situation | Path |
|---|---|
| Just trying it, on this computer | [A. This computer](#a-this-computer) |
| Using it on your phone, at home or anywhere, only for you or your household | [B. Your phone, with Tailscale](#b-your-phone-with-tailscale) (free, no domain, nothing on the internet) |
| You have a domain and want a normal web address | [C. Your own domain](#c-your-own-domain) |

Paths B and C start with A.

Not using Docker? There's a [NixOS module](NIX.md) that runs it as native services, a
[Kubernetes setup](SELF_HOSTING_KUBERNETES.md), and a hosted option at the top of the
[full guide](SELF_HOSTING.md). The [phone apps](MOBILE.md) also work fully on their own, with no
server at all.

## A. This computer

You need Docker with Compose 2.24 or newer (`docker compose version` tells you). The top of
[compose.prebuilt.yaml](../compose.prebuilt.yaml) says what to change for an older one.

```bash
mkdir opengym && cd opengym && \
  curl -fsSL -o compose.yaml https://raw.githubusercontent.com/DuarteSantos8/openGym/main/compose.prebuilt.yaml
```

Before starting, create a file named `.env` next to `compose.yaml` so openGym listens only on
this computer while you set it up. This matters especially on a VPS or other public host.

```dotenv
WEB_PORT=127.0.0.1:8080
```

```bash
docker compose up -d
```

On a VPS or another remote machine, `localhost` in your browser is your own computer. Open a
tunnel from your computer first and keep it open while you look:

```bash
ssh -L 8080:localhost:8080 you@your-server
```

Open <http://localhost:8080> and tap **Create profile**. That's it: the exercise library and its
animations are inside the images, and there's nothing else to download or configure.

Your data lives in the `data` folder next to `compose.yaml`. If you already run openGym from a
clone, keep using that Compose file and data directory.

For the optional [MCP server over HTTPS](MCP_REMOTE.md), use the Compose file from a repository
clone. The standalone Compose file includes the web and API services.

Planning to go on to path B or C? Treat this profile as a trial. Its passkey belongs to
`localhost`, so your phone won't be offered it at the new address, and you'd end up with a second
profile there. Create the profile you'll keep once you're on the final address.

Why not on your phone yet? openGym signs you in with passkeys, and browsers only allow passkeys
on `localhost` or over HTTPS with a real hostname. Paths B and C give you that hostname.

## B. Your phone, with Tailscale

[Tailscale](https://tailscale.com) gives the computer a private HTTPS address that only your
devices can reach. You don't need a domain or open ports, and nothing is exposed to the internet.
It's free for personal use.

1. Install Tailscale on the computer running openGym and on your phone, signed in to the same
   account.
2. In the [Tailscale admin console](https://login.tailscale.com/admin/dns), on the **DNS** page,
   turn on **MagicDNS** and **HTTPS Certificates**.
3. On the computer:

   ```bash
   tailscale serve --bg http://127.0.0.1:8080
   tailscale serve status
   ```

   The first time, it prints a link to enable Serve: open it and approve. `status` then shows
   your address, something like `https://myhost.tail1234.ts.net`.
4. In the `opengym` folder, add the address to your existing `.env`:

   ```bash
   RP_ID=myhost.tail1234.ts.net
   ORIGIN=https://myhost.tail1234.ts.net
   WEB_PORT=127.0.0.1:8080
   ```

   The last line keeps openGym on the computer's own loopback address, so Tailscale is the only
   way in. Without it, port 8080 stays open to your network, and to the internet on a VPS that
   allows it.

5. Restart openGym so it picks that up:

   ```bash
   docker compose up -d
   ```

6. On your phone, with Tailscale connected, open the address, tap **Create profile**, then add it
   to your home screen (iPhone: Share, then Add to Home Screen. Android: the menu, then Add to
   Home screen).

The address comes from the computer's name in Tailscale, so pick that name before you create
profiles: passkeys are tied to the address, and renaming the computer later means making new
ones.

## C. Your own domain

You need a domain (or a subdomain, say `gym.example.com`) and one of these in front of openGym
to provide HTTPS. Pick whichever is easier for you:

- **Cloudflare Tunnel** (nothing to open on your router): create a tunnel in the Cloudflare
  dashboard and route `gym.example.com` to `http://localhost:8080` on the computer. Cloudflare
  handles the certificate.
- **Caddy** (gets a certificate for you): point the domain's DNS at the computer, open ports 80
  and 443 on your router, [install Caddy](https://caddyserver.com/docs/install), and give it this
  `Caddyfile`:

  ```caddy
  gym.example.com {
      reverse_proxy localhost:8080
  }
  ```

Already running Traefik, nginx or Nginx Proxy Manager? If it runs on the computer itself, point it
at `127.0.0.1:8080`. If it runs in Docker, put the proxy and the openGym web service on
a shared Docker network and point the proxy at `web:80`. Then read
[the notes on proxies](SELF_HOSTING.md#3-expose-it-over-https-on-your-own-domain) for the phone
app.

Then add your domain to the existing `.env` in the `opengym` folder and keep the loopback binding:

```dotenv
WEB_PORT=127.0.0.1:8080
RP_ID=gym.example.com
ORIGIN=https://gym.example.com
```

and restart with `docker compose up -d`. Open `https://gym.example.com`, tap **Create profile**,
and add it to your home screen.

Choose the domain before people create profiles: passkeys are tied to it, and changing it later
means making new ones.

## Keeping it going

- **Update** to the latest version:

  ```bash
  docker compose pull && docker compose up -d
  ```

- **Back up** the `data` folder: it holds every profile, passkey and workout. Copy it somewhere
  else now and then, or see [Backups](SELF_HOSTING.md#6-backups).
- **The phone app** (iPhone, Android) can work on its own or connect to your server: see
  [Phone app](MOBILE.md#connecting-the-app-to-your-own-server).
- **Something not working?** Passkey problems are almost always `RP_ID` or `ORIGIN` not matching
  the address in the browser exactly: see
  [Passkeys fail even though RP_ID looks right](SELF_HOSTING.md#passkeys-fail-even-though-rp_id-looks-right)
  and [Troubleshooting](SELF_HOSTING.md#troubleshooting).

## Next, when you need them

- Family or friends on the same server, an admin, invite codes: [Multiple users](SELF_HOSTING.md#4-multiple-users)
- Sign in with a password as well as a passkey: [Password sign-in](SELF_HOSTING.md#password-sign-in-optional)
- Synology, QNAP, Unraid or TrueNAS: [On a NAS](SELF_HOSTING.md#on-a-nas-synology-qnap-unraid-truenas)
- Rest-timer notifications on your phone: [Notifications](SELF_HOSTING.md#7-notifications)
- Building from source instead of the prebuilt images: clone the repository and follow
  [Run it locally](SELF_HOSTING.md#1-run-it-locally-5-minutes)

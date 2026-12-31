# Configuration

Every setting of a self-hosted openGym lives in `.env`, next to the Compose file. None is needed to
try it on one computer. After a change, run `docker compose up -d` (a plain `restart` keeps the old
values).

[`.env.example`](../.env.example) explains each one at length; the [self-hosting guide](SELF_HOSTING.md)
says when you'd want it.

## Address

| Variable | What it does | Default |
|---|---|---|
| `RP_ID` | Hostname passkeys are bound to. Choose it before people create profiles | `localhost` |
| `ORIGIN` | Full URL the app is opened at | `http://localhost:8080` |
| `RP_NAME` | Name shown in the passkey prompt | `openGym` |
| `WEB_PORT` | Port on the host. `127.0.0.1:8080` keeps it on this computer | `8080` |
| `BASE_PATH` | Subpath such as `/gym`, if your proxy passes the prefix on | *(site root)* |

## People and sign-in

| Variable | What it does | Default |
|---|---|---|
| `FIRST_USER_ADMIN` | `1`: the first profile on an empty instance becomes its admin | *(off)* |
| `ADMIN_UIDS` | User ids that get the admin dashboard, comma-separated | *(none)* |
| `INVITE_ONLY` | `1`: a new profile needs an invite code | *(off)* |
| `ALLOW_GUEST` | `0` removes "Continue without account" | *(on)* |
| `PASSWORD_LOGIN` | `1`: name-and-password sign-in next to passkeys | *(off)* |
| `SESSION_DAYS` | How long a sign-in lasts, in days | `90` |
| `SESSION_SAMESITE` | `strict`: the session cookie is never sent on requests from other sites | `lax` |
| `DEFAULT_LANG` | Language for the sign-in page and for profiles that never picked one | English, or the browser's |
| `ADMIN_DATA_VIEW` | `on`: admins see people's workouts and weigh-ins, and every look is logged | *(off)* |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID` | Sign-in through your identity provider. The other `OIDC_*` settings are in [the guide](SELF_HOSTING.md#sign-in-with-your-identity-provider-oidc-optional) | *(off)* |

## Activity log

| Variable | What it does | Default |
|---|---|---|
| `AUDIT_LOG` | Record sign-ins and admin actions; `0` records nothing | *(on)* |
| `AUDIT_MAX` | Events kept; `0` for no limit | `5000` |
| `AUDIT_DAYS` | Days kept; `0` for no limit | `90` |
| `AUDIT_IP` | Record the caller's address: `off`, `net` (network only) or `full` | `off` |

## Behind a proxy, or inside another stack

| Variable | What it does | Default |
|---|---|---|
| `TRUST_PROXY` | Let the sign-in throttle read the visitor's address from proxy headers | `1` in the Compose files |
| `REAL_IP_FROM` | Address of a proxy on the same host whose `X-Forwarded-For` nginx may trust | *(none)* |
| `CF_CONNECTING_IP` | `'$http_cf_connecting_ip'`, quotes included, only when Cloudflare is really in front | *(dropped)* |
| `NGINX_PORT` | Port the web container listens on inside | `80` |
| `BACKEND` | Name of the API service `/api` goes to | `api` |
| `PORT` | Port the API listens on | `3000` |
| `RESOLVER` | DNS server nginx asks, for runtimes other than Docker | `127.0.0.11` |

## Uploads

| Variable | What it does | Default |
|---|---|---|
| `MEDIA_UPLOADS` | `0` turns photo and video uploads off | *(on)* |
| `MEDIA_QUOTA_MB` | Space per profile; `0` for no cap | `200` |
| `MEDIA_IMAGE_MAX_MB`, `MEDIA_GIF_MAX_MB`, `MEDIA_VIDEO_MAX_MB`, `MEDIA_AUDIO_MAX_MB` | Largest single file | `2`, `8`, `100`, `2` |
| `MEDIA_VIDEO_MAX_SEC` | Longest video, in seconds | `60` |
| `MEDIA_UPLOAD_MAX` | nginx's own upload limit; keep it above the video limit | `112m` |
| `MEDIA_UPLOADS_PER_HOUR` | Uploads per profile and hour | `600` |
| `MEDIA_MIN_FREE_MB` | Refuse uploads when less disk than this is free | `512` |
| `MEDIA_GC_GRACE_DAYS` | Days an unused file is kept | `14` |

## Notifications and integrations

| Variable | What it does | Default |
|---|---|---|
| `VAPID_SUBJECT` | Contact URL sent along with push notifications | your `ORIGIN` |
| `ALLOWED_PRIVATE_IPS` | Private addresses push endpoints may resolve to: IPs, `a-b` ranges or CIDR blocks | *(none)* |
| `INTEGRATIONS` | Server integrations to offer, comma-separated: `webhook`, `strava` ([guide](INTEGRATIONS.md)) | *(none)* |
| `INTEGRATIONS_ALLOW_LAN` | `1`: webhooks may reach your home network, never loopback | *(off)* |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Your own Strava API application | *(none)* |

## AI, tokens and MCP

| Variable | What it does | Default |
|---|---|---|
| `COACH_DISABLED` | `1` forces the AI coach off, whatever the admin dashboard says | *(unset)* |
| `API_TARGET` | API image to build: `default`, or `coach` with the Claude Agent SDK and Codex CLI | `default` |
| `COACH_EFFORT` | Effort for the Claude (Anthropic) provider: `low` to `max` | the model's own |
| `COACH_JOB_TIMEOUT_MS` | Longer limit per job, for a slow local model | ten minutes |
| `COACH_CHATGPT_PLAN` | `on`: offer "Sign in with ChatGPT" as a provider (preview) | *(off)* |
| `API_TOKENS` | `off` removes [scoped API tokens](API_TOKENS.md) | *(on)* |
| `TOKEN_READS_PER_MIN`, `TOKEN_WRITES_PER_HOUR` | Limits per token | `120`, `60` |
| `COMPOSE_PROFILES`, `MCP` | `mcp` and `on` together start [MCP over HTTPS](MCP_REMOTE.md). Needs the repository's Compose file | *(off)* |

## Trainers and the community library

| Variable | What it does | Default |
|---|---|---|
| `TRAINERS` | `on`: gyms, gym leads and trainers ([guide](TRAINERS.md)) | *(off)* |
| `TRAINERS_LEAD_ACCESS` | How a gym lead sees members: `row`, `mirror` or `none` | `row` |
| `SHARE_LOG_DAYS` | Days a member's sharing log is kept; `0` for ever | `365` |
| `NUTRITION_SOURCE`, `NUTRITION_URL` | Fill a trainer's nutrition category from openNutrition | *(none)* |
| `LIBRARY` | `on`: the [community library](SELF_HOSTING.md#the-community-library-library) | *(off)* |
| `SHARE_REVIEW` | `on`: an admin approves every new item | *(off)* |
| `SHARE_PERSONAL_MEDIA` | `on`: people may share workout and progress photos too | *(off)* |
| `SHARE_QUOTA_MB`, `SHARE_VIDEO_MAX_MB`, `SHARE_AUTOHIDE_REPORTS` | Limits of the library | `50`, `25`, `3` |

`DATA_DIR` is pinned to `/data` inside the container and mapped to `./data` on the host. To keep the
data somewhere else, change the volume line in the Compose file, not the variable. The keys for push
notifications are made on the first run and kept in `./data/vapid.json`.

# Multi-stage: build the React app, then serve it with nginx.
# Self-hosters never need Node locally — `docker compose up` builds everything.
#
# --platform=$BUILDPLATFORM pins the build stage to the host's native arch even when
# cross-building for other targets (e.g. amd64 host building an arm64 image). The build
# output (static JS/CSS/HTML) is arch-independent, so there's no reason to run it under
# QEMU — and QEMU-emulated npm installs are known to corrupt esbuild/rollup's platform-
# specific native binaries, which is what breaks `vite build` with unrelated-looking
# module-resolution errors.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
# The frontend sits at /app/frontend, not /app: the Coach's runtime-neutral core lives in
# api/coach/core and is imported from frontend/src as ../../../api/coach/core/*, so the two
# have to keep the same relative position they have in the repository. Copying frontend/ alone
# is exactly what made the v1.2.15 web image fail to build.
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json* ./
# --ignore-scripts: the web image only needs `vite build`, and no postinstall should be able to
# break it (@capacitor/assets' sharp download once timed out on the shared runners; the icon
# tool is now run with npx, docs/MOBILE.md, and not installed here).
RUN npm ci --ignore-scripts
COPY api/coach/core/ /app/api/coach/core/
# The .fit writer the app's "Export as .fit file" shares with the Strava upload.
COPY api/integrations/fit.js api/integrations/fit-exercises.js /app/api/integrations/
COPY frontend/ ./
# Which build this is, shown in the app as "1.3.8+<build>" next to the version. Without it every
# image built between two releases calls itself the same thing, and "which build are you running?"
# cannot be answered from the phone. Unset, the app reports package.json's version as before.
ARG APP_BUILD=""
RUN APP_BUILD="$APP_BUILD" npm run build

# nginx/nginx-unprivileged, not nginxinc/: upstream moved its Docker Hub repository in October 2026
# (nginxinc/docker-nginx-unprivileged#428) and stopped pushing to the old name at 1.31.7, so
# the old name never got 1.31.9 and the fixes in it (https://nginx.org/en/CHANGES). Same image,
# same Dockerfiles, same uid 101 layout. Dependabot and Renovate do not follow a renamed image.
FROM nginx/nginx-unprivileged:1-alpine
# Same reason as in api/Dockerfile: alpine fixes land faster than the nginx image is rebuilt.
# The base's last instruction is USER 101, and apk then exits 99 — it cannot open its log as
# that user. Upgrade as root, then switch back. 101 has to be the last USER in this file so
# the entrypoint and the nginx master both stay uid 101. It can bind port 80 under Docker,
# which sets net.ipv4.ip_unprivileged_port_start=0; the base image's EXPOSE 8080 is metadata,
# and nothing here listens on it. Another runtime (most Kubernetes ones, Podman rootless)
# needs NGINX_PORT=1024 or higher, or that sysctl: helm/ and kubernetes/ use 8080.
#
# An upgrade can put the packaged nginx.conf back (a `user` directive, pid under /run) and
# recreate /var/cache/nginx as root, which is the mkdir a non-root master dies on. Restore
# the layout the base established, still as root, and idempotently: drop a user directive
# if one is present, point pid at /tmp/nginx.pid, and insert the /tmp temp paths only when
# client_body_temp_path is absent — a second insert duplicates them and nginx refuses the
# config. chown/chmod cover /var/cache/nginx and /etc/nginx only, so uid 101 can render the
# template. The static tree keeps the default modes; uid 101 only reads it.
USER root
RUN apk upgrade --no-cache \
 && sed -i '/^[[:space:]]*user[[:space:]]/d' /etc/nginx/nginx.conf \
 && sed -i 's,\(/var\)\{0\,1\}/run/nginx.pid,/tmp/nginx.pid,' /etc/nginx/nginx.conf \
 && if ! grep -q 'client_body_temp_path' /etc/nginx/nginx.conf; then \
      sed -i "/^http {/a \    proxy_temp_path /tmp/proxy_temp;\n    client_body_temp_path /tmp/client_temp;\n    fastcgi_temp_path /tmp/fastcgi_temp;\n    uwsgi_temp_path /tmp/uwsgi_temp;\n    scgi_temp_path /tmp/scgi_temp;\n" /etc/nginx/nginx.conf; \
    fi \
 && chown -R nginx:root /var/cache/nginx /etc/nginx \
 && chmod -R g+w /var/cache/nginx /etc/nginx \
 && grep -Eq '^[[:space:]]*pid[[:space:]]+/tmp/nginx\.pid;' /etc/nginx/nginx.conf \
 && ! grep -Eq '^[[:space:]]*user[[:space:]]' /etc/nginx/nginx.conf
USER 101
ARG VERSION=dev
ARG VCS_REF=dev
ARG BUILD_DATE=unknown

LABEL maintainer="Duarte Santos https://github.com/DuarteSantos8" \
    org.opencontainers.image.title="opengym-web" \
    org.opencontainers.image.description="Frontend for Self-hosted gym & body-weight tracker — plan routines, log workouts (supersets & cardio too), track your weight and progress, passkey login. Your data, your server." \
    org.opencontainers.image.source="https://github.com/DuarteSantos8/openGym" \
    org.opencontainers.image.url="https://opengym.ch" \
    org.opencontainers.image.documentation="https://github.com/DuarteSantos8/openGym#readme" \
    org.opencontainers.image.licenses="AGPL-3.0-or-later" \
    org.opencontainers.image.version=$VERSION \
    org.opencontainers.image.revision=$VCS_REF \
    org.opencontainers.image.created=$BUILD_DATE

COPY web/nginx.conf.template /etc/nginx/templates/default.conf.template
# Stops the container at start-up on a BASE_PATH the config cannot serve ("/gym/", "gym"), instead
# of a server that 404s under the prefix. nginx's entrypoint runs these scripts in order; 05 is
# before the template rendering at 20.
# Even from a checkout that turned it into CRLF (Windows without .gitattributes): strip the CRs, or
# the #! line names "sh\r" and the container restarts with "not found" (#1025). As root: user 101
# may not write in /docker-entrypoint.d, so the sed failed the build there.
USER root
COPY --chmod=755 web/05-check-base-path.sh /docker-entrypoint.d/
RUN sed -i 's/\r$//' /docker-entrypoint.d/05-check-base-path.sh
# Listens on IPv6 too: the base image's script for that runs before the template is rendered (20)
# and loses its line, so this one (30) adds it back after.
COPY --chmod=755 web/30-listen-on-ipv6.sh /docker-entrypoint.d/
RUN sed -i 's/\r$//' /docker-entrypoint.d/30-listen-on-ipv6.sh
# Trusts X-Forwarded-For from the proxies in REAL_IP_FROM (web/15-real-ip.sh). Writes its conf.d
# file before nginx starts; empty, it writes nothing.
COPY --chmod=755 web/15-real-ip.sh /docker-entrypoint.d/
RUN sed -i 's/\r$//' /docker-entrypoint.d/15-real-ip.sh
USER 101
COPY --from=build /app/frontend/dist /usr/share/nginx/html
# The exercise stills and animations, 180 px, licensed from Gym visual for openGym only: see
# catalogue/media/NOTICE.md. They ship inside the image; nothing is downloaded at start-up.
COPY catalogue/media/ /usr/share/nginx/html/exercise-media/

# Set Default ENVs for nginx
ENV NGINX_PORT=80
ENV BACKEND=api
ENV PORT=3000
# The DNS nginx asks about BACKEND on every /api request. Docker's embedded resolver by
# default, which is correct for compose. Nothing listens on it elsewhere, and an unreachable
# resolver makes every /api request hang rather than fail, so any other runtime has to say
# what its DNS is: on Kubernetes, the kube-dns/CoreDNS service address (commonly 10.96.0.10).
ENV RESOLVER=127.0.0.11
# Empty = the CF-Connecting-IP header is dropped before it reaches the API, so it cannot be
# forged by a direct client. Set to $http_cf_connecting_ip only when Cloudflare is really in
# front. Defined here too, not just in compose, so the template always renders for anyone
# running the prebuilt image from their own compose file.
ENV CF_CONNECTING_IP=""
# The reverse proxies whose X-Forwarded-For nginx believes, space-separated addresses or CIDRs:
# the address they connect from, as nginx sees it (behind Docker's port mapping, the network's
# gateway, 172.x.0.1). Empty = every request keeps the address it connected from, as before.
ENV REAL_IP_FROM=""
# Subpath deployments behind a reverse proxy that does NOT strip its prefix: "/gym", no trailing
# slash. Empty (the default) serves the app at the root exactly as before. A proxy that strips
# the prefix needs nothing here — the app derives the API address from its own URL.
ENV BASE_PATH=""
# The largest upload nginx lets through to the API's photo and video route (nginx size syntax).
# Above the API's own video cap (MEDIA_VIDEO_MAX_MB, 100 by default) so the API, which says why,
# is the one that refuses a file — raise both together.
ENV MEDIA_UPLOAD_MAX=112m
# Where /mcp goes, the optional mcp container (docs/MCP_REMOTE.md).
ENV MCP_BACKEND=mcp
ENV MCP_PORT=3100
# Sent on every page and file. Scripts run only from this origin, plus the one inline script in
# frontend/index.html by its hash (src/lib/csp.test.js keeps the two in step). The only frame
# allowed is the privacy-enhanced YouTube player (youtube-nocookie.com) an exercise's video link
# plays in, and only after a tap (the print frame, lib/print-doc.js, has no address, so frame-src
# never applies to it). connect-src stays open to any https: and http: address: the Coach on a
# device talks to the provider the person chose, an Ollama on their LAN included, and the update
# check asks GitHub. Behind a proxy that injects a script of its own (analytics), set this to a
# policy that allows it, or to "frame-ancestors 'none'" for the old header.
ENV CONTENT_SECURITY_POLICY="default-src 'self'; script-src 'self' 'sha256-AIZA94+ePJUA1DLGgoFzS0TprL/yucvyXR8PgM9r3Ak='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; font-src 'self' data:; connect-src 'self' https: http:; worker-src 'self'; manifest-src 'self'; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

# Probe the port nginx was actually told to listen on (NGINX_PORT is configurable, so a
# hardcoded http://localhost/ breaks on any instance that changed it), and address it as
# 127.0.0.1: "localhost" resolves to ::1 first, and on a host without IPv6 nginx listens on
# IPv4 only (30-listen-on-ipv6.sh).
# Every 30 s, so a fresh container reads "healthy" half a minute after it starts instead of after
# five (TrueNAS and Portainer wait for it before they call the app running, #844).
# wget is BusyBox's, already in the Alpine image, so nothing is added for it.
HEALTHCHECK --interval=30s \
            --timeout=5s \
            --start-period=20s \
            --retries=3 \
            CMD wget --spider -q "http://127.0.0.1:${NGINX_PORT}/" || exit 1


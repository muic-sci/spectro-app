# Spectro Web — fully static site (Next.js `output: export`) served by nginx.
# Built by the self-contained `build-and-push` job in .gitlab-ci.yml with context =
# repo ROOT (`docker build .`); only web/ enters the build context (see
# .dockerignore). (The shared muzoo/deployd CI include was retired in v3.4.3 —
# this repo owns its whole CI side.) There is no app server,
# database or API: `next build` emits a static `out/` (HTML/JS/CSS) that runs
# entirely in the browser. The runtime image is just nginx serving those files.

# ── Stage 1: install dependencies ────────────────────────────────────────────
FROM node:24-slim AS deps
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci

# ── Stage 2: build the static export ─────────────────────────────────────────
FROM node:24-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY web/ .

# Version tag injected by CI (e.g. v1.2.3); baked into the bundle for the badge.
ARG APP_VERSION=dev
ENV NEXT_PUBLIC_APP_VERSION=$APP_VERSION
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build   # → /app/out

# ── Stage 3: runtime (static nginx) ──────────────────────────────────────────
FROM nginx:1.30-alpine AS runner

# Pull Alpine security fixes that landed after the base image was built (e.g.
# libxml2 2.13.9-r3 for CVE-2026-86144). APP_VERSION is declared here only so a
# new release tag busts the cache: CI builds with --cache-from :latest, and
# without it this layer would be reused and never pick up newer fixes.
#
# The version floors turn "whatever the mirror had that day" into a build
# failure before the push. Drop each one once the base image ships it:
# - libxml2 >= 2.13.9-r5: v3.7.7 shipped r3 (CVE-2026-11979, CVE-2026-86138
#   and four more, HIGH).
# - libcrypto3/libssl3 >= 3.5.10-r0: v3.7.8 shipped 3.5.9-r1
#   (CVE-2026-107494, CVE-2026-124709, HIGH).
# - busybox/busybox-binsh/ssl_client >= 1.37.0-r32: v3.7.8 shipped r31
#   (CVE-2026-140044, HIGH).
ARG APP_VERSION=dev
RUN apk upgrade --no-cache \
 && apk add --no-cache 'libxml2>=2.13.9-r5' \
      'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32'

COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/out /usr/share/nginx/html

EXPOSE 80

# 127.0.0.1, not localhost: busybox wget resolves localhost to ::1 first and
# nginx binds IPv4 only, so a localhost probe is refused and the container is
# marked unhealthy — which makes traefik silently skip it (no router, no cert).
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1/ || exit 1

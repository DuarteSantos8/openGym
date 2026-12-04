#!/usr/bin/env bash
# The web release gate (IV-W1, Phase A2). IronVane ships as ONE universal browser web app, so
# this is the exact set of checks a web release must pass. It is the web slice of
# .github/workflows/test.yml plus the web half of its catalogue job, with the native-only jobs
# (Android/iOS builds, cap sync, the native localization check) deliberately left out.
#
# What is in, per area:
#   api:      the api test suite
#   mcp:      the MCP test suite + check:node-loadable (the bare-node import check)
#   frontend: the unit/component suite (vitest), the web build, the bundle budget and the
#             season-clock check on that build, and the Safari 15.5 bundle syntax guard
#   strings:  locale packs in sync + source strings (report-only, as in CI: a known backlog)
#   data:     catalogue validation, generated files current, the 180 px media licence checks,
#             the coach assets and the API docs current
#   browsers: Playwright e2e on Chromium AND WebKit (both required; the iPhone 13 profile is
#             WebKit, Safari's engine). Browser coverage is the web gate; it is not "native".
#
# What is out (native-only, still required for a store release, not for the web gate):
#   npm run build:mobile and cap sync, check-mobile-bundle, check-app-media, the Android
#   Gradle job, the iOS workflow, and frontend's check:native-localizations (which is why this
#   runs `npx vitest run` and not `npm test`: `npm test` chains that native check).
#
# Prerequisites, the way CI installs them (see test.yml): `npm ci` in frontend, mcp and root,
# `npm ci --omit=optional` in api, and the Playwright browsers
# (`npx playwright install --with-deps chromium webkit` in frontend). Nothing else.
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n=== %s ===\n' "$*"; }
need() { [ -e "$1" ] || { echo "Missing $1 — run the installs in this script's header first." >&2; exit 2; }; }

need frontend/node_modules
need api/node_modules
need mcp/node_modules
need node_modules/js-yaml

# --- api ---------------------------------------------------------------
step "api tests"
(cd api && npm test)

# --- mcp ---------------------------------------------------------------
step "mcp tests"
(cd mcp && npm test)
step "mcp loads in plain node"
(cd mcp && npm run check:node-loadable)

# --- frontend unit and component suite ---------------------------------
step "frontend unit and component tests (the web suite; the native localization check is not part of the web gate)"
(cd frontend && npx vitest run)

# --- frontend build and its guards --------------------------------------
step "frontend web build"
(cd frontend && npm run build)
step "season clock compiled out of the build"
(cd frontend && node scripts/check-season-clock.mjs dist)
step "bundle size budget"
(cd frontend && node scripts/check-bundle-budget.mjs dist)
step "Safari 15.5 bundle syntax"
(cd frontend && npx vitest run scripts/check-bundle-syntax.test.mjs)

# --- strings ------------------------------------------------------------
step "locale packs in sync"
(cd frontend && node scripts/check-locales.mjs)
# Report-only in CI (a known backlog of demo strings); it prints, it does not fail the gate.
step "source strings (report only, as in CI)"
(cd frontend && node scripts/check-source-strings.mjs)

# --- catalogue, coach assets, api docs ----------------------------------
step "catalogue valid"
node scripts/catalogue/validate.mjs
step "generated catalogue files current"
node scripts/catalogue/build.mjs --check
step "media within 180 px (licence)"
node scripts/catalogue/check-media.mjs
step "community library blocks every catalogue file (licence, by checksum)"
node scripts/catalogue/media-hashes.mjs --check
step "catalogue tests (photo matcher, demo tables, web media staging)"
node --test scripts/catalogue/everkinetic-pictures.test.mjs scripts/catalogue/exercise-demos.test.mjs scripts/catalogue/stage-media.test.mjs
step "generated coach assets current"
node scripts/build-coach-assets.mjs --check
step "generated api docs current"
node scripts/build-api-docs.mjs --check

# --- e2e: Chromium AND WebKit, both required ----------------------------
step "e2e in real browsers (Chromium and WebKit)"
(cd frontend && npx playwright test --project=chromium --project=iphone-webkit --project=pixel-chromium)

step "web acceptance gate: green"

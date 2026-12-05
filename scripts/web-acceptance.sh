#!/usr/bin/env bash
# The web release gate (IV-W1, Phase A2). IronVane ships as ONE universal browser web app, so
# this runs the local web checks from .github/workflows/test.yml and the weekly dependency audit.
# Native-only jobs and the separate CI layout and container-image jobs are not run here.
# The local bundle budget is stricter than CI, which reports bundle size without enforcing it.
#
# What is in, per area:
#   api:      the api test suite + the Coach core plain-Node import check
#   mcp:      the MCP test suite + check:node-loadable (the bare-node import check)
#   frontend: the unit/component suite (vitest, including Safari 15.5 bundle syntax), the
#             fatigue probe, the web build, and the bundle budget and season-clock checks
#   strings:  locale packs in sync + source strings (report-only, as in CI: a known backlog)
#   data:     catalogue validation, generated files current, the 180 px media licence checks,
#             the coach assets and the API docs current
#   audit:    npm registry advisories for frontend, api and mcp, using the weekly CI policy
#   browsers: self-hosted and Cloud Playwright projects on Chromium AND WebKit (both required).
#             Browser coverage is the web gate; it is not "native".
#
# What is out (native-only, still required for a store release, not for the web gate):
#   npm run build:mobile and cap sync, check-mobile-bundle, check-app-media, the Android
#   Gradle job, the iOS workflow, and frontend's check:native-localizations (which is why this
#   runs `npx vitest run` and not `npm test`: `npm test` chains that native check).
#
# Prerequisites, the way CI installs them (see test.yml): `npm ci` in frontend, mcp and root,
# `npm ci --omit=optional` in api, and the Playwright browsers
# (`npx playwright install --with-deps chromium webkit` in frontend). The dependency audit
# also needs npm registry access. Leave E2E_BASE_URL unset to use CI's local server/project matrix.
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
step "coach core loads in plain node"
node api/scripts/check-core-loadable.mjs

# --- mcp ---------------------------------------------------------------
step "mcp tests"
(cd mcp && npm test)
step "mcp loads in plain node"
(cd mcp && npm run check:node-loadable)

# --- frontend unit and component suite and property probe ---------------
step "frontend unit and component tests (the web suite; the native localization check is not part of the web gate)"
(cd frontend && npx vitest run)
step "fatigue model property probe"
(cd frontend && npm run test:fatigue-probe)

# --- frontend build and its guards --------------------------------------
step "frontend web build"
(cd frontend && npm run build)
step "season clock compiled out of the build"
(cd frontend && node scripts/check-season-clock.mjs dist)
step "bundle size budget (local gate; CI reports size only)"
(cd frontend && node scripts/check-bundle-budget.mjs dist)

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

# --- dependency audit --------------------------------------------------
step "npm dependency audit (requires registry access)"
node scripts/ci/deps-audit.mjs frontend api mcp

# --- e2e: CI's media staging and full web project matrix ----------------
step "e2e in real browsers (self-hosted and Cloud, Chromium and WebKit)"
# A preset E2E_BASE_URL would silently drop the Cloud projects (playwright.config.mjs), so clear it.
(cd frontend && unset E2E_BASE_URL && npm run test:e2e)

step "web acceptance gate: green"

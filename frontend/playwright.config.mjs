// End-to-end tests (EP16): the production build in a real browser, as a guest, against a real
// API on a throwaway data folder. Every test also fails if any request leaves this machine.
//
//   npm run build && npm run test:e2e            starts the API and `vite preview` itself
//   E2E_BASE_URL=http://localhost:4173 ...       reuses servers you started
//   E2E_PORT_OFFSET=24000 ...               move the four managed servers off the default ports
//   E2E_CHANNEL=chrome ...                       the installed Chrome for the Chromium projects
//   npx playwright test --project=iphone-webkit  one project only
//   npx playwright test --project=cloud-chromium the Cloud edition's own tests (e2e/cloud/)
//   E2E_FIREFOX=1 npx playwright test --project=firefox
//   Add --project=cloud-firefox when Playwright starts the servers or E2E_CLOUD_BASE_URL is set.
//
// Projects: a phone-sized Chromium (the default), an iPhone 13 profile on WebKit (Safari's
// engine; the iOS app is a WKWebView) and a Pixel 7 profile on Chromium (the Android app is a
// Chromium WebView). They emulate engine, viewport, touch and user agent. They are not devices:
// real-phone checks stay in docs/next/devices.md.
import { defineConfig, devices } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const reuse = process.env.E2E_BASE_URL
const offset = Number(process.env.E2E_PORT_OFFSET || 0)
if (!Number.isInteger(offset) || offset < 0 || offset > 65535 - 4176) {
  throw new Error('E2E_PORT_OFFSET must be an integer from 0 to 61359')
}
const apiPort = 3000 + offset
const webPort = 4173 + offset
const textOnly = process.env.E2E_TEXT_ONLY === '1'

// The Cloud edition (ADR 0008) is a second build of the same source, so it gets its own server
// and its own projects: e2e/cloud/ runs against it and nothing else does. Its "project" is an
// address on this machine that no server listens on; each test answers for it with page.route
// (e2e/cloud/pretend-project.mjs), so the rule that nothing leaves this device still holds.
const CLOUD_URL = process.env.E2E_CLOUD_BASE_URL || 'http://localhost:' + (4174 + offset)
const CLOUD_WEBKIT_URL = reuse ? CLOUD_URL : 'http://localhost:' + (4176 + offset)
const CLOUD_ENV = { VITE_EDITION: 'cloud', VITE_SUPABASE_URL: 'http://127.0.0.1:4175', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_e2e', VITE_LEGAL_EFFECTIVE: 'draft' }
// The Cloud preview supplies only the build. Each test's same-origin API and identity provider
// are started by e2e/cloud/linked-fixture.mjs, with their own data and request budgets.
// The preview binds 127.0.0.1 explicitly: "localhost" can bind ::1 alone while Node's
// HTTP client resolves it to 127.0.0.1 (seen in a Docker bridge network), and the per-test
// proxy in e2e/cloud/linked-fixture.mjs then answers 502 for every page.
function cloudPreview(origin, folder) {
  const port = Number(new URL(origin).port)
  const outDir = `dist-cloud/${folder}`
  return {
    // Vite's preview lock is per project, even for distinct output directories and ports.
    command: `npx vite build --outDir ${outDir} --emptyOutDir --logLevel error && npx vite preview --outDir ${outDir} --host 127.0.0.1 --port ${port} --strictPort --bypass-lock`,
    port, reuseExistingServer: false, timeout: 300_000,
    env: { ...CLOUD_ENV, NODE_ENV: 'production' },
  }
}
const cloud = !reuse || !!process.env.E2E_CLOUD_BASE_URL
const CLOUD_TESTS = /cloud\/.*\.e2e\.mjs$/
const dataDir = reuse ? '' : mkdtempSync(join(tmpdir(), 'og-e2e-'))

// Chromium only: a fake camera, so the Movement lab can start without hardware or a prompt.
const fakeCamera = {
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
}
const firefoxCamera = {
  launchOptions: {
    firefoxUserPrefs: {
      'media.navigator.streams.fake': true,
      'media.navigator.permission.disabled': true,
    },
  },
}

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.e2e\.mjs$/,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI && !textOnly ? [['list'], ['html', { open: 'never', outputFolder: 'e2e-report' }]] : 'list',
  outputDir: 'e2e-results',
  use: {
    baseURL: reuse || 'http://localhost:' + webPort,
    // Start and Finish open as something you lift (src/kinetic/ritual.js). Off here, so each test goes
    // straight to the screen it is about; ritual.e2e.mjs turns it back on.
    storageState: { cookies: [], origins: [reuse || 'http://localhost:' + webPort, CLOUD_URL, CLOUD_WEBKIT_URL].filter(Boolean)
      .map(url => ({ origin: new URL(url).origin, localStorage: [{ name: 'gym_ritual', value: 'off' }] })) },
    trace: textOnly ? 'off' : 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    { name: 'chromium', testIgnore: CLOUD_TESTS, use: { viewport: { width: 390, height: 844 }, channel: process.env.E2E_CHANNEL || undefined, ...fakeCamera } },
    { name: 'iphone-webkit', testIgnore: CLOUD_TESTS, use: { ...devices['iPhone 13'] } },
    { name: 'pixel-chromium', testIgnore: CLOUD_TESTS, use: { ...devices['Pixel 7'], channel: process.env.E2E_CHANNEL || undefined, ...fakeCamera } },
    ...(cloud ? [
      { name: 'cloud-chromium', testMatch: CLOUD_TESTS, use: { baseURL: CLOUD_URL, viewport: { width: 390, height: 844 }, channel: process.env.E2E_CHANNEL || undefined } },
      { name: 'cloud-iphone-webkit', testMatch: CLOUD_TESTS, use: { ...devices['iPhone 13'], baseURL: CLOUD_WEBKIT_URL } },
    ] : []),
    ...(process.env.E2E_FIREFOX === '1' ? [
      { name: 'firefox-smoke', testMatch: /responsive-acceptance\.e2e\.mjs$/, grep: /@firefox-smoke/, use: { browserName: 'firefox' } },
      { name: 'firefox', testIgnore: CLOUD_TESTS, use: { browserName: 'firefox', viewport: { width: 390, height: 844 }, ...firefoxCamera } },
      ...(cloud ? [{ name: 'cloud-firefox', testMatch: CLOUD_TESTS, use: { browserName: 'firefox', baseURL: CLOUD_URL } }] : []),
    ] : []),
  ],
  webServer: reuse ? undefined : [
    { command: 'node server.js', cwd: '../api', port: apiPort, reuseExistingServer: false,
      env: { PORT: String(apiPort), DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080' } },
    { command: 'npx vite preview --port ' + webPort + ' --strictPort', port: webPort, reuseExistingServer: false,
      env: { API_TARGET: 'http://127.0.0.1:' + apiPort } },
    cloudPreview(CLOUD_URL, 'chromium'),
    cloudPreview(CLOUD_WEBKIT_URL, 'webkit'),
  ],
})

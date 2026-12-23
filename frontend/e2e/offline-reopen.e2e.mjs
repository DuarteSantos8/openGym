// The app registers its service worker on https only (main.jsx), so the http e2e suite never
// exercised the install, and an offline reopen had no automated browser test at all (the
// worker file-list fix of 2026-12-22 was verified by hand in Chromium over local https;
// docs/next/NEXT-STEPS.md "Offline opening"). This spec serves the same built app over a
// throwaway https server with a self-signed certificate (openssl, one-day key, thrown away with
// the temp dir), walks the guest flow, waits for the worker to control a page, and then reopens
// the app with the network fully off: the shell must still boot from the worker's precache.
import { test, expect, click, answerAge } from './fixtures.mjs'
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import https from 'node:https'
import { createReadStream, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST = fileURLToPath(new URL('../dist', import.meta.url))
const LOCAL = new Set(['localhost', '127.0.0.1'])
const MIME = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.html': 'text/html', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain', '.map': 'application/json',
}

let server

test.beforeAll(() => {
  if (!statSync(join(DIST, 'index.html'), { throwIfNoEntry: false }))
    throw new Error('dist/index.html is missing: run npm run build before npm run test:e2e (the suite\'s documented precondition)')
  const dir = mkdtempSync(join(tmpdir(), 'og-e2e-tls-'))
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem')
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-keyout', key, '-out', cert, '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'pipe' })
  } catch (e) {
    // A machine without openssl (or with a LibreSSL that rejects -addext) cannot run this
    // spec; that is an unavailable fixture, not a product failure, so skip instead of fail.
    test.skip(true, 'openssl (with -addext) is unavailable: ' + e.message)
    return
  }
  server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'https://127.0.0.1').pathname)
    // No API behind this fixture: answer like an outage, the case the app is built to boot
    // through (see boot-no-server.e2e.mjs).
    if (pathname.startsWith('/api/')) {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end('{"error":"the https fixture serves no api"}')
      return
    }
    let file = join(DIST, pathname)
    if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403); res.end(); return }
    let st = statSync(file, { throwIfNoEntry: false })
    if (!st || !st.isFile()) {
      // A missing asset is a missing asset, the way nginx answers: the worker's install fails
      // on a precached file that is not there, and this spec must see that, not mask it with
      // the shell's HTML. Only extensionless navigation paths get the SPA fallback.
      if (extname(pathname)) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return }
      file = join(DIST, 'index.html'); st = statSync(file)
    }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': 'no-cache',
    })
    createReadStream(file).pipe(res)
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
})

test.afterAll(async () => {
  if (server?.listening) {
    // closeAllConnections first: a browser left holding a keep-alive connection would
    // otherwise make close() wait for it until the hook timeout.
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test.setTimeout(120_000)

test('the installed app reopens with the network off', async ({ browser }) => {
  // Chromium fetches a worker script through its network service, which does not honour a
  // context's ignoreHTTPSErrors, so the one-day certificate would stop the install (seen:
  // "An SSL certificate error occurred when fetching the script"). The Chromium projects run
  // this spec on their own browser with the launch flag that accepts it; WebKit honours the
  // context option for every fetch, worker scripts included.
  const isChromium = browser.browserType().name() === 'chromium'
  const mine = isChromium
    ? await chromium.launch({ channel: process.env.E2E_CHANNEL || undefined, args: ['--ignore-certificate-errors'] })
    : browser
  const origin = 'https://127.0.0.1:' + server.address().port
  // A hand-made context does not inherit the project's options, so pass the device settings
  // (viewport, user agent, touch, mobile) through, or the phone projects would exercise a
  // desktop context and duplicate the desktop run.
  const device = test.info().project.use
  const context = await mine.newContext({
    viewport: device.viewport, userAgent: device.userAgent, deviceScaleFactor: device.deviceScaleFactor,
    isMobile: device.isMobile, hasTouch: device.hasTouch,
    ignoreHTTPSErrors: true,
  })
  // A failure inside the flow must not leave this spec's own browser alive, holding keep-alive
  // connections the afterAll teardown would then wait on.
  try {
    await runOfflineReopenFlow(context, origin)
  } finally {
    await context.close().catch(() => {})
    if (mine !== browser) await mine.close().catch(() => {})
  }
})

async function runOfflineReopenFlow(context, origin) {
  await answerAge(context)
  const page = await context.newPage()
  const external = [], thrown = []
  const watch = p => {
    p.on('request', r => {
      const u = new URL(r.url())
      if (/^https?:$/.test(u.protocol) && !LOCAL.has(u.hostname)) external.push(u.origin + u.pathname)
    })
    p.on('pageerror', e => thrown.push(e.message))
  }
  watch(page)

  await page.goto(origin + '/')
  const guest = page.getByRole('button', { name: 'Continue without account' })
  await expect(guest).toBeVisible()
  await click(guest)
  await expect(page).toHaveURL(/#\/home$/)

  // The worker is registered while online; wait until it is installed, then load one more page
  // so it controls documents, the way any reopen after install does.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  // From here the device is offline: a fresh page, the closed app reopened, must still boot
  // from the worker's precache, without the boot screen's failure state. Playwright's offline
  // switch does not reach a service worker's own fetches in every project, so take the origin
  // down for real as well: nothing is left listening on the fixture port, and the shell can
  // only come from the precache.
  await context.setOffline(true)
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  const reopened = await context.newPage()
  watch(reopened)
  await reopened.goto(origin + '/')
  await expect(reopened.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 })
  await expect(reopened.locator('#boot.fail')).toHaveCount(0)
  await expect(reopened.evaluate(() => navigator.serviceWorker.controller !== null)).resolves.toBe(true)
  expect([...new Set(external)], 'requests that left this device').toEqual([])
  expect(thrown, 'uncaught errors in the page').toEqual([])
}

#!/usr/bin/env node
// The staging checks of docs/release/STAGING-ACCEPTANCE-CHECKLIST.md that a program can run.
//
//   node scripts/acceptance/staging-check.mjs public --commit <full SHA>     no account needed
//   node scripts/acceptance/staging-check.mjs accounts --commit <full SHA>   needs LIVE_USER_A and LIVE_USER_B
//
// `public` reads public pages and opens the app once as a guest. `accounts` runs `public` first and
// stops if it fails, then signs in with two made-up staging users. Each run leaves four old-dated
// workouts and one 1x1 picture in user A's profile, and nothing in user B's.
//
// It only talks to staging: it takes no other address, and refuses a page that sends sign-in
// anywhere but the staging Supabase project. Emails and passwords are never printed.
// Needs `npm ci` in frontend/ and a Playwright browser (CHROMIUM_PATH picks another Chromium).
// Exit 0 when every check passed, 1 when one failed, 2 when it was started wrongly.
import { createHash, randomInt } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const STAGING = 'https://ironvane-staging.sorensadr.workers.dev'
export const STAGING_AUTH = 'https://bdcxmnjcohvufgzweuzt.supabase.co'
const PRODUCTION_REF = 'krpnvhygxvupniurqytj'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

/** `email:password`, split at the first colon: a password may hold more of them. */
export function parseUser(name, value) {
  const at = (value || '').indexOf(':')
  const email = (value || '').slice(0, at).trim(), password = (value || '').slice(at + 1)
  if (at < 1 || !/^[^\s@]+@[^\s@]+$/.test(email) || !password) throw new Error(`${name} must be set as email:password`)
  return { email, password }
}

/** `text` without any of `secrets`: Playwright repeats what it typed in its error messages. */
export const redact = (text, secrets) => secrets.filter(Boolean).reduce((s, x) => s.replaceAll(x, '[hidden]'), String(text))

export function reporter(log = console.log, secrets = []) {
  const results = []
  return {
    results,
    async check(name, run) {
      let ok = true, detail
      try { detail = await run() } catch (e) { ok = false; detail = e.message.split('\n').slice(0, 3).join(' ') }
      results.push({ name, ok })
      log(redact(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`, secrets))
      return ok
    },
  }
}

const must = (ok, message) => { if (!ok) throw new Error(message) }
async function until(what, probe, ms = 30_000) {
  const end = Date.now() + ms
  let last
  do {
    last = await probe()
    if (last) return last
    await new Promise(r => setTimeout(r, 300))
  } while (Date.now() < end)
  throw new Error(`${what}: not within ${ms / 1000} seconds`)
}

// ------------------------------------------------------------------ public pages
export async function publicChecks(check, { base = STAGING, auth = STAGING_AUTH, commit, mcpVersion }) {
  const get = (path, headers = {}) => fetch(base + path, { redirect: 'manual', headers, signal: AbortSignal.timeout(20_000) })
  const json = async path => { const r = await get(path); must(r.status === 200, `${path} answered ${r.status}`); return r.json() }

  await check('the API is up and can write its data', async () => {
    const h = await json('/api/health')
    must(h.ok === true && h.writable === true, JSON.stringify(h))
  })
  await check('the MCP server runs the version under test', async () => {
    const h = await json('/mcp/health')
    must(h.ok === true && h.version === mcpVersion, `runs ${h.version}, expected ${mcpVersion}`)
    return h.version
  })
  await check('hosted sign-in is the only way in', async () => {
    const { oidc } = await json('/api/config')
    must(oidc?.only === true, 'oidc.only is not true')
  })
  await check('MCP discovery names this site', async () => {
    const server = await json('/.well-known/oauth-authorization-server')
    const resource = await json('/.well-known/oauth-protected-resource/mcp')
    must(server.issuer === base && resource.resource === base + '/mcp', `${server.issuer}, ${resource.resource}`)
  })
  await check('sign-in goes to the staging project', async () => {
    const r = await get('/api/oidc/start?mode=web')
    const to = new URL(r.headers.get('location') || 'about:blank')
    must(r.status === 302 && to.origin === auth, `answered ${r.status}, to ${to.origin}`)
    must(to.searchParams.get('redirect_uri') === base + '/api/oidc/callback', 'the way back is not this site')
  })
  await check('signed-out requests are refused', async () => {
    for (const path of ['/api/me', '/api/data', '/api/admin/users']) {
      const { status } = await get(path)
      must(status === 401, `${path} answered ${status}`)
    }
  })
  await check('the page carries its security headers', async () => {
    const r = await get('/')
    must(r.status === 200, `answered ${r.status}`)
    must(/default-src 'self'/.test(r.headers.get('content-security-policy') || ''), 'no content security policy')
    must(r.headers.has('strict-transport-security'), 'no strict-transport-security')
  })
  await check('the web build is the commit under test and uses staging only', async () => {
    const worker = await (await get('/sw.js')).text()
    const files = [...new Set(worker.match(/assets\/[\w.-]+\.js/g) || [])]
    must(files.length, 'sw.js lists no scripts')
    let build = '', project = false
    for (let i = 0; i < files.length; i += 12) {
      for (const text of await Promise.all(files.slice(i, i + 12).map(async f => {
        const r = await get('/' + f)
        must(r.status === 200, `/${f} answered ${r.status}`)
        return r.text()
      }))) {
        must(!text.includes(PRODUCTION_REF), 'a script names the production project')
        project ||= text.includes(auth)
        build ||= text.match(/\d+\.\d+\.\d+\+([0-9a-f]{7,40})\b/)?.[1] || ''
      }
    }
    must(project, 'no script names the staging project')
    must(build === commit, `built from ${build || 'an unnamed commit'}, expected ${commit}`)
    return `${files.length} scripts`
  })
}

// ------------------------------------------------------------------ the browser
/** Lets a page reach `allowed` origins only, and notes anything else it asked for. */
async function fence(context, allowed) {
  const outside = new Set()
  await context.route(/^https?:/, route => {
    const { origin } = new URL(route.request().url())
    if (allowed.includes(origin)) return route.fallback()
    outside.add(origin)
    return route.abort()
  })
  return outside
}
const go = (page, hash) => page.evaluate(h => { location.hash = h }, hash)
const quietTour = context => context.addInitScript(() => {
  try { localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })) } catch { /* a blank page has no storage */ }
})

export async function guestChecks(check, browser, { base = STAGING, auth = STAGING_AUTH }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    await quietTour(context)
    const outside = await fence(context, [base, auth])
    const errors = []
    context.on('weberror', e => errors.push(e.error().message))     // every page, the offline one too
    const page = await context.newPage()
    await check('a guest gets in without an account', async () => {
      await landing(page, base)
      await page.getByRole('button', { name: 'Continue without account' }).click({ timeout: 30_000 })
      const band = page.getByRole('button', { name: '18 or older' })
      await until('Home', async () => {
        if (await band.isVisible()) await band.click()
        return /#\/home$/.test(page.url())
      })
    })
    await check('the app opens again with the network off', async () => {
      await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 60_000 })
      await page.reload()
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 })
      await context.setOffline(true)
      const again = await context.newPage()
      await again.goto(base + '/')
      await again.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 20_000 })
      must(await again.locator('#boot.fail').count() === 0, 'the start screen reports a failure')
    })
    await check('nothing went to another address and no page error', () => {
      must(!outside.size, `asked for ${[...outside].join(', ')}`)
      must(!errors.length, errors[0])
    })
  } finally { await context.close() }
}

// A fresh browser lands on The First Rep (frontend/src/first-rep), whose sign-in panel a person
// reaches by lifting or by "Skip to sign in"; clicking the panel under the 3D stage is not a path
// anyone takes, and on WebKit it sometimes left the age question unreachable.
async function landing(page, base = '') {
  await page.goto(base + '/')
  const skip = page.getByRole('button', { name: 'Skip to sign in' })
  await skip.or(page.locator('.iv-first-do')).first().waitFor({ timeout: 30_000 })
  // the scene's fallback removes the button; a click still waiting for it must not hold the run
  if (await skip.isVisible()) await skip.click({ timeout: 5000 }).catch(() => {})
}
async function signIn(page, user) {
  await landing(page)
  await page.getByRole('button', { name: 'Sign in or create account' }).click({ timeout: 30_000 })
  await page.getByRole('button', { name: '18 or older' }).click({ timeout: 30_000 })
  await page.fill('input[name="email"]', user.email)
  await page.fill('input[name="password"]', user.password)
  await page.click('[data-submit]')
  await until('the account page after the password', async () => {
    const said = await page.getByRole('alert').allTextContents()
    must(!said.some(Boolean), `sign-in was refused: ${said.join(' ')}`)
    return await page.locator('.iv-acct[data-mode="account"]').count()
  })
  await page.click('[data-continue]')
  // The first sign-in asks for consent, and a new profile asks the age range once more.
  const allow = page.locator('[data-allow]'), band = page.getByRole('button', { name: '18 or older' })
  let settled = 0
  await until('the app after signing in', async () => {
    for (const button of [allow, band]) {
      // isEnabled waits for the element with no timeout, isVisible does not: a button gone in between must not hold the step
      if (await button.isVisible() && await button.isEnabled({ timeout: 1000 }).catch(() => false)) { settled = 0; await button.click({ timeout: 5000 }).catch(() => {}) }
    }
    const inside = /#\/home$/.test(page.url()) && await page.getByRole('heading', { level: 1 }).first().isVisible()
    settled = inside ? settled + 1 : 0
    // the age question can come a moment after Home; one reset connection on a poll is a retry, not a verdict
    return settled > 10 && !!(await page.request.get('/api/me').catch(() => null))?.ok()
  }, 60_000)
  return (await (await page.request.get('/api/me')).json()).user.id
}
async function signOut(page) {
  await go(page, '#/account')
  await page.click('[data-signout]')
  await page.locator('.iv-acct[data-mode="signin"]').waitFor()
  await until('the server ending the session', async () => (await page.request.get('/api/me')).status() === 401)
}
async function logPast(page, days) {
  await go(page, '#/history')
  await page.getByRole('button', { name: 'Log a past workout' }).click()
  await page.getByRole('button', { name: 'Log from text' }).click()
  await page.locator('textarea.ltx-text').fill(days.map(d => `${d}\n\nSquat 60x5`).join('\n\n'))
  await page.getByRole('button', { name: 'Log all workouts' }).click()
  await page.locator('[data-log-all-summary]').getByRole('button', { name: 'Done' }).click()
  await until('the workouts on this device', async () => once(await localDays(page), days))
}
const localDays = page => page.evaluate(() => (JSON.parse(localStorage.getItem('gym_state_v1') || '{}').workouts || []).map(w => w.d))
async function serverDays(page) {
  const r = await page.request.get('/api/data')
  must(r.ok(), `/api/data answered ${r.status()}`)
  return ((await r.json()).state?.workouts || []).map(w => w.d)
}
const once = (list, days) => days.every(d => list.filter(x => x === d).length === 1)

/** Two pairs of days long ago that `taken` does not hold: earlier runs leave theirs in the profile. */
export function freeDays(taken, pick = randomInt) {
  for (let i = 0; i < 1000; i++) {
    const month = `${pick(1980, 2010)}-${String(pick(1, 13)).padStart(2, '0')}`, first = pick(10, 25)
    const days = [0, 1, 2, 3].map(n => `${month}-${first + n}`)
    if (!days.some(d => taken.includes(d))) return [days.slice(0, 2), days.slice(2)]
  }
  throw new Error('no free days left in this profile: use a new test user')
}

/** `prepare(context, page)` and `person(user)` let the browser suite stand in for the hosted project. */
export async function accountChecks(check, browser, { base = STAGING, auth = STAGING_AUTH, a, b, contextOptions = {}, prepare = async () => {}, person = () => {} }) {
  const outside = [], errors = []
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...contextOptions, baseURL: base, serviceWorkers: 'block' })
    await quietTour(context)
    outside.push(await fence(context, [base, auth]))
    context.on('weberror', e => errors.push(e.error().message))
    const page = await context.newPage()
    await prepare(context, page)
    return { context, page }
  }
  const enter = (page, user) => { person(user); return signIn(page, user) }
  let online, offline, all
  const hash = createHash('sha256').update(PNG).digest('hex')
  const one = await open(), two = await open()
  let idA
  try {
    const steps = [
      ['A signs in', async () => {
        idA = await enter(one.page, a);
        [online, offline] = freeDays(await serverDays(one.page))
        all = [...online, ...offline]
      }],
      ['workouts A logs reach the server', async () => {
        await logPast(one.page, online)
        await until('the workouts on the server', async () => once(await serverDays(one.page), online))
      }],
      ['workouts logged offline arrive once after reconnecting', async () => {
        await one.context.setOffline(true)
        await logPast(one.page, offline)
        await one.page.waitForTimeout(3000)
        await one.context.setOffline(false)
        await until('the offline workouts on the server', async () => once(await serverDays(one.page), offline), 60_000)
        await one.page.reload()
        await one.page.waitForTimeout(3000)
        must(once(await serverDays(one.page), all), 'a workout is missing or there twice')
      }],
      ['A sees the workouts in a second browser', async () => {
        must(await enter(two.page, a) === idA, 'the second browser got another profile')
        await until('the workouts there', async () => once(await localDays(two.page), all))
      }],
      ["A's picture is stored and only A can read it back", async () => {
        const put = await one.page.request.put('/api/media/' + hash, { headers: { 'Content-Type': 'image/png', Origin: base }, data: PNG })
        must(put.ok(), `upload answered ${put.status()}`)
        must((await one.page.request.get('/api/media/' + hash)).ok(), 'A cannot read it')
      }],
      ['signing out leaves nothing of A in that browser', async () => {
        await signOut(two.page)
        must((await two.page.request.get('/api/data')).status() === 401, 'the data still answers')
        const left = await two.page.evaluate(() => JSON.stringify(localStorage))
        must(!all.some(d => left.includes(d)), "A's workouts are still stored there")
      }],
      ["B, in the browser A just left, gets a profile without A's data", async () => {
        must(await enter(two.page, b) !== idA, "B got A's profile")
        await go(two.page, '#/history')
        await two.page.waitForTimeout(3000)
        for (const [where, days] of [['server', await serverDays(two.page)], ['browser', await localDays(two.page)]]) {
          must(!all.some(d => days.includes(d)), `A's workouts are in B's ${where}`)
        }
      }],
      ["B cannot read A's picture or the admin pages", async () => {
        for (const [path, want] of [['/api/media/' + hash, 404], ['/api/admin/users', 403], ['/api/admin/user?id=' + encodeURIComponent(idA), 403]]) {
          const status = (await two.page.request.get(path)).status()
          must(status === want, `${path.split('?')[0]} answered ${status}, expected ${want}`)
        }
      }],
      ["A's data is unchanged after B's visit", async () => {
        must(once(await serverDays(one.page), all), 'a workout is missing or doubled')
      }],
      ['both sign out', async () => { await signOut(two.page); await signOut(one.page) }],
      ['nothing went to another address and no page error', () => {
        const seen = outside.flatMap(s => [...s])
        must(!seen.length, `asked for ${[...new Set(seen)].join(', ')}`)
        must(!errors.length, errors[0])
      }],
    ]
    // Each step builds on the one before, so the first failure ends the run.
    for (const [name, run] of steps) if (!await check(name, run)) return
  } finally { await one.context.close(); await two.context.close() }
}

// ------------------------------------------------------------------ command line
export function parseArgs(args, env) {
  const [mode, ...rest] = args
  if (!['public', 'accounts'].includes(mode) || rest.length !== 2 || rest[0] !== '--commit' || !/^[0-9a-f]{40}$/.test(rest[1])) {
    throw new Error('Usage: staging-check.mjs public|accounts --commit <full 40-character SHA>. It checks staging only.')
  }
  if (mode === 'public') return { mode, commit: rest[1] }
  const a = parseUser('LIVE_USER_A', env.LIVE_USER_A), b = parseUser('LIVE_USER_B', env.LIVE_USER_B)
  if (a.email.toLowerCase() === b.email.toLowerCase()) throw new Error('LIVE_USER_A and LIVE_USER_B must be two different users')
  return { mode, commit: rest[1], a, b }
}

async function main() {
  let options
  try { options = parseArgs(process.argv.slice(2), process.env) } catch (e) { console.error(e.message); return 2 }
  const { mode, commit, a, b } = options
  const { version: mcpVersion } = JSON.parse(readFileSync(new URL('../../mcp/package.json', import.meta.url), 'utf8'))
  const { check, results } = reporter(console.log, a ? [a.password, b.password, a.email, b.email] : [])
  await publicChecks(check, { commit, mcpVersion })
  const { chromium } = createRequire(new URL('../../frontend/package.json', import.meta.url))('@playwright/test')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    await guestChecks(check, browser, {})
    if (mode === 'accounts') {
      if (results.every(r => r.ok)) await accountChecks(check, browser, { a, b })
      else await check('the account checks ran', () => { throw new Error('not started: fix the public checks first') })
    }
  } finally { await browser.close() }
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed} passed, ${failed} failed`)
  return failed ? 1 : 0
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()

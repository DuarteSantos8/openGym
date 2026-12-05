// Acceptance artifacts must contain no licensed catalogue assets. Use a context route so
// requests from every page are intercepted before visiting the app.
import { test as base, expect } from './fixtures.mjs'

const isCatalogue = url => /^\/(exercise-media|exercise-photos|exercise-demos)(\/|$)/.test(url.pathname)
const marker = 'x-og-e2e-catalogue-placeholder'
const placeholder = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'

export const mediaSafeOptions = { serviceWorkers: 'block', trace: 'off', screenshot: 'off', video: 'off' }

export async function stubCatalogueMedia(context) {
  const requested = new Set()
  const intercepted = new Set()
  let realResponses = 0
  context.on('request', request => {
    if (isCatalogue(new URL(request.url()))) requested.add(request)
  })
  context.on('response', response => {
    if (isCatalogue(new URL(response.url())) && response.headers()[marker] !== '1') realResponses++
  })
  await context.route(isCatalogue, async route => {
    intercepted.add(route.request())
    await route.fulfill({ contentType: 'image/svg+xml', body: placeholder, headers: { [marker]: '1' } })
  })
  return () => {
    expect([...requested].filter(request => !intercepted.has(request)).length, 'unintercepted catalogue requests').toBe(0)
    expect(realResponses, 'responses from real catalogue media').toBe(0)
  }
}

export const test = base.extend({
  assertMediaSafe: [async ({ context }, use) => {
    const assertMediaSafe = await stubCatalogueMedia(context)
    try { await use(assertMediaSafe) } finally { assertMediaSafe() }
  }, { auto: true }],
})

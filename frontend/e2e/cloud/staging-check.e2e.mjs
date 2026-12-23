// The staging run of scripts/acceptance/staging-check.mjs, against this machine: the same steps with
// two made-up people, so a change to these screens that would break the staging run fails here first.
import { expect } from '../fixtures.mjs'
import { test, mediaSafeOptions, stubCatalogueMedia } from '../media-safe-fixtures.mjs'
import { accountChecks, reporter } from '../../../scripts/acceptance/staging-check.mjs'
import { isolatedBaseURL } from './linked-fixture.mjs'
import { pretendProject, PROJECT } from './pretend-project.mjs'

test.use(mediaSafeOptions)
test.skip(!!process.env.E2E_BASE_URL, 'needs its own API and identity provider')

test('the two-account staging steps pass on this build', async ({ browser, baseURL, contextOptions }) => {
  test.setTimeout(180_000)
  const users = [
    { id: 'u-a', email: 'a@example.com', password: 'pass:word-a', name: 'Ada' },
    { id: 'u-b', email: 'b@example.com', password: 'pass:word-b', name: 'Ben' },
  ]
  const { check, results } = reporter()
  const media = [], projects = []
  await isolatedBaseURL({ baseURL }, async (base, signInNext) => {
    await accountChecks(check, browser, {
      base, auth: PROJECT, a: users[0], b: users[1], contextOptions,
      prepare: async (context, page) => {
        media.push(await stubCatalogueMedia(context))
        const { state } = await pretendProject(page, { users })
        projects.push(state)
        // The hosted project asks for consent on the way to the identity provider; the stand-in
        // provider does not, so the consent page is put in between here.
        await page.route('**/api/oidc/start*', async route => {
          const reply = await route.fetch({ maxRedirects: 0 })
          // Like the hosted project, consent answers with the way back to the app's own server.
          state.sendOn = (await fetch(reply.headers().location, { redirect: 'manual' })).headers.get('location')
          await route.fulfill({
            status: 200, contentType: 'text/html', headers: { 'set-cookie': reply.headers()['set-cookie'] },
            body: '<!doctype html><script>location.replace("/#/account?authorization_id=az-1")</script>',
          })
        })
      },
      person: ({ id, name, email }) => signInNext({ sub: id, name, email }),
    })
  })
  media.forEach(assertSafe => assertSafe())
  expect(results.filter(r => !r.ok).map(r => r.name)).toEqual([])
  expect(results.length).toBe(11)
  expect(projects.map(p => p.consents.length), 'Allow was pressed on every sign-in').toEqual([1, 2])
})

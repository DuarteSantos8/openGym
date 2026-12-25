// The Side Service's view of the server (lib/relay-client.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { cleanServer, boxUrl, redeemUrl, bodyOf } from '../lib/relay-client.js'

test('the address as people type it', () => {
  assert.equal(cleanServer(' gym.example.com/ '), 'https://gym.example.com')
  assert.equal(cleanServer('http://192.168.1.20:8080'), 'http://192.168.1.20:8080')
  assert.equal(cleanServer('https://example.com/gym/'), 'https://example.com/gym')
  assert.equal(cleanServer(''), '')
  assert.equal(cleanServer('not an address'), '')
  assert.equal(cleanServer(null), '')
  assert.equal(boxUrl('https://a.b'), 'https://a.b/api/watch/box')
  assert.equal(redeemUrl('https://a.b/gym'), 'https://a.b/gym/api/watch/redeem')
})

test('the body, parsed or as text', () => {
  assert.deepEqual(bodyOf({ a: 1 }), { a: 1 })
  assert.deepEqual(bodyOf('{"a":1}'), { a: 1 })
  assert.equal(bodyOf('<html>'), null)
  assert.equal(bodyOf(''), null)
  assert.equal(bodyOf('3'), null)
})

test('the Side Service forwards the cached hash and returns only string routines files', async () => {
  const out = await build({
    entryPoints: [fileURLToPath(new URL('../app-side/index.js', import.meta.url))],
    bundle: true, format: 'iife', write: false,
    plugins: [{ name: 'side-service', setup (b) {
      b.onResolve({ filter: /^@zeppos\/zml\/base-side$/ }, args => ({ path: args.path, namespace: 'fake' }))
      b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const BaseSideService = options => options' }))
    } }],
  })
  const values = new Map([['server', 'gym.example.com'], ['token', 'watch-token']])
  const settingsStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  let side
  new Function('AppSideService', 'settings', out.outputFiles[0].text)(options => { side = options }, { settingsStorage })
  const file = '{"h":"v1","others":[]}'
  const requests = []
  side.fetch = async request => {
    requests.push(JSON.parse(request.body))
    return { status: 200, body: JSON.stringify({ accepted: [], json: '{"v":1}', routines: requests.length === 1 ? file : {} }) }
  }
  assert.equal((await side.sync({ routinesHash: 'previous' })).routines, file)
  assert.equal((await side.sync({ routinesHash: 123 })).routines, undefined)
  assert.equal((await side.sync({})).routines, undefined)
  assert.deepEqual(requests, [{ events: [], routinesHash: 'previous' }, { events: [] }, { events: [], routinesHash: '' }])
  let redemption = { token: 'new-token', id: 'new-link', profile: 'profile-one' }
  const eA = { id: 'eA', type: 'finish', wid: 'a', at: 1 }
  const e1 = { id: 'e1', type: 'finish', wid: 'legacy', at: 1 }
  side.fetch = async request => {
    if (request.url.endsWith('/redeem')) return { status: 200, body: redemption }
    assert.equal(request.headers.Authorization, 'Bearer ' + redemption.token)
    const payload = JSON.parse(request.body)
    requests.push(payload)
    return { status: 200, body: { json: null, accepted: payload.events.map(e => e.id) } }
  }
  await side.pair('code')
  assert.equal(values.get('syncedLinkId'), '')
  const first = await side.sync({ routinesHash: 'previous', linkId: 'new-link', events: [e1] })
  assert.equal(first.linkId, 'new-link')
  assert.equal(first.profileId, 'https://gym.example.com|profile-one')
  assert.deepEqual(requests.at(-1), { events: [e1], routinesHash: '' })
  assert.deepEqual(first.accepted, ['e1'])
  assert.equal(values.get('syncedLinkId'), 'new-link')
  await side.sync({ routinesHash: 'current', profileId: first.profileId })
  assert.deepEqual(requests.at(-1), { events: [], routinesHash: 'current' })
  for (const [id, profile, server, expected] of [
    ['next-link', 'profile-one', 'gym.example.com', first.profileId],
    ['other-link', 'profile-two', 'gym.example.com', 'https://gym.example.com|profile-two'],
    ['other-server-link', 'profile-one', 'other.example.com', 'https://other.example.com|profile-one'],
    ['legacy-link', undefined, 'other.example.com', 'https://other.example.com|legacy-link'],
  ]) {
    redemption = { token: id + '-token', id, profile }
    values.set('server', server)
    await side.pair('code')
    const reply = await side.sync({ routinesHash: 'h1', events: [eA], profileId: first.profileId, linkId: 'new-link' })
    assert.equal(reply.linkId, id)
    assert.equal(reply.profileId, expected)
    const matching = expected === first.profileId
    assert.deepEqual(requests.at(-1), { events: matching ? [eA] : [], routinesHash: '' })
    assert.deepEqual(reply.accepted, matching ? ['eA'] : [])
    assert.equal(values.get('syncedLinkId'), matching ? id : '')
  }
  side.fetch = async () => ({ status: 401 })
  assert.deepEqual(await side.sync({}), { unpaired: true })
  assert.equal(values.get('linkId'), '')
  assert.equal(values.get('profileId'), '')
  assert.equal(values.get('syncedLinkId'), '')
  values.set('linkId', 'paired-again')
  values.set('profileId', 'profile-again')
  values.set('syncedLinkId', 'paired-again')
  side.onSettingsChange({ key: 'unpair', newValue: 'yes' })
  assert.equal(values.get('linkId'), '')
  assert.equal(values.get('profileId'), '')
  assert.equal(values.get('syncedLinkId'), '')
})

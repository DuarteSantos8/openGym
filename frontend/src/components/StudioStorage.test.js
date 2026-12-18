import { afterEach, it, vi, expect } from 'vitest'
import { VideoStore } from '../../kinelab/src/sessions/video-store.mjs'

afterEach(() => vi.unstubAllGlobals())

it('a retained sync owner does not give guests or signed-out visitors its recordings', async () => {
  const keys = { gym_owner: 'a', gym_user: '{"id":"a"}' }
  vi.stubGlobal('localStorage', { getItem: name => keys[name] ?? null })
  async function namespace() {
    vi.resetModules()
    return (await import('../../kinelab/src/ironvane-profile.mjs')).studioKey('index')
  }
  const owner = await namespace()
  keys.gym_guest = '1'
  const guest = await namespace()
  expect(guest).not.toBe(owner)
  delete keys.gym_guest
  delete keys.gym_user
  const visitor = await namespace()
  expect(visitor).not.toBe(owner)
  expect(visitor).not.toBe(guest)
  keys.gym_user = '{"id":"b"}'
  expect(await namespace()).not.toBe(owner)
})

it.each(['deleteVideo', 'clearAll'])('%s is successful only after a committed transaction', async method => {
  const store = new VideoStore()
  store.useMemoryFallback = false
  let finish
  const tx = { objectStore: () => ({ delete: issue, clear: issue }) }
  function issue() {
    const request = {}
    queueMicrotask(() => {
      request.onsuccess?.()
      finish = () => tx.onabort?.()
    })
    return request
  }
  store._getDB = async () => ({ transaction: () => tx })
  const result = store[method]('synthetic')
  await new Promise(resolve => setTimeout(resolve, 0))
  finish()
  expect(await result).toBe(false)
  store._getDB = async () => null
  expect(await store[method]('synthetic')).toBe(false)
})

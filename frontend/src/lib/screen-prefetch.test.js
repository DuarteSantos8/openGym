// What is fetched before anyone opens it: the tabs; the rest only where nothing else keeps it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prefetchScreens, REST_AFTER_MS } from './screen-prefetch.js'

describe('screens fetched ahead', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const run = async kept => {
    const got = []
    const load = n => () => { got.push(n); return n === 'gone' ? Promise.reject(new Error('404')) : Promise.resolve() }
    prefetchScreens({ tabs: [load('stats'), load('library')], rest: () => [load('gone'), load('settings')], kept: () => kept })
    await vi.advanceTimersByTimeAsync(5000)
    const early = [...got]
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS)
    return { early, got }
  }
  it('only the tabs when the worker or the phone has the others', async () => {
    expect(await run(true)).toEqual({ early: ['stats', 'library'], got: ['stats', 'library'] })
  })
  it('the others later on a page without a worker, past one that fails', async () => {
    expect(await run(false)).toEqual({ early: ['stats', 'library'], got: ['stats', 'library', 'gone', 'settings'] })
  })
})

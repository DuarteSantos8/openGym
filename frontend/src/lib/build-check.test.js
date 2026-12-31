// @vitest-environment happy-dom
// A tab left open over an update: its build's files are gone, so a screen it never loaded cannot
// come. It loads the new build then, once, and only when there really is one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildChanged, reloadIfUpdated } from './build-check.js'

const page = name => ({ querySelectorAll: () => [{ getAttribute: () => './vendor.js' }, { getAttribute: () => `./assets/index-${name}.js` }] })
const serves = (name, more = {}) => vi.fn(async () => ({ ok: true, redirected: false, text: async () => `<script type="module" src="./assets/index-${name}.js"></script>`, ...more }))

describe('an update under an open tab', () => {
  beforeEach(() => sessionStorage.clear())
  afterEach(() => sessionStorage.clear())

  it('is seen by the entry file the server names now', async () => {
    expect(await buildChanged({ doc: page('AAAA1111'), get: serves('BBBB2222') })).toBe(true)
    expect(await buildChanged({ doc: page('AAAA1111'), get: serves('AAAA1111') })).toBe(false)
  })
  it('is not assumed offline, from an error page or from a login page', async () => {
    const doc = page('AAAA1111')
    expect(await buildChanged({ doc, get: vi.fn(async () => { throw new TypeError('Failed to fetch') }) })).toBe(false)
    expect(await buildChanged({ doc, get: serves('BBBB2222', { ok: false }) })).toBe(false)
    expect(await buildChanged({ doc, get: serves('BBBB2222', { redirected: true }) })).toBe(false)
    expect(await buildChanged({ doc, get: vi.fn(async () => ({ ok: true, text: async () => '<h1>Sign in</h1>' })) })).toBe(false)
  })
  it('reloads once, never in a loop', async () => {
    const reload = vi.fn(), o = { reload, doc: page('AAAA1111'), get: serves('BBBB2222') }
    expect(await reloadIfUpdated(o)).toBe(true)
    expect(await reloadIfUpdated(o)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

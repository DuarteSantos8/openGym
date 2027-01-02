// @vitest-environment happy-dom
// Home's one look per start (components/WhatsNew.jsx): only the APK that installs its own updates
// hears that a newer version is out; Play, F-Droid, the App Store and the web leave it to them.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ channel: 'sideload', info: { hasUpdate: true, latestVersion: '9.9.9' }, toast: null, openSheet: null }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: true }))
vi.mock('../lib/demo.js', () => ({ DEMO: false }))
vi.mock('../lib/channel.js', () => ({ getChannel: async () => mocks.channel }))
vi.mock('../lib/update.js', async orig => ({ ...(await orig()), checkForUpdate: async () => mocks.info }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: mocks.toast, openSheet: mocks.openSheet }) } }))
globalThis.__APP_VERSION__ = '1.4.6'

const { lookOnStart, openWhatsNew, _resetLookForTests } = await import('./WhatsNew.jsx')
const { default: React, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { setLang } = await import('../lib/i18n.js')
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const seen = { workouts: [] }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('gym_seen_version', '1.4.6')
  _resetLookForTests()
  mocks.toast = vi.fn()
  mocks.openSheet = vi.fn()
})

describe('the look on start', () => {
  it('the sideloaded APK hears about a newer version, and Update goes to About', async () => {
    const go = vi.fn()
    await lookOnStart(seen, go)
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    const [msg, opts] = mocks.toast.mock.calls[0]
    expect(msg).toContain('9.9.9')
    opts.onAction()
    expect(go).toHaveBeenCalled()
  })

  it.each(['play', 'fdroid', 'offline', 'appstore', 'web'])('%s: nothing, its store updates it', async ch => {
    mocks.channel = ch
    await lookOnStart(seen, () => {})
    expect(mocks.toast).not.toHaveBeenCalled()
    mocks.channel = 'sideload'
  })

  it('after an update the sheet comes first, and no nudge on top of it', async () => {
    localStorage.setItem('gym_seen_version', '1.4.5')
    await lookOnStart(seen, () => {})
    expect(mocks.openSheet).toHaveBeenCalledTimes(1)
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('during a workout: nothing at all', async () => {
    localStorage.setItem('gym_seen_version', '1.4.5')
    await lookOnStart({ workouts: [], active: { id: 'a' } }, () => {})
    expect(mocks.openSheet).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
  })
})

// A guest's cold start: Home looks before the language pack is there, and the rows were handed to
// the sheet as finished English while its title and button changed language (QA 1.4.8).
describe('the sheet and a language pack that arrives late', () => {
  it.each([['de', /[äöüß]/i], ['ar', /[\u0600-\u06ff]/]])('%s: every row follows', async (lang, letters) => {
    openWhatsNew('1.4.8')
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const sheet = mocks.openSheet.mock.calls[0][0](() => {})   // one element, never rendered again from outside
    act(() => root.render(sheet))
    const rows = () => [...host.querySelectorAll('.tt')].map(x => x.textContent)
    const en = rows()
    expect(en).toHaveLength(5)
    expect(en[0]).toContain('Four new styles')
    try {
      await act(async () => { await setLang(lang) })
      expect(rows()).toHaveLength(5)
      rows().forEach((r, i) => expect(r).not.toBe(en[i]))
      expect(rows().join(' ')).toMatch(letters)
    } finally {
      await act(async () => { await setLang('en') })
      act(() => root.unmount()); host.remove()
    }
  })
})

// Settings → Look & Home → Desktop layout (Beta), lib/desktop-layout.ts: off by default, and a
// phone screen (a folded foldable included) never gets it, switch or not.
import { afterEach, describe, expect, it } from 'vitest'
import {
  BP, WIDE_QUERY, LAYOUT_CLASS, readLayout, saveLayout, isPhoneScreen, desktopActive, layoutState,
  applyLayout, currentLayout, _resetLayout, type WinLike,
} from './desktop-layout.ts'

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
}
function classes() {
  const s = new Set<string>()
  return { set: s, classList: { toggle: (c: string, on?: boolean) => { if (on) s.add(c); else s.delete(c) } } }
}
/** A device: its screen in CSS px, a touch screen or not, and whether the window passes WIDE_QUERY. */
function device(w: number, h: number, { coarse = false, wide = true } = {}): WinLike {
  return {
    screen: { width: w, height: h },
    matchMedia: q => ({ matches: q === '(pointer: coarse)' ? coarse : q === WIDE_QUERY ? wide : false }),
  }
}

afterEach(() => _resetLayout())

describe('desktop layout setting', () => {
  it('is off until switched on, and ignores what it does not know', () => {
    expect(readLayout({ localStorage: store() })).toBe('phone')
    expect(readLayout({ localStorage: store({ gym_layout: '"wide"' }) })).toBe('phone')
    expect(readLayout({ localStorage: store({ gym_layout: 'not json' }) })).toBe('phone')
    expect(readLayout({})).toBe('phone')
    const win = { localStorage: store() }
    saveLayout('desktop', win)
    expect(readLayout(win)).toBe('desktop')
  })

  it('uses Bootstrap’s breakpoints, with the sidebar from md', () => {
    expect(BP).toEqual({ sm: 576, md: 768, lg: 992, xl: 1200, xxl: 1400 })
    expect(WIDE_QUERY).toBe('(min-width: 768px) and (min-height: 540px)')
  })
})

describe('what counts as a phone screen', () => {
  it('phones, upright or sideways, and foldables while folded', () => {
    expect(isPhoneScreen(device(393, 852, { coarse: true }))).toBe(true) // iPhone 15
    expect(isPhoneScreen(device(852, 393, { coarse: true }))).toBe(true) // the same, sideways
    expect(isPhoneScreen(device(412, 915, { coarse: true }))).toBe(true) // Pixel
    expect(isPhoneScreen(device(344, 882, { coarse: true }))).toBe(true) // Galaxy Fold, folded
    expect(isPhoneScreen(device(466, 678, { coarse: true }))).toBe(true) // iPhone Duo, closed
  })

  it('not tablets, open foldables or computers', () => {
    expect(isPhoneScreen(device(882, 1104, { coarse: true }))).toBe(false) // Galaxy Fold, open
    expect(isPhoneScreen(device(890, 626, { coarse: true }))).toBe(false) // iPhone Duo, open sideways
    expect(isPhoneScreen(device(626, 890, { coarse: true }))).toBe(false) // iPhone Duo, open upright
    expect(isPhoneScreen(device(820, 1180, { coarse: true }))).toBe(false) // iPad Air
    expect(isPhoneScreen(device(1024, 1366, { coarse: true }))).toBe(false) // iPad Pro 13
    expect(isPhoneScreen(device(1920, 1080))).toBe(false) // 1080p monitor
    expect(isPhoneScreen(device(3840, 2160))).toBe(false) // 4K at 100 %
  })

  it('a phone’s shape counts only on a touch screen, so an ultrawide monitor is a desktop', () => {
    expect(isPhoneScreen(device(3440, 1440))).toBe(false)
    expect(isPhoneScreen(device(1080, 2400, { coarse: true }))).toBe(true)
  })

  it('without a screen to ask, it is not a phone (the window width still decides in CSS)', () => {
    expect(isPhoneScreen({})).toBe(false)
    expect(isPhoneScreen({ screen: { width: 0, height: 0 } })).toBe(false)
  })
})

describe('in use or not', () => {
  it('needs the switch on and a screen that is not a phone', () => {
    expect(desktopActive('phone', device(1920, 1080))).toBe(false)
    expect(desktopActive('desktop', device(1920, 1080))).toBe(true)
    expect(desktopActive('desktop', device(393, 852, { coarse: true }))).toBe(false)
  })

  it('the settings row says which of the four it is', () => {
    expect(layoutState('phone', device(1920, 1080))).toBe('off')
    expect(layoutState('desktop', device(1920, 1080))).toBe('on')
    expect(layoutState('desktop', device(344, 882, { coarse: true }))).toBe('phone')
    expect(layoutState('desktop', device(1920, 1080, { wide: false }))).toBe('small')
  })

  it('puts the class on <html>, and takes it off again on a phone screen or when switched off', () => {
    const root = classes()
    const listeners: Record<string, () => void> = {}
    const win: WinLike = {
      ...device(1920, 1080), localStorage: store(),
      document: { documentElement: { classList: root.classList } },
      addEventListener: (n, f) => { listeners[n] = f },
      requestAnimationFrame: f => { f(); return 1 },
    }
    applyLayout('desktop', { save: true, win })
    expect(root.set.has(LAYOUT_CLASS)).toBe(true)
    expect(readLayout(win)).toBe('desktop')
    // A folding phone closed: the screen is a phone's now, and a resize says so.
    win.screen = { width: 344, height: 882 }
    win.matchMedia = q => ({ matches: q === '(pointer: coarse)' })
    listeners.resize?.()
    expect(root.set.has(LAYOUT_CLASS)).toBe(false)
    // Opened again.
    win.screen = { width: 882, height: 1104 }
    listeners.resize?.()
    expect(root.set.has(LAYOUT_CLASS)).toBe(true)
    applyLayout('phone', { save: true, win })
    expect(root.set.has(LAYOUT_CLASS)).toBe(false)
    expect(readLayout(win)).toBe('phone')
  })

  it('keeps the choice when storage will not save it, and a resize does not undo it', () => {
    const root = classes()
    const listeners: Record<string, () => void> = {}
    const win: WinLike = {
      ...device(1920, 1080),
      localStorage: { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') } },
      document: { documentElement: { classList: root.classList } },
      addEventListener: (n, f) => { listeners[n] = f },
      requestAnimationFrame: f => { f(); return 1 },
    }
    applyLayout('desktop', { save: true, win })
    expect(readLayout(win)).toBe('phone')
    expect(currentLayout(win)).toBe('desktop')
    listeners.resize?.()
    expect(root.set.has(LAYOUT_CLASS)).toBe(true)
    applyLayout(undefined, { win })
    expect(root.set.has(LAYOUT_CLASS)).toBe(true)
  })
})

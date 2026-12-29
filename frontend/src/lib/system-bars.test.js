// On the Android app the status bar icons stayed white on the light theme and could not be read
// (Android 15 draws the page under them). The page tells the native side which theme it resolved
// to; nothing else may hear about it, and an APK without the plugin must not break the theme.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { platform: 'android', calls: [], fail: false }
})

const pluginProxy = () => new Proxy({}, {
  get: (_, prop) => {
    if (prop === 'then') return () => new Promise(() => {})
    return async arg => {
      if (h.fail) throw new Error('"BarIcons" plugin is not implemented on android')
      h.calls.push([String(prop), arg])
    }
  },
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: () => pluginProxy(),
  SystemBars: { setStyle: async arg => { h.calls.push(['ios.setStyle', arg]) } },
}))

beforeEach(() => {
  vi.resetModules()
  h.calls = []
  h.platform = 'android'
  h.fail = false
})

describe('system bars follow the theme on Android', () => {
  it('asks for dark icons on light and light icons on dark, once per change', async () => {
    const { setSystemBarsLight } = await import('./system-bars.js')
    await setSystemBarsLight(true)
    await setSystemBarsLight(true)
    await setSystemBarsLight(false)
    expect(h.calls).toEqual([['setStyle', { light: true }], ['setStyle', { light: false }]])
  })

  it('sends the style\'s page colour, and again when only that changes', async () => {
    const { setSystemBarsLight } = await import('./system-bars.js')
    await setSystemBarsLight(true, '#f2f2f7')
    await setSystemBarsLight(true, '#f4f2ed')
    await setSystemBarsLight(true, '#f4f2ed')
    expect(h.calls).toEqual([['setStyle', { light: true, color: '#f2f2f7' }], ['setStyle', { light: true, color: '#f4f2ed' }]])
  })

  it('on iOS, Capacitor\'s SystemBars sets the status bar style', async () => {
    h.platform = 'ios'
    const { setSystemBarsLight } = await import('./system-bars.js')
    await setSystemBarsLight(true)
    await setSystemBarsLight(false)
    expect(h.calls).toEqual([['ios.setStyle', { style: 'LIGHT' }], ['ios.setStyle', { style: 'DARK' }]])
  })

  it('stays quiet in a browser shell', async () => {
    h.platform = 'web'
    const { setSystemBarsLight } = await import('./system-bars.js')
    await setSystemBarsLight(true)
    expect(h.calls).toEqual([])
  })

  it('an APK without the plugin is not an error', async () => {
    h.fail = true
    const { setSystemBarsLight } = await import('./system-bars.js')
    await expect(setSystemBarsLight(true)).resolves.toBeUndefined()
  })

  it('the app sends every resolved theme, and the activity registers the plugin', () => {
    const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
    expect(app).toMatch(/function applyPrefs[\s\S]*?setSystemBarsLight\(de\.dataset\.theme === 'light', bar\)/)
    const dir = '../../android/app/src/main/java/ch/duartesantos/opengym/'
    const activity = readFileSync(new URL(dir + 'MainActivity.java', import.meta.url), 'utf8')
    const plugin = readFileSync(new URL(dir + 'BarIconsPlugin.java', import.meta.url), 'utf8')
    expect(activity).toMatch(/registerPlugin\(BarIconsPlugin\.class\);[\s\S]*super\.onCreate/)
    expect(plugin).toContain('@CapacitorPlugin(name = "BarIcons")')
    expect(plugin).toMatch(/setAppearanceLightStatusBars\(light\)/)
  })
})

// A dark app on a phone in light mode: Android coloured the strip behind the three buttons after the
// phone's theme, and Capacitor's SystemBars set the icons back to it on every configuration change.
describe('the bars keep the app\'s theme on a phone with the other one', () => {
  const plugin = readFileSync(new URL('../../android/app/src/main/java/ch/duartesantos/opengym/BarIconsPlugin.java', import.meta.url), 'utf8')
  it('sets the last style again, after Capacitor\'s own plugin', () => {
    expect(plugin).toMatch(/handleOnConfigurationChanged\(Configuration newConfig\) \{[\s\S]*?\.post\(this::applyStyle\)/)
    expect(plugin).toMatch(/handleOnResume\(\) \{[\s\S]*?applyStyle\(\)/)
  })
  it('gives the three-button strip the page\'s colour, or Android falls back to its own', () => {
    expect(plugin).toMatch(/barColor = color;[\s\S]*setNavigationBarColor\(barColor\)/)
    expect(plugin).toMatch(/parseColor\(call\.getString\("color"\), wanted \? 0xFF[0-9A-F]{6} : 0xFF000000\)/)
  })
  it('leaves the bars alone until the page has asked', () => {
    expect(plugin).toMatch(/private void applyStyle\(\) \{[\s\S]*?if \(light == null/)
  })
})

describe('the accent reaches what Android draws itself (#980)', () => {
  it('sends each accent once, a preset key or an own colour', async () => {
    const { setSystemAccent } = await import('./system-bars.js')
    await setSystemAccent('sky')
    await setSystemAccent('sky')
    await setSystemAccent('#123456')
    await setSystemAccent(undefined)
    expect(h.calls).toEqual([['setAccent', { accent: 'sky' }], ['setAccent', { accent: '#123456' }]])
  })

  it('iOS has nothing to set natively, and an old APK is no error', async () => {
    h.platform = 'ios'
    let m = await import('./system-bars.js')
    await m.setSystemAccent('sky')
    expect(h.calls).toEqual([])
    vi.resetModules(); h.platform = 'android'; h.fail = true
    m = await import('./system-bars.js')
    await expect(m.setSystemAccent('sky')).resolves.toBeUndefined()
  })

  it('the stylesheet colours the selection and the caret, and the activity lays the accent over its theme', () => {
    const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
    expect(css).toMatch(/::selection\{background:var\(--acc-line\)/)
    expect(css).toMatch(/caret-color:var\(--acc-ink\)/)
    const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
    expect(app).toMatch(/function applyPrefs[\s\S]*?setSystemAccent\(accent\)/)
    const dir = '../../android/app/src/main/'
    const activity = readFileSync(new URL(dir + 'java/ch/duartesantos/opengym/MainActivity.java', import.meta.url), 'utf8')
    expect(activity).toMatch(/super\.onCreate\(savedInstanceState\);[\s\S]*AccentTheme\.apply\(this\)/)
    const styles = readFileSync(new URL(dir + 'res/values/styles.xml', import.meta.url), 'utf8')
    for (const n of ['Lime', 'Sky', 'Orange', 'Violet', 'Pink', 'Red', 'Teal', 'Gold']) {
      expect(styles).toMatch(new RegExp(`<style name="Accent\\.${n}"[\\s\\S]*?android:colorControlActivated`))
    }
  })
})

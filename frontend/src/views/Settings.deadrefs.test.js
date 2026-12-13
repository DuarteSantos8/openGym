// Removed native features leave no references behind: no preview key without a page, no
// mention of the deleted native modules, and no duplicate store key.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PAGES } from './settings-pages.js'

const settings = readFileSync(fileURLToPath(new URL('./Settings.jsx', import.meta.url)), 'utf8')
const store = readFileSync(fileURLToPath(new URL('../store/useStore.js', import.meta.url)), 'utf8')

describe('removed native features', () => {
  it('every preview key is a settings page', () => {
    const start = settings.indexOf('const preview = {')
    const block = settings.slice(start, settings.indexOf('\n  }\n', start))
    const keys = [...block.matchAll(/^    ([A-Za-z]+):/gm)].map(m => m[1])
    expect(keys.length).toBeGreaterThan(0)
    for (const k of keys) expect(Object.hasOwn(PAGES, k), `preview key ${k}`).toBe(true)
  })
  it('Settings.jsx names no deleted native module', () => {
    for (const name of ['ReminderSounds', 'VoiceShortcuts', 'lib/mobile', 'AUTO_BACKUP_KEEP']) {
      expect(settings.includes(name), name).toBe(false)
    }
  })
  it('useStore.js declares config once', () => {
    expect((store.match(/^    config: null,$/gm) || []).length).toBe(1)
  })
})

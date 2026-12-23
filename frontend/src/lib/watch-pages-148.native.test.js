// The Apple Watch's set and rest pages, read as text: the app only compiles in CI, which also takes the
// pictures. SetFit's numbers are tested in SetNavTests.swift.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const swift = f => readFileSync(new URL(`../../ios/App/${f}`, import.meta.url), 'utf8')
const between = (src, a, b) => { const i = src.indexOf(a); expect(i, a).toBeGreaterThan(-1); return src.slice(i, src.indexOf(b, i + a.length)) }

describe('the set page', () => {
  const page = swift('Watch/SetPage.swift')

  // It waited for a page of 160 pt; the tallest there is, an Ultra's, has 151.
  it('shows last time under the button, or in the row above the boxes, never nowhere (#2142)', () => {
    expect(page).not.toMatch(/height >= 160|func room\(/)
    expect(page).toContain('last: under ? nil : last)')
    expect(page).toContain('if under, let last = last {')
    expect(page).toContain('fixing: fixing) || last != nil {')
  })

  it('outlines no box while the phone says a tap comes first (#1557)', () => {
    expect(between(page, 'private func pickCrown(', '\n    }\n')).toContain('entry.isCardio || store.crownWaitsForTap ? nil')
    // the crown is only read by the box that was tapped
    expect(page.match(/\.digitalCrownRotation\(/g)).toHaveLength(1)
    expect(swift('Watch/SessionStore.swift')).toContain('state.settings.crownTap == true')
    expect(swift('WatchCore/Sources/WatchCore/Model.swift')).toContain('var crownTap: Bool? = nil')
  })
})

describe('the rest page', () => {
  it('drops lines before the countdown has no room and ‹ has to give way (#1584)', () => {
    const rest = between(swift('Watch/RestHold.swift'), 'struct RestView: View', '\n}\n')
    const fits = between(rest, 'ViewThatFits(in: .vertical) {', '\n            }\n')
    expect(fits.match(/page\(g\.size/g).length).toBeGreaterThan(3)
    expect(rest).toContain('.frame(minHeight: 24)')
  })
})

describe('Apple Health on the iPhone', () => {
  it('writes, asks for and removes the resting energy (#2109)', () => {
    const p = swift('App/AppleHealthPlugin.swift')
    expect(between(p, 'private var shareTypes', '\n    }\n')).toContain('basalEnergy')
    expect(between(p, 'private var readTypes', '\n    }\n')).toContain('basalEnergy')
    expect(between(p, 'func saveSession(', '\n    }\n').match(/basalSample\(/g)).toHaveLength(2)
    expect(between(p, 'func remove(', '\n    }\n')).toContain('"-basal"')
    expect(p.match(/"basalCalories": (self\.)?basalGranted/g)).toHaveLength(3)
  })
  it('the watch takes its resting calories out with a deleted workout', () => {
    expect(between(swift('Watch/WorkoutManager.swift'), 'func deleteWorkouts(', '\n    }\n')).toContain('.basalEnergyBurned')
  })
})

describe('the start screen', () => {
  // A long press over the whole list held on to every touch (watchOS 11 too): no swipe got through (#1586).
  it('has its long press on the version line alone', () => {
    const home = swift('Watch/HomeView.swift')
    const line = between(home, 'struct VersionLine: View', '\n}\n')
    expect(line).toContain('.onLongPressGesture(')
    expect(home.replace(line, '')).not.toMatch(/\.onLongPressGesture\(|LongPressGesture\(|\.highPriorityGesture\(/)
  })
})

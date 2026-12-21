// #911: the watches' rest screens say what to load next, read from the set rows the snapshot
// already carries (docs/WATCH_SYNC.md), so nothing new goes over the wire and an older phone works.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')

describe('next set weight on the watch rest screen (#911)', () => {
  it('Apple Watch: RestView shows SessionStore.nextSetNumbers under "Up next"', () => {
    const store = read('../../ios/App/Watch/SessionStore.swift')
    const app = read('../../ios/App/Watch/RestHold.swift')
    // the line itself is WatchCore's SetLine.next (swift test: SetLineTests), the side's own numbers in it
    expect(store).toMatch(/var nextSetNumbers: String\? \{[\s\S]*?SetLine\.next\(e, e\.sets\[si\], workoutUnit: w\.unit\)/)
    const line = read('../../ios/App/WatchCore/Sources/WatchCore/SetLine.swift')
    expect(line).toMatch(/static func next\([\s\S]*?s\.activeNumbers[\s\S]*?e\.weightUnit\(workoutUnit\)/)
    const rest = app.slice(app.indexOf('struct RestView'), app.indexOf('struct EffortChips'))
    expect(rest).toMatch(/Text\("Up next"\)[\s\S]*?store\.nextSetNumbers/)
  })
  it('a weighted hold (a farmer\'s walk, a weighted plank) says its load in Up next and while it runs, on every watch', () => {
    const line = read('../../ios/App/WatchCore/Sources/WatchCore/SetLine.swift')
    expect(line).toMatch(/if e\.isTimed \{ return hold\(sec: s\.sec, w: weight, unit: unit\) \}/)
    const hold = read('../../ios/App/Watch/RestHold.swift')
    expect(hold.slice(hold.indexOf('struct HoldView'))).toContain('store.holdLoad')
    expect(read('../../ios/App/WatchCore/Tests/WatchCoreTests/SetLineTests.swift')).toContain('"45 s · 24 kg"')
    const wear = read('../../android/wear/src/main/java/ch/duartesantos/opengym/wear/ui/Screens.kt')
    expect(wear.slice(wear.indexOf('fun HoldView'), wear.indexOf('fun OverviewPage'))).toMatch(/holdLoad\(/)
    expect(read('../../android/wear/src/test/java/ch/duartesantos/opengym/wear/NextSetNumbersTest.kt')).toContain('"45 s · 24 kg"')
    const garmin = read('../../garmin/source/Views.mc')
    expect(garmin.slice(garmin.indexOf('function hold(dc)'))).toMatch(/Core\.holdLoad\(s, e, row\)/)
    expect((garmin.match(/Core\.holdLoad\(/g) || []).length).toBe(2) // the hold, and the rest's Up next
  })
  it('Wear OS: the rest screen shows nextSetNumbers under "Up next", tested in NextSetNumbersTest.kt', () => {
    const screens = read('../../android/wear/src/main/java/ch/duartesantos/opengym/wear/ui/Screens.kt')
    // 1.4.5 redesign: RestView's UpNext, as on the Apple Watch
    const upNext = screens.slice(screens.indexOf('private fun UpNext'), screens.indexOf('private fun EffortChips'))
    expect(upNext).toMatch(/R\.string\.up_next[\s\S]*?nextSetNumbers\(e, si, w\.unit\)/)
    expect(screens).toMatch(/fun RestView[\s\S]*?UpNext\(/)
    expect(read('../../android/wear/src/test/java/ch/duartesantos/opengym/wear/NextSetNumbersTest.kt')).toContain('"22 kg × 7"')
  })
})

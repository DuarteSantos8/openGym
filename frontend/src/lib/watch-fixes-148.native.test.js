// 1.4.8 watch round: rules in the watch apps (Swift, Kotlin, Monkey C) and the Garmin links (Java,
// Swift) that cannot be compiled or run here. Their source is read, so a later edit that drops one
// fails here instead of on a wrist. Each app's own unit tests check the behaviour.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BUCKETS } from './effort.ts'

// The code alone, comments dropped (they often name what the code no longer does).
const code = p => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').map(l => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n')
const between = (src, a, b) => {
  const from = src.indexOf(a)
  if (from < 0) return ''
  const to = src.indexOf(b, from + a.length)
  return src.slice(from, to < 0 ? src.length : to)
}
const CORE = '../../ios/App/WatchCore/Sources/WatchCore/'
const WEAR = '../../android/wear/src/main/java/ch/duartesantos/opengym/wear/'
const GARMIN = '../../garmin/source/'
const list = s => s.split(',').map(Number)

describe('the watches\' effort chips are the phone\'s steps (#1864)', () => {
  const apps = {
    'Apple Watch': [code(CORE + 'RestMath.swift'), /kind == "rpe" \? \[([\d, ]+)\] : \[([\d, ]+)\]/],
    'Wear OS': [code(WEAR + 'WatchLogic.kt'), /if \(kind == "rpe"\) listOf\(([\d., ]+)\) else listOf\(([\d., ]+)\)/],
    Garmin: [code(GARMIN + 'Core.mc'), /same\(kind, "rpe"\) \? \[([\d, ]+)\] : \[([\d, ]+)\]/],
  }
  for (const [name, [src, re]] of Object.entries(apps)) {
    it(`${name}: 0 to ${BUCKETS}+ reps left, and RPE as its mirror`, () => {
      const [, rpe, rir] = src.match(re)
      expect(list(rir)).toEqual([...Array(BUCKETS + 1).keys()])
      expect(list(rpe)).toEqual(list(rir).map(v => 10 - v))
      expect(src).toContain(`"${BUCKETS}+"`)
      expect(src).not.toContain('"3+"')
    })
  }
})

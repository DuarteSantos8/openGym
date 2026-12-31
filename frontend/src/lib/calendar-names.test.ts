// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { calendarNames, nameLines, roughWidth, setCalendarNames } from './calendar-names.ts'

// Every letter ten wide, a CJK one twenty, so the widths below can be read off.
const width = (s: string) => [...s].reduce((n, ch) => n + (/[\u3000-\u9fff]/.test(ch) ? 20 : 10), 0)
const at = (name: string, letters: number, lines = 2) => nameLines(name, letters * 10, { lines, width })

describe('nameLines (#1713)', () => {
  it('breaks a name between words where it fits', () => {
    expect(at('Push', 5)).toEqual(['Push'])
    expect(at('Full Body', 5)).toEqual(['Full', 'Body'])
    expect(at('Upper Body A', 6)).toEqual(['Upper', 'Body A'])
    expect(at('Upper Body A', 12)).toEqual(['Upper Body A'])
    expect(at('Push + Core', 6)).toEqual(['Push', 'Core'])
  })
  it('keeps the short last word that tells two days apart when it has to shorten', () => {
    expect(at('Upper Body A', 5)).toEqual(['Upper', 'A'])
    expect(at('Upper Body B', 5)).toEqual(['Upper', 'B'])
    expect(at('Chest Triceps Shoulders', 6)).toEqual(['Chest', 'Trice…'])
  })
  it('uses the room there is before it leaves words out (QA 1.4.8)', () => {
    expect(at('Full Body Hypertrophy Specialisation B', 12)).toEqual(['Full Body…', 'B'])
    expect(at('Full Body Hypertrophy Specialisation B', 5)).toEqual(['Full…', 'B'])
    expect(at('Full Body Hypertrophy Specialisation B', 4)).toEqual(['Full', 'B'])
    expect(at('Upper Body Strength and Conditioning', 12)).toEqual(['Upper Body', 'Strength…'])
    expect(at('Full Body Hypertrophy', 10, 1)).toEqual(['Full Body…'])
  })
  it('cuts a word that is too long, and gives up when nothing readable is left', () => {
    expect(at('Shoulders', 5)).toEqual(['Shou…'])
    expect(at('Shoulders', 1)).toEqual([])
    expect(at('', 5)).toEqual([])
    expect(at('Upper Body A', 5, 1)).toEqual(['Upper'])
  })
  it('breaks Chinese and Japanese between characters', () => {
    expect(at('胸部三头训练', 6)).toEqual(['胸部三', '头训练'])
    expect(at('胸部三头训练', 4)).toEqual(['胸部', '三…'])
  })
  it('every line fits the room of a 320 px phone', () => {
    for (const n of ['Push', 'Upper', 'Legs & Glutes', 'Ganzkörper B', 'Full Body Workout 3', 'Верх тела', 'ท่าอก', '脚の日', 'WWWWWWWW']) {
      const l = nameLines(n, 32)
      expect(l.length, n).toBeGreaterThan(0)
      for (const x of l) expect(roughWidth(x), x).toBeLessThanOrEqual(32)
    }
  })
})

describe('the choice', () => {
  beforeEach(() => localStorage.clear())
  it('is dots until names are picked, on this device', () => {
    expect(calendarNames()).toBe(false)
    setCalendarNames(true)
    expect(calendarNames()).toBe(true)
    setCalendarNames(false)
    expect(calendarNames()).toBe(false)
  })
})

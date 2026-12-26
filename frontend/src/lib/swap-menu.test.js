import { describe, expect, it, vi } from 'vitest'
import { buildSwapMenu } from './swap-menu.ts'
import { EXIDX } from './exercises.ts'
import { exerciseNameText } from './format.ts'

describe('buildSwapMenu', () => {
  const S = { unit: 'kg', restSec: 90 }
  const bench = EXIDX['0025']
  const inclineDb = EXIDX['0047']
  const dbBench = EXIDX['0289']

  it('lists planned backups first with plan summaries and skips suggestions', () => {
    const onSwap = vi.fn()
    const onSwapBackup = vi.fn()
    const onSwapQuick = vi.fn()
    const menu = buildSwapMenu({
      S,
      entry: {
        id: bench.id,
        target: {
          mode: 'reps',
          sets: 3,
          reps: 8,
          weight: 60,
          subs: [inclineDb.id, dbBench.id],
          subCfg: { [dbBench.id]: { mode: 'reps', sets: 4, reps: 10, weight: 22 } },
        },
        sets: [],
      },
      ex: bench,
      backups: [inclineDb, dbBench],
      suggested: [dbBench],
      onSwap,
      onSwapBackup,
      onSwapQuick,
    })

    expect(menu.title).toBe('Swap exercise')
    expect(menu.subtitle).toBe(exerciseNameText(bench))
    expect(menu.sections.map(s => s.title)).toEqual(['Your backups', undefined])
    expect(menu.sections[0].items[0].label).toBe(exerciseNameText(inclineDb))
    expect(menu.sections[0].items[0].sub).toBe('Planned backup, same sets and reps')
    expect(menu.sections[0].items[1].label).toBe(exerciseNameText(dbBench))
    expect(menu.sections[0].items[1].sub).toContain('Planned backup, with its own plan')
    expect(menu.sections[0].items[1].sub).toContain('4 × 10')

    menu.sections[0].items[0].onClick()
    expect(onSwapBackup).toHaveBeenCalledWith(inclineDb.id)
    expect(onSwapQuick).not.toHaveBeenCalled()

    menu.sections[1].items[0].onClick()
    expect(onSwap).toHaveBeenCalledTimes(1)
  })

  it('shows suggested substitutes when there are no planned backups', () => {
    const onSwap = vi.fn()
    const onSwapQuick = vi.fn()
    const menu = buildSwapMenu({
      S,
      entry: { id: bench.id, target: { mode: 'reps', sets: 3, reps: 8 }, sets: [] },
      ex: bench,
      backups: [],
      suggested: [inclineDb],
      onSwap,
      onSwapQuick,
    })

    expect(menu.sections.map(s => s.title)).toEqual(['Suggested substitutes', undefined])
    expect(menu.sections[0].items[0].label).toBe(exerciseNameText(inclineDb))
    menu.sections[0].items[0].onClick()
    expect(onSwapQuick).toHaveBeenCalledWith(inclineDb.id)
    expect(menu.sections[1].items[0].label).toBe('All other exercises')
  })

  it('disables every item when busy', () => {
    const menu = buildSwapMenu({
      S,
      entry: { id: bench.id, target: { mode: 'reps', sets: 3, reps: 8 }, sets: [] },
      ex: bench,
      backups: [inclineDb],
      onSwap: vi.fn(),
      onSwapBackup: vi.fn(),
      busy: true,
    })
    for (const section of menu.sections) {
      for (const item of section.items) {
        expect(item.disabled).toBe(true)
      }
    }
  })
})

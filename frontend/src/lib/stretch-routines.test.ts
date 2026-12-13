import { describe, it, expect } from 'vitest'
import { isStretchRoutine, stretchBlockChoices, withStretchSection } from './stretch-routines.ts'
import { groupRoutines } from './routine-folders.js'

const r = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, ex: [{ id: '1' }], ...extra })

describe('stretching routines', () => {
  it('only stretch: true marks one', () => {
    expect(isStretchRoutine(r('a', { stretch: true }))).toBe(true)
    expect(isStretchRoutine(r('a', { stretch: 'yes' }))).toBe(false)
    expect(isStretchRoutine(r('a'))).toBe(false)
    expect(isStretchRoutine(null)).toBe(false)
  })

  it('a stretch block offers marked routines with exercises, not one already in the session', () => {
    const list = [r('push'), r('hips', { stretch: true }), r('empty', { stretch: true, ex: [] }), r('neck', { stretch: true })]
    expect(stretchBlockChoices(list, ['push']).map(x => x.id)).toEqual(['hips', 'neck'])
    expect(stretchBlockChoices(list, ['neck']).map(x => x.id)).toEqual(['hips'])
    expect(stretchBlockChoices(list, 'hips').map(x => x.id)).toEqual(['neck'])
    expect(stretchBlockChoices(null)).toEqual([])
  })

  it('Plan: loose stretching routines get their own section after the loose ones; a folder keeps its own', () => {
    const list = [r('push'), r('hips', { stretch: true }), r('pull'), r('neck', { stretch: true, folder: 'Rehab' }), r('legs', { folder: 'Rehab' })]
    const groups = withStretchSection(groupRoutines(list))
    expect(groups.map(g => [g.folder, 'stretch' in g ? 'S' : '', g.routines.map((x: { id: string }) => x.id)])).toEqual([
      ['', '', ['push', 'pull']],
      ['', 'S', ['hips']],
      ['Rehab', '', ['neck', 'legs']],
    ])
  })

  it('no stretching routines, no section', () => {
    const groups = withStretchSection(groupRoutines([r('push')]))
    expect(groups).toHaveLength(1)
  })
})

describe('the stretch block offer', () => {
  it('only in a running workout that is not being edited, with a stretching routine left to add', async () => {
    const { canAddStretchBlock } = await import('./stretch-routines.ts')
    const routines = [r('push'), r('hips', { stretch: true })]
    expect(canAddStretchBlock({ routines, active: { routineIds: ['push'] } })).toBe(true)
    expect(canAddStretchBlock({ routines, active: { routineIds: ['push', 'hips'] } })).toBe(false)
    expect(canAddStretchBlock({ routines, active: { routineIds: ['push'], editingWorkoutId: 'w1' } })).toBe(false)
    expect(canAddStretchBlock({ routines, active: null })).toBe(false)
  })
})

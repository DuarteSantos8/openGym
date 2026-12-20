// The plan generator (api/domain/plan-kit.js) tests equipment on the generated pool's fields,
// because the api cannot import this app. These tests hold it to eqAvailable, which it copies.
import { describe, it, expect } from 'vitest'
import { POOL } from '../../../api/domain/plan-pool-data.js'
import { kitFits, BUCKET_KIT } from '../../../api/domain/plan-kit.js'
import { STARTER_PLANS } from '../../../api/domain/starter-plans.js'
import { eqAvailable, ALL_EQUIPMENT } from './equipment.js'
import { EXIDX } from './exercises.js'
import { KIND_IDS } from './machine-kinds.js'

describe('kitFits', () => {
  const kits = [...Object.values(BUCKET_KIT).filter(Boolean), ALL_EQUIPMENT, ['body weight'], ['dumbbell', 'bench']]
  const machineSets = [null, [], ['leg-press'], KIND_IDS]

  it('agrees with eqAvailable on every pool exercise, kit and machine list', () => {
    expect(KIND_IDS).toContain('leg-press')
    const off = []
    for (const entry of POOL) for (const kit of kits) for (const machines of machineSets) {
      if (kitFits(entry, kit, machines) !== eqAvailable(kit, EXIDX[entry.id], machines)) off.push([entry.id, kit.join('+'), String(machines)])
    }
    expect(off).toEqual([])
  })

  it('each away bucket holds its starter plan', () => {
    const planOf = { dumbbells: 'dumbbells', bands: 'bands', none: 'home-bw', hotel: 'hotel' }
    for (const [bucket, planId] of Object.entries(planOf)) {
      for (const [, , , lines] of STARTER_PLANS[planId].routines) for (const [id] of lines) {
        expect(eqAvailable(BUCKET_KIT[bucket], EXIDX[id]), `${bucket} ${id}`).toBe(true)
      }
    }
    expect(BUCKET_KIT.gym).toBe(null)
  })
})

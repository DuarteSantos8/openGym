// @vitest-environment happy-dom

/* A copy kept aside while a sign-in's question was open (an adoption stash) comes back as "Add
   them" would have added it. The preferred merge takes the account's whole code list for an
   exercise, so a machine code only the device had linked was lost when the stash came back. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'

const clone = v => JSON.parse(JSON.stringify(v))
beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

const stash = (state, adopt) => localStorage.setItem('gym_stash', JSON.stringify({
  'held|u1': { server: null, uid: 'u1', name: 'x', at: 1, state, ...(adopt ? { adopt: true } : {}) },
}))

async function signIn(server) {
  useStore.setState({ S: clone(DEF), user: null, ready: true })
  api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
  useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
  await useStore.getState().adoptProfile(async () => true)
  return useStore.getState().S
}

const server = { ...clone(DEF), _ts: 500, machineCodes: { '0150': ['t:A'] }, edited: { 'machineCodes.0150': 400 }, _rev: 4 }

describe('an adoption stash and machine codes', () => {
  it('keeps a code only the kept copy had, on an exercise the account has codes for', async () => {
    stash({ ...clone(DEF), _ts: 300, machineCodes: { '0150': ['t:B'], '0151': ['t:C'] } }, true)
    const S = await signIn(server)
    expect(S.machineCodes).toEqual({ '0150': ['t:A', 't:B'], '0151': ['t:C'] })
    expect(S.edited['machineCodes.0150']).toBeGreaterThan(400)
    expect(Object.keys(JSON.parse(localStorage.getItem('gym_stash') || '{}'))).toEqual([])
  })
})

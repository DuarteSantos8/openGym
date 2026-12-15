// @vitest-environment happy-dom
// Train this rung: a routine already holding a rung of the ladder says "Moves up", found the way
// the tap finds the slot it replaces (lib/skill-ladder.js slotOfLadder), also once a branch's
// ladder moved on past the rung that routine holds (CodeRabbit, #1245).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TrainIt } from './Ladders.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { BRANCHES, SKILLS, skillId } from '../lib/skill-tree.js'
import { addBranchLadder } from '../lib/skill-ladder.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const bi = name => BRANCHES.findIndex(b => b.name === name)
const had = names => Object.fromEntries(names.map(n => [skillId(n), { at: 1 }]))

let root, container
afterEach(() => { act(() => root.unmount()); container.remove() })

describe('TrainIt', () => {
  it('says "Moves up" for a routine holding a rung the branch’s ladder has moved past', () => {
    const s = { ...JSON.parse(JSON.stringify(DEF)), skills: {}, customEx: [] }
    const first = addBranchLadder(s, bi('L-Sit')).ladder
    s.routines = [{ id: 'r1', name: 'Core', emoji: '', ex: [{ id: first.steps[0] }] }, { id: 'r2', name: 'Legs', emoji: '', ex: [{ id: '0652' }] }]
    const ids = BRANCHES[bi('L-Sit')].ids
    s.skills = had(ids.slice(0, 4).map(id => SKILLS[id].name))
    const later = addBranchLadder(s, bi('L-Sit')).ladder
    expect(later.steps).not.toContain(first.steps[0])
    useStore.setState({ S: s, user: null })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(<TrainIt ladder={later} rung={0} close={() => {}} />))
    const rows = [...container.querySelectorAll('button.item')]
    const row = name => rows.find(b => b.textContent.includes(name))
    expect(row('Core').querySelector('.tag')?.textContent).toBe('Moves up')
    expect(row('Legs').querySelector('.tag')).toBeNull()
  })
})

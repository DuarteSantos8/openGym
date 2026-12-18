import { expect, it } from 'vitest'
import { liveCounter, armFrame, appendLiveSet } from './rep-live.js'

it('measures a complete cycle and rejects partial or interrupted pulls', () => {
  const track = liveCounter('curl')
  const angles = [80,165,150,115,150,165,140,90,65,85,122,165]
  const hits = angles.map((a,i) => track(a,i*150)).filter(Boolean)
  expect(hits).toEqual([{ range:100, pull:450, lower:450 }])
  expect(track(65,1900)).toBeNull()
  expect(track(160,3200)).toBeNull()
})
it('corrects aspect ratio and ignores obscured arms', () => {
  const points = []
  points[11]={x:.25,y:0}
  points[13]={x:.5,y:.5}
  points[15]={x:.75,y:0}
  expect(armFrame(points,2,1,0).angle).toBeCloseTo(90)
  points[15].visibility=.2
  expect(armFrame(points,2,1,0)).toBeNull()
})
it('groups sets without modifying planned rows or an edited workout', () => {
  const planned = { id:'0861',sets:[{done:false}] }
  const state={active:{id:'a',entries:[planned]}}
  const save=()=>appendLiveSet(state,'0861',8,20,'group','a')
  save()
  save()
  expect(state.active.entries).toHaveLength(2)
  expect(state.active.entries[0].sets[0].done).toBe(false)
  expect(state.active.entries[1].sets).toEqual(Array(2).fill({r:8,w:20,done:true}))
  state.active.editingWorkoutId='history'
  expect(save()).toBe(false)
  expect(state.active.entries[1].sets).toHaveLength(2)
})

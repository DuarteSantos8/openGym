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
it('keeps planned rows and includes live rows across visits at their completion times', () => {
  const planned = { id:'0861', target:{ sets:1 }, sets:[{done:false}] }
  const state = { active:{ id:'a', entries:[planned] } }
  expect(appendLiveSet(state,'0861',8,20,'visit1','a',100)).toBe(true)
  expect(appendLiveSet(state,'0861',10,30,'visit2','a',200)).toBe(true)
  expect(state.active.entries).toHaveLength(1)
  expect(planned.sets).toEqual([{done:false},{r:8,w:20,at:100,liveSetId:'visit1',done:true},{r:10,w:30,at:200,liveSetId:'visit2',done:true}])
  expect(planned.target.sets).toBe(1)
  state.active.editingWorkoutId = 'history'
  expect(appendLiveSet(state,'0861',10,30,'visit2','a',300)).toBe(false)
})
it('counts a continuously observed slow rep', () => {
  const track = liveCounter('curl')
  track(165,0)
  for (let i=1; i<80; i++) track(i<40 ? 120 : 65, i*250)
  expect(track(165,20000)).toMatchObject({range:100})
})

it('starts a freestyle workout at the first tracked frame, including across midnight', () => {
  const state = {}
  const start = new Date(2026, 11, 18, 23, 59, 55).valueOf()
  const at = start + 10_000
  expect(appendLiveSet(state,'0861',8,20,'g',undefined,at,start)).toBe(true)
  expect(state.active).toMatchObject({start,d:'2026-12-18'})
  expect(state.active.entries[0].sets[0].at).toBe(at)
})
it('resumes a paused workout at the start of its live set and preserves later pauses', () => {
  const active = {id:'a',start:100,pausedAt:200,entries:[]}
  const state = {active}
  expect(appendLiveSet(state,'0861',8,20,'one','a',600,500)).toBe(true)
  expect(active.start).toBe(400)
  expect(active.pauses).toEqual([{from:200,to:500}])
  expect(active.pausedAt).toBeUndefined()
  active.pausedAt = 700
  expect(appendLiveSet(state,'0861',8,20,'two','a',800,650)).toBe(false)
  expect(active.pausedAt).toBe(700)
  expect(active.entries[0].sets).toHaveLength(1)
})

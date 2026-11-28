// Group / coached workout session state machine (pure helpers).
// One coach/host runs a shared routine with multiple app users, logging each person's
// weight and reps/duration and rotating turns automatically after each completed set.
import { modeOf, bestWeightFor, bestWeightForEntry, workoutVolume } from './history.js'
import { EXIDX, betterWeight, beatsWeight, isCustomEx } from './exercises.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { exerciseMuscleSnapshot } from './muscles.js'
import { todayISO } from './format.js'

const LB_TO_KG = 0.45359237

export function convertGroupWeight(w, fromUnit, toUnit) {
  const n = Number(w)
  if (!Number.isFinite(n) || n <= 0) return 0
  const from = fromUnit === 'lb' ? 'lb' : 'kg'
  const to = toUnit === 'lb' ? 'lb' : 'kg'
  if (from === to) return Math.round(n * 100) / 100
  const raw = from === 'lb' ? n * LB_TO_KG : n / LB_TO_KG
  return Math.round(raw * 10) / 10
}

function makeInitialSets(ex, participantDefault, hostUnit) {
  const count = Math.max(1, Math.min(20, Number(ex.targetSets) || 3))
  const defW = participantDefault?.w != null
    ? convertGroupWeight(participantDefault.w, participantDefault.unit || hostUnit, hostUnit)
    : (Number(ex.targetWeight) || 0)
  const sets = []
  for (let i = 0; i < count; i++) {
    if (ex.mode === 'cardio') {
      sets.push({ min: Math.max(1, Number(ex.targetMin) || 20), km: Math.max(0, Number(ex.targetKm) || 0), done: false })
    } else if (ex.mode === 'time') {
      const sec = participantDefault?.sec != null ? Number(participantDefault.sec) : (Number(ex.targetSec) || 30)
      sets.push({ w: defW, sec: Math.max(1, sec), done: false })
    } else {
      const r = participantDefault?.r != null ? Number(participantDefault.r) : (Number(ex.targetReps) || 10)
      sets.push({ w: defW, r: Math.max(1, r), done: false })
    }
  }
  return sets
}

export function extractRoutineExercises(routines = []) {
  const list = []
  for (const r of routines) {
    if (!r || !Array.isArray(r.ex)) continue
    for (const cfg of r.ex) {
      if (!cfg?.id) continue
      const m = modeOf(cfg)
      const mode = m === 'cardio' ? 'cardio' : m === 'time' ? 'time' : 'reps'
      list.push({
        id: cfg.id,
        mode,
        targetSets: Number(cfg.sets) || (mode === 'cardio' ? 1 : 3),
        targetReps: Number(cfg.reps) || 10,
        targetSec: Number(cfg.sec) || 30,
        targetMin: Number(cfg.min) || 20,
        targetKm: Number(cfg.km) || 0,
        targetWeight: Number(cfg.weight) || 0,
        restSec: cfg.restSec != null ? Number(cfg.restSec) : 90,
        inc: Number(cfg.inc) || 2.5,
      })
    }
  }
  return list
}

export function createGroupSession({
  id = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  ownerId = null,
  date = todayISO(),
  now = Date.now(),
  routines = [],
  routineName = '',
  unit = 'kg',
  participants = [],
}) {
  const hostUnit = unit === 'lb' ? 'lb' : 'kg'
  const exercises = extractRoutineExercises(routines)
  const name = (routineName || routines.map(r => r?.name).filter(Boolean).join(' + ') || 'Group session').trim()
  const routineIds = routines.map(r => r?.id).filter(Boolean)

  const builtParticipants = participants.map(p => ({
    userId: p.id || p.userId,
    name: p.name || '',
    isSelf: !!p.isSelf,
    unit: p.unit === 'lb' ? 'lb' : 'kg',
    workoutId: `${id}_${p.id || p.userId}`,
    note: '',
    entries: exercises.map(ex => ({
      id: ex.id,
      sets: makeInitialSets(ex, p.defaults?.[ex.id], hostUnit),
      note: '',
    })),
  }))

  return {
    id,
    ownerId,
    date,
    start: now,
    routineIds,
    routineName: name,
    unit: hostUnit,
    exIdx: 0,
    turnIdx: 0,
    autoAdvance: true,
    exercises,
    participants: builtParticipants,
  }
}

export function hasUnfinishedSet(participant, exIdx) {
  const entry = participant?.entries?.[exIdx]
  if (!entry || !Array.isArray(entry.sets)) return false
  return entry.sets.some(s => !s.done)
}

/**
 * After participant `currentTurnIdx` completes a set on exercise `exIdx`,
 * find whose turn is next:
 * 1. Next participant (round-robin) who still has an unchecked set on `exIdx`.
 * 2. Otherwise, next exercise that has any participant with an unchecked set.
 * 3. Otherwise, everyone is done (`allDone: true`).
 */
export function nextTurnAfterSet(session, exIdx, currentTurnIdx) {
  const parts = session?.participants || []
  const exCount = session?.exercises?.length || 0
  if (!parts.length || !exCount) return { exIdx, turnIdx: currentTurnIdx, exChanged: false, allDone: true }

  // 1. Round-robin on the same exercise (starting with the next person)
  for (let step = 1; step <= parts.length; step++) {
    const idx = (currentTurnIdx + step) % parts.length
    if (hasUnfinishedSet(parts[idx], exIdx)) {
      return { exIdx, turnIdx: idx, exChanged: false, allDone: false }
    }
  }

  // 2. Move to the next exercise with remaining work
  for (let step = 1; step < exCount; step++) {
    const nextEx = (exIdx + step) % exCount
    for (let p = 0; p < parts.length; p++) {
      if (hasUnfinishedSet(parts[p], nextEx)) {
        return { exIdx: nextEx, turnIdx: p, exChanged: true, allDone: false }
      }
    }
  }

  return { exIdx, turnIdx: currentTurnIdx, exChanged: false, allDone: true }
}

export function toggleGroupSet(session, participantIdx, exIdx, setIdx, now = Date.now()) {
  if (!session?.participants?.[participantIdx]?.entries?.[exIdx]?.sets?.[setIdx]) {
    return { session, advancedTo: null }
  }
  const curSet = session.participants[participantIdx].entries[exIdx].sets[setIdx]
  const nextDone = !curSet.done

  const participants = session.participants.map((p, pi) => {
    if (pi !== participantIdx) return p
    return {
      ...p,
      entries: p.entries.map((e, ei) => {
        if (ei !== exIdx) return e
        return {
          ...e,
          sets: e.sets.map((s, si) => {
            if (si !== setIdx) return s
            return nextDone ? { ...s, done: true, at: now } : { ...s, done: false }
          }),
        }
      }),
    }
  })

  let next = { ...session, participants }
  let advancedTo = null

  if (nextDone && session.autoAdvance) {
    const nxt = nextTurnAfterSet(next, exIdx, participantIdx)
    next = { ...next, exIdx: nxt.exIdx, turnIdx: nxt.turnIdx }
    advancedTo = {
      turnIdx: nxt.turnIdx,
      exIdx: nxt.exIdx,
      participantName: next.participants[nxt.turnIdx]?.name || '',
      exChanged: nxt.exChanged,
      allDone: nxt.allDone,
    }
  }

  return { session: next, advancedTo }
}

export function updateGroupSetField(session, participantIdx, exIdx, setIdx, field, value) {
  if (!session?.participants?.[participantIdx]?.entries?.[exIdx]?.sets?.[setIdx]) return session
  const num = value === '' ? 0 : Number(value)
  const clean = Number.isFinite(num) && num >= 0 ? num : 0

  const participants = session.participants.map((p, pi) => {
    if (pi !== participantIdx) return p
    return {
      ...p,
      entries: p.entries.map((e, ei) => {
        if (ei !== exIdx) return e
        const prevW = e.sets[setIdx]?.w
        return {
          ...e,
          sets: e.sets.map((s, si) => {
            if (si === setIdx) return { ...s, [field]: clean }
            // Cascade weight edit to later unchecked sets that still had the same weight
            if (field === 'w' && si > setIdx && !s.done && s.w === prevW) {
              return { ...s, w: clean }
            }
            return s
          }),
        }
      }),
    }
  })

  return { ...session, participants }
}

export function addGroupSet(session, participantIdx, exIdx) {
  if (!session?.participants?.[participantIdx]?.entries?.[exIdx]) return session
  const ex = session.exercises[exIdx]
  const participants = session.participants.map((p, pi) => {
    if (pi !== participantIdx) return p
    return {
      ...p,
      entries: p.entries.map((e, ei) => {
        if (ei !== exIdx) return e
        const last = e.sets[e.sets.length - 1]
        const fresh = ex?.mode === 'cardio'
          ? { min: last?.min ?? ex.targetMin ?? 20, km: last?.km ?? ex.targetKm ?? 0, done: false }
          : ex?.mode === 'time'
            ? { w: last?.w ?? 0, sec: last?.sec ?? ex.targetSec ?? 30, done: false }
            : { w: last?.w ?? 0, r: last?.r ?? ex?.targetReps ?? 10, done: false }
        return { ...e, sets: [...e.sets, fresh] }
      }),
    }
  })
  return { ...session, participants }
}

export function removeGroupSet(session, participantIdx, exIdx, setIdx) {
  if (!session?.participants?.[participantIdx]?.entries?.[exIdx]) return session
  const participants = session.participants.map((p, pi) => {
    if (pi !== participantIdx) return p
    return {
      ...p,
      entries: p.entries.map((e, ei) => {
        if (ei !== exIdx || e.sets.length <= 1) return e
        return { ...e, sets: e.sets.filter((_, si) => si !== setIdx) }
      }),
    }
  })
  return { ...session, participants }
}

export function addGroupExercise(session, exCfg) {
  if (!session || !exCfg?.id) return session
  const m = modeOf(exCfg)
  const mode = m === 'cardio' ? 'cardio' : m === 'time' ? 'time' : 'reps'
  const ex = {
    id: exCfg.id,
    mode,
    targetSets: Number(exCfg.sets) || (mode === 'cardio' ? 1 : 3),
    targetReps: Number(exCfg.reps) || 10,
    targetSec: Number(exCfg.sec) || 30,
    targetMin: Number(exCfg.min) || 20,
    targetKm: Number(exCfg.km) || 0,
    targetWeight: Number(exCfg.weight) || 0,
    restSec: exCfg.restSec != null ? Number(exCfg.restSec) : 90,
    inc: Number(exCfg.inc) || 2.5,
  }
  const exercises = [...session.exercises, ex]
  const participants = session.participants.map(p => ({
    ...p,
    entries: [...p.entries, { id: ex.id, sets: makeInitialSets(ex, null, session.unit), note: '' }],
  }))
  return { ...session, exercises, participants, exIdx: exercises.length - 1 }
}

export function participantProgress(participant) {
  let done = 0
  let total = 0
  let vol = 0
  for (const e of participant?.entries || []) {
    for (const s of e.sets || []) {
      total++
      if (s.done) {
        done++
        const w = Number(s.w) || 0
        const r = Number(s.r) || 0
        if (w > 0 && r > 0) vol += w * r
      }
    }
  }
  return { done, total, vol: Math.round(vol * 10) / 10 }
}

export function sessionProgress(session) {
  let done = 0
  let total = 0
  for (const p of session?.participants || []) {
    const pp = participantProgress(p)
    done += pp.done
    total += pp.total
  }
  return { done, total }
}

export function buildGroupLogPayload(session, { includeSelf = false, now = Date.now() } = {}) {
  const participants = (session?.participants || [])
    .filter(p => includeSelf || !p.isSelf)
    .map(p => ({
      userId: p.userId,
      workoutId: p.workoutId,
      note: p.note || '',
      entries: (p.entries || [])
        .map(e => ({
          id: e.id,
          sets: (e.sets || []).filter(s => s.done),
          ...(e.note ? { note: e.note } : {}),
        }))
        .filter(e => e.sets.length > 0),
    }))
    .filter(p => p.entries.length > 0)

  return {
    date: session.date,
    start: session.start,
    end: now,
    routineName: session.routineName,
    unit: session.unit,
    participants,
  }
}

export function buildSelfCompletedWorkout(session, hostState, now = Date.now()) {
  const self = (session?.participants || []).find(p => p.isSelf)
  if (!self) return null
  const sessionUnit = session.unit === 'lb' ? 'lb' : 'kg'
  const hostUnit = hostState?.unit === 'lb' ? 'lb' : 'kg'
  const convertSets = sets => (sessionUnit === hostUnit
    ? sets
    : sets.map(s => (s && s.w != null ? { ...s, w: convertGroupWeight(s.w, sessionUnit, hostUnit) } : s)))

  const activeShape = {
    id: self.workoutId,
    d: session.date,
    start: session.start,
    routineIds: session.routineIds || [],
    name: session.routineName,
    bw: null,
    note: self.note || '',
    entries: self.entries.map(e => ({
      id: e.id,
      sets: convertSets(e.sets || []),
      target: null,
      note: e.note || '',
    })),
  }
  const hasAny = activeShape.entries.some(e => e.sets.some(s => s.done))
  if (!hasAny) return null

  const prs = []
  for (const e of activeShape.entries) {
    const loads = e.sets.filter(s => s.done).map(s => Number(s.w) || 0).filter(w => w > 0)
    const mx = loads.length ? loads.reduce((a, b) => betterWeight(e.id, a, b)) : 0
    if (mx > 0 && beatsWeight(e.id, mx, bestWeightFor(hostState, e.id))) prs.push(e.id)
  }

  const w = buildCompletedWorkout(activeShape, {
    end: now,
    prs,
    snapshotFor: e => (isCustomEx(EXIDX[e.id]) ? exerciseMuscleSnapshot(EXIDX[e.id]) : null),
  })
  w.vol = workoutVolume(w)
  return { workout: w, prs, unit: hostUnit, bestWeightForEntry }
}

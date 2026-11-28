// Device-local store for an in-progress group / coached workout session.
// Kept separate from useStore's S.active so single-user sync, watch relay and backups stay untouched.
import { create } from 'zustand'
import {
  toggleGroupSet,
  updateGroupSetField,
  addGroupSet,
  removeGroupSet,
  addGroupExercise,
} from '../lib/group-session.js'

const STORAGE_KEY = 'gym_group_session_v1'

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.participants) ? parsed : null
  } catch {
    return null
  }
}

function persist(session) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    else localStorage.removeItem(STORAGE_KEY)
  } catch { /* private mode or quota */ }
}

export const useGroupSession = create((set, get) => ({
  session: loadSaved(),

  startSession(session) {
    persist(session)
    set({ session })
  },

  clearSession() {
    persist(null)
    set({ session: null })
  },

  selectExercise(exIdx) {
    const cur = get().session
    if (!cur || exIdx < 0 || exIdx >= cur.exercises.length) return
    const next = { ...cur, exIdx }
    persist(next)
    set({ session: next })
  },

  selectTurn(turnIdx) {
    const cur = get().session
    if (!cur || turnIdx < 0 || turnIdx >= cur.participants.length) return
    const next = { ...cur, turnIdx }
    persist(next)
    set({ session: next })
  },

  setAutoAdvance(autoAdvance) {
    const cur = get().session
    if (!cur) return
    const next = { ...cur, autoAdvance: !!autoAdvance }
    persist(next)
    set({ session: next })
  },

  toggleSet(participantIdx, exIdx, setIdx) {
    const cur = get().session
    if (!cur) return null
    const { session: next, advancedTo } = toggleGroupSet(cur, participantIdx, exIdx, setIdx)
    persist(next)
    set({ session: next })
    return advancedTo
  },

  setField(participantIdx, exIdx, setIdx, field, value) {
    const cur = get().session
    if (!cur) return
    const next = updateGroupSetField(cur, participantIdx, exIdx, setIdx, field, value)
    persist(next)
    set({ session: next })
  },

  addSet(participantIdx, exIdx) {
    const cur = get().session
    if (!cur) return
    const next = addGroupSet(cur, participantIdx, exIdx)
    persist(next)
    set({ session: next })
  },

  removeSet(participantIdx, exIdx, setIdx) {
    const cur = get().session
    if (!cur) return
    const next = removeGroupSet(cur, participantIdx, exIdx, setIdx)
    persist(next)
    set({ session: next })
  },

  addExercise(exCfg) {
    const cur = get().session
    if (!cur) return
    const next = addGroupExercise(cur, exCfg)
    persist(next)
    set({ session: next })
  },
}))

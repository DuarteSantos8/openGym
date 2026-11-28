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
    return true
  } catch {
    return false
  }
}

export const useGroupSession = create((set, get) => ({
  session: loadSaved(),
  saving: false,
  persistError: false,

  setSaving(saving) {
    set({ saving: !!saving })
  },

  startSession(session) {
    const ok = persist(session)
    set({ session, saving: false, persistError: !ok })
  },

  clearSession() {
    const ok = persist(null)
    set({ session: null, saving: false, persistError: !ok })
  },

  clearSessionIf(id) {
    const cur = get().session
    if (!cur || cur.id !== id) return
    const ok = persist(null)
    set({ session: null, saving: false, persistError: !ok })
  },

  syncOwner(userId) {
    const cur = get().session
    if (!cur) return
    if (!userId || (cur.ownerId && cur.ownerId !== userId)) {
      persist(null)
      set({ session: null, saving: false })
    }
  },

  selectExercise(exIdx) {
    const { session: cur, saving } = get()
    if (!cur || saving || exIdx < 0 || exIdx >= cur.exercises.length) return
    const next = { ...cur, exIdx }
    set({ session: next, persistError: !persist(next) })
  },

  selectTurn(turnIdx) {
    const { session: cur, saving } = get()
    if (!cur || saving || turnIdx < 0 || turnIdx >= cur.participants.length) return
    const next = { ...cur, turnIdx }
    set({ session: next, persistError: !persist(next) })
  },

  setAutoAdvance(autoAdvance) {
    const { session: cur, saving } = get()
    if (!cur || saving) return
    const next = { ...cur, autoAdvance: !!autoAdvance }
    set({ session: next, persistError: !persist(next) })
  },

  toggleSet(participantIdx, exIdx, setIdx) {
    const { session: cur, saving } = get()
    if (!cur || saving) return null
    const { session: next, advancedTo } = toggleGroupSet(cur, participantIdx, exIdx, setIdx)
    set({ session: next, persistError: !persist(next) })
    return advancedTo
  },

  setField(participantIdx, exIdx, setIdx, field, value) {
    const { session: cur, saving } = get()
    if (!cur || saving) return
    const next = updateGroupSetField(cur, participantIdx, exIdx, setIdx, field, value)
    set({ session: next, persistError: !persist(next) })
  },

  addSet(participantIdx, exIdx) {
    const { session: cur, saving } = get()
    if (!cur || saving) return
    const next = addGroupSet(cur, participantIdx, exIdx)
    set({ session: next, persistError: !persist(next) })
  },

  removeSet(participantIdx, exIdx, setIdx) {
    const { session: cur, saving } = get()
    if (!cur || saving) return
    const next = removeGroupSet(cur, participantIdx, exIdx, setIdx)
    set({ session: next, persistError: !persist(next) })
  },

  addExercise(exCfg) {
    const { session: cur, saving } = get()
    if (!cur || saving) return
    const next = addGroupExercise(cur, exCfg)
    set({ session: next, persistError: !persist(next) })
  },
}))

import { describe, it, expect } from 'vitest'
import {
  VOICE_COMMANDS, DUPLICATE_WINDOW_MS, normalizeTranscript, parseVoiceCommand,
  parseVoiceAlternatives, resolveVoiceAction, voiceCommandStep,
} from './voice-commands.js'
import { makeSideSet } from './workout-model.ts'
import { PACKS } from './voice-styles.js'

describe('normalizeTranscript', () => {
  it('trims, lower-cases and strips trailing punctuation repeatedly', () => {
    expect(normalizeTranscript('  START!  ')).toBe('start')
    expect(normalizeTranscript('Done.')).toBe('done')
    expect(normalizeTranscript('cancel!!')).toBe('cancel')
    expect(normalizeTranscript(' done?!, ')).toBe('done')
    expect(normalizeTranscript('SKIP... ')).toBe('skip')
  })

  it('preserves internal spaces and words', () => {
    expect(normalizeTranscript('skip, please')).toBe('skip, please')
    expect(normalizeTranscript('12 reps')).toBe('12 reps')
    expect(normalizeTranscript('Stop now.')).toBe('stop now')
  })

  it('returns empty for empty and non-string input', () => {
    expect(normalizeTranscript('')).toBe('')
    expect(normalizeTranscript('   ')).toBe('')
    expect(normalizeTranscript(null)).toBe('')
    expect(normalizeTranscript(undefined)).toBe('')
    expect(normalizeTranscript(12)).toBe('')
    expect(normalizeTranscript({})).toBe('')
  })
})

describe('parseVoiceCommand', () => {
  it('matches all four command words exactly', () => {
    expect(VOICE_COMMANDS).toEqual(['start', 'done', 'cancel', 'skip'])
    expect(parseVoiceCommand('start')).toBe('start')
    expect(parseVoiceCommand(' START! ')).toBe('start')
    expect(parseVoiceCommand('Done.')).toBe('done')
    expect(parseVoiceCommand('cancel!!')).toBe('cancel')
    expect(parseVoiceCommand('skip')).toBe('skip')
  })

  it('ignores extra words, spoken numbers, non-English words and partial-like text', () => {
    for (const text of ['start now', 'please done', 'start 12', '12 reps', 'starten', 'comenzar', 'stop', 'star', 'starting', 'done set', '', '   ', null, undefined, 4, []]) {
      expect(parseVoiceCommand(text), String(text)).toBeNull()
    }
  })
})

describe('parseVoiceAlternatives', () => {
  it('accepts 1 to 5 finalized alternatives when any single one is exactly a command', () => {
    expect(parseVoiceAlternatives(['start'])).toBe('start')
    expect(parseVoiceAlternatives(['start now', 'done', 'stop', 'skip it', 'next'])).toBe('done')
    expect(parseVoiceAlternatives(['one', 'two', 'three', 'four', 'SKIP!'])).toBe('skip')
    expect(parseVoiceAlternatives(['start', 'START', 'Start!'])).toBe('start')
  })

  it('ignores zero matches and non-array or empty input', () => {
    expect(parseVoiceAlternatives(['hello', 'start now', '12'])).toBeNull()
    expect(parseVoiceAlternatives([])).toBeNull()
    expect(parseVoiceAlternatives(null)).toBeNull()
    expect(parseVoiceAlternatives('start')).toBeNull()
  })

  it('does nothing when alternatives contain two different command words', () => {
    expect(parseVoiceAlternatives(['start', 'done'])).toBeNull()
    expect(parseVoiceAlternatives(['cancel', 'skip'])).toBeNull()
    expect(parseVoiceAlternatives(['start now', 'done!', 'skip'])).toBeNull()
  })
})

const timedEntry = (id = 'plank', extra = {}) => ({
  id, target: { mode: 'time', sets: 2, sec: 45 },
  sets: [{ sec: 45, w: 0, done: false }, { sec: 45, w: 0, done: false }], ...extra,
})
const repsEntry = (id = 'press') => ({
  id, target: { mode: 'reps', sets: 2, r: 8 },
  sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }],
})
const cardioEntry = () => ({
  id: '1002', target: { mode: 'cardio', sets: 1, sec: 600 },
  sets: [{ sec: 600, speed: 8, done: false }],
})
const sideTimeEntry = () => ({
  id: 'plank', target: { mode: 'time', sets: 2, sec: 30, side: true },
  sets: [
    { sec: 30, w: 0, done: false, side: 'L' }, { sec: 30, w: 0, done: false, side: 'R' },
    { sec: 30, w: 0, done: false, side: 'L' }, { sec: 30, w: 0, done: false, side: 'R' },
  ],
})
const sideRepsEntry = () => ({
  id: 'press', target: { mode: 'reps', sets: 1, r: 10, side: true },
  sets: [makeSideSet({ w: 20, r: 10 })],
})
const baseState = over => ({
  editing: false, sheetsOpen: false, entries: [timedEntry()], cur: 0, work: null, timer: null, ...over,
})

describe('resolveVoiceAction', () => {
  it('start returns the next open timed set', () => {
    expect(resolveVoiceAction('start', baseState())).toEqual({ type: 'start', idx: 0, i: 0 })
    const entries = [timedEntry()]
    entries[0].sets[0].done = true
    expect(resolveVoiceAction('start', baseState({ entries }))).toEqual({ type: 'start', idx: 0, i: 1 })
  })

  it('start ignores reps, per-side reps, cardio, no open set and a running hold', () => {
    expect(resolveVoiceAction('start', baseState({ entries: [repsEntry()] }))).toBeNull()
    expect(resolveVoiceAction('start', baseState({ entries: [sideRepsEntry()] }))).toBeNull()
    expect(resolveVoiceAction('start', baseState({ entries: [cardioEntry()] }))).toBeNull()
    expect(resolveVoiceAction('start', baseState({ entries: [] }))).toBeNull()
    expect(resolveVoiceAction('start', baseState({ entries: undefined }))).toBeNull()
    const done = [timedEntry()]
    done[0].sets.forEach(s => { s.done = true })
    expect(resolveVoiceAction('start', baseState({ entries: done }))).toBeNull()
    expect(resolveVoiceAction('start', baseState({ work: { left: 5, total: 45 } }))).toBeNull()
  })

  it('start moves to the next unfinished exercise timed set', () => {
    const done = [timedEntry()]
    done[0].sets.forEach(s => { s.done = true })
    const entries = [...done, timedEntry('plank2')]
    expect(resolveVoiceAction('start', baseState({ entries, cur: 0 }))).toEqual({ type: 'start', idx: 1, i: 0 })
  })

  it('start is allowed while a rest is active (handler ends the rest)', () => {
    expect(resolveVoiceAction('start', baseState({ timer: { left: 30, total: 90 } }))).toEqual({ type: 'start', idx: 0, i: 0 })
  })

  it('per-side timed rows start only Left then Right, never both', () => {
    const entries = [sideTimeEntry()]
    expect(resolveVoiceAction('start', baseState({ entries }))).toEqual({ type: 'start', idx: 0, i: 0 })
    entries[0].sets[0].done = true
    expect(resolveVoiceAction('start', baseState({ entries }))).toEqual({ type: 'start', idx: 0, i: 1 })
    entries[0].sets[1].done = true
    expect(resolveVoiceAction('start', baseState({ entries }))).toEqual({ type: 'start', idx: 0, i: 2 })
  })

  it('done and cancel only with a running hold', () => {
    expect(resolveVoiceAction('done', baseState({ work: { left: 3 } }))).toEqual({ type: 'done' })
    expect(resolveVoiceAction('cancel', baseState({ work: { left: 3 } }))).toEqual({ type: 'cancel' })
    expect(resolveVoiceAction('done', baseState())).toBeNull()
    expect(resolveVoiceAction('cancel', baseState())).toBeNull()
    expect(resolveVoiceAction('done', baseState({ timer: { left: 10 } }))).toBeNull()
    expect(resolveVoiceAction('cancel', baseState({ timer: { left: 10 } }))).toBeNull()
  })

  it('skip only for running, paused or switch rest, never Ready/no timer/hold', () => {
    expect(resolveVoiceAction('skip', baseState({ timer: { left: 30, total: 90 } }))).toEqual({ type: 'skip' })
    expect(resolveVoiceAction('skip', baseState({ timer: { left: 30, total: 90, paused: true } }))).toEqual({ type: 'skip' })
    expect(resolveVoiceAction('skip', baseState({ timer: { left: 10, total: 10, kind: 'switch' } }))).toEqual({ type: 'skip' })
    expect(resolveVoiceAction('skip', baseState({ timer: { left: 0, total: 90, ready: true } }))).toBeNull()
    expect(resolveVoiceAction('skip', baseState())).toBeNull()
    expect(resolveVoiceAction('skip', baseState({ timer: { left: 30 }, work: { left: 5 } }))).toBeNull()
  })

  it('editing or an open sheet ignores every command without mutating state', () => {
    const state = baseState({ work: { left: 3 }, timer: { left: 10 } })
    const snapshot = structuredClone(state)
    for (const command of VOICE_COMMANDS) {
      expect(resolveVoiceAction(command, { ...state, editing: true })).toBeNull()
      expect(resolveVoiceAction(command, { ...state, sheetsOpen: true })).toBeNull()
    }
    expect(state).toEqual(snapshot)
  })
})

describe('voiceCommandStep', () => {
  const state = baseState()
  it('updates lastActed only when an action results and suppresses repeats within 2 s', () => {
    const first = voiceCommandStep({ alternatives: ['start'], now: 1000, state, lastActed: null })
    expect(first).toEqual({ action: { type: 'start', idx: 0, i: 0 }, lastActed: { transcript: 'start', at: 1000 } })
    const same = voiceCommandStep({ alternatives: ['START!'], now: 1000 + DUPLICATE_WINDOW_MS - 1, state, lastActed: first.lastActed })
    expect(same).toEqual({ action: null, lastActed: first.lastActed })
    const boundary = voiceCommandStep({ alternatives: ['start'], now: 1000 + DUPLICATE_WINDOW_MS, state, lastActed: first.lastActed })
    expect(boundary.action).toEqual({ type: 'start', idx: 0, i: 0 })
    expect(boundary.lastActed).toEqual({ transcript: 'start', at: 3000 })
  })

  it('does not suppress negative clock skew or a different command', () => {
    const last = { transcript: 'start', at: 5000 }
    expect(voiceCommandStep({ alternatives: ['start'], now: 4000, state, lastActed: last }).action).toEqual({ type: 'start', idx: 0, i: 0 })
    expect(voiceCommandStep({ alternatives: ['done'], now: 5500, state: { ...state, work: { left: 2 } }, lastActed: last }).action).toEqual({ type: 'done' })
  })

  it('a no-op or ignored speech does not update lastActed', () => {
    const last = { transcript: 'start', at: 1000 }
    expect(voiceCommandStep({ alternatives: ['start'], now: 5000, state: baseState({ work: { left: 1 } }), lastActed: last })).toEqual({ action: null, lastActed: last })
    expect(voiceCommandStep({ alternatives: ['hello'], now: 5000, state, lastActed: last })).toEqual({ action: null, lastActed: last })
  })
})

describe('workout pause and holds that start by themselves', () => {
  it('a paused workout hears nothing', () => {
    const work = { left: 5 }, timer = { left: 30 }
    for (const [cmd, over] of [['start', {}], ['start', { countIn: { left: 2 } }], ['done', { work }], ['cancel', { work }], ['skip', { timer }]]) {
      expect(resolveVoiceAction(cmd, baseState(over)), cmd).not.toBe(null)
      expect(resolveVoiceAction(cmd, baseState({ ...over, paused: true })), cmd).toBe(null)
    }
  })

  it('during the count-in "start" is its Go now, and the other words do nothing', () => {
    const s = baseState({ countIn: { left: 2 } })
    expect(resolveVoiceAction('start', s)).toEqual({ type: 'go' })
    for (const cmd of ['done', 'cancel', 'skip']) expect(resolveVoiceAction(cmd, s), cmd).toBe(null)
  })
})

// The microphone hears the phone's own spoken cues too (lib/spoken-cues.js).
describe('the app does not command itself', () => {
  const packs = import.meta.glob('../locales/*.js', { eager: true, import: 'default' })
  const lines = [...Object.values(PACKS).flatMap(p => Object.values(p).flat()), 'Go!']

  it('no built-in spoken line is a command, in any language, but a "Go!" that starts nothing', () => {
    expect(Object.keys(packs).length).toBeGreaterThan(20)
    const heard = []
    for (const line of lines) {
      if (parseVoiceCommand(line)) heard.push(['en', line])
      for (const [file, pack] of Object.entries(packs)) if (pack[line] && parseVoiceCommand(pack[line])) heard.push([file, line, pack[line]])
    }
    // Czech and Polish say "Start!" for Go!: spoken as the hold begins, when "start" does nothing.
    expect(heard.filter(([, line, said]) => !(line === 'Go!' && parseVoiceCommand(said) === 'start'))).toEqual([])
    expect(resolveVoiceAction('start', baseState({ work: { left: 30 } }))).toBe(null)
  })
})

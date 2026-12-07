import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _setScriptStore, coachVoiceOn, routineVoiceHash, getCachedVoiceScript, putCachedVoiceScript,
  fillVoiceLine, pickCoachLine, refreshVoiceScripts, STALE_MS
} from './voice-coach-script.js'

const coachApiMock = vi.hoisted(() => ({
  coachStatus: vi.fn(),
  requestVoiceCoach: vi.fn(),
  resolvePending: vi.fn(() => Promise.resolve({ ok: true }))
}))
vi.mock('./coach-api.js', () => coachApiMock)

const routine = { id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8, prog: 'linear' }] }
const script = {
  opener: ['{routine}. Focus on heavy presses today.'],
  exercises: { '0025': { cue: 'Drive the floor away.', hit: ['{reps}. Smooth rhythm. {left}', '{reps}. Stay tight. {left}'] } },
  record: ['New best on {exercise}.'],
  closer: ['Solid session today.']
}

let raw = null
beforeEach(() => {
  raw = null
  _setScriptStore(() => raw, v => { raw = v })
  coachApiMock.coachStatus.mockReset()
  coachApiMock.requestVoiceCoach.mockReset()
  coachApiMock.resolvePending.mockClear()
})
afterEach(() => { _setScriptStore() })

describe('voice-coach-script', () => {
  it('coachVoiceOn defaults true unless set to false', () => {
    expect(coachVoiceOn({})).toBe(true)
    expect(coachVoiceOn({ cueCoach: false })).toBe(false)
  })

  it('caches by routine hash/style/lang and marks entries stale after STALE_MS', () => {
    const t0 = Date.parse('2026-12-01T10:00:00Z')
    putCachedVoiceScript({ routine, voiceStyle: 'calm', lang: 'en', script, now: t0 })
    expect(getCachedVoiceScript(routine, 'calm', 'en', t0 + 1000)).toMatchObject({ stale: false, script })
    expect(getCachedVoiceScript(routine, 'calm', 'en', t0 + STALE_MS + 1000)?.stale).toBe(true)
    expect(getCachedVoiceScript(routine, 'drill', 'en', t0)).toBe(null)
    const edited = { ...routine, ex: [{ id: '0025', sets: 4, reps: 8, prog: 'linear' }] }
    expect(routineVoiceHash(edited, 'calm', 'en')).not.toBe(routineVoiceHash(routine, 'calm', 'en'))
    expect(getCachedVoiceScript(edited, 'calm', 'en', t0)).toBe(null)
  })

  it('fills slots and refuses lines with missing slot values', () => {
    expect(fillVoiceLine('{reps}. Stay tight. {left}', { reps: '8', left: '2 sets left.' })).toBe('8. Stay tight. 2 sets left.')
    expect(fillVoiceLine('{reps}. Stay tight. {left}', { reps: '8' })).toBe('')
  })

  it('rotates unused variants before reusing', () => {
    const used = new Set()
    const bucket = script.exercises['0025'].hit
    expect(pickCoachLine(bucket, { reps: '8', left: '2 sets left.' }, used)).toBe('8. Smooth rhythm. 2 sets left.')
    expect(pickCoachLine(bucket, { reps: '8', left: '1 set left.' }, used)).toBe('8. Stay tight. 1 set left.')
    expect(pickCoachLine(bucket, { reps: '8', left: '1 set left.' }, used)).toBe('8. Smooth rhythm. 1 set left.')
  })

  it('refreshVoiceScripts requests, polls, caches and settles pending without clobbering', async () => {
    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: null })
      .mockResolvedValueOnce({ job: { id: 'j1', kind: 'voice' }, pending: null })
      .mockResolvedValueOnce({ job: null, pending: { id: 'j1', kind: 'voice', script } })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j1', kind: 'voice' } })

    const S = { cueLevel: 'every', cueStyle: 'calm', routines: [routine] }
    const res = await refreshVoiceScripts(S, { routineId: 'push', pollMs: 1, maxPolls: 5 })
    expect(res).toMatchObject({ ok: true, routineId: 'push' })
    expect(coachApiMock.resolvePending).toHaveBeenCalledWith({ id: 'j1', dismissed: false })
    expect(getCachedVoiceScript(routine, 'calm', 'en')?.script).toEqual(script)
  })

  it('skips silent refresh when a pending proposal already exists or request returns null', async () => {
    coachApiMock.coachStatus.mockResolvedValueOnce({ job: null, pending: { id: 'rev1', kind: 'review' } })
    expect(await refreshVoiceScripts({ routines: [routine] }, { silent: true })).toEqual({ ok: false, skipped: true })
    expect(coachApiMock.requestVoiceCoach).not.toHaveBeenCalled()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _setScriptStore, coachVoiceOn, routineVoiceHash, getCachedVoiceScript, putCachedVoiceScript,
  fillVoiceLine, pickCoachLine, refreshVoiceScripts, STALE_MS
} from './voice-coach-script.js'

const coachApiMock = vi.hoisted(() => ({
  coachStatus: vi.fn(),
  requestVoiceCoach: vi.fn(),
  cancelCoachJob: vi.fn(() => Promise.resolve({ ok: true }))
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
  coachApiMock.cancelCoachJob.mockReset()
  coachApiMock.cancelCoachJob.mockResolvedValue({ ok: true })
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

  it('fills slots, preserves braces in slot values, collapses duplicate stops, and refuses missing values', () => {
    expect(fillVoiceLine('{reps}. Stay tight. {left}', { reps: '8', left: '2 sets left.' })).toBe('8. Stay tight. 2 sets left.')
    expect(fillVoiceLine('{reps}. Stay tight. {left}', { reps: '8' })).toBe('')
    expect(fillVoiceLine('New best on {exercise}.', { exercise: 'Bench {Paused}' })).toBe('New best on Bench {Paused}.')
    expect(fillVoiceLine('{reps}. {delta}.', { reps: '8', delta: '1 rep more than last time.' })).toBe('8. 1 rep more than last time.')
  })

  it('rotates unused variants before reusing', () => {
    const used = new Set()
    const bucket = script.exercises['0025'].hit
    expect(pickCoachLine(bucket, { reps: '8', left: '2 sets left.' }, used)).toBe('8. Smooth rhythm. 2 sets left.')
    expect(pickCoachLine(bucket, { reps: '8', left: '1 set left.' }, used)).toBe('8. Stay tight. 1 set left.')
    expect(pickCoachLine(bucket, { reps: '8', left: '1 set left.' }, used)).toBe('8. Smooth rhythm. 1 set left.')
  })

  it('refreshVoiceScripts requests, tolerates transient poll failures, and caches matching isolated voice results', async () => {
    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: { id: 'rev1', kind: 'review' }, voice: null, cap: { used: 0, limit: 10 } })
      .mockResolvedValueOnce({ job: { id: 'j1', kind: 'voice' }, voice: null })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ job: null, voice: { id: 'j1', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', script } })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j1', kind: 'voice' } })

    const S = { cueLevel: 'every', cueStyle: 'calm', routines: [routine] }
    const res = await refreshVoiceScripts(S, { routineId: 'push', pollMs: 1, maxPolls: 8 })
    expect(res).toMatchObject({ ok: true, routineId: 'push' })
    expect(getCachedVoiceScript(routine, 'calm', 'en')?.script).toEqual(script)
  })

  it('refuses mismatched routine/style/job voice results and invalid targets', async () => {
    const emptyRoutine = { id: 'empty', name: 'Empty', ex: [] }
    expect(await refreshVoiceScripts({ routines: [routine] }, { routineId: 'missing' })).toEqual({ ok: false, error: 'noroutine' })
    expect(await refreshVoiceScripts({ routines: [emptyRoutine] }, { routineId: 'empty' })).toEqual({ ok: false, error: 'noroutine' })
    expect(coachApiMock.requestVoiceCoach).not.toHaveBeenCalled()

    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 0, limit: 10 } })
      .mockResolvedValueOnce({ job: null, voice: { id: 'other-job', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', script } })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j2', kind: 'voice' } })

    const res = await refreshVoiceScripts({ cueStyle: 'calm', routines: [routine] }, { routineId: 'push', pollMs: 1, maxPolls: 3 })
    expect(res).toEqual({ ok: false, error: 'failed' })
    expect(getCachedVoiceScript(routine, 'calm', 'en')).toBe(null)
  })

  it('reserves final daily slot on silent refresh and reuses ready cur0.voice without enqueueing', async () => {
    coachApiMock.coachStatus.mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 9, limit: 10 } })
    expect(await refreshVoiceScripts({ routines: [routine] }, { silent: true })).toEqual({ ok: false, skipped: true })
    expect(coachApiMock.requestVoiceCoach).not.toHaveBeenCalled()

    coachApiMock.coachStatus.mockResolvedValueOnce({
      job: null, pending: null, cap: { used: 0, limit: 10 },
      voice: { id: 'j0', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', routineHash: routineVoiceHash(routine, 'calm', 'en'), script }
    })
    const res = await refreshVoiceScripts({ cueStyle: 'calm', routines: [routine] }, { silent: true })
    expect(res).toMatchObject({ ok: true, routineId: 'push' })
    expect(coachApiMock.requestVoiceCoach).not.toHaveBeenCalled()
    expect(getCachedVoiceScript(routine, 'calm', 'en')?.script).toEqual(script)
  })

  it('refuses stale or missing routineHash in cur0.voice on silent refresh', async () => {
    const edited = { ...routine, ex: [{ id: '0025', sets: 5, reps: 5, prog: 'linear' }] }
    coachApiMock.coachStatus
      .mockResolvedValueOnce({
        job: null, pending: null, cap: { used: 0, limit: 10 },
        voice: { id: 'j0', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', routineHash: routineVoiceHash(routine, 'calm', 'en'), script }
      })
      .mockResolvedValueOnce({
        job: null,
        voice: { id: 'j-edited', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', routineHash: routineVoiceHash(edited, 'calm', 'en'), script }
      })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j-edited', kind: 'voice' } })
    const resEdited = await refreshVoiceScripts({ cueStyle: 'calm', routines: [edited] }, { routineId: 'push', silent: true, pollMs: 1, maxPolls: 3 })
    expect(resEdited).toMatchObject({ ok: true, routineId: 'push' })
    expect(coachApiMock.requestVoiceCoach).toHaveBeenCalledTimes(1)
  })

  it('never caches an old script under the new hash when routine exercises change mid-generation', async () => {
    const edited = { ...routine, ex: [{ id: '0025', sets: 5, reps: 5, prog: 'linear' }] }
    let liveState = { cueStyle: 'calm', routines: [routine] }
    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 0, limit: 10 } })
      .mockImplementationOnce(async () => {
        liveState = { cueStyle: 'calm', routines: [edited] }
        return { job: null, voice: { id: 'j-mid', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', routineHash: routineVoiceHash(routine, 'calm', 'en'), script } }
      })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j-mid', kind: 'voice' } })
    const midRes = await refreshVoiceScripts(liveState, { routineId: 'push', pollMs: 1, maxPolls: 3, getState: () => liveState })
    expect(midRes).toEqual({ ok: false, skipped: true })
    expect(getCachedVoiceScript(edited, 'calm', 'en')).toBe(null)
  })

  it('aborts in-flight refresh via signal, cancels the job, and returns error details on failure', async () => {
    const ctl = new AbortController()
    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 0, limit: 10 } })
      .mockResolvedValue({ job: { id: 'j3', kind: 'voice' }, voice: null })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j3', kind: 'voice' } })

    const p = refreshVoiceScripts({ cueStyle: 'calm', routines: [routine] }, { routineId: 'push', pollMs: 10, maxPolls: 5, signal: ctl.signal })
    setTimeout(() => ctl.abort(), 5)
    const aborted = await p
    expect(aborted).toEqual({ ok: false, aborted: true, error: 'aborted' })
    expect(coachApiMock.cancelCoachJob).toHaveBeenCalledWith('j3')

    coachApiMock.coachStatus.mockReset()
    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 0, limit: 10 } })
      .mockResolvedValueOnce({ job: null, voice: { id: 'j4', outcome: 'failed', errorClass: 'outage', detail: '503 overloaded' } })
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j4', kind: 'voice' } })
    const failed = await refreshVoiceScripts({ cueStyle: 'calm', routines: [routine] }, { routineId: 'push', pollMs: 1, maxPolls: 3 })
    expect(failed).toEqual({ ok: false, error: 'outage', detail: '503 overloaded' })
  })

  it('aborts a joining caller wait without cancelling a shared background refresh, and honors voiceStyle override', async () => {
    let releaseJob
    coachApiMock.coachStatus
      .mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 0, limit: 10 } })
      .mockImplementationOnce(() => new Promise(resolve => {
        releaseJob = () => resolve({
          job: null,
          voice: { id: 'j5', outcome: 'ready', createdAt: Date.now(), routineId: 'push', voiceStyle: 'calm', lang: 'en', routineHash: routineVoiceHash(routine, 'calm', 'en'), script }
        })
      }))
    coachApiMock.requestVoiceCoach.mockResolvedValueOnce({ job: { id: 'j5', kind: 'voice' } })

    const bg = refreshVoiceScripts({ cueStyle: 'drill', routines: [routine] }, { routineId: 'push', voiceStyle: 'calm', silent: true, pollMs: 1, maxPolls: 3 })
    await new Promise(r => setTimeout(r, 5))
    const joinCtl = new AbortController()
    const joiner = refreshVoiceScripts({ cueStyle: 'drill', routines: [routine] }, { routineId: 'push', voiceStyle: 'calm', pollMs: 1, maxPolls: 3, signal: joinCtl.signal })
    joinCtl.abort()

    expect(await joiner).toEqual({ ok: false, aborted: true, error: 'aborted' })
    expect(coachApiMock.cancelCoachJob).not.toHaveBeenCalled()
    releaseJob()
    expect(await bg).toMatchObject({ ok: true, routineId: 'push' })
    expect(coachApiMock.requestVoiceCoach).toHaveBeenCalledWith({ routineId: 'push', voiceStyle: 'calm', silent: true })
    expect(getCachedVoiceScript(routine, 'calm', 'en')?.script).toEqual(script)
  })

  it('maps HTTP 404 from an older server to unsupported', async () => {
    coachApiMock.coachStatus.mockResolvedValueOnce({ job: null, pending: null, voice: null, cap: { used: 0, limit: 10 } })
    coachApiMock.requestVoiceCoach.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404, data: { error: 'not found' } }))

    const res = await refreshVoiceScripts({ cueStyle: 'calm', routines: [routine] }, { routineId: 'push', pollMs: 1, maxPolls: 3 })
    expect(res).toEqual({ ok: false, error: 'unsupported', detail: 'not found' })
  })
})

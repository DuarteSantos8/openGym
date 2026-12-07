import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ voice: '', S: null }))
vi.mock('./speech.js', () => ({ speak: vi.fn(() => Promise.resolve(true)), hush: vi.fn(), speechRateNum: S => (S?.speechRate === 'fast' ? 1.25 : S?.speechRate === 'slow' ? 0.5 : 1), voiceOpts: S => ({ rate: S?.speechRate === 'fast' ? 1.25 : S?.speechRate === 'slow' ? 0.5 : 1, pitch: 1, voice: h.voice }) }))
vi.mock('./rest-alert.js', () => ({ prepareNative: vi.fn(() => Promise.resolve(true)) }))
const { speak, hush } = await import('./speech.js')
const { useCaption } = await import('./voice-caption.js')
const { prepareNative } = await import('./rest-alert.js')
const { nextSetAfter, setCueText, restStartText, briefingText, cues, bindCueState, cuesOn, sampleCue, _setSaidStore } = await import('./spoken-cues.js')

const BENCH = '0025', SQUAT = '0043'
const set = (w, r, done = false, extra = {}) => ({ w, r, done, ...extra })
const entry = (id, sets, target = { mode: 'reps' }, extra = {}) => ({ id, target, sets, ...extra })
const S = (entries, extra = {}) => ({ unit: 'kg', spokenCues: true, active: { cur: 0, entries }, ...extra })

// A fixed clock (Wednesday 10:00) so the start greeting never depends on the hour the suite runs at.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-18T10:00:00')) })
afterEach(() => { useCaption.getState().hide(); useCaption.setState({ last: '' }); hush.mockClear(); speak.mockClear(); prepareNative.mockClear(); h.voice = ''; bindCueState(null); _resetCueQueue(); _setSaidStore(); vi.useRealTimers() })

describe('what comes next after a rest', () => {
  test('the same exercise, then the next one down the list', () => {
    const a = { entries: [entry(BENCH, [set(80, 8, true), set(80, 8)]), entry(SQUAT, [set(100, 5)])] }
    expect(nextSetAfter(a, 0)).toEqual({ idx: 0, i: 1 })
    a.entries[0].sets[1].done = true
    expect(nextSetAfter(a, 0)).toEqual({ idx: 1, i: 0 })
  })
  test('round and round a superset', () => {
    const a = { entries: [entry(BENCH, [set(80, 8, true), set(80, 8)], undefined, { sg: 'g' }), entry(SQUAT, [set(100, 5), set(100, 5)], undefined, { sg: 'g' })] }
    expect(nextSetAfter(a, 0)).toEqual({ idx: 1, i: 0 })
    a.entries[1].sets[0].done = true
    expect(nextSetAfter(a, 1)).toEqual({ idx: 0, i: 1 })
  })
  test('nothing left, nothing next', () => {
    expect(nextSetAfter({ entries: [entry(BENCH, [set(80, 8, true)])] }, 0)).toBe(null)
  })
})

describe('the line for a set', () => {
  test('set number, weight and reps', () => {
    const e = entry(BENCH, [set(40, 5, true, { phase: 'warmup' }), set(80, 8, true), set(82.5, 8)])
    expect(setCueText(S([e]), e, 2)).toBe('Set 2, 82.5 kilos, 8 reps')
    expect(setCueText(S([e]), e, 0)).toBe('Warm-up, 40 kilos, 5 reps')
    expect(setCueText(S([e], { unit: 'lb' }), e, 1)).toBe('Set 1, 80 pounds, 8 reps')
  })
  test('bodyweight, holds, per side and cardio', () => {
    const pull = entry('pullup', [set(0, 1)])
    expect(setCueText(S([pull]), pull, 0)).toBe('Set 1, 1 rep')
    const plank = entry('plank', [{ sec: 45, done: false }], { mode: 'time', sec: 45 })
    expect(setCueText(S([plank]), plank, 0)).toBe('Set 1, 45 seconds')
    const lunge = entry('lunge', [{ w: 20, r: 16, done: false, sides: { L: { w: 20, r: 8 }, R: { w: 20, r: 8 } } }])
    expect(setCueText(S([lunge]), lunge, 0)).toBe('Set 1, 20 kilos, 8 reps per side')
    const run = entry('run', [{ min: 20, speed: 10, done: false }], { mode: 'cardio' })
    expect(setCueText(S([run]), run, 0)).toBe('Set 1, 20 minutes')
  })
  test('another exercise is named first', () => {
    const st = S([entry(BENCH, [set(80, 8, true)]), entry(SQUAT, [set(100, 5)])])
    expect(restStartText(st, 0)).toMatch(/^.+\. Set 1, 100 kilos, 5 reps$/)
  })
  test('the Settings sample', () => {
    expect(sampleCue('kg')).toBe('Set 3, 80 kilos, 8 reps')
  })
})

describe('the moments', () => {
  const st = S([entry(BENCH, [set(80, 8, true), set(80, 8)])])
  test('off, or no workout running, says nothing', () => {
    bindCueState(() => ({ ...st, spokenCues: false }))
    cues.restStarted(0); cues.restOver(); cues.count(3)
    bindCueState(() => ({ ...st, active: null }))
    cues.restOver()
    expect(speak).not.toHaveBeenCalled()
    expect(cuesOn({ spokenCues: true, active: {} })).toBe(true)
  })
  test('a rest: the next set, 10 seconds on a long rest only, then over', () => {
    bindCueState(() => st)
    cues.restStarted(0)
    _resetCueQueue() // the set line is long said by 10 seconds before the end
    cues.restLeft(11, 90); cues.restLeft(10, 90); cues.restLeft(10, 15)
    cues.restOver()
    expect(speak.mock.calls.map(c => c[0])).toEqual(['Set 2, 80 kilos, 8 reps', 'Last set of Barbell bench press.', '10 seconds', 'Rest is over'])
  })
  test('holds count 3, 2, 1 and go, each cutting off the one before', () => {
    bindCueState(() => ({ ...st, speechRate: 'fast' }))
    cues.count(4); cues.count(3); cues.count(2); cues.count(1); cues.go()
    expect(speak.mock.calls.map(c => c[0])).toEqual(['3', '2', '1', 'Go!'])
    expect(speak.mock.calls.every(c => c[1].queue === false && c[1].rate === 1.25)).toBe(true)
  })
})

const { _setClipPlayer, _resetCueQueue, isLastSet, speechMs } = await import('./spoken-cues.js')
const { _resetPicks } = await import('./voice-styles.js')
describe('styles, the last set, records and clips (v1.4.5 Voice)', () => {
  afterEach(() => { _resetCueQueue(); _resetPicks(); vi.useRealTimers() })
  const two = () => S([entry(BENCH, [set(80, 8, true), set(80, 8), set(80, 8)])])

  test('the last work set of an exercise', () => {
    const a = { entries: [entry(BENCH, [set(40, 5, false, { phase: 'warmup' }), set(80, 8, true), set(80, 8)])] }
    expect(isLastSet(a, { idx: 0, i: 2 })).toBe(true)
    expect(isLastSet(a, { idx: 0, i: 0 })).toBe(false)
    a.entries[0].sets[1].done = false
    expect(isLastSet(a, { idx: 0, i: 1 })).toBe(false)
  })
  test('a style adds its line after the next set; on "every" (trainer mode) it says none', () => {
    const st = { ...two(), cueStyle: 'hype', cueLevel: 'rest' }
    bindCueState(() => st)
    cues.restStarted(0)
    const said = speak.mock.calls.map(c => c[0])
    expect(said[0]).toBe('Set 2, 80 kilos, 8 reps')
    expect(['LET’S GO! YOU’RE ON FIRE!', 'WHAT A SET! CATCH YOUR BREATH, CHAMP!']).toContain(said[1])
    speak.mockClear()
    st.active.entries[0].sets[1].done = true
    bindCueState(() => ({ ...st, cueLevel: 'every' })) // trainer mode: no style line between sets, and no "Last set of" line either
    cues.restStarted(0)
    expect(speak.mock.calls.map(c => c[0])).toEqual(['80 kilos for 8 reps.']) // no rest length given: the numbers right away
  })
  // TestFlight 11-08: the voice was only heard with the end-of-rest sound on (and its "Play even
  // on silent"): a line asked for the silent switch to be kept whenever that sound was off.
  test('the voice is heard with the end-of-rest sound off and the phone on silent', () => {
    bindCueState(() => ({ ...two(), sound: false, soundOnSilent: false }))
    cues.restStarted(0)
    cues.restOver()
    expect(speak.mock.calls.length).toBeGreaterThan(0)
    for (const c of speak.mock.calls) expect(c[1].onSilent).toBe(true)
  })
  test('just the facts says what it always said, and nothing on a record of no exercise', () => {
    bindCueState(() => two())
    cues.record(); cues.restOver()
    expect(speak.mock.calls.map(c => c[0])).toEqual(['Rest is over'])
  })
  test('own lines, and a record in a style', () => {
    bindCueState(() => ({ ...two(), cueStyle: 'own', cueLines: { record: ['Who even are you?'], restOver: ['  Up!  '] } }))
    cues.record(); cues.restOver(); cues.restLeft(10, 60)
    expect(speak.mock.calls.map(c => c[0])).toEqual(['Who even are you?', 'Up!'])
  })
  test('a clip plays instead of the line, and a line after it waits for it to end', async () => {
    vi.useFakeTimers()
    const played = []
    _setClipPlayer(async clip => { played.push(clip.id); return true })
    const m = { kind: 'audio', hash: 'a'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 2 }
    bindCueState(() => ({ ...two(), cueStyle: 'drill', sounds: [{ id: 'c1', name: 'Mate', m, voice: 'restOver' }] }))
    cues.restOver()
    await vi.advanceTimersByTimeAsync(0)
    expect(played).toEqual(['c1'])
    expect(speak).not.toHaveBeenCalled()
    cues.record(0, 0)
    expect(speak).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2200)
    expect(speak).toHaveBeenCalledTimes(1)
  })
  test('a clip whose file is not here: the line instead', async () => {
    _setClipPlayer(async () => false)
    const m = { kind: 'audio', hash: 'b'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 1 }
    bindCueState(() => ({ ...two(), sounds: [{ id: 'c2', name: 'x', m, voice: 'restOver' }] }))
    cues.restOver()
    await new Promise(r => setTimeout(r, 5))
    expect(speak.mock.calls.map(c => c[0])).toEqual(['Rest is over'])
  })
  test('a clip waits for the line before it', async () => {
    vi.useFakeTimers()
    const played = []
    _setClipPlayer(async clip => { played.push(clip.id); return true })
    const m = { kind: 'audio', hash: 'c'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 1 }
    bindCueState(() => ({ ...two(), sounds: [{ id: 'c3', name: 'x', m, voice: 'restStart' }] }))
    cues.restStarted(0)
    expect(speak).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10)
    expect(played).toEqual([])
    await vi.advanceTimersByTimeAsync(speechMs('Set 2, 80 kilos, 8 reps'))
    expect(played).toEqual(['c3'])
  })
  test('a clip waiting its turn does not play once the voice is muted', async () => {
    vi.useFakeTimers()
    const played = []
    _setClipPlayer(async clip => { played.push(clip.id); return true })
    const m = { kind: 'audio', hash: 'd'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 1 }
    let st = { ...two(), sounds: [{ id: 'c4', name: 'x', m, voice: 'restStart' }] }
    bindCueState(() => st)
    cues.restStarted(0)
    st = { ...st, active: { ...st.active, voiceMuted: true } } // muted before the clip's turn
    await vi.advanceTimersByTimeAsync(speechMs('Set 2, 80 kilos, 8 reps') + 10)
    expect(played).toEqual([])
    expect(speak).toHaveBeenCalledTimes(1) // only the set line said before the mute, no fallback line
  })
})

// #1210: only a rest announced the next set, so the workout's first exercise (nothing precedes
// it) and every circuit member but the round's first (no rest between members) went unsaid.
describe('the first exercise and a circuit’s members (#1210)', () => {
  test('a workout that begins names its first set', () => {
    bindCueState(() => S([entry(BENCH, [set(80, 8), set(80, 8)]), entry(SQUAT, [set(100, 5)])]))
    cues.began()
    expect(speak.mock.calls.map(c => c[0])).toEqual([expect.stringMatching(/Let’s get to work\.$/), 'Barbell bench press. 2 sets of 8 reps at 80 kilos.'])
  })
  test('began says nothing with cues off, no workout, or nothing left', () => {
    bindCueState(() => ({ ...S([entry(BENCH, [set(80, 8)])]), spokenCues: false }))
    cues.began()
    bindCueState(() => ({ unit: 'kg', spokenCues: true, active: null }))
    cues.began()
    bindCueState(() => S([entry(BENCH, [set(80, 8, true)])]))
    cues.began()
    expect(speak).not.toHaveBeenCalled()
  })
  test('a superset member with no rest between is announced, named', () => {
    const st = S([entry(BENCH, [set(80, 8, true), set(80, 8)], undefined, { sg: 'g' }), entry(SQUAT, [set(100, 5), set(100, 5)], undefined, { sg: 'g' })])
    st.active.cur = 1   // the flow already moved to the partner (views/Workout.jsx)
    bindCueState(() => st)
    cues.movedOn(0)
    expect(speak.mock.calls.map(c => c[0])).toEqual([expect.stringMatching(/^.+\. Set 1, 100 kilos, 5 reps$/)])
  })
  test('the round’s first member again says its next set', () => {
    const st = S([entry(BENCH, [set(80, 8, true), set(80, 8)], undefined, { sg: 'g' }), entry(SQUAT, [set(100, 5, true), set(100, 5)], undefined, { sg: 'g' })])
    st.active.cur = 0
    bindCueState(() => st)
    cues.movedOn(1)
    expect(speak.mock.calls.map(c => c[0])).toEqual([expect.stringMatching(/^.+\. Set 2, 80 kilos, 8 reps$/)])
  })
})

describe('lines made ahead in the Natural voice', () => {
  const st = (extra = {}) => S([entry(BENCH, [set(80, 8), set(80, 8)])], extra)
  test('a workout beginning prepares the fixed lines once, the set announcement is left out', () => {
    h.voice = 'natural:af_heart'
    bindCueState(() => st({ cueStyle: 'calm' }))
    cues.began()
    expect(prepareNative).toHaveBeenCalledTimes(1)
    const [texts, opts] = prepareNative.mock.calls[0]
    expect(opts).toEqual({ voice: 'natural:af_heart', rate: 1 })
    expect(texts).toEqual(expect.arrayContaining(['1', '2', '3', 'Go!', 'Ten seconds. Ease back in.', 'Whenever you’re ready. Now is good.', 'Breathe. You earned this break.', 'Last set. Make it a tidy one.', 'That’s a new record. Quietly brilliant.']))
    expect(texts.some(x => /^Set \d/.test(x))).toBe(false)
    expect(new Set(texts).size).toBe(texts.length)
  })
  test('lines with a placeholder are not prepared', () => {
    h.voice = 'natural:af_heart'
    bindCueState(() => st({ cueStyle: 'own', cueLines: { restStart: ['Set {0} next', 'Easy now'] } }))
    cues.prepareFixed()
    expect(prepareNative.mock.calls[0][0]).toContain('Easy now')
    expect(prepareNative.mock.calls[0][0]).not.toContain('Set {0} next')
  })
  test('prepareFixed works with no workout running: the picker calls it', () => {
    h.voice = 'natural:af_heart'
    bindCueState(() => ({ unit: 'kg', spokenCues: true, active: null }))
    cues.prepareFixed()
    expect(prepareNative.mock.calls[0][0]).toEqual(expect.arrayContaining(['1', 'Go!']))
  })
  test('an Apple voice prepares nothing', () => {
    bindCueState(() => st())
    cues.began()
    cues.prepareFixed()
    expect(prepareNative).not.toHaveBeenCalled()
  })
})

describe('the voice pill and the mute', () => {
  const st = (active = {}) => S([entry(BENCH, [set(80, 8, true), set(80, 8)])], { cueLevel: 'end', active: { cur: 0, entries: [entry(BENCH, [set(80, 8, true), set(80, 8)])], ...active } })
  const flush = () => new Promise(r => setTimeout(r, 0))
  test('a spoken line shows, with the speech speed', () => {
    bindCueState(() => ({ ...st(), speechRate: 'fast' }))
    cues.restStarted(0)
    expect(useCaption.getState()).toMatchObject({ text: 'Set 2, 80 kilos, 8 reps', silent: false, muted: false })
  })
  test.each([false, 'muted'])('a line that resolves %s shows again as silent', async r => {
    speak.mockResolvedValueOnce(r)
    bindCueState(() => st())
    cues.restStarted(0)
    await flush()
    expect(useCaption.getState()).toMatchObject({ text: 'Set 2, 80 kilos, 8 reps', silent: true })
  })
  test('a replaced caption is not brought back', async () => {
    speak.mockResolvedValueOnce(false)
    bindCueState(() => st())
    cues.restStarted(0)
    useCaption.getState().show('Something newer')
    await flush()
    expect(useCaption.getState()).toMatchObject({ text: 'Something newer', silent: false })
  })
  test('the count and Go! are spoken but not shown', () => {
    bindCueState(() => st())
    cues.count(3); cues.go()
    expect(speak).toHaveBeenCalledTimes(2)
    expect(useCaption.getState().text).toBe('')
  })
  test('a muted workout speaks nothing and shows the line muted', () => {
    bindCueState(() => st({ voiceMuted: true }))
    cues.restStarted(0); cues.count(2)
    expect(speak).not.toHaveBeenCalled()
    expect(useCaption.getState()).toMatchObject({ text: 'Set 2, 80 kilos, 8 reps', muted: true })
  })
  test('mute sets and clears the flag, and stops speech', () => {
    h.S = { active: {} }
    bindCueState(null, mut => mut(h.S))
    cues.mute(true)
    expect(h.S.active.voiceMuted).toBe(true)
    expect(hush).toHaveBeenCalledTimes(1)
    cues.mute(false)
    expect(h.S.active.voiceMuted).toBeUndefined()
    expect(hush).toHaveBeenCalledTimes(1)
  })
  test('replay says the last line again, and honours the mute', () => {
    bindCueState(() => st())
    cues.restStarted(0)
    speak.mockClear()
    cues.replay()
    expect(speak).toHaveBeenCalledWith('Set 2, 80 kilos, 8 reps', expect.anything())
    bindCueState(() => st({ voiceMuted: true }))
    cues.replay()
    expect(speak).toHaveBeenCalledTimes(1)
    expect(useCaption.getState().muted).toBe(true)
  })
})

// #1393: a line about each set, by how much the lifter wants said.
const { _setLangState } = await import('./i18n-core.ts')
const de = (await import('../locales/de.js')).default
describe('a line about each set, by level (#1393)', () => {
  afterEach(() => { _resetCueQueue(); _resetPicks(); _setLangState('en', {}, null, null) })
  const tgt = { mode: 'reps', sets: 3, reps: 8 }
  const past = reps => ({ workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: BENCH, sets: reps.map(r => set(80, r, true)) }] }] })
  const three = (rows, extra = {}) => ({ ...S([entry(BENCH, rows, tgt)], extra), ...extra })
  const said = () => speak.mock.calls.map(c => c[0])

  test('a beat at the default level: the facts and what beat last time', () => {
    bindCueState(() => three([set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)], past([8, 8, 8])))
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps', '1 rep more than last time.'])
  })
  test('a hit at the default level says the style line, at "end" only the facts', () => {
    const rows = () => [set(80, 8, true), set(80, 8), set(80, 8), set(80, 8)]
    bindCueState(() => three(rows(), { cueStyle: 'calm' }))
    cues.restStarted(0, 0)
    expect(said()[0]).toBe('Set 2, 80 kilos, 8 reps')
    expect(['Breathe. You earned this break.', 'Shoulders down, slow breaths.']).toContain(said()[1])
    speak.mockClear()
    bindCueState(() => three(rows(), { cueStyle: 'calm', cueLevel: 'end' }))
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps'])
  })
  test('the line before the last set of an exercise', () => {
    bindCueState(() => three([set(80, 8, true), set(80, 8, true), set(80, 8)]))
    cues.restStarted(0, 1)
    expect(said()[1]).toMatch(/^Last set of .+\.$/)
  })
  test('a new exercise with a last time says what it was', () => {
    const st = { ...S([entry(SQUAT, [set(100, 8, true)], tgt), entry(BENCH, [set(80, 8), set(80, 8)], tgt)]), ...past([8]) }
    bindCueState(() => st)
    cues.restStarted(0, 0)
    expect(said()[0]).toMatch(/^Barbell bench press\. Last time, 80 kilos for 8 reps\. Then 2 sets of 8 reps at 80 kilos\.$/)
  })
  test('a record set says one record line and no outcome line', () => {
    bindCueState(() => three([set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)], past([8, 8, 8])))
    cues.record(0, 0)
    cues.restStarted(0, 0)
    expect(said().length).toBe(2)
    expect(said()[0]).toMatch(/^That’s a new best on .+\.$/)
    expect(said()[1]).toBe('Set 2, 80 kilos, 8 reps')
    // the record belongs to that set only
    speak.mockClear()
    cues.restStarted(0, 1)
    expect(said().length).toBe(1)
  })
  test('a record in a style is that style’s line once, not twice', () => {
    bindCueState(() => three([set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)], { ...past([8, 8, 8]), cueStyle: 'calm' }))
    cues.record(0, 0)
    cues.restStarted(0, 0)
    expect(said().length).toBe(2)
    expect(['That’s a new record. Quietly brilliant.', 'New personal best. Well done, really.']).toContain(said()[0])
    expect(said().some(x => /new best on/.test(x))).toBe(false)
  })
  test('a record in your own lines says only your own', () => {
    bindCueState(() => three([set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)], { cueStyle: 'own', cueLines: { record: ['Who even are you?'] } }))
    cues.record(0, 0)
    expect(said()).toEqual(['Who even are you?'])
    speak.mockClear()
    bindCueState(() => three([set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)], { cueStyle: 'own' }))
    cues.record(0, 0)
    expect(speak).not.toHaveBeenCalled()
  })
  test('a rest restarted (+15 s) does not say the news again, a record set gets no outcome line then', () => {
    const rows = () => [set(80, 9, true, { at: 5 }), set(80, 8), set(80, 8), set(80, 8)]
    bindCueState(() => three(rows(), past([8, 8, 8])))
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps', '1 rep more than last time.'])
    speak.mockClear()
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps'])
    speak.mockClear()
    cues.record(0, 0); speak.mockClear()
    cues.restStarted(0, 0); speak.mockClear()
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps'])
  })
  test('a set ticked again after an untick says its news again', () => {
    bindCueState(() => three([set(80, 9, true, { at: 5 }), set(80, 8), set(80, 8), set(80, 8)], past([8, 8, 8])))
    cues.restStarted(0, 0)
    speak.mockClear()
    bindCueState(() => three([set(80, 9, true, { at: 9 }), set(80, 8), set(80, 8), set(80, 8)], past([8, 8, 8])))
    cues.restStarted(0, 0)
    expect(said()[1]).toBe('1 rep more than last time.')
  })
  test('a record marker with no rest after it does not leak into the next workout', () => {
    const rows = () => [set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)]
    bindCueState(() => three(rows(), past([8, 8, 8])))
    cues.record(0, 0)
    cues.began()
    speak.mockClear()
    cues.restStarted(0, 0)
    expect(said()[1]).toBe('1 rep more than last time.')
  })
  test('your own lines: no spoken news at all', () => {
    bindCueState(() => three([set(80, 5, true), set(80, 8), set(80, 8), set(80, 8)], { cueStyle: 'own', cueLines: { restStart: ['Go on.'] } }))
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps', 'Go on.'])
  })
  test('the end of the workout says the minutes the summary shows', () => {
    const st = S([entry(BENCH, [set(80, 8, true, { at: 1_000_000 + 52 * 60000 })], tgt)])
    bindCueState(() => st)
    // w.end is cut at a pause or a late watch Finish; the summary reads w.end - w.start
    cues.finished(st, { start: 1_000_000, end: 1_000_000 + (47 * 60 + 40) * 1000 })
    expect(said()).toEqual(['Done in 47 minutes. Good work.'])
    speak.mockClear()
    cues.finished(st, { start: 0, end: 30_000 })
    expect(said()).toEqual(['Good work.']) // under a minute: no "Done in", the recap stays
    const none = S([entry(BENCH, [set(80, 8)], tgt)])
    speak.mockClear()
    cues.finished(none, { start: 0, end: 3_600_000 })
    expect(speak).not.toHaveBeenCalled()
  })
  test('your own lines: no closer either', () => {
    const st = S([entry(BENCH, [set(80, 8, true)], tgt)], { cueStyle: 'own' })
    bindCueState(() => st)
    cues.finished(st, { start: 0, end: 3_600_000 })
    expect(speak).not.toHaveBeenCalled()
  })
  test('a progression step says the weight that beat last time, never the plan', () => {
    const w = [set(82.5, 5, true), set(82.5, 5), set(82.5, 5), set(82.5, 5)]
    bindCueState(() => ({ ...S([entry(BENCH, w, { mode: 'reps', sets: 3, reps: 5 })]), workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: BENCH, sets: [set(80, 5, true)] }] }] }))
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 82.5 kilos, 5 reps', '2.5 kilos more than last time.'])
  })
  test('a longer hold says the seconds', () => {
    const plank = entry('plank', [{ sec: 50, done: true }, { sec: 40, done: false }], { mode: 'time', sec: 45, sets: 2 })
    bindCueState(() => ({ ...S([plank]), workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: 'plank', sets: [{ sec: 45, done: true }] }] }] }))
    cues.restStarted(0, 0)
    expect(said()[1]).toBe('5 seconds more than last time.')
  })
  test('less help on an assisted machine is not a beat to say', () => {
    const rows = [set(35, 8, true), set(35, 8), set(35, 8)]
    bindCueState(() => ({ ...S([entry(BENCH, rows, { mode: 'reps', sets: 3, reps: 8, assisted: true })]), workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: BENCH, sets: [set(40, 8, true)] }] }] }))
    cues.restStarted(0, 0)
    expect(said()).toEqual(['Set 2, 35 kilos, 8 reps'])
  })
  test('a per-side set says reps per side, for last time and for the beat', () => {
    const side = (l, r, done = false) => ({ w: 20, r: l + r, done, sides: { L: { w: 20, r: l, done }, R: { w: 20, r: r, done } } })
    const lunge = entry('lunge', [side(9, 9, true), side(9, 9)], { mode: 'reps', sets: 2, reps: 9, side: true })
    const st = { ...S([lunge]), workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: 'lunge', sets: [side(8, 8, true), side(8, 8, true)] }] }] }
    bindCueState(() => st)
    cues.restStarted(0, 0)
    expect(said()[1]).toBe('1 rep per side more than last time.')
    speak.mockClear()
    const fresh = entry('lunge', [side(8, 8), side(8, 8)], { mode: 'reps', sets: 2, reps: 8, side: true })
    bindCueState(() => ({ ...st, active: { cur: 0, entries: [fresh] } }))
    cues.began()
    expect(said().at(-1)).toBe('Last time, 20 kilos for 8 reps per side. Then 2 sets of 8 reps per side at 20 kilos.')
  })
  test('weights are said in the unit the exercise is shown in, last time too', () => {
    const pinned = { exUnit: { [BENCH]: { unit: 'lb', _ts: 1 } } }
    const hist = { workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: BENCH, sets: [set(20, 8, true)] }] }] }
    bindCueState(() => ({ ...S([entry(BENCH, [set(20, 8), set(20, 8)], tgt)]), ...pinned, ...hist }))
    cues.began()
    expect(said().slice(1)).toEqual(['Barbell bench press. Last time, 44.1 pounds for 8 reps. Then 2 sets of 8 reps at 44.1 pounds.'])
    speak.mockClear()
    bindCueState(() => ({ ...S([entry(BENCH, [set(22.5, 8, true), set(22.5, 8)], tgt)]), ...pinned, ...hist }))
    cues.restStarted(0, 0)
    expect(said()[1]).toMatch(/^5\.\d+ pounds more than last time\.$/)
  })
  test('a workout logged into the past says the last time before its day', () => {
    const wk = (id, d, r) => ({ id, d, start: 1, entries: [{ id: BENCH, sets: [set(60, r, true)] }] })
    const st = { ...S([entry(BENCH, [set(60, 8), set(60, 8)], tgt)]), workouts: [wk('w1', '2026-01-01', 7), wk('w2', '2026-01-10', 9)] }
    st.active.backfill = {}; st.active.d = '2026-01-05'; st.active.start = 5
    bindCueState(() => st)
    cues.restStarted(0, 0, 90)
    expect(said()[0]).toMatch(/Last time, 60 kilos for 7 reps\./)
  })
  test('a line that needs the exercise’s name is not said without one', () => {
    const nameless = [set(80, 8, true), set(80, 8, true), set(80, 8)]
    bindCueState(() => ({ ...S([entry('zzzz', nameless, tgt)]) }))
    cues.restStarted(0, 1)
    expect(said()).toEqual(['Set 3, 80 kilos, 8 reps'])
    speak.mockClear()
    cues.record(0, 1)
    expect(speak).not.toHaveBeenCalled()
  })
  test('an own clip for the moment plays instead of the news line, which is skipped', async () => {
    vi.useFakeTimers()
    const played = []
    _setClipPlayer(async clip => { played.push(clip.id); return true })
    const m = { kind: 'audio', hash: 'd'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 1 }
    const rows = () => [set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)]
    bindCueState(() => three(rows(), { ...past([8, 8, 8]), sounds: [{ id: 'k1', name: 'x', m, voice: 'restStart' }] }))
    cues.restStarted(0, 0)
    await vi.advanceTimersByTimeAsync(3000)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps'])
    expect(played).toEqual(['k1'])
    // the last set: the "last set" clip wins over "Last set of ..."
    speak.mockClear(); played.length = 0; _resetCueQueue()
    bindCueState(() => three([set(80, 8, true), set(80, 8, true), set(80, 8)], { sounds: [{ id: 'k2', name: 'x', m, voice: 'lastSet' }] }))
    cues.restStarted(0, 1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(said()).toEqual(['Set 3, 80 kilos, 8 reps'])
    expect(played).toEqual(['k2'])
    vi.useRealTimers()
  })
  // The number words come from the plural helpers; the sentence round them takes the nominative
  // ("Время тренировки: 21 минута"), as a preposition would not fit 1, 2, 5 and 21 alike.
  test('Slavic plurals are right for 1, 2, 5 and 21 in the closer and in the beat', async () => {
    const ru = (await import('../locales/ru.js')).default
    const pl = (await import('../locales/pl.js')).default
    const st = S([entry(BENCH, [set(80, 8, true)], tgt)])
    bindCueState(() => st)
    _setLangState('ru', ru, null, null)
    const closer = m => { speak.mockClear(); cues.finished(st, { start: 0, end: m * 60000 }); return said()[0].split('. ')[0] + '.' }
    expect([1, 2, 5, 21].map(closer)).toEqual(['Время тренировки: 1 минута.', 'Время тренировки: 2 минуты.', 'Время тренировки: 5 минут.', 'Время тренировки: 21 минута.'])
    const beat = more => {
      speak.mockClear()
      bindCueState(() => ({ ...S([entry(BENCH, [set(80, 8 + more, true, { at: more }), set(80, 8)], { mode: 'reps', sets: 3, reps: 8 + more })]), ...past([8, 8, 8]) }))
      cues.restStarted(0, 0)
      return said()[1]
    }
    expect([1, 2, 5].map(beat)).toEqual(['Больше, чем в прошлый раз: 1 повторение.', 'Больше, чем в прошлый раз: 2 повторения.', 'Больше, чем в прошлый раз: 5 повторений.'])
    _setLangState('pl', pl, null, null)
    bindCueState(() => st)
    expect(closer(21)).toBe('Czas treningu: 21 minut.')
    expect(closer(22)).toBe('Czas treningu: 22 minuty.')
  })
  test('a German app says the German line', () => {
    _setLangState('de', de, null, null)
    bindCueState(() => three([set(80, 9, true), set(80, 8), set(80, 8), set(80, 8)], past([8, 8, 8])))
    cues.restStarted(0, 0)
    expect(said()[1]).toMatch(/mehr als letztes Mal/)
  })
})

// R3-1: trainer mode (level "every", a style other than own): a debrief after every work set, after a beat.
const { plannedOf } = await import('./progression.js')
describe('trainer mode: a word after every work set (R3-1)', () => {
  const CFG = { id: BENCH, sets: 3, reps: 8, weight: 80, prog: 'linear', restSec: 150 }
  const RANGE = { id: BENCH, sets: 3, reps: 12, repsMin: 10, weight: 15, inc: 1, prog: 'double', restSec: 60 }
  const pastW = (cfg, w, reps, d = '2026-11-11') => ({
    id: 'w-' + d, d, start: Date.parse(d + 'T18:00:00'), end: Date.parse(d + 'T19:00:00'), routineIds: ['push'], prs: [],
    entries: [{ id: BENCH, rid: 'push', target: { ...cfg, weight: w }, planned: plannedOf(cfg), sets: reps.map((r, j) => ({ w, r, done: true, at: Date.parse(d + 'T18:00:00') + j * 6e4 })) }]
  })
  // rows: today's sets of the bench; `more` adds a squat to come, so the last bench set has a rest after it.
  const T = (rows, { cfg = CFG, last = [pastW(cfg, 80, [8, 8, 8])], target = {}, more = false, ...extra } = {}) => ({
    unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'plain', routines: [{ id: 'push', name: 'Push', ex: [cfg] }], workouts: last,
    active: {
      id: 'a1', d: '2026-11-18', start: Date.now() - 3e6, cur: 0, routineIds: ['push'],
      entries: [{ id: BENCH, rid: 'push', target: { ...cfg, weight: 80, ...target }, planned: plannedOf(cfg), sets: rows }, ...(more ? [entry(SQUAT, [set(100, 5)], { mode: 'reps', sets: 1, reps: 5 }, { rid: 'push' })] : [])]
    },
    ...extra
  })
  const said = () => speak.mock.calls.map(c => c[0])
  const beat = () => vi.advanceTimersByTime(1500)
  // A rest after set `i` of the bench, the beat passed: what was said.
  const rest = (st, i = 0) => { bindCueState(() => st); cues.restStarted(0, i, 150); beat(); return said() }
  const off = { cueStakes: false }
  beforeEach(() => { vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-18T10:00:00')) })
  afterEach(() => { _resetCueQueue(); _resetPicks() })

  test('on target with sets left: the reps, then what is left, the tally while every set hit its plan', () => {
    expect(rest(T([set(80, 8, true), set(80, 8), set(80, 8)], off))).toEqual(['8. 2 sets left.'])
    speak.mockClear()
    expect(rest(T([set(80, 8, true), set(80, 8, true), set(80, 8)], off), 1)[0]).toBe('8 and 8. 1 set left.')
  })

  test('a set that differed from the plan drops the tally', () => {
    const st = T([set(80, 8, true), set(80, 7, true), set(80, 8)], { ...off, target: { repsMin: 6 } })
    expect(rest(st, 1)[0]).toBe('7. 1 set left.')
  })

  test('the last set when the rule moves the weight: what it moves to', () => {
    const st = T([set(80, 8, true), set(80, 8, true), set(80, 8, true)], { more: true })
    expect(rest(st, 2)[0]).toBe('8, 8 and 8. It moves to 82.5 kilos next time.')
  })

  test('the last set when the rule holds: no next-time words', () => {
    const st = T([set(80, 8, true), set(80, 7, true), set(80, 8, true)], { more: true, target: { repsMin: 6 } })
    expect(rest(st, 2)[0]).toBe('8.')
  })

  test('in pounds the next weight is said in pounds', () => {
    const lb = { id: BENCH, sets: 3, reps: 8, weight: 135, prog: 'linear', restSec: 150 }
    const st = T([set(135, 8, true), set(135, 8, true), set(135, 8, true)], { cfg: lb, last: [pastW(lb, 135, [8, 8, 8])], more: true, unit: 'lb', target: { weight: 135 } })
    expect(rest(st, 2)[0]).toBe('8, 8 and 8. It moves to 140 pounds next time.')
  })

  test('short: the number, a first-day cause only when the weight is new and last time was clean, then a longer rest', () => {
    const rows = () => [set(80, 6, true), set(80, 8), set(80, 8)]
    // last session at another weight, no short set: the cause is true
    expect(rest(T(rows(), { last: [pastW(CFG, 77.5, [8, 8, 8])] }))[0]).toBe('6. First day at this weight. A longer rest is there if you want it.')
    speak.mockClear(); _resetCueQueue()
    // the same weight as last time: no cause
    expect(rest(T(rows()))[0]).toBe('6. A longer rest is there if you want it.')
    speak.mockClear(); _resetCueQueue()
    // last session had a short set: no cause either
    expect(rest(T(rows(), { last: [pastW(CFG, 77.5, [8, 6, 8])] }))[0]).toBe('6. A longer rest is there if you want it.')
  })

  test('short with sets left: the rest offer once an exercise, then the sets left', () => {
    const st = T([set(80, 6, true), set(80, 6, true), set(80, 8)])
    bindCueState(() => st)
    cues.restStarted(0, 0, 150); beat()
    expect(said()[0]).toBe('6. A longer rest is there if you want it.')
    cues.restStarted(0, 1, 150); beat()
    expect(said().find(l => /^6\. 1 set left/.test(l))).toBe('6. 1 set left.')
  })

  test('short on the last set: hold or deload words from the rule', () => {
    expect(rest(T([set(80, 8, true), set(80, 8, true), set(80, 6, true)], { more: true }), 2)[0]).toBe('6. Same again next time.')
    speak.mockClear(); _resetCueQueue()
    const fails = [pastW(CFG, 80, [8, 8, 6], '2026-11-04'), pastW(CFG, 80, [8, 8, 6], '2026-11-11')]
    expect(rest(T([set(80, 8, true), set(80, 8, true), set(80, 6, true)], { more: true, last: fails }), 2)[0]).toMatch(/^6\. Next time it goes to [\d.]+ kilos\.$/)
  })

  test('short with the number switched off: the neutral line, then the same next step', () => {
    expect(rest(T([set(80, 6, true), set(80, 8), set(80, 8)], { cueShortSets: false }))[0]).toBe('A bit short of the plan. A longer rest is there if you want it.')
    speak.mockClear(); _resetCueQueue()
    expect(rest(T([set(80, 8, true), set(80, 8, true), set(80, 6, true)], { cueShortSets: false, more: true }), 2)[0]).toBe('A bit short of the plan. Same again next time.')
  })

  test('hard (rated 0 reps in reserve): the reps and that was all of it', () => {
    expect(rest(T([set(80, 8, true, { rir: 0 }), set(80, 8), set(80, 8)]))[0]).toBe('8, and that was all of it. A longer rest is there if you want it.')
  })

  test('R114: a reps beat and a weight beat are each said once per exercise', () => {
    const rb = T([set(80, 9, true), set(80, 9), set(80, 8)], off)
    bindCueState(() => rb)
    cues.restStarted(0, 0, 150); beat()
    expect(said()[0]).toBe('9. 1 rep more than last time. 2 sets left.')
    rb.active.entries[0].sets[1].done = true
    cues.restStarted(0, 1, 150); beat()
    expect(said()).toEqual(['9. 1 rep more than last time. 2 sets left.', '9. 1 set left.'])
    speak.mockClear(); _resetCueQueue()
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], { ...off, last: [pastW(CFG, 77.5, [8, 8, 8])] })
    bindCueState(() => st)
    cues.restStarted(0, 0, 150); beat()
    expect(said()[0]).toBe('8. 2.5 kilos more than last time. 2 sets left.')
    st.active.entries[0].sets[1].done = true
    cues.restStarted(0, 1, 150); beat()
    expect(said().find(l => /^8 and 8/.test(l))).toBe('8 and 8. 1 set left.')
  })

  test('a record: the reps first, then the record line, and its rest says no outcome after it', () => {
    const st = T([set(80, 9, true), set(80, 8), set(80, 8)])
    bindCueState(() => st)
    cues.record(0, 0)
    expect(said()).toEqual([])
    cues.restStarted(0, 0, 150); beat()
    expect(said()).toEqual(['9. That’s a new best on Barbell bench press.'])
  })

  test('stakes: before the last set when a hit moves the weight and a miss does not, once, never after a short set, off with the switch', () => {
    const second = (extra = {}, rows = [set(80, 8, true), set(80, 8, true), set(80, 8)]) => rest(T(rows, extra), 1)[0]
    expect(second()).toBe('8 and 8. All 8 on the last one and it moves to 82.5 kilos.')
    speak.mockClear(); _resetCueQueue()
    expect(second(off)).toBe('8 and 8. 1 set left.')
    speak.mockClear(); _resetCueQueue()
    expect(second({}, [set(80, 6, true), set(80, 8, true), set(80, 8)])).toBe('8. 1 set left.')
    speak.mockClear(); _resetCueQueue()
    // no routine slot: nothing at stake
    expect(second({ routines: [] })).toBe('8 and 8. 1 set left.')
  })

  test('the extra rep is invited once, only before an open-ended set a rep or two would make a record, never with stakes', () => {
    const rangePast = [pastW(RANGE, 15, [13, 12, 12])] // 13 at 15 kilos is the best there
    const st = () => T([set(15, 12, true), set(15, 12), set(15, 12)], { cfg: RANGE, last: rangePast, target: { weight: 15 } })
    expect(rest(st())[0]).toBe('12. 2 sets left. 14 reps would be a new best at this weight. Only if it’s there.')
    // once a workout
    const s2 = st(); s2.active.entries[0].sets[1].done = true
    bindCueState(() => s2); speak.mockClear()
    cues.restStarted(0, 1, 60); beat()
    expect(said().join(' ')).not.toMatch(/new best at this weight/)
    // with stakes the invite waits: the set before the last, every set at the top of the range
    const top = T([set(15, 12, true), set(15, 12, true), set(15, 12)], { cfg: RANGE, last: rangePast, target: { weight: 15 } })
    speak.mockClear(); _resetCueQueue()
    expect(rest(top, 1)[0]).toBe('12 and 12. All 12 on the last one and it moves to 16 kilos.')
    // not on a fixed-count set, and not with the switch off
    speak.mockClear(); _resetCueQueue()
    expect(rest(T([set(80, 8, true), set(80, 8), set(80, 8)], { last: [pastW(CFG, 80, [10, 8, 8])] }))[0]).toBe('8. 2 sets left.')
    speak.mockClear(); _resetCueQueue()
    expect(rest({ ...st(), cueStakes: false })[0]).toBe('12. 2 sets left.')
  })

  test('warm-ups say nothing, and "Work sets now." comes once after the last one', () => {
    const w = (wt, done) => set(wt, 8, done, { phase: 'warmup' })
    const st = T([w(40, true), w(60, false), set(80, 8), set(80, 8), set(80, 8)])
    bindCueState(() => st)
    cues.restStarted(0, 0, 60)
    expect(said()).toEqual([]) // no beat, no debrief, and the numbers wait for the call
    speak.mockClear()
    st.active.entries[0].sets[1].done = true
    cues.restStarted(0, 1, 60); expect(said()).toEqual([]); beat()
    expect(said()).toEqual(['Work sets now.'])
  })

  test('nothing is said before the beat, and a newer rest cancels what waited', () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    bindCueState(() => st)
    cues.restStarted(0, 0, 150)
    vi.advanceTimersByTime(1499)
    expect(said()).toEqual([])
    vi.advanceTimersByTime(1)
    expect(said()).toEqual(['8. 2 sets left.'])
    speak.mockClear()
    cues.restStarted(0, 0, 150) // the same set again (+15 s): its news is not said twice
    vi.advanceTimersByTime(2000)
    expect(said()).toEqual([])
    speak.mockClear(); _resetCueQueue()
    st.active.entries[0].sets[1].done = true
    cues.restStarted(0, 0, 150); vi.advanceTimersByTime(1000)
    cues.restStarted(0, 1, 150); beat()
    expect(said()).toEqual(['8 and 8. 1 set left.'])
  })

  test('muting, or finishing the workout, cancels the beat', () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    bindCueState(() => st)
    cues.restStarted(0, 0, 150); cues.mute(true); beat()
    expect(said()).toEqual([])
    st.active.entries[0].sets[1].done = true
    cues.restStarted(0, 1, 150); cues.finished(st, { start: 0, end: 60000 }); beat()
    expect(said().join(' ')).not.toMatch(/left|Set \d/) // only the finish is said
  })

  test('a record on the exercise\'s last set still says what moves next time', () => {
    const st = T([set(80, 8, true), set(80, 8, true), set(80, 9, true)], { more: true })
    bindCueState(() => st)
    cues.record(0, 2); cues.restStarted(0, 2, 150); beat()
    expect(said()[0]).toBe('9. That’s a new best on Barbell bench press. It moves to 82.5 kilos next time.')
  })

  test('no stakes and no invite after a hard set in the exercise', () => {
    const st = T([set(80, 8, true, { rir: 0 }), set(80, 8, true), set(80, 8)])
    expect(rest(st, 1)[0]).toBe('8 and 8. 1 set left.')
    // an open-ended next set with a record in reach: no invite either
    speak.mockClear(); _resetCueQueue()
    const rp = [pastW(RANGE, 15, [13, 12, 12])]
    const hard = T([set(15, 12, true, { rir: 0 }), set(15, 12), set(15, 12)], { cfg: RANGE, last: rp, target: { weight: 15 } })
    expect(rest(hard)[0]).toBe('12, and that was all of it. A longer rest is there if you want it.')
    speak.mockClear(); _resetCueQueue()
    const after = T([set(15, 12, true, { rir: 0 }), set(15, 12, true), set(15, 12)], { cfg: RANGE, last: rp, target: { weight: 15 } })
    expect(rest(after, 1).join(' ')).not.toMatch(/new best at this weight|All 12/)
    speak.mockClear(); _resetCueQueue()
    const fresh = T([set(15, 12, true), set(15, 12), set(15, 12)], { cfg: RANGE, last: rp, target: { weight: 15 } })
    expect(rest(fresh)[0]).toMatch(/new best at this weight/) // the same set without the hard one does invite
  })

  test('a rest cancelled inside the beat keeps the stakes for the next one', () => {
    const st = T([set(80, 8, true, { at: 1 }), set(80, 8, true, { at: 2 }), set(80, 8)])
    bindCueState(() => st)
    cues.restStarted(0, 1, 150); vi.advanceTimersByTime(1000)
    st.active.entries[0].sets[1].at = 3
    cues.restStarted(0, 1, 150); beat()
    expect(said()[0]).toBe('8 and 8. All 8 on the last one and it moves to 82.5 kilos.')
  })

  test('no style lines between sets, and own lines on "every" stay as they were', () => {
    expect(rest(T([set(80, 8, true), set(80, 8), set(80, 8)], { ...off, cueStyle: 'hype' }))).toEqual(['8. 2 sets left.']) // hype's restStart line is not said
    speak.mockClear(); _resetCueQueue()
    bindCueState(() => T([set(80, 8, true), set(80, 8), set(80, 8)], { cueStyle: 'own', cueLines: { restStart: ['Breathe.'] } }))
    cues.restStarted(0, 0, 150)
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps', 'Breathe.']) // at once, no beat, no debrief
  })

  // R3-2a: the next set's numbers move to a call 10 seconds before it (rests of 45 s or more), and the go is "When you’re ready."
  const restAt = (st, i, sec) => { bindCueState(() => st); cues.restStarted(0, i, sec); beat(); return said() }
  const NUM = '80 kilos for 8 reps'

  test('a rest of 45 s or more: no numbers at the start, the call at 10 s with them, once even when the rest restarts', () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    expect(restAt(st, 0, 90)).toEqual(['8. 2 sets left.'])
    speak.mockClear(); vi.advanceTimersByTime(20000)
    cues.restLeft(11, 90); expect(said()).toEqual([])
    cues.restLeft(10, 90); expect(said()).toEqual([`${NUM}. 10 seconds.`])
    speak.mockClear()
    cues.restStarted(0, 0, 105) // +15 s on the same set: no numbers at the start, and the call is not said again
    expect(said()).toEqual([])
    cues.restLeft(10, 105); expect(said()).toEqual([])
  })

  test('the call says the next set as it is at 10 s, in the exercise’s unit, and nothing else', () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    restAt(st, 0, 90); speak.mockClear()
    st.active.entries[0].sets[1].w = 81.5 // changed during the rest
    cues.restLeft(10, 90)
    expect(said()).toEqual(['81.5 kilos for 8 reps. 10 seconds.'])
  })

  test('the call is queued behind a line still being said, not skipped', () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    restAt(st, 0, 90); speak.mockClear()
    cues.restLeft(10, 90) // no time passed: the debrief is still being said
    expect(said()).toEqual([`${NUM}. 10 seconds.`])
  })

  test('a rest under 45 s: the numbers right after the debrief, and at 10 s the plain line (20 s and more)', () => {
    for (const sec of [40, 30]) {
      const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
      expect(restAt(st, 0, sec)).toEqual(['8. 2 sets left.', `${NUM}.`])
      speak.mockClear(); vi.advanceTimersByTime(20000)
      cues.restLeft(10, sec); expect(said()).toEqual(['10 seconds'])
      speak.mockClear(); _resetCueQueue()
    }
    const quick = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    restAt(quick, 0, 15); speak.mockClear(); vi.advanceTimersByTime(20000)
    cues.restLeft(10, 15); expect(said()).toEqual([]) // under 20 s: no call at all
  })

  test('warm-ups call the next row too, and the amount alone when there is no weight', () => {
    const w = (wt, done) => set(wt, 5, done, { phase: 'warmup' })
    restAt(T([w(40, true), w(60, false), set(80, 8)]), 0, 60); speak.mockClear()
    cues.restLeft(10, 60); expect(said()).toEqual(['60 kilos for 5 reps. 10 seconds.'])
    speak.mockClear(); _resetCueQueue()
    const pull = T([set(0, 10, true), set(0, 10)], { cfg: { id: BENCH, sets: 2, reps: 10, weight: 0, prog: 'linear', restSec: 90 }, last: [], target: { weight: 0 } })
    restAt(pull, 0, 90); speak.mockClear()
    cues.restLeft(10, 90); expect(said()).toEqual(['10 reps. 10 seconds.'])
  })

  test('a drop to another weight: the debrief ends with it, the same weight says nothing', () => {
    expect(restAt(T([set(80, 8, true), set(60, 8), set(60, 8)], off), 0, 150)).toEqual(['8. 2 sets left. Next one: 60 kilos.'])
    speak.mockClear(); _resetCueQueue()
    expect(restAt(T([set(80, 8, true), set(80, 8), set(80, 8)], off), 0, 150)).toEqual(['8. 2 sets left.'])
  })

  test('a timed or cardio next set keeps its amount at the start and is called by the plain countdown (R110)', () => {
    const plank = { id: 'plank', sets: 2, sec: 30, mode: 'time', prog: 'linear', restSec: 90 }
    const st = T([{ sec: 30, done: true }, { sec: 30, done: false }], { cfg: plank, last: [], target: { mode: 'time', sec: 30 } })
    expect(restAt(st, 0, 90)).toEqual(['30 seconds. 1 set left.', '30 seconds.'])
    speak.mockClear(); vi.advanceTimersByTime(20000)
    cues.restLeft(10, 90); expect(said()).toEqual(['10 seconds'])
    speak.mockClear(); _resetCueQueue()
    const run = { id: 'run', sets: 2, min: 10, mode: 'cardio', prog: 'linear', restSec: 90 }
    const c = T([{ min: 10, done: true }, { min: 10, done: false }], { cfg: run, last: [], target: { mode: 'cardio' } })
    expect(restAt(c, 0, 90)).toEqual(['10 minutes.'])
    speak.mockClear(); vi.advanceTimersByTime(20000)
    cues.restLeft(10, 90); expect(said()).toEqual(['10 seconds'])
  })

  test('"Next one" only on rests of 45 s or more, and on the record path', () => {
    expect(restAt(T([set(80, 8, true), set(60, 8), set(60, 8)], off), 0, 40)).toEqual(['8. 2 sets left.', '60 kilos for 8 reps.'])
    speak.mockClear(); _resetCueQueue()
    const st = T([set(80, 9, true), set(60, 8), set(60, 8)])
    bindCueState(() => st)
    cues.record(0, 0); beat()
    expect(said()).toEqual(['9. That’s a new best on Barbell bench press. Next one: 60 kilos.'])
  })

  test('R118: the workout\u2019s last set is answered with its reps, and nothing else is said', () => {
    const st = T([set(80, 8, true), set(80, 8, true), set(80, 8, true)])
    bindCueState(() => st)
    cues.restStarted(0, 2, 90); beat()
    const out = said()
    expect(out).toEqual(['8, 8 and 8. It moves to 82.5 kilos next time.'])
  })

  test('a rest with nothing left gets no go line', () => {
    const st = T([set(80, 8, true), set(80, 8, true), set(80, 8, true)])
    bindCueState(() => st)
    cues.restStarted(0, 2, 90); beat(); speak.mockClear()
    cues.restOver()
    expect(said()).toEqual([])
  })

  test('+15 s on a running rest fires the 10 s tick again without a new start: one call only', () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    restAt(st, 0, 90); speak.mockClear(); vi.advanceTimersByTime(20000)
    cues.restLeft(10, 90); expect(said()).toHaveLength(1)
    cues.restLeft(10, 105); expect(said()).toHaveLength(1)
  })

  test('T6: the go follows the chosen style, said by cutting off the line before it', () => {
    for (const [cueStyle, line] of [['plain', 'When you’re ready.'], ['calm', 'In your own time.'], ['drill', 'On the bar.'], ['hype', 'Let’s go!'], ['deadpan', 'Off you go, then.']]) {
      bindCueState(() => T([set(80, 8, true), set(80, 8)], { cueStyle }))
      cues.restOver()
      expect(said()).toEqual([line])
      expect(speak.mock.calls.at(-1)[1]).toMatchObject({ queue: false })
      speak.mockClear()
    }
  })

  test('the style’s ten-seconds line is not said, the plain one is', () => {
    bindCueState(() => T([set(80, 8, true), set(80, 8)], { cueStyle: 'hype' }))
    cues.restLeft(10, 30)
    expect(said()).toEqual(['10 seconds'])
  })

  test('an own clip for the end of the rest still plays in place of the go', async () => {
    const played = []
    _setClipPlayer(async clip => { played.push(clip.id); return true })
    const m = { kind: 'audio', hash: 'e'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 1 }
    bindCueState(() => T([set(80, 8, true), set(80, 8)], { sounds: [{ id: 'g1', name: 'x', m, voice: 'restOver' }] }))
    cues.restOver()
    await vi.advanceTimersByTimeAsync(0)
    expect(played).toEqual(['g1'])
    expect(said()).toEqual([])
  })

  test('the go cancels a debrief still waiting for its beat, and a line queued behind a clip', async () => {
    const st = T([set(80, 8, true), set(80, 8), set(80, 8)], off)
    bindCueState(() => st)
    cues.restStarted(0, 0, 150); cues.restOver(); beat()
    expect(said()).toEqual(['When you’re ready.'])
    speak.mockClear(); _resetCueQueue()
    _setClipPlayer(async () => true)
    const m = { kind: 'audio', hash: 'f'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 5 }
    const last = T([set(80, 8, true), set(80, 8, true), set(80, 9, true)], { more: true, sounds: [{ id: 'r1', name: 'x', m, voice: 'record' }] })
    bindCueState(() => last)
    cues.record(0, 2); beat()
    expect(said()).toEqual(['9.']) // "It moves to ..." waits behind the clip
    cues.restOver()
    await vi.advanceTimersByTimeAsync(9000)
    expect(said()).toEqual(['9.', 'When you’re ready.'])
  })

  test('style own on every set and the level "rest" keep the old lines', () => {
    const own = T([set(80, 8, true), set(80, 8)], { cueStyle: 'own', cueLines: { restOver: ['Up!'], tenLeft: ['Soon.'] } })
    bindCueState(() => own)
    cues.restStarted(0, 0, 150); vi.advanceTimersByTime(20000); cues.restLeft(10, 150); cues.restOver()
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps', 'Soon.', 'Up!'])
    speak.mockClear(); _resetCueQueue(); vi.advanceTimersByTime(20000)
    bindCueState(() => T([set(80, 8, true), set(80, 8)], { cueLevel: 'rest' }))
    cues.restStarted(0, 0, 150); vi.advanceTimersByTime(20000); cues.restLeft(10, 150); cues.restOver()
    expect(said()).toEqual(['Set 2, 80 kilos, 8 reps', 'Last set of Barbell bench press.', '10 seconds', 'Rest is over'])
  })

  test('a record on the last set with a style line or a clip: the reps, the record, then what moves next time (R109)', async () => {
    const rows = () => [set(80, 8, true), set(80, 8, true), set(80, 9, true)]
    bindCueState(() => T(rows(), { more: true, cueStyle: 'hype' }))
    cues.record(0, 2); cues.restStarted(0, 2, 150); beat()
    const first = said().slice(0, 3) // the squat's briefing follows
    expect(first[0]).toBe('9.')
    const { PACKS } = await import('./voice-styles.js')
    expect(PACKS.hype.record).toContain(first[1]) // the style's record line, in the middle
    expect(first[2]).toBe('It moves to 82.5 kilos next time.')
    speak.mockClear(); _resetCueQueue()
    const played = []
    _setClipPlayer(async clip => { played.push(clip.id); return true })
    const m = { kind: 'audio', hash: '1'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 2 }
    bindCueState(() => T(rows(), { more: true, sounds: [{ id: 'r2', name: 'x', m, voice: 'record' }] }))
    cues.record(0, 2); beat()
    expect(said()).toEqual(['9.'])
    await vi.advanceTimersByTimeAsync(6000)
    expect(played).toEqual(['r2']) // the clip, then the next-time words
    expect(said()).toEqual(['9.', 'It moves to 82.5 kilos next time.'])
  })

  // R3-2b (T2, part 2): trainer mode says less when there is less to say.
  describe('briefings that shrink, quiet rules and budgets (R3-2b)', () => {
    // A squat (done) then the bench, which has the history `last`: the rest after the squat briefs the bench.
    const briefed = (benchRows, { last, cfg = CFG, restSec = 150, extra = {} } = {}) => {
      const st = T(benchRows, { cfg, last, ...extra })
      st.active.entries = [entry(SQUAT, [set(100, 5, true)], { mode: 'reps', sets: 1, reps: 5 }, { rid: 'push' }), st.active.entries[0]]
      bindCueState(() => st); cues.restStarted(0, 0, restSec); beat()
      return said().find(l => l.startsWith('Barbell bench press.'))
    }
    const rows = (w = 80, r = 8, n = 3) => Array.from({ length: n }, () => set(w, r))

    test('R94: the same sets as last time shrink the briefing to "Same as last time."', () => {
      expect(briefed(rows())).toBe('Barbell bench press. Same as last time. 3 sets of 8 reps at 80 kilos. You have 2 minutes and 30 seconds to rest. Get everything ready.')
    })
    test('R94: a weight, reps or set count change, or a first time, keeps the full form', () => {
      expect(briefed(rows(82.5))).toMatch(/^Barbell bench press\. Last time, 80 kilos for 8 reps\. Today, 82\.5 kilos\./)
      for (const r of [rows(80, 9), rows(80, 8, 4), rows(80, 8, 2)]) { speak.mockClear(); _resetCueQueue(); expect(briefed(r)).toMatch(/Last time, 80 kilos for 8 reps\./) }
      speak.mockClear(); _resetCueQueue()
      expect(briefed(rows(), { last: [] })).not.toMatch(/Same as last time|Last time/)
    })
    test('R94: warm-ups stay in the shrunk form; "Once per rest" and a short rest keep their own briefing', () => {
      const warm = [set(40, 5, false, { phase: 'warmup' }), set(60, 3, false, { phase: 'warmup' }), ...rows()]
      expect(briefed(warm)).toMatch(/^Barbell bench press\. Same as last time\. 2 warm-up sets, building up to 60 kilos\. Then 3 sets of 8 reps at 80 kilos\./)
      speak.mockClear(); _resetCueQueue()
      expect(briefed(rows(), { restSec: 30 })).toBe('Barbell bench press. 3 sets of 8 reps at 80 kilos.')
      speak.mockClear(); _resetCueQueue()
      expect(briefed(rows(), { extra: { cueLevel: 'rest' } })).toMatch(/^Barbell bench press\. Last time, 80 kilos for 8 reps\./)
    })

    test('R94: the first exercise of the workout shrinks too, at the start', () => {
      let store = null; _setSaidStore(() => store, v => { store = v })
      bindCueState(() => T(rows())); cues.began()
      expect(said().at(-1)).toBe('Barbell bench press. Same as last time. 3 sets of 8 reps at 80 kilos.')
    })

    // Four exercises of one set each: the rest before each of the last three is a briefing.
    test('R95: the rest line is said the first time a rest length comes up, then dropped for that length, said again for a new one', () => {
      const st = T([set(80, 8)])
      st.active.entries = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((n, i) => entry('x' + i, [set(50, 5)], { mode: 'reps', sets: 1, reps: 5 }, { n, rid: 'push' }))
      bindCueState(() => st)
      const brief = (i, sec) => { speak.mockClear(); st.active.entries[i].sets[0].done = true; cues.restStarted(i, 0, sec); vi.advanceTimersByTime(sec * 1000); return said().find(l => l.startsWith(st.active.entries[i + 1].n)) }
      expect(brief(0, 150)).toMatch(/You have 2 minutes and 30 seconds to rest\./)
      expect(brief(1, 150)).not.toMatch(/You have/)
      expect(brief(2, 120)).toMatch(/You have 2 minutes to rest\./)
    })

    // Five equal sets: the debrief grows a tally, then the quiet rule trims it.
    const five = (extra = {}) => T(Array.from({ length: 5 }, () => set(80, 8)), { cfg: { ...CFG, sets: 5 }, ...off, ...extra })
    const go = (st, i, sec = 150) => { speak.mockClear(); st.active.entries[0].sets[i].done = true; cues.restStarted(0, i, sec); beat(); return said()[0] }
    test('R96 quiet rule: after two long debriefs with no event the next on-target one is the reps and the sets left', () => {
      const st = five(); bindCueState(() => st)
      expect(go(st, 0)).toBe('8. 4 sets left.')
      expect(go(st, 1)).toBe('8 and 8. 3 sets left.') // 6 words
      expect(go(st, 2)).toBe('8, 8 and 8. 2 sets left.') // 7 words
      expect(go(st, 3)).toBe('8. 1 set left.') // quiet: no tally
    })
    test('R96 quiet rule: an event between them starts the count again', () => {
      const st = five(); st.active.entries[0].sets[2].rir = 0; bindCueState(() => st) // a hard set is an event
      go(st, 0); go(st, 1)
      expect(go(st, 2)).toBe('8, and that was all of it. A longer rest is there if you want it.')
      expect(go(st, 3)).toBe('8, 8, 8 and 8. 1 set left.')
    })
    test('R96 minimal rule: a rest under 30 seconds says only the reps, but a short set keeps its next step', () => {
      const st = five(); bindCueState(() => st)
      go(st, 0, 25); speak.mockClear()
      st.active.entries[0].sets[1].done = true; cues.restStarted(0, 1, 25); beat()
      expect(said()).toEqual(['8.', '80 kilos for 8 reps.'])
      const short = T([set(80, 6, true), set(80, 8), set(80, 8)], off); bindCueState(() => short)
      speak.mockClear(); _resetCueQueue(); cues.restStarted(0, 0, 25); beat()
      expect(said()[0]).toBe('6. A longer rest is there if you want it.')
    })
    test('R115: the minimal rule keeps "It moves to ..." on the last work set', () => {
      const st = T([set(80, 8, true), set(80, 8, true), set(80, 8, true)], { more: true }); bindCueState(() => st)
      cues.restStarted(0, 2, 25); beat()
      expect(said()[0]).toBe('8. It moves to 82.5 kilos next time.')
    })
    test('R96 minimal rule: between rounds of a superset the debrief is only the reps; 90 seconds is long enough for the full one outside it', () => {
      const st = T([set(80, 8, true), set(80, 8), set(80, 8)], { more: true, ...off }); st.active.entries.forEach(e => { e.sg = 'g' })
      bindCueState(() => st); cues.restStarted(0, 0, 90); beat()
      expect(said()).toEqual(['8.'])
      speak.mockClear(); _resetCueQueue()
      st.active.entries.forEach(e => { delete e.sg })
      cues.restStarted(0, 0, 90); beat()
      expect(said()[0]).toBe('8. 2 sets left.')
    })

    // R97 per rest: a slow voice makes the same words take twice as long, so a 40 s rest (10 s of speech) cannot hold them all.
    const slow = { speechRate: 'slow' }
    const rangeRest = extra => T([set(15, 12, true), set(15, 12), set(15, 12)], { cfg: RANGE, last: [pastW(RANGE, 15, [13, 12, 12])], target: { weight: 15 }, ...extra })
    test('R97 per rest: the extra-rep invite goes first', () => {
      expect(rest(rangeRest({}), 0)[0]).toMatch(/new best at this weight/) // at the normal speed it fits
      speak.mockClear(); _resetCueQueue()
      const st = rangeRest(slow); bindCueState(() => st); cues.restStarted(0, 0, 40); beat()
      expect(said()[0]).toBe('12. 2 sets left.')
    })
    test('R97 per rest: then the stakes (the sets left stay)', () => {
      const st = T([set(80, 8, true), set(80, 8, true), set(80, 8)], slow); bindCueState(() => st)
      cues.restStarted(0, 1, 40); beat()
      expect(said()[0]).toBe('8 and 8. 1 set left.')
    })
    test('R97 per rest: then the rest offer, then "First day at this weight."; the reps and the next step are never dropped', () => {
      const st = () => T([set(80, 6, true), set(80, 8), set(80, 8)], { last: [pastW(CFG, 77.5, [8, 8, 8])], ...slow })
      const at = sec => { speak.mockClear(); _resetCueQueue(); bindCueState(st); cues.restStarted(0, 0, sec); beat(); return said()[0] }
      expect(at(60)).toBe('6. First day at this weight. A longer rest is there if you want it.') // 15 s of speech: fits
      expect(at(40)).toBe('6. First day at this weight. 2 sets left.')
      expect(at(25)).toBe('6. 2 sets left.')
      expect(at(20)).toBe('6. 2 sets left.') // still over, and kept
    })
    test('R97 per rest: a briefing, the numbers and a note are never dropped', () => {
      const st = T([set(80, 8, true), set(80, 8), set(80, 8)], slow); bindCueState(() => st)
      cues.restStarted(0, 0, 40); beat()
      expect(said()).toEqual(['8. 2 sets left.', '80 kilos for 8 reps.'])
    })

    test('R97 per workout: once 450 words have been said, a debrief is the reps and the sets left only', () => {
      const filler = Array.from({ length: 6 }, (_, i) => entry('x' + i, [set(50, 5)], { mode: 'reps', sets: 1, reps: 5, note: ('word '.repeat(89) + 'word.') }, { n: 'Lift ' + 'ABCDEF'[i], rid: 'push' }))
      const st = T([set(80, 8), set(80, 8), set(80, 8)], { readNotes: true, ...off })
      st.active.entries = [...filler, st.active.entries[0]]
      bindCueState(() => st)
      for (let i = 0; i < 6; i++) { st.active.entries[i].sets[0].done = true; cues.restStarted(i, 0, 150); vi.advanceTimersByTime(150000) }
      expect(said().join(' ').split(/\s+/).length).toBeGreaterThan(450)
      speak.mockClear()
      const bench = st.active.entries[6]
      bench.sets[0].done = true; cues.restStarted(6, 0, 150); vi.advanceTimersByTime(150000)
      bench.sets[1].done = true; speak.mockClear(); cues.restStarted(6, 1, 150); vi.advanceTimersByTime(150000)
      expect(said()[0]).toBe('8. 1 set left.') // the tally ("8 and 8.") is gone
    })
  })

  test('the Natural voice prepares the go line in trainer mode only', () => {
    h.voice = 'natural:af_heart'
    bindCueState(() => T([set(80, 8)]))
    cues.prepareFixed()
    expect(prepareNative.mock.calls[0][0]).toContain('When you’re ready.')
    prepareNative.mockClear()
    bindCueState(() => T([set(80, 8)], { cueLevel: 'rest' }))
    cues.prepareFixed()
    expect(prepareNative.mock.calls[0][0]).not.toContain('When you’re ready.')
  })
})

describe('the start line and the recap (#1393)', () => {
  const said = () => speak.mock.calls.map(c => c[0])
  const rows = () => [set(80, 8, true, { at: 5 }), set(80, 8, true, { at: 6 }), set(80, 8)]
  const st = (extra = {}) => ({ ...S([entry(BENCH, rows(), { mode: 'reps' })], extra), workouts: [] })
  const w = (start = new Date('2026-01-05T10:00:00').getTime()) => ({ start, end: start + 30 * 60000, d: '2026-01-05', entries: [{ id: BENCH, sets: rows().map(x => ({ ...x, done: true })) }], prs: [] })
  let store
  const memory = () => { store = null; _setSaidStore(() => store, v => { store = v }) }

  test('an auto-ended workout gets the length only: no recap, no plan line', () => {
    memory()
    const s = { ...st(), routines: [{ id: 'p', name: 'Push', ex: [{ id: BENCH }] }], week: { 1: ['p'], 2: ['p'], 3: ['p'], 4: ['p'], 5: ['p'], 6: ['p'], 0: ['p'] }, dayPlan: {} }
    bindCueState(() => s)
    cues.finished(s, { ...w(), autoEnded: 'idle' })
    expect(said()).toEqual(['Done in 30 minutes.'])
  })
  test('a voice that throws cannot make the finish throw', () => {
    memory()
    const s = st(); bindCueState(() => s)
    speak.mockImplementation(() => { throw new Error('speech down') })
    try { expect(() => cues.finished(s, w())).not.toThrow() } finally { speak.mockReset() }
  })
  const pair = start => () => ({ unit: 'kg', spokenCues: true, readNotes: true, workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id: BENCH, sets: [set(80, 8, true)] }] }], active: { cur: 0, start, entries: [
    { id: SQUAT, target: { mode: 'reps' }, sets: [{ w: 100, r: 5, done: true, at: 5 }] },
    { id: BENCH, target: { mode: 'reps', note: 'Elbows tucked.' }, sets: [{ w: 80, r: 8, done: false }] }] } })
  test('state from a discarded workout does not leak into the next one, begun on a watch (no began call)', () => {
    memory()
    bindCueState(pair(1)); cues.restStarted(0, 0, 90)
    expect(said().join(' ')).toMatch(/Last time/)
    expect(said()).toContain('Elbows tucked.')
    speak.mockClear() // no reset: the new workout's own id drops the old markers
    bindCueState(pair(2)); cues.restStarted(0, 0, 90) // workout 1 was discarded, no finished call
    expect(said().join(' ')).toMatch(/Last time/)
    expect(said()).toContain('Elbows tucked.')
  })
  test('the briefed marker is dropped with the workout', () => {
    memory()
    bindCueState(pair(1)); cues.restStarted(0, 0, 90) // bench is briefed: its movedOn line stays quiet
    speak.mockClear(); cues.movedOn(0)
    expect(said().join(' ')).not.toMatch(/Last time/)
    speak.mockClear()
    bindCueState(pair(2)); cues.movedOn(0)
    expect(said().join(' ')).toMatch(/Last time/)
  })
  test('the record and news markers are dropped with the workout', () => {
    memory()
    const lone = start => () => ({ ...pair(start)(), readNotes: false })
    bindCueState(lone(1)); cues.restStarted(0, 0, 90)
    const base = said(); expect(base.length).toBeGreaterThan(0)
    cues.record(0, 0) // workout 1's record and news markers are now set
    speak.mockClear()
    bindCueState(lone(2)); cues.restStarted(0, 0, 90)
    expect(said()).toEqual(base)
  })
  test('a resume moves the start but not the workout: a milestone said before is not said again', () => {
    memory()
    const s = { ...st(), workouts: [{ id: 'w0', d: '2025-12-01', start: 1, entries: [{ id: BENCH, sets: Array.from({ length: 98 }, () => set(80, 8, true)) }] }] }
    s.active.id = 'a1'; s.active.start = 1000
    bindCueState(() => s); cues.began(); speak.mockClear()
    cues.restStarted(0, 1)
    expect(said()).toContain('100 sets, all time.')
    s.active.start = 5000 // paused and resumed
    speak.mockClear()
    cues.finished(s, w(5000))
    expect(said().join(' ')).not.toMatch(/100 sets/)
  })
  test('a workout begins with the greeting, then the first set', () => {
    memory()
    const s = st(); s.active.start = 777
    bindCueState(() => s)
    cues.began()
    expect(said()).toEqual([expect.stringMatching(/Let’s get to work\.$/), expect.stringMatching(/Set 3, 80 kilos, 8 reps$/)])
    expect(JSON.parse(store).map(x => x.kind)).toEqual(expect.arrayContaining(['dayPart']))
    expect(JSON.parse(store).every(x => x.at === 777)).toBe(true)
  })
  test('the recap does not repeat a start fact', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = new Date('2026-01-07T18:00:00').getTime()
    vi.setSystemTime(now)
    try {
      memory()
      const s = { ...st(), workouts: [{ ...w(), d: '2026-01-05' }] }; s.active.start = now
      bindCueState(() => s)
      cues.began()
      expect(said().join(' ')).toMatch(/Workout 2 this week/)
      speak.mockClear()
      cues.finished(s, { ...w(now), d: '2026-01-07' })
      expect(said()).toEqual(['Done in 30 minutes. Good work.'])
    } finally { vi.useRealTimers() }
  })
  test('"Records and the end" says no start line, but says the recap', () => {
    memory()
    const s = st({ cueLevel: 'end' })
    bindCueState(() => s)
    cues.began()
    expect(said().length).toBe(1)
    speak.mockClear()
    cues.finished(s, w())
    expect(said()).toEqual(['Done in 30 minutes. Good work.'])
  })
  test('a finish that says no fact still writes a row for its workout', () => {
    memory()
    const s = st({ cueLevel: 'end' })
    bindCueState(() => s)
    cues.finished(s, w(4242))
    expect(JSON.parse(store)).toEqual([{ kind: 'none', at: 4242 }])
  })
  test('style own: no start line, no recap', () => {
    memory()
    const s = st({ cueStyle: 'own' })
    bindCueState(() => s)
    cues.began()
    expect(said().length).toBe(1)
    speak.mockClear()
    cues.finished(s, w())
    expect(speak).not.toHaveBeenCalled()
  })
  test('a finish with only warm-ups, or a backfill, says nothing', () => {
    memory()
    const warm = st(); warm.active.entries[0].sets = [set(40, 5, true, { phase: 'warmup' }), set(80, 8)]
    bindCueState(() => warm)
    cues.finished(warm, w())
    const back = st(); back.active.backfill = {}
    bindCueState(() => back)
    cues.finished(back, w())
    expect(said().length).toBe(0)
  })
  test('a milestone said mid-workout is not repeated at the finish', () => {
    memory()
    const s = { ...st(), workouts: [{ id: 'w0', d: '2025-12-01', start: 1, entries: [{ id: BENCH, sets: Array.from({ length: 98 }, () => set(80, 8, true)) }] }] }
    bindCueState(() => s)
    cues.began()
    speak.mockClear()
    cues.restStarted(0, 1)
    expect(said()).toEqual(['Set 3, 80 kilos, 8 reps', 'Last set of Barbell bench press.', '100 sets, all time.'])
    speak.mockClear()
    cues.finished(s, w())
    expect(said()).toEqual(['Done in 30 minutes. Good work.'])
  })
  test('storage that throws: the voice still speaks, said list empty', () => {
    _setSaidStore(() => { throw new Error('blocked') }, () => { throw new Error('blocked') })
    const s = st()
    bindCueState(() => s)
    cues.began()
    expect(said()[0]).toMatch(/Let’s get to work/)
    speak.mockClear()
    cues.finished(s, w())
    expect(said()).toEqual(['Done in 30 minutes. Good work.'])
  })
  test('a said list that is not a list reads as empty', () => {
    _setSaidStore(() => '{"kind":"x"}', () => {})
    bindCueState(() => st())
    cues.began()
    expect(said()[0]).toMatch(/Let’s get to work/)
  })
  test('a said list with broken entries keeps only the good ones', () => {
    _setSaidStore(() => JSON.stringify([null, { kind: 5, at: 1 }, { kind: 'weekCount', at: 'x' }, { kind: 'weekCount', at: 3 }]), () => {})
    bindCueState(() => st())
    cues.began()
    expect(said().length).toBe(2)
  })
  test('facts that throw never cost the first set or the closer', () => {
    memory()
    const s = { ...st(), workouts: 'broken' }
    bindCueState(() => s)
    cues.began()
    expect(said()).toEqual(['Barbell bench press. Set 3, 80 kilos, 8 reps'])
    speak.mockClear()
    cues.finished(s, w())
    expect(said()).toEqual(['Done in 30 minutes.'])
  })
  // R98, R99: trainer mode's finish. Wednesday 2026-11-18, the week's first workout, a weekly habit, a target of 3 a week.
  describe('the finish in trainer mode (R3-2b)', () => {
    const NOW = new Date('2026-11-18T10:00:00').getTime()
    const done = d => ({ id: 'w' + d, d, routineIds: ['p'], start: Date.parse(d + 'T18:00:00'), end: Date.parse(d + 'T19:00:00'), entries: [{ id: BENCH, sets: [1, 2, 3].map(at => set(80, 8, true, { at })) }], prs: [] }) // the same sets as today's, so no week total
    const fin = (days, extra = {}) => {
      memory()
      const s = { ...st({ cueLevel: 'every', routines: [{ id: 'p', name: 'Push', ex: [{ id: BENCH }] }], week: { 1: ['p'], 3: ['p'], 5: ['p'] }, dayPlan: {}, ...extra }), workouts: days.map(done) }
      s.active.start = NOW; s.active.id = 'f1'
      bindCueState(() => s)
      cues.finished(s, { ...w(NOW), routineIds: ['p'], d: '2026-11-18', start: NOW - 30 * 60000, end: NOW })
      return said()[0]
    }
    const WEEKLY = ['2026-10-21', '2026-10-28', '2026-11-04', '2026-11-11'] // under 10 tonnes lifted in all, so no milestone
    test('R98: streak and weekLeft both true: only the better ranked is said, and the other is not noted', () => {
      const text = fin(WEEKLY)
      expect(text).toMatch(/weeks in a row/)
      expect(text).not.toMatch(/more to hit your week/)
      expect(JSON.parse(store).map(x => x.kind)).not.toContain('weekLeft')
      speak.mockClear()
      expect(fin(WEEKLY, { cueLevel: 'rest' })).toMatch(/weeks in a row\. \d more to hit your week/) // "Once per rest" keeps both
    })
    test('R98: the closer is one of three, and the said list keeps it as its own kind', () => {
      const text = fin(WEEKLY)
      expect(text).toMatch(/(Good work|Well done today|Nice work today)\.$/)
      expect(JSON.parse(store).find(x => x.kind === 'closer')).toMatchObject({ n: expect.stringMatching(/ today\.$|^Good work\.$/) })
    })
    test('R99: after a gap of 14 days or more there is no streak line; after 10 days there may be', () => {
      expect(fin(['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02'])).not.toMatch(/in a row/) // 16 days
      speak.mockClear()
      expect(fin(['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-08'])).toMatch(/weeks in a row/) // 10 days
      speak.mockClear()
      expect(fin(['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02'], { cueLevel: 'rest' })).toMatch(/in a row/) // "Once per rest" is unchanged
    })
  })
})

// #1393 5.6b: the exercise briefing.
describe('the weekly plan (R2-3)', () => {
  const said = () => speak.mock.calls.map(c => c[0])
  const ROUT = [['p', 'Push'], ['lb', 'Legs B'], ['pa', 'Pull A'], ['la', 'Legs A']].map(([id, name]) => ({ id, name, ex: [{ id: BENCH }] }))
  const done = (iso, id) => ({ d: iso, start: new Date(`${iso}T10:00:00`).getTime(), routineId: id, entries: [{ id: BENCH, sets: [set(80, 8, true)] }] })
  const WED = new Date('2026-11-18T18:30:00').getTime()
  let store
  const memory = () => { store = null; _setSaidStore(() => store, v => { store = v }) }
  const wed = (extra = {}, week = { 1: ['p'], 2: ['lb'], 3: ['pa'], 5: ['la'] }) => {
    const s = { ...S([entry(BENCH, [set(80, 8, true, { at: 5 }), set(80, 8)], { mode: 'reps' })], extra), routines: ROUT, week, dayPlan: {}, workouts: [done('2026-11-16', 'p'), done('2026-11-17', 'lb')] }
    s.active = { ...s.active, start: WED, routineIds: ['pa'] }
    return s
  }
  const w = { start: WED, end: WED + 40 * 60000, d: '2026-11-18', routineIds: ['pa'], entries: [{ id: BENCH, sets: [set(80, 8, true)] }], prs: [] }
  const withClock = fn => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(WED); try { fn() } finally { vi.useRealTimers() } }

  test('Wednesday, Pull A: the start names the session, the finish says tomorrow is a rest day, and the count is not repeated', () => withClock(() => {
    memory()
    const s = wed(); bindCueState(() => s)
    cues.began()
    expect(said()[0]).toBe('Good evening. Welcome to Pull A, workout 3 of 4 this week.')
    speak.mockClear()
    cues.finished(s, w)
    expect(said()).toEqual(['Done in 40 minutes. 1 more to hit your week. Tomorrow is a rest day. Good work.'])
  }))
  test('a pause and resume moves the start: the finish still does not repeat the count', () => withClock(() => {
    memory()
    const s = wed(); s.active.id = 'a1'; bindCueState(() => s)
    cues.began()
    s.active.start = WED + 600000 // resumed after ten minutes
    speak.mockClear()
    cues.finished(s, { ...w, start: WED + 600000, end: WED + 40 * 60000 + 600000 })
    expect(said()).toEqual(['Done in 40 minutes. 1 more to hit your week. Tomorrow is a rest day. Good work.'])
  }))
  test('Thursday is a routine: Tomorrow: Legs A.', () => withClock(() => {
    memory()
    const s = wed({}, { 1: ['p'], 2: ['lb'], 3: ['pa'], 4: ['la'] }); bindCueState(() => s)
    cues.finished(s, w)
    expect(said()[0]).toBe('Done in 40 minutes. 1 more to hit your week. Workout 3 this week. Tomorrow: Legs A. Good work.')
  }))
  test('a free workout is counted without a name', () => withClock(() => {
    memory()
    const s = wed(); s.active.routineIds = undefined; bindCueState(() => s)
    cues.began()
    expect(said()[0]).toBe('Good evening. Workout 3 of 4 this week.')
  }))
  test('"Records and the end": no start line, the finish still says what is next', () => withClock(() => {
    memory()
    const s = wed({ cueLevel: 'end' }); bindCueState(() => s)
    cues.began()
    expect(said().length).toBe(1)
    speak.mockClear()
    cues.finished(s, w)
    expect(said()).toEqual(['Done in 40 minutes. 1 more to hit your week. Workout 3 this week. Tomorrow is a rest day. Good work.'])
  }))
  test('no plan: no plan line at the finish, the plain greeting at the start', () => withClock(() => {
    memory()
    const s = wed({}, {}); s.workouts = []; bindCueState(() => s)
    cues.began()
    expect(said()[0]).toBe('Good evening. Let’s get to work.')
    speak.mockClear()
    cues.finished(s, w)
    expect(said()).toEqual(['Done in 40 minutes. Good work.'])
  }))
  test('the 4th of 4: week done, then the next line, then the closer', () => withClock(() => {
    memory()
    const s = wed(); s.workouts.push(done('2026-11-17', 'p')); bindCueState(() => s)
    cues.finished(s, w)
    expect(said()[0]).toBe('Done in 40 minutes. Workout 4 this week. That’s your week done. Tomorrow is a rest day. Well earned. Enjoy it.')
  }))
})

describe('talk where it is earned (R2-4)', () => {
  const said = () => speak.mock.calls.map(c => c[0])
  const WED = new Date('2026-11-18T18:30:00').getTime()
  const day = (d, entries = []) => ({ d, start: new Date(`${d}T10:00:00`).getTime(), entries })
  const lift = (kg, d) => day(d, [{ id: BENCH, sets: [set(kg, 5, true)] }])
  // 99 workouts saved; the lifter trained on the Wednesday of each of the last 3 weeks, so the streak is 3 before today's.
  const saved = () => [...Array.from({ length: 96 }, (_, i) => day(`2026-01-${String(1 + (i % 28)).padStart(2, '0')}`)), lift(100, '2026-10-28'), lift(105, '2026-11-04'), lift(110, '2026-11-11')]
  const bench = (start, extra = {}) => ({ ...S([entry(BENCH, [set(80, 8, true, { at: 5 }), set(80, 8)], { mode: 'reps' })], extra), workouts: saved(), week: {}, dayPlan: {}, routines: [], active: { cur: 0, start, entries: [entry(BENCH, [set(80, 8, true, { at: 5 }), set(80, 8)], { mode: 'reps' })] } })
  const fin = (start, extra = {}) => ({ start, end: start + 40 * 60000, d: new Date(start).toISOString().slice(0, 10), entries: [{ id: BENCH, sets: [set(10, 1, true)] }], prs: [], ...extra })
  let store
  const memory = () => { store = null; _setSaidStore(() => store, v => { store = v }) }
  const at = (t, fn) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(t); try { fn() } finally { vi.useRealTimers() } }

  test('a rising trend, a streak and the 100th workout: the start says the trend, the finish says the counts', () => at(WED, () => {
    memory()
    const s = bench(WED); bindCueState(() => s)
    cues.began()
    expect(said()[0]).toMatch(/^Good evening\. Let’s get to work\. Your estimated max on .* is up \d+ kilos? over 4 weeks\.$/)
    speak.mockClear()
    cues.finished(s, fin(WED))
    expect(said()[0]).toContain('Workout number 100.')
    expect(said()[0]).toContain('4 weeks in a row.')
  }))

  test('the same trend number three days later is not said again', () => {
    memory()
    const first = bench(WED)
    at(WED, () => { bindCueState(() => first); cues.began() })
    expect(said()[0]).toMatch(/over 4 weeks/)
    speak.mockClear()
    const later = WED + 3 * 86400000
    at(later, () => { const s = bench(later); bindCueState(() => s); cues.began() })
    expect(said()[0]).not.toMatch(/over 4 weeks/)
  })

  test('a stored said list cools a fact only through its valid entries', () => at(WED, () => {
    const finishWith = list => { store = list; _setSaidStore(() => store, () => {}); speak.mockClear(); const s = bench(WED); bindCueState(() => s); cues.finished(s, fin(WED)); return /in a row/.test(said().join(' ')) }
    const hit = at => ({ kind: 'streak', at })
    expect(finishWith(null)).toBe(true) // nothing stored: the streak is said
    expect(finishWith(JSON.stringify([hit(1), hit(2), hit(3)]))).toBe(false) // said at each of the last 3 workouts: cooled
    expect(finishWith(JSON.stringify([hit(1), hit(2), { kind: 'streak', at: 'x' }, null, { kind: 5, at: 3 }]))).toBe(true) // broken entries cool nothing
  }))

  test('a record day says the record closer, a plain finish keeps the style\'s', () => at(WED, () => {
    memory()
    const s = bench(WED, { cueStyle: 'calm' }); bindCueState(() => s)
    cues.finished(s, fin(WED, { prs: [BENCH] }))
    expect(said()[0]).toMatch(/A new best on .* today\..* A day for the record books\. Good work\.$/)
    speak.mockClear()
    cues.finished(s, fin(WED + 3600000))
    expect(said()[0]).toMatch(/Well done\. Rest well\.$/)
  }))
})

describe('the exercise briefing (#1393)', () => {
  afterEach(() => { _resetCueQueue(); _resetPicks(); _setLangState('en', {}, null, null) })
  const said = () => speak.mock.calls.map(c => c[0])
  const BN = 'u-bench', RW = 'u-row'
  const warm = (w, r) => set(w, r, false, { phase: 'warmup' })
  const bench = (rows, extra = {}) => entry(BN, rows, { mode: 'reps', sets: 3, reps: 8 }, { n: 'Bench Press', ...extra })
  const row = (rows, extra = {}) => entry(RW, rows, { mode: 'reps' }, { n: 'Row', ...extra })
  const past = (id, rows) => ({ workouts: [{ id: 'w0', d: '2026-01-01', entries: [{ id, sets: rows.map(([w, r]) => set(w, r, true)) }] }] })

  test('a lower-case exercise name is spoken with a capital', () => {
    const s = S([entry(BN, [set(80, 8), set(80, 8), set(80, 8)], { mode: 'reps', sets: 3, reps: 8 }, { n: 'barbell bench press' })])
    expect(briefingText(s, { idx: 0, i: 0 })).toMatch(/^Barbell bench press\. /)
  })

  test('first exercise with warm-ups and a last time', () => {
    const s = { ...S([bench([warm(40, 5), warm(60, 3), set(80, 8), set(80, 8), set(80, 8)])], { cueStyle: 'own' }), ...past(BN, [[80, 8]]) }
    expect(briefingText(s, { idx: 0, i: 0 })).toBe('Bench Press. Last time, 80 kilos for 8 reps. 2 warm-up sets, building up to 60 kilos. Then 3 sets of 8 reps at 80 kilos.')
  })
  test('sets that change', () => {
    const s = S([bench([set(80, 8), set(82.5, 6), set(85, 4)])])
    expect(briefingText(s, { idx: 0, i: 0 })).toBe('Bench Press. 3 sets, starting with 80 kilos for 8 reps.')
  })
  test('a Japanese briefing ends the name with its own stop', async () => {
    const { _setLangState } = await import('./i18n-core.js')
    _setLangState('ja', (await import('../locales/ja.js')).default, null, null)
    try { expect(briefingText(S([bench([set(80, 8), set(80, 8), set(80, 8)])]), { idx: 0, i: 0 })).toMatch(/^[^。.]+。/) } finally { _setLangState('en', {}, null, null) }
  })
  test('no warm-ups, no last time', () => {
    expect(briefingText(S([bench([set(80, 8), set(80, 8), set(80, 8)])]), { idx: 0, i: 0 })).toBe('Bench Press. 3 sets of 8 reps at 80 kilos.')
  })
  test('pounds, per side and a timed hold use the set line’s words', () => {
    const lb = S([bench([set(185, 5), set(185, 5)])], { unit: 'lb' })
    expect(briefingText(lb, { idx: 0, i: 0 })).toBe('Bench Press. 2 sets of 5 reps at 185 pounds.')
    const side = S([entry(BN, [{ w: 20, done: false, sides: { L: { r: 10, done: false }, R: { r: 10, done: false } } }], { mode: 'reps' }, { n: 'Split Squat' })])
    expect(briefingText(side, { idx: 0, i: 0 })).toBe('Split Squat. 1 set of 10 reps per side at 20 kilos.')
    const hold = S([entry('u-plank', [{ w: 0, sec: 30, done: false }, { w: 0, sec: 30, done: false }], { mode: 'time' }, { n: 'Plank' })])
    expect(briefingText(hold, { idx: 0, i: 0 })).toBe('Plank. 2 sets of 30 seconds.')
  })
  test('the second set of an exercise gets no briefing', () => {
    expect(briefingText(S([bench([set(80, 8, true), set(80, 8)])]), { idx: 0, i: 1 })).toBe('')
  })
  test('a superset is briefed once, with the rest', () => {
    const e = () => S([bench([set(80, 8), set(80, 8)], { sg: 'g' }), row([set(60, 10), set(60, 10)], { sg: 'g' })])
    expect(briefingText(e(), { idx: 0, i: 0 }, { restSec: 60 })).toBe('Now a superset: Bench Press and Row. 2 rounds. Bench Press, 80 kilos for 8 reps. Row, 60 kilos for 10 reps. You have 1 minute to rest. Get everything ready.')
    expect(briefingText(e(), { idx: 0, i: 0 }, { restSec: 90 })).toMatch(/You have 1 minute and 30 seconds to rest\./)
    expect(briefingText(e(), { idx: 0, i: 0 })).not.toMatch(/rest/)
    const half = e(); half.active.entries[0].sets[0].done = true
    expect(briefingText(half, { idx: 1, i: 0 })).toBe('')
    const c = e(); c.active.entries.forEach(x => { x.sgCircuit = { mode: 'circuit' } })
    expect(briefingText(c, { idx: 0, i: 0 })).toMatch(/^Now a circuit: /)
  })
  test('began briefs the first exercise after the start line, even in style own', () => {
    const s = { ...S([bench([set(80, 8), set(80, 8), set(80, 8)])], { cueStyle: 'own' }), workouts: [] }
    bindCueState(() => s)
    cues.began()
    expect(said()).toEqual(['Bench Press. 3 sets of 8 reps at 80 kilos.'])
  })
  test('a rest before a new exercise: outcome, milestone, then the briefing', () => {
    const s = { ...S([bench([set(80, 9, true, { at: 5 }), set(80, 9, true, { at: 6 })], { target: { mode: 'reps', sets: 2, reps: 8 } }), row([set(60, 10), set(60, 10)])]), ...past(BN, [[80, 8], [80, 8]]) }
    s.workouts.push({ id: 'w1', d: '2025-12-01', start: 1, entries: [{ id: 'u-filler', sets: Array.from({ length: 96 }, () => set(50, 5, true)) }] })
    s.workouts.forEach(w => { w.start = 1 }); s.active.start = 2
    bindCueState(() => s)
    cues.restStarted(0, 1, 90)
    expect(said()).toEqual(['1 rep more than last time.', '100 sets, all time.', 'Row. 2 sets of 10 reps at 60 kilos. You have 1 minute and 30 seconds to rest. Get everything ready.'])
  })
  test('a restarted rest does not brief again, and "once per rest" adds no style line after a briefing', () => {
    const s = S([bench([set(80, 8, true)]), row([set(60, 10), set(60, 10)])], { cueStyle: 'calm' })
    bindCueState(() => s)
    cues.restStarted(0, 0, 60)
    expect(said()).toEqual([expect.stringMatching(/^Row\. 2 sets of 10 reps at 60 kilos\. You have 1 minute/)])
    speak.mockClear()
    cues.restStarted(0, 0, 75)
    expect(said()[0]).toBe('Row. Set 1, 60 kilos, 10 reps')
  })
  test('an exercise already under way (ticked out of order) is not briefed', () => {
    expect(briefingText(S([bench([set(80, 8), set(80, 8, true)])]), { idx: 0, i: 0 })).toBe('')
  })
  test('a rest within an exercise keeps the set line; "end" keeps it for a new exercise', () => {
    const s = S([bench([set(80, 8, true), set(80, 8)])])
    bindCueState(() => s)
    cues.restStarted(0, 0, 60)
    expect(said()[0]).toBe('Set 2, 80 kilos, 8 reps')
    speak.mockClear()
    const e = S([bench([set(80, 8, true)]), row([set(60, 10)])], { cueLevel: 'end' })
    bindCueState(() => e)
    cues.restStarted(0, 0, 60)
    expect(said()).toEqual(['Row. Set 1, 60 kilos, 10 reps'])
  })
  describe('counts, empty parts, today and the rest (R2-2)', () => {
    const E = (id, n, target, rows, extra = {}) => entry(id, rows, target, { n, ...extra })
    test('a timed per-side exercise counts a pair as one set and says per side', () => {
      const rows = Array.from({ length: 6 }, (_, i) => ({ sec: 30, w: 0, done: false, side: i % 2 ? 'R' : 'L' }))
      const e = E('u-sp', 'Side plank', { mode: 'time', sec: 30, side: true }, rows)
      expect(briefingText(S([e]), { idx: 0, i: 0 })).toBe('Side plank. 3 sets of 30 seconds per side.')
      expect(setCueText(S([e]), e, 2)).toBe('Set 2, 30 seconds per side')
    })
    test('a distance exercise says metres, and a row with nothing says only the count', () => {
      const carry = E('u-carry', 'Farmer carry', { mode: 'distance', m: 20 }, [{ m: 20, w: 0, done: false }, { m: 20, w: 0, done: false }])
      expect(briefingText(S([carry]), { idx: 0, i: 0 })).toBe('Farmer carry. 2 sets of 20 metres.')
      const blank = E('u-pull', 'Pull-up', { mode: 'reps' }, [{ w: 0, r: '', done: false }, { w: 0, r: '', done: false }])
      expect(briefingText(S([blank]), { idx: 0, i: 0 })).toBe('Pull-up. 2 sets.')
      const ramp = E('u-pull', 'Pull-up', { mode: 'reps' }, [{ w: 0, r: '', done: false }, { w: 0, r: 5, done: false }])
      expect(briefingText(S([ramp]), { idx: 0, i: 0 })).not.toMatch(/ \.|, \./)
    })
    test('a superset member with nothing typed says its name only, and the rounds are said', () => {
      const a = E('u-pull', 'Pull-up', { mode: 'reps' }, [set(0, ''), set(0, ''), set(0, '')], { sg: 'g' })
      const b = bench([set(80, 8), set(80, 8), set(80, 8)], { sg: 'g' })
      const text = briefingText(S([a, b]), { idx: 0, i: 0 }, { restSec: 150 })
      expect(text).toBe('Now a superset: Pull-up and Bench Press. 3 rounds. Pull-up. Bench Press, 80 kilos for 8 reps. You have 2 minutes and 30 seconds to rest. Get everything ready.')
      expect(text).not.toMatch(/, \./)
      const circuit = (cfg, x = a, y = b) => S([{ ...x, sgCircuit: cfg }, { ...y, sgCircuit: cfg }])
      expect(briefingText(circuit({ mode: 'circuit', rounds: 4 }), { idx: 0, i: 0 })).toMatch(/^Now a circuit: Pull-up and Bench Press\. 4 rounds\. /)
      expect(briefingText(circuit({ mode: 'amrap', cap: 600 }), { idx: 0, i: 0 })).toMatch(/^Now a circuit: Pull-up and Bench Press\. Pull-up\./)
      expect(briefingText(circuit({ mode: 'emom', every: 60, count: 10 }), { idx: 0, i: 0 })).not.toMatch(/round/)
    })
    test('a first row with nothing, later rows with an amount: starting with the first that says something', () => {
      const ramp = E('u-pull', 'Pull-up', { mode: 'reps' }, [{ w: 0, r: '', done: false }, { w: 0, r: 5, done: false }])
      expect(briefingText(S([ramp]), { idx: 0, i: 0 })).toBe('Pull-up. 2 sets, starting with 5 reps.')
    })
    test('cardio with no minutes says only the count', () => {
      const run = E('u-run', 'Run', { mode: 'cardio' }, [{ min: 0, done: false }])
      expect(briefingText(S([run]), { idx: 0, i: 0 })).toBe('Run. 1 set.')
    })
    test('today’s weight is said after last time when it differs, and not twice', () => {
      const s = { ...S([bench([warm(40, 5), warm(60, 3), set(82.5, 8), set(82.5, 8), set(82.5, 8)])]), ...past(BN, [[80, 8]]) }
      expect(briefingText(s, { idx: 0, i: 0 })).toBe('Bench Press. Last time, 80 kilos for 8 reps. Today, 82.5 kilos. 2 warm-up sets, building up to 60 kilos. Then 3 sets of 8 reps.')
      const same = { ...S([bench([set(80, 8), set(80, 8)])]), ...past(BN, [[80, 8]]) }
      expect(briefingText(same, { idx: 0, i: 0 })).toBe('Bench Press. Last time, 80 kilos for 8 reps. Then 2 sets of 8 reps at 80 kilos.')
    })
    test('under 45 seconds of rest: the name, the sets and the weight', () => {
      const s = { ...S([bench([warm(40, 5), set(82.5, 8), set(82.5, 8), set(82.5, 8)])]), ...past(BN, [[80, 8]]) }
      expect(briefingText(s, { idx: 0, i: 0 }, { restSec: 30 })).toBe('Bench Press. 1 warm-up set, up to 40 kilos. Then 3 sets of 8 reps at 82.5 kilos.')
      const none = S([bench([set(82.5, 8), set(82.5, 8), set(82.5, 8)])])
      expect(briefingText(none, { idx: 0, i: 0 }, { restSec: 30 })).toBe('Bench Press. 3 sets of 8 reps at 82.5 kilos.')
      expect(briefingText(s, { idx: 0, i: 0 }, { restSec: 45 })).toMatch(/You have 45 seconds to rest/)
    })
    describe('talk against a short rest', () => {
      const LONG = 'Set the seat at four and keep the elbows tucked. Pause one second on the chest and drive up fast. Do not let the bar drift toward the face. Breathe in on the way down and hold it. Squeeze the bar hard and keep the wrists straight. Keep the feet planted and the back tight the whole time.'
      // the review's P5 fixture: a squat set just done, then a bench with a warm-up row, two work sets and a long note
      const mk = () => ({ unit: 'kg', spokenCues: true, readNotes: true, workouts: [], active: { cur: 0, start: Date.now(), entries: [
        { id: SQUAT, target: { mode: 'reps' }, sets: [{ w: 100, r: 5, done: true, at: 5 }] },
        { id: BENCH, target: { mode: 'reps', note: LONG }, sets: [{ w: 40, r: 5, done: false, phase: 'warmup' }, { w: 80, r: 8, done: false }, { w: 80, r: 8, done: false }] }] } })
      const talk = () => said().reduce((n, l) => n + speechMs(l), 0)
      const fresh = st => { bindCueState(typeof st === 'function' ? st : () => st); cues.began(); speak.mockClear() }
      test('a 30 second rest: the note is cut to the room that is left, and "10 seconds" waits behind the talk', () => {
        fresh(mk)
        cues.restStarted(0, 0, 30)
        expect(talk()).toBeLessThan(18000) // all said before the 10 seconds mark (30 s rest, less 12 s)
        expect(said()[0]).toMatch(/\. 1 warm-up set, up to 40 kilos\. Then 2 sets of 8 reps at 80 kilos\.$/)
        expect(said().length).toBe(2) // the briefing and a note cut to what is left
        cues.restLeft(10, 30)
        expect(said()).not.toContain('10 seconds')
      })
      test('a 20 second rest: no note now, it is read at the exercise’s next rest', () => {
        const s = mk()
        fresh(s)
        cues.restStarted(0, 0, 20)
        expect(said()).toHaveLength(1) // the briefing only
        s.active.entries[1].sets[0].done = true
        speak.mockClear() // no reset: the unread note is the workout's own marker
        cues.restStarted(1, 0, 90)
        expect(said().at(-1)).toMatch(/^Set the seat at four/)
      })
      test('two long sentences at a 30 second rest: the one that does not fit is dropped', () => {
        const s = mk()
        s.active.entries[1].target.note = 'A'.repeat(150) + '. ' + 'B'.repeat(150) + '.'
        fresh(s)
        cues.restStarted(0, 0, 30)
        expect(said().at(-1)).toBe('A'.repeat(150) + '.')
        expect(talk()).toBeLessThan(18000)
      })
      test('a faster voice fills the same room: the note is measured at the voice’s rate', () => {
        const st = mk(); st.speechRate = 'fast'
        st.active.entries[1].target.note = Array(30).fill('Push hard now.').join(' ')
        fresh(st); cues.restStarted(0, 0, 30)
        const [brief, note] = said()
        const room = 30000 - speechMs(brief, 1.25) - 12000
        expect(speechMs(note, 1.25)).toBeLessThan(room)
        expect(speechMs(note, 1.25)).toBeGreaterThan(room - 2000) // cut at 1x it would stop near 0.8 of the room
      })
      test('a long rest reads the note in full, and "10 seconds" is said once the queue is empty', () => {
        fresh(mk)
        cues.restStarted(0, 0, 120)
        expect(said().at(-1)).toMatch(/Keep the feet planted/)
        _resetCueQueue(); cues.restLeft(10, 120)
        expect(said().at(-1)).toBe('10 seconds')
      })
    })
  })
  describe('the final review fixes', () => {
    const filler = { id: 'w1', d: '2025-12-01', start: 1, entries: [{ id: 'u-filler', sets: Array.from({ length: 98 }, () => set(50, 5, true)) }] }
    // 98 earlier work sets plus the 2 ticked ones: the 2nd crosses 100.
    const crossing = (extra = {}, rest) => {
      const s = { ...S([bench([set(80, 8, true, { at: 5 }), set(80, 8, true, { at: 6 }), set(80, 8)]), ...(rest || [])], extra), workouts: [filler] }
      s.active.start = 2
      return s
    }
    test('the last time is said once for an exercise with warm-ups: the rest after the last warm-up does not say it again', () => {
      const s = { ...S([bench([warm(40, 5, true), warm(60, 3), set(80, 8), set(80, 8)])]), ...past(BN, [[80, 8]]) }
      bindCueState(() => s)
      cues.began()
      expect(said().filter(l => /Last time/.test(l))).toHaveLength(1)
      s.active.entries[0].sets[0].done = true; s.active.entries[0].sets[1].done = true
      speak.mockClear()
      cues.restStarted(0, 1, 60)
      expect(said().join(' ')).not.toMatch(/Last time/)
    })
    test('a milestone is said once, not again at a later rest (a warm-up rest or a manual one)', () => {
      const s = crossing()
      bindCueState(() => s)
      cues.restStarted(0, 1, 60)
      expect(said()).toContain('100 sets, all time.')
      speak.mockClear()
      cues.restStarted(0, null, 60)
      expect(said().join(' ')).not.toMatch(/all time/)
    })
    test('a milestone said in one workout is said again in the next, begun on a watch (no began call)', () => {
      const a = crossing(); a.active.id = 'a1'
      bindCueState(() => a); cues.restStarted(0, 1, 60)
      expect(said()).toContain('100 sets, all time.')
      speak.mockClear()
      const b = crossing(); b.active.id = 'a2'
      bindCueState(() => b); cues.restStarted(0, 1, 60)
      expect(said()).toContain('100 sets, all time.')
    })
    test('"Records and the end" says no milestone mid-workout', () => {
      bindCueState(() => crossing({ cueLevel: 'end' }))
      cues.restStarted(0, 1, 60)
      expect(said().join(' ')).not.toMatch(/all time/)
    })
    test('a milestone that throws costs only the milestone', () => {
      let throws = 0
      const boom = set(80, 8, true); Object.defineProperty(boom, 'at', { get() { if (new Error().stack.includes('lastTicked')) { throws++; throw new Error('boom') } return 5 } }) // only the milestone's lastTicked throws
      const s = { ...S([bench([set(80, 8, true), boom, set(80, 8)])]), workouts: [] }
      bindCueState(() => s)
      expect(() => cues.restStarted(0, 1, 60)).not.toThrow()
      expect(said()[0]).toBe('Set 3, 80 kilos, 8 reps')
      expect(throws).toBeGreaterThan(0) // the fixture really threw, so a renamed function cannot hide it
    })
    test('at a briefing rest on "rest", an own clip is skipped and the outcome line is still said', () => {
      const m = { kind: 'audio', hash: 'd'.repeat(64), mime: 'audio/wav', size: 100, width: 1, height: 1, dur: 1 }
      const s = { ...S([bench([set(80, 9, true), set(80, 9, true)]), row([set(60, 10)])], { cueLevel: 'rest', sounds: [{ id: 'k1', name: 'x', m, voice: 'restStart' }] }), ...past(BN, [[80, 8], [80, 8]]) }
      bindCueState(() => s)
      cues.restStarted(0, 1, 60)
      expect(said()).toEqual(['1 rep more than last time.', expect.stringMatching(/^Row\./)])
    })
  })
  // member B's sets has no find(): only briefingText's workRow calls it, the set line of A works.
  const broken = () => {
    const x = entry('u-x', [set(80, 8, true)], { mode: 'reps' }, { n: 'Squat' })
    const A = bench([set(80, 8), set(80, 8)], { sg: 'g' })
    const B = row([set(60, 10)], { sg: 'g' }); B.sets.find = undefined
    return { ...S([x, A, B]), ...past(BN, [[80, 8]]) }
  }
  test('a briefing that throws falls back to the set line and intro, at the start and at a rest', () => {
    const s = broken(); s.active.cur = 1
    bindCueState(() => s)
    expect(() => cues.began()).not.toThrow()
    expect(said().slice(-2)).toEqual(['Bench Press. Set 1, 80 kilos, 8 reps', 'Last time, 80 kilos for 8 reps.'])
    speak.mockClear()
    bindCueState(() => broken())
    expect(() => cues.restStarted(0, 0, 60)).not.toThrow()
    expect(said()).toEqual(['Bench Press. Set 1, 80 kilos, 8 reps', 'Last time, 80 kilos for 8 reps.'])
    // with notes on, the note is still said once after the fallback
    speak.mockClear()
    const n = { ...broken(), readNotes: true, exNotes: { [BN]: 'Elbows in.' } }
    bindCueState(() => n)
    cues.restStarted(0, 0, 60); cues.restStarted(0, 0, 60)
    expect(said().filter(l => l === 'Elbows in.')).toHaveLength(1)
  })
  describe('read my notes', () => {
    const spoken = () => said().filter(l => !/Let’s get to work\.$/.test(l)) // not the start line, at any hour
    const NOTE = 'Pause on the chest. Elbows in.'
    const withNotes = (extra = {}, entries) => ({ ...S(entries || [bench([set(80, 8), set(80, 8)]), row([set(60, 10)])], extra), ...past(BN, [[80, 8]]) })
    test('notes off by default: nothing extra said', () => {
      const s = withNotes({ exNotes: { [BN]: NOTE } })
      bindCueState(() => s)
      cues.began()
      expect(spoken()).toEqual(['Bench Press. Last time, 80 kilos for 8 reps. Then 2 sets of 8 reps at 80 kilos.'])
    })
    test('notes on: the bench note is said after "Last time...", once, not on set 2, not again after moving back', () => {
      const s = withNotes({ readNotes: true, exNotes: { [BN]: NOTE } })
      bindCueState(() => s)
      cues.began()
      expect(spoken()).toEqual(['Bench Press. Last time, 80 kilos for 8 reps. Then 2 sets of 8 reps at 80 kilos.', NOTE])
      speak.mockClear()
      s.active.entries[0].sets[0].done = true
      cues.restStarted(0, 0, 60)
      expect(spoken()).not.toContain(NOTE)
      // moving back to an exercise with nothing done: only the Set keeps it from being read again
      s.active.entries[0].sets.forEach(x => { x.done = false })
      speak.mockClear()
      cues.movedOn(1)
      expect(spoken()).not.toContain(NOTE)
      s.active.entries[1].sets[0].done = true // the next set wraps back to the bench's first
      cues.restStarted(1, 0, 60)
      expect(spoken()).not.toContain(NOTE)
    })
    test('a superset member hears its note when focus moves to it, once, and not in the next round', () => {
      const A = bench([set(80, 8, true), set(80, 8)], { sg: 'g' }), B = row([set(60, 10), set(60, 10)], { sg: 'g' })
      const s = withNotes({ readNotes: true, exNotes: { [RW]: 'Chest on the pad.' } }, [A, B])
      bindCueState(() => s)
      cues.began(); speak.mockClear() // a new workout: the notes read so far are forgotten
      cues.movedOn(0)
      expect(spoken()).toContain('Chest on the pad.')
      speak.mockClear()
      B.sets[0].done = true; A.sets[1].done = true
      cues.movedOn(0)
      expect(spoken()).not.toContain('Chest on the pad.')
    })
    test('the note comes right after the intro on level end, where there is no briefing', () => {
      const s = withNotes({ readNotes: true, cueLevel: 'end', exNotes: { [BN]: NOTE } })
      bindCueState(() => s)
      cues.began()
      expect(spoken()).toEqual(['Bench Press. Set 1, 80 kilos, 8 reps', NOTE])
    })
    test('the exercise note follows the briefing at a rest', () => {
      const s = withNotes({ readNotes: true, exNotes: { [RW]: 'Chest on the pad.' } })
      s.active.entries[0].sets.forEach(x => { x.done = true })
      bindCueState(() => s)
      cues.restStarted(0, 1, 90)
      expect(spoken().at(-1)).toBe('Chest on the pad.')
      expect(spoken().at(-2)).toMatch(/^Row\./)
      speak.mockClear()
      cues.restStarted(0, 1, 90)
      expect(spoken()).not.toContain('Chest on the pad.')
    })
    test('the slot note wins over the exercise note, and style own and level end do not silence it', () => {
      const e = bench([set(80, 8)]); e.target.note = 'Today: tempo 3-1-1.'
      const s = withNotes({ readNotes: true, cueStyle: 'own', cueLevel: 'end', exNotes: { [BN]: NOTE } }, [e])
      bindCueState(() => s)
      cues.began()
      expect(spoken().at(-1)).toBe('Today: tempo 3-1-1.')
    })
    test('an exercise with no note says nothing extra, and a new workout reads it again', () => {
      const s = withNotes({ readNotes: true, exNotes: { [BN]: NOTE } })
      bindCueState(() => s)
      cues.began(); speak.mockClear()
      cues.began()
      expect(spoken().at(-1)).toBe(NOTE)
      const none = withNotes({ readNotes: true })
      bindCueState(() => none); speak.mockClear()
      cues.began()
      expect(spoken()).toHaveLength(1)
    })
  })
  test('a backfill is briefed at its rests (the app never calls began() for one)', () => {
    const s = S([row([set(60, 10, true)]), bench([set(80, 8), set(80, 8)])]); s.workouts = []; s.active.backfill = {}
    bindCueState(() => s)
    cues.restStarted(0, 0, 90)
    expect(said()[0]).toMatch(/^Bench Press\. 2 sets of 8 reps at 80 kilos\./)
  })
})

const { trainerLockedRestLine } = await import('./spoken-cues.js')

describe('trainer mode T4 & live fixes (#1393)', () => {
  beforeEach(() => { vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-18T10:00:00')) })
  afterEach(() => { _resetCueQueue(); _resetPicks() })
  const beat = () => vi.advanceTimersByTime(1500)
  const spoken = () => speak.mock.calls.map(c => c[0])
  const cfg = { id: BENCH, sets: 3, reps: 8, weight: 80, prog: 'linear', restSec: 150 }
  const pastBench = (w, reps) => ({
    id: 'wp', d: '2026-11-11', start: Date.parse('2026-11-11T10:00:00'), end: Date.parse('2026-11-11T11:00:00'), routineIds: ['push'], prs: [],
    entries: [{ id: BENCH, rid: 'push', target: { ...cfg, weight: w }, planned: plannedOf(cfg), sets: reps.map(r => ({ w, r, done: true })) }]
  })

  test('began() skips "Welcome to" and Set 1 skips redundant weight-jump beat after "Today, X." briefing', () => {
    const st = {
      unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'plain', week: { 1: ['push'], 3: ['push'], 5: ['push'], 6: ['push'] },
      routines: [{ id: 'push', name: 'Push', ex: [cfg] }], workouts: [pastBench(77.5, [8, 8, 8])],
      active: { id: 'a1', d: '2026-11-18', start: Date.now(), cur: 0, routineIds: ['push'], entries: [{ id: BENCH, rid: 'push', target: cfg, planned: plannedOf(cfg), sets: [set(80, 8), set(80, 8), set(80, 8)] }] }
    }
    bindCueState(() => st)
    cues.began()
    expect(spoken()[0]).toBe('Good morning. Push, workout 1 of 4 this week. Barbell bench press moves up to 80 kilos today.')
    expect(spoken()[1]).toContain('Today, 80 kilos.')
    speak.mockClear()
    st.active.entries[0].sets[0].done = true
    cues.restStarted(0, 0, 150); beat()
    expect(spoken()).toEqual(['8. 2 sets left.'])
  })

  test('superset 10s call names the next exercise after its numbers (callEx) and R119 prevents duplicate calls without forSet', () => {
    const st = {
      unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'plain', routines: [], workouts: [],
      active: {
        id: 'a1', d: '2026-11-18', start: Date.now(), cur: 0,
        entries: [
          entry(BENCH, [set(80, 8, true), set(80, 8)], { mode: 'reps' }, { sg: 'g1' }),
          entry(SQUAT, [set(60, 10), set(60, 10)], { mode: 'reps' }, { sg: 'g1' }),
        ]
      }
    }
    bindCueState(() => st)
    cues.restStarted(0, undefined, 90); beat(); speak.mockClear()
    cues.restLeft(10, 90)
    expect(spoken()).toEqual(['60 kilos for 10 reps, Barbell full squat. 10 seconds.'])
    speak.mockClear()
    cues.restLeft(10, 105)
    expect(spoken()).toEqual([])
  })

  test('trainerLockedRestLine includes next set numbers on rests >= 45s (R112)', () => {
    const st = {
      unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'calm', routines: [], workouts: [],
      active: { id: 'a1', d: '2026-11-18', start: Date.now(), cur: 0, entries: [entry(BENCH, [set(80, 8, true), set(80, 8)], { mode: 'reps' })] }
    }
    expect(trainerLockedRestLine(st, 0, 90)).toBe('80 kilos for 8 reps. In your own time.')
    expect(trainerLockedRestLine(st, 0, 30)).toBe('In your own time.')
  })

  test('deload entry never emits "It moves to X next time."', () => {
    const st = {
      unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'plain', routines: [{ id: 'push', name: 'Push', ex: [cfg] }], workouts: [pastBench(80, [8, 8, 8])],
      active: { id: 'a1', d: '2026-11-18', start: Date.now(), cur: 0, routineIds: ['push'], entries: [{ id: BENCH, rid: 'push', target: { ...cfg, weight: 60, deload: true }, planned: { kind: 'deload' }, sets: [set(60, 8, true), set(60, 8, true), set(60, 8, true)] }] }
    }
    bindCueState(() => st)
    cues.restStarted(0, 2, 0); beat()
    expect(spoken()).toEqual(['8, 8 and 8.'])
  })
})

describe('AI Coach cached voice script integration (T9)', () => {
  let putCachedVoiceScript, _setScriptStore
  beforeEach(async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-18T10:00:00'))
    ;({ putCachedVoiceScript, _setScriptStore } = await import('./voice-coach-script.js'))
    let store = null
    _setScriptStore(() => store, v => { store = v })
  })
  afterEach(() => { _resetCueQueue(); _resetPicks(); _setScriptStore() })
  const beat = () => vi.advanceTimersByTime(1500)
  const spoken = () => speak.mock.calls.map(c => c[0])
  const cfg = { id: BENCH, sets: 4, reps: 8, weight: 80, prog: 'linear', restSec: 150 }
  const routine = { id: 'push', name: 'Push', ex: [cfg] }

  test('uses personalized opener, cue, hit, beat, short, hard, record, closer when cached and falls back when cueCoach is false', () => {
    putCachedVoiceScript({
      routine, voiceStyle: 'calm', lang: 'en',
      script: {
        opener: ['{routine}. Smooth press pace today.'],
        exercises: {
          [BENCH]: {
            cue: 'Drive your heels into the floor on every press.',
            hit: ['{reps}. Steady pace. {left}', '{reps}. Controlled rhythm. {left}'],
            beat: ['{reps}. {delta}'],
            short: ['{reps}. Calm breath. {nextStep}'],
            hard: ['{reps}. Big push there. {nextStep}'],
            last: ['{reps}. Final press set next.']
          }
        },
        record: ['New milestone on {exercise}. Built steadily.'],
        closer: ['Calm finish today. Rest well.']
      }
    })
    const st = {
      unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'calm',
      week: { 1: ['push'], 3: ['push'], 5: ['push'], 6: ['push'] },
      routines: [routine], workouts: [],
      active: { id: 'a1', d: '2026-11-18', start: Date.now() - 3e6, cur: 0, routineIds: ['push'], entries: [{ id: BENCH, rid: 'push', target: cfg, planned: plannedOf(cfg), sets: [set(80, 8), set(80, 8), set(80, 8), set(80, 8)] }] }
    }
    bindCueState(() => st)
    cues.began()
    expect(spoken()[0]).toBe('Good morning. Push, workout 1 of 4 this week. Push. Smooth press pace today.')
    expect(spoken().at(-1)).toBe('Drive your heels into the floor on every press.')

    speak.mockClear()
    st.active.entries[0].sets[0] = set(80, 6, true)
    cues.restStarted(0, 0, 150); beat()
    expect(spoken()[0]).toBe('6. Calm breath. A longer rest is there if you want it.')

    speak.mockClear()
    st.active.entries[0].sets[1] = set(80, 8, true)
    cues.restStarted(0, 1, 150); beat()
    expect(spoken()[0]).toBe('8. Steady pace. 2 sets left.')

    speak.mockClear()
    st.active.entries[0].sets[2] = set(80, 8, true)
    cues.restStarted(0, 2, 150); beat()
    expect(spoken()[0]).toBe('8. Final press set next.')

    speak.mockClear()
    cues.record(0, 2); beat()
    expect(spoken()[0]).toBe('8. New milestone on Barbell bench press. Built steadily.')

    speak.mockClear()
    const wDone = { ...st.active, end: Date.now(), entries: [{ ...st.active.entries[0], sets: [set(80, 6, true), set(80, 8, true), set(80, 8, true), set(80, 8, true)] }] }
    cues.finished(st, wDone)
    expect(spoken()[0]).toMatch(/Calm finish today\. Rest well\.$/)

    // When cueCoach is false, Coach lines stop and deterministic lines take over.
    st.cueCoach = false
    speak.mockClear(); _resetCueQueue()
    cues.began()
    expect(spoken()[0]).not.toContain('Smooth press pace')
    expect(spoken()).not.toContain('Drive your heels into the floor on every press.')
  })

  test('alternates opener and closer variants across workouts and suppresses Coach short lines on minimal rests', () => {
    putCachedVoiceScript({
      routine, voiceStyle: 'calm', lang: 'en',
      script: {
        opener: ['{routine}. Variant zero.', '{routine}. Variant one.'],
        exercises: {
          [BENCH]: {
            cue: 'Drive through the floor.',
            short: ['{reps}. Long Coach recovery talk here. {nextStep}'],
            hit: ['{reps}. Keep going. {left}']
          }
        },
        record: ['New best on {exercise}.'],
        closer: ['Closer zero.', 'Closer one.']
      }
    })
    const st = {
      unit: 'kg', spokenCues: true, cueLevel: 'every', cueStyle: 'calm',
      week: { 1: ['push'], 3: ['push'], 5: ['push'] },
      routines: [routine],
      workouts: [{ id: 'w0', d: '2026-11-09' }],
      active: { id: 'a1', d: '2026-11-18', start: Date.now() - 3e6, cur: 0, routineIds: ['push'], entries: [{ id: BENCH, rid: 'push', target: cfg, planned: plannedOf(cfg), sets: [set(80, 6), set(80, 8)] }] }
    }
    bindCueState(() => st)
    cues.began()
    expect(spoken()[0]).toContain('Push. Variant one.')

    speak.mockClear()
    st.active.entries[0].sets[0] = set(80, 6, true)
    cues.restStarted(0, 0, 20); beat()
    expect(spoken()[0]).not.toContain('Long Coach recovery talk here')

    speak.mockClear()
    const wDone = { ...st.active, end: Date.now(), entries: [{ ...st.active.entries[0], sets: [set(80, 6, true), set(80, 8, true)] }] }
    cues.finished(st, wDone)
    expect(spoken()[0]).toMatch(/Closer one\.$/)
  })
})

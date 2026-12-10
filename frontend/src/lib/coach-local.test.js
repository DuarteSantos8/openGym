// The Coach on a phone with its own key: the same core the server runs, driven end to end
// here with a fake provider — payload → prompt → HTTP adapter → parser → validator → a proposal
// the apply engine accepts. Also the three things this mode has to get right on its own: the
// daily cap, the key never touching S, and a proposal surviving in the device file.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { todayISO } from './format.ts'

// The device file and the secret store are in-memory here; nativeFetch is the script.
const device = { data: null }
vi.mock('./mobile.js', () => ({
  MOBILE: true,
  readJsonFile: async () => device.data,
  writeJsonFile: async (_n, d) => { device.data = JSON.parse(JSON.stringify(d)) }
}))
const secret = { key: 'sk-test-1' }
vi.mock('./coach-secrets.js', () => ({ getApiKey: async () => secret.key, setApiKey: async v => { secret.key = v }, clearApiKey: async () => { secret.key = null } }))
const wire = { calls: [], answer: null }
vi.mock('./capacitor-fetch.js', () => ({
  nativeFetch: async (url, init) => {
    wire.calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null })
    wire.reached?.()
    const a = await (typeof wire.answer === 'function' ? wire.answer(wire.calls.length, url, init) : wire.answer)
    return { ok: a.status < 300, status: a.status, text: async () => JSON.stringify(a.body), json: async () => a.body }
  }
}))

const local = await import('./coach-local.js')
const { _resetCoachDevice, loadCoachDevice, saveCoachDevice, COACH_LIMITS } = await import('./coach-device.js')
const { applyChangeSet, markStale, planHash } = await import('./coach.js')
const { todayISO } = await import('./format.ts')
const { EXERCISES } = await import('../../../api/coach/core/library-data.js')

const EX = EXERCISES[0].id, EX2 = EXERCISES[1].id
const state = () => ({
  unit: 'kg', lang: 'en',
  routines: [{ id: 'r1', name: 'A', ex: [{ id: EX, sets: 3, reps: 8, mode: 'reps' }, { id: EX2, sets: 3, reps: 10, mode: 'reps' }] }],
  week: { 1: 'r1' }, dayPlan: {}, customEx: [], bodyweight: [], workouts: [
    { d: '2026-08-20', start: 1, end: 3600001, entries: [{ id: EX, target: { sets: 3, reps: 8 }, sets: [{ done: true, w: 40, r: 8 }, { done: true, w: 40, r: 8 }, { done: true, w: 40, r: 8 }] }] }
  ],
  coach: { consent: { agreedAt: '2026-08-01T00:00:00Z', version: 1 }, profile: null, cadence: 'off', lastReview: null, log: [], snapshots: [] }
})
const chat = content => ({ status: 200, body: { choices: [{ finish_reason: 'stop', message: { content } }] } })
const review = { coach_contract: 1, summary: 'One tweak.', evidence: { from: '2026-08-01', to: '2026-08-20', sessions: 1 },
  changes: [{ id: 'c1', type: 'sets', target: { routineId: 'r1', exId: EX }, after: 4, why: 'every set was clean' }] }

async function settle() {
  for (let i = 0; i < 200; i++) {
    const s = await local.localStatus()
    if (!s.job) return s
    await new Promise(r => setTimeout(r, 5))
  }
  throw new Error('never settled')
}

describe('the Coach on a phone with its own key', () => {
  beforeEach(async () => {
    _resetCoachDevice(); local._resetLocal()
    device.data = { mode: 'byok', provider: 'openai', model: 'gpt-t', baseUrl: null }
    wire.calls = []; wire.answer = chat(JSON.stringify(review)); secret.key = 'sk-test-1'
  })

  it('runs a review through the real pipeline and produces a proposal the apply engine accepts', async () => {
    const S = state()
    await local.localReview(S, 'shoulder')
    const s = await settle()
    expect(s.pending).toBeTruthy()
    expect(s.pending.kind).toBe('review')
    expect(s.pending.planHash).toBe(planHash(S))
    expect(s.pending.changes).toHaveLength(1)
    expect(s.pending.changes[0].before).toBe(3)   // computed server-side… which is here
    // What went on the wire: OpenAI's shape, the key as a bearer, the payload in the user turn.
    expect(wire.calls).toHaveLength(1)
    expect(wire.calls[0].url).toBe('https://api.openai.com/v1/chat/completions')
    expect(wire.calls[0].init.headers.authorization).toBe('Bearer sk-test-1')
    expect(wire.calls[0].body.model).toBe('gpt-t')
    expect(wire.calls[0].body.messages[1].content).toContain('"userNote":"shoulder"')
    // …and the proposal applies with the ordinary engine.
    const marked = markStale(s.pending, S)
    expect(marked.changes[0].status).not.toBe('stale')
    applyChangeSet(S, marked, ['c1'])
    expect(S.routines[0].ex[0].sets).toBe(4)
    expect(S.coach.snapshots).toHaveLength(1)
  })

  it('spends the single repair round when the first answer is unusable, then gives up', async () => {
    wire.answer = n => n === 1 ? chat('{"coach_contract":1,"changes":[{"id":"x","type":"teleport"}]}') : chat(JSON.stringify(review))
    await local.localReview(state())
    const s = await settle()
    expect(wire.calls).toHaveLength(2)
    expect(wire.calls[1].body.messages[1].content).toContain('teleport')   // the errors went back verbatim
    expect(s.pending.changes).toHaveLength(1)

    local._resetLocal(); wire.calls = []
    await saveCoachDevice({ pending: null })
    wire.answer = chat('not json at all')
    await local.localReview(state())
    const f = await settle()
    expect(wire.calls).toHaveLength(2)
    expect(f.pending).toBeNull()
    expect(f.lastError.errorClass).toBe('unusable')
    expect(f.lastError.detail).toMatch(/JSON|object/i)   // the validator's reason reaches the phone — there is no admin card
  })

  it('a provider refusal carries the provider’s own words, so the person holding the key can act on it', async () => {
    // A 4xx the adapter does not retry (429 would wait out two retries first); the wording is OpenAI's.
    wire.answer = { status: 404, body: { error: { message: 'The model `gpt-4o-mini-tts` does not exist or you do not have access to it.' } } }
    const seen = []
    local.setNotifier(ev => seen.push(ev))
    await local.localReview(state())
    const s = await settle()
    expect(s.lastError.errorClass).toBe('provider')
    expect(s.lastError.detail).toMatch(/^404 the model "gpt-t" is not available to this key.*: The model `gpt-4o-mini-tts` does not exist/)
    expect(seen.at(-1)).toMatchObject({ kind: 'failed', errorClass: 'provider', detail: expect.stringMatching(/does not exist/) })
    local.setNotifier(null)
  })

  it('a saved model the key cannot use is swapped for one it can, and the swap is kept (#758)', async () => {
    const { HTTP_PROVIDERS } = await import('../../../api/coach/core/providers.js')
    const next = HTTP_PROVIDERS.gemini.defaultModel
    device.data = { mode: 'byok', provider: 'gemini', model: 'gemini-2.5-pro', baseUrl: null }
    wire.answer = (n, url) => url.includes('/models?')
      ? { status: 200, body: { models: [{ name: 'models/gemini-2.5-pro' }, { name: 'models/' + next }] } }
      : url.includes('gemini-2.5-pro')
        ? { status: 404, body: { error: { message: 'This model models/gemini-2.5-pro is no longer available to new users.' } } }
        : { status: 200, body: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(review) }] } }] } }
    await local.localReview(state())
    const s = await settle()
    expect(s.lastError).toBeNull()
    expect(s.pending?.kind).toBe('review')
    expect(wire.calls.at(-1).url).toContain(`/models/${next}:streamGenerateContent`)
    expect((await loadCoachDevice()).model).toBe(next)
  })

  it('a gateway that refuses with a 400 that names nothing gets a simpler request, and the phone keeps it (#804)', async () => {
    const GENERIC = 'The request could not be processed. Please check the request parameters.'
    device.data = { mode: 'byok', provider: 'compatible', model: 'gpt-6.1-sol', baseUrl: 'https://gw.test/v1' }
    // A reasoning model behind a strict gateway: no temperature, no schema it cannot check.
    wire.answer = (n, url, init) => {
      const b = JSON.parse(init.body)
      return 'temperature' in b || b.response_format?.type === 'json_schema' ? { status: 400, body: { error: { message: GENERIC } } } : chat(JSON.stringify(review))
    }
    await local.localReview(state())
    let s = await settle()
    expect(s.lastError).toBeNull()
    expect(s.pending?.kind).toBe('review')
    const kept = (await loadCoachDevice()).compat
    expect(kept).toMatchObject({ provider: 'compatible', base: 'https://gw.test/v1', model: 'gpt-6.1-sol' })
    expect(kept.steps).toEqual(expect.arrayContaining(['json_object', 'temperature']))

    // A fresh launch: the in-memory lesson is gone, the device file still has it.
    const { rememberCompatProfile } = await import('../../../api/coach/core/adapters/http.js')
    rememberCompatProfile('compatible', { providerOptions: { compatible: { baseUrl: 'https://gw.test/v1' } } }, 'gpt-6.1-sol', [])
    local._resetLocal(); wire.calls = []
    await saveCoachDevice({ pending: null })
    await local.localReview(state())
    s = await settle()
    expect(s.lastError).toBeNull()
    expect(wire.calls).toHaveLength(1)

    // Nothing works any more: the gateway's own words reach the person holding the phone.
    local._resetLocal(); wire.calls = []
    await saveCoachDevice({ pending: null })
    wire.answer = { status: 400, body: { error: { message: GENERIC } } }
    await local.localReview(state())
    s = await settle()
    expect(s.lastError.errorClass).toBe('provider')
    expect(s.lastError.detail).toContain(GENERIC)
    expect((await loadCoachDevice()).compat).toBeNull()
  })

  it('a connection the background cut off is asked again once back in the app, with one reply (#1290)', async () => {
    const events = []
    local.setNotifier(ev => events.push(ev.kind))
    wire.answer = n => { if (n === 1) throw new Error('Software caused connection abort'); return chat(JSON.stringify(review)) }
    const S = state()
    local._appState(false)   // backgrounded right after the tap
    await local.localReview(S, '')
    await new Promise(r => setTimeout(r, 20))
    expect((await local.localStatus()).job).toBeTruthy()   // still thinking, waiting for the app
    expect(wire.calls).toHaveLength(1)
    local._appState(true)
    const s = await settle()
    expect(wire.calls).toHaveLength(2)
    expect(s.lastError).toBe(null)
    expect(s.pending.kind).toBe('review')
    expect(events).toEqual(['resumed', 'ready'])
    local.setNotifier(null)
  })

  it('a connection that drops with the app on screen is still an error, and not asked twice', async () => {
    wire.answer = () => { throw new Error('Software caused connection abort') }
    await local.localReview(state(), '')
    const s = await settle()
    expect(wire.calls).toHaveLength(1)
    expect(['cutoff', 'unreachable']).toContain(s.lastError.errorClass)
  })

  it('a 401 is an auth failure, and never a proposal', async () => {
    wire.answer = { status: 401, body: { error: { message: 'bad key' } } }
    await local.localReview(state())
    const s = await settle()
    expect(s.pending).toBeNull()
    expect(s.lastError.errorClass).toBe('auth')
  })

  it('the key never enters S, the device file, or the proposal', async () => {
    const S = state()
    await local.localReview(S)
    const s = await settle()
    expect(JSON.stringify(S)).not.toContain('sk-test-1')
    expect(JSON.stringify(device.data)).not.toContain('sk-test-1')
    expect(JSON.stringify(s.pending)).not.toContain('sk-test-1')
  })

  it('mints one 16-character pseudonym and keeps it; the payload carries it and never a name', async () => {
    await local.localReview({ ...state(), name: 'Duarte' })
    await settle()
    const first = (await loadCoachDevice()).handle
    expect(first).toHaveLength(16)
    const payload = wire.calls[0].body.messages[1].content
    expect(payload).toContain(`"profile":"${first}"`)
    expect(payload).not.toContain('Duarte')
    local._resetLocal(); await saveCoachDevice({ pending: null })
    await local.localReview(state()); await settle()
    expect((await loadCoachDevice()).handle).toBe(first)
  })

  it('refuses without consent, refuses while busy, and stops at the daily cap', async () => {
    const noConsent = state(); noConsent.coach.consent = null
    await expect(local.localReview(noConsent)).rejects.toMatchObject({ code: 'consent' })

    await local.localReview(state())
    await expect(local.localReview(state())).rejects.toMatchObject({ code: 'busy' })
    await settle()

    // The cap is keyed by the LOCAL date (todayISO), not the UTC one: in the evening in the
    // Americas the two differ, and a UTC stamp here read as yesterday's record and let the run through.
    const cap = COACH_LIMITS.daily.def
    await saveCoachDevice({ daily: { d: todayISO(), n: cap } })
    await expect(local.localReview(state())).rejects.toMatchObject({ code: 'cap' })
    expect((await local.localStatus()).cap).toEqual({ used: cap, limit: cap })
  })

  it('reads the daily cap from the device dial, and 0 is no limit', async () => {
    await saveCoachDevice({ limits: { daily: 3 }, daily: { d: todayISO(), n: 3 } })
    await expect(local.localReview(state())).rejects.toMatchObject({ code: 'cap' })
    expect((await local.localStatus()).cap).toEqual({ used: 3, limit: 3 })

    // The documented "unlimited": stored runs above any limit no longer refuse the next one.
    await saveCoachDevice({ limits: { daily: 0 } })
    await local.localReview(state())
    const s = await settle()
    expect(s.pending).toBeTruthy()
    expect(s.cap).toEqual({ used: 4, limit: 0 })
  })

  it('sends the device output-token ceiling on the wire', async () => {
    await saveCoachDevice({ limits: { maxOutputTokens: 48000 } })
    await local.localReview(state())
    await settle()
    expect(wire.calls[0].body.max_completion_tokens).toBe(48000)
  })

  it('clips free text to the device message dial, clamped to the floor', async () => {
    // Below the floor is raised to it and reported as such, both to the composer and to the clip.
    await saveCoachDevice({ limits: { maxMessageLen: 50 } })
    expect((await local.localStatus()).maxMessageLen).toBe(COACH_LIMITS.maxMessageLen.min)

    const note = 'x'.repeat(500)
    await local.localReview(state(), note)
    await settle()
    const sent = wire.calls[0].body.messages[1].content
    expect(sent).toContain('"userNote":"' + 'x'.repeat(COACH_LIMITS.maxMessageLen.min) + '"')
    expect(sent).not.toContain('x'.repeat(COACH_LIMITS.maxMessageLen.min + 1))
  })

  it('a question is clipped to the same message dial', async () => {
    await saveCoachDevice({ limits: { maxMessageLen: 2400 } })
    wire.answer = chat(JSON.stringify({ coach_contract: 1, answer: 'Yes.' }))
    await local.localAsk(state(), 'q'.repeat(3000), null)
    await settle()
    const sent = wire.calls.at(-1).body.messages[1].content
    expect(sent).toContain('q'.repeat(2400))
    expect(sent).not.toContain('q'.repeat(2401))
  })

  it('a proposal waits in the device file, expires, and is cleared by resolve', async () => {
    await local.localReview(state())
    await settle()
    expect(device.data.pending).toBeTruthy()
    await saveCoachDevice({ pending: { ...device.data.pending, expiresAt: Date.now() - 1 } })
    expect((await local.localStatus()).pending).toBeNull()
    await local.localReview(state()); await settle()
    await local.localResolve()
    expect(device.data.pending).toBeNull()
  })

  it('answers a question in words, and the review waiting beside it comes back once read (#660)', async () => {
    await local.localReview(state()); await settle()
    expect(device.data.pending.kind).toBe('review')
    wire.answer = chat(JSON.stringify({ coach_contract: 1, answer: 'Two to three minutes between heavy sets.' }))
    await local.localAsk(state(), 'how long should I rest?', null)
    const s = await settle()
    expect(s.pending.kind).toBe('ask')
    expect(s.pending.answer).toBe('Two to three minutes between heavy sets.')
    expect(s.pending.changes).toBeUndefined()
    expect(wire.calls.at(-1).body.messages[1].content).toContain('how long should I rest?')
    const askId = s.pending.id
    await local.localResolve({ id: askId, accepted: ['ask'] })
    expect(device.data.pending.kind).toBe('review')
    expect(device.data.pending.changes).toHaveLength(1)
    // The same answer resent (a retry) is about the question, not the review that came back.
    await local.localResolve({ id: askId, accepted: ['ask'] })
    expect(device.data.pending.kind).toBe('review')
    await local.localResolve()
    expect(device.data.pending).toBeNull()
  })

  it('creates a plan from an intake, and refines it against the previous bundle', async () => {
    const plan = { coach_contract: 1, opengym_plan: 1, name: 'P', summary: 's', basedOn: 'b', week: { 1: 'r1', 3: 'r2', 5: 'r1' },
      routines: [
        { id: 'r1', name: 'A', emoji: '💪', why: 'w', ex: [{ id: EX, sets: 3, mode: 'reps', reps: 8, why: 'w' }, { id: EX2, sets: 3, mode: 'reps', reps: 10, why: 'w' }, { id: EXERCISES[2].id, sets: 3, mode: 'reps', reps: 10, why: 'w' }] },
        { id: 'r2', name: 'B', emoji: '🏋️', why: 'w', ex: [{ id: EXERCISES[3].id, sets: 3, mode: 'reps', reps: 8, why: 'w' }, { id: EXERCISES[4].id, sets: 3, mode: 'reps', reps: 10, why: 'w' }, { id: EXERCISES[5].id, sets: 3, mode: 'reps', reps: 10, why: 'w' }] }
      ], customEx: [] }
    wire.answer = chat(JSON.stringify(plan))
    const S = { ...state(), routines: [], week: {} }
    await local.localPlan(S, { goal: 'muscle', daysPerWeek: 3 })
    const s = await settle()
    expect(s.pending.kind).toBe('create')
    expect(s.pending.bundle.routines).toHaveLength(2)
    expect(wire.calls[0].body.messages[1].content).toContain('"daysPerWeek":3')

    await local.localRefine(S, 'no lunges')
    const r = await settle()
    expect(r.pending.iteration).toBe(2)
    expect(wire.calls[1].body.messages[1].content).toContain('no lunges')
    expect(wire.calls[1].body.messages[1].content).toContain('"previous"')
  })

  it('disclosure says who pays and where it goes', async () => {
    const d = await local.localDisclosure()
    expect(d.payer).toBe('you')
    expect(d.host).toBe('api.openai.com')
    expect(d.categories).toEqual(['plan', 'training', 'bodyweight', 'profile', 'prefs'])
  })
})

describe('timeouts on the phone', () => {
  it('gives a local endpoint the long budget and cloud providers the short one', async () => {
    const { timeoutFor, TIMEOUT_MS, LOCAL_ENDPOINT_TIMEOUT_MS } = await import('./coach-local.js')
    expect(timeoutFor('compatible')).toBe(LOCAL_ENDPOINT_TIMEOUT_MS)
    expect(LOCAL_ENDPOINT_TIMEOUT_MS).toBeGreaterThanOrEqual(20 * 60000)
    for (const p of ['anthropic', 'openai', 'gemini']) expect(timeoutFor(p)).toBe(TIMEOUT_MS)
  })
})

describe('Ask the Coach mid-workout, on a phone with its own key', () => {
  beforeEach(async () => {
    _resetCoachDevice(); local._resetLocal()
    device.data = { mode: 'byok', provider: 'openai', model: 'gpt-t', baseUrl: null }
    wire.calls = []; secret.key = 'sk-test-1'
  })

  it('sends the running session and the exercise, and the answer waits for that workout', async () => {
    const S = state()
    const today = { name: 'A', minutes: 10, entries: [
      { id: EX, target: { sets: 3, reps: 8 }, sets: [{ done: true, w: 40, r: 8 }, { done: false, w: 40, r: 8 }, { done: false, w: 40, r: 8 }] },
      { id: EX2, target: { sets: 3, reps: 10 }, sets: [{ done: false, w: 20, r: 10 }] }
    ] }
    wire.answer = chat(JSON.stringify({ coach_contract: 1, summary: 'Short day: one set less.', changes: [{ type: 'sets', entry: 0, exId: EX, sets: 1, why: 'Ten minutes left.' }] }))
    await local.localAdapt(S, { today, entry: 0, reason: 'short', text: '10 min left', activeId: 'act-9' })
    const s = await settle()
    expect(s.pending?.kind).toBe('adapt')
    expect(s.pending.activeId).toBe('act-9')
    expect(s.pending.focus).toMatchObject({ entry: 0, exId: EX, reason: 'short' })
    expect(s.pending.changes).toEqual([expect.objectContaining({ type: 'sets', entry: 0, sets: 1, before: 2 })])
    const sent = wire.calls[0].body
    expect(sent.messages[0].content).toContain('# Task: adapt the workout in progress')
    expect(sent.messages[1].content).toContain('"focus":{"entry":0')
    expect(sent.messages[1].content).toContain('"userNote":"10 min left"')
    expect(sent.response_format?.json_schema?.schema?.properties?.changes).toBeTruthy()
    // Read: the slot gives back what was waiting before the question.
    await local.localResolve({ accepted: ['a0'] })
    expect((await local.localStatus()).pending).toBeNull()
  })
})

describe('forgetting the phone Coach mid-job', () => {
  beforeEach(async () => {
    _resetCoachDevice(); local._resetLocal()
    device.data = { mode: 'byok', provider: 'openai', model: 'gpt-t', baseUrl: null }
    wire.calls = []; secret.key = 'sk-test-1'
  })

  it('aborts an active request and discards a late answer without errors or state writes', async () => {
    let release
    wire.answer = () => new Promise(r => { release = r })
    await local.localReview(state())
    await new Promise(r => setTimeout(r, 10))
    const sig = wire.calls[0].init.signal
    expect(sig.aborted).toBe(false)
    expect((await local.localStatus()).job).toBeTruthy()

    await local.localForget()
    expect(sig.aborted).toBe(true)
    expect((await local.localStatus()).job).toBeNull()

    release(chat(JSON.stringify(review)))
    await new Promise(r => setTimeout(r, 20))
    const s = await local.localStatus()
    expect(s.job).toBeNull()
    expect(s.lastError).toBeNull()
    expect(s.pending).toBeNull()
    expect(s.last).toBeNull()
    expect((await loadCoachDevice()).reviewedAt).toBeNull()
  })

  it('keeps a new job intact when a forgotten earlier job settles later', async () => {
    const releases = []
    wire.answer = () => new Promise(r => { releases.push(r) })
    await local.localReview(state())
    await new Promise(r => setTimeout(r, 10))

    await local.localForget()
    await new Promise(r => setTimeout(r, 2))
    const second = await local.localReview(state())
    await new Promise(r => setTimeout(r, 10))
    expect(releases).toHaveLength(2)

    // First job resolves late: must not overwrite pending or clear the second job's handle.
    releases[0](chat(JSON.stringify({ ...review, summary: 'Stale answer.' })))
    await new Promise(r => setTimeout(r, 20))
    const mid = await local.localStatus()
    expect(mid.job?.id).toBe(second.job.id)
    expect(mid.pending).toBeNull()
    expect(mid.lastError).toBeNull()

    releases[1](chat(JSON.stringify({ ...review, summary: 'Fresh answer.' })))
    const s = await settle()
    expect(s.job).toBeNull()
    expect(s.lastError).toBeNull()
    expect(s.pending?.id).toBe(second.job.id)
    expect(s.pending?.summary).toBe('Fresh answer.')
    expect(s.last?.id).toBe(second.job.id)
  })
})

describe('Voice script jobs and cancellation on the phone', () => {
  beforeEach(async () => {
    _resetCoachDevice(); local._resetLocal()
    device.data = { mode: 'byok', provider: 'openai', model: 'gpt-t', baseUrl: null }
    wire.calls = []; secret.key = 'sk-test-1'
  })

  it('caps voice tokens at VOICE_MAX_TOKENS, saves failure detail, and keeps Coach chat lastError intact', async () => {
    wire.answer = { status: 400, body: { error: { message: 'chat bad request' } } }
    await local.localReview(state())
    const chatFail = await settle()
    expect(chatFail.lastError).toMatchObject({ errorClass: 'provider', detail: expect.stringMatching(/chat bad request/) })

    wire.calls = []
    wire.answer = { status: 402, body: { error: { message: 'insufficient_quota on voice' } } }
    await local.localVoice(state(), { routineId: 'r1', voiceStyle: 'calm' })
    const voiceFail = await settle()
    expect(local.VOICE_MAX_TOKENS).toBe(4096)
    expect(wire.calls[0].body.max_completion_tokens ?? wire.calls[0].body.max_tokens).toBeLessThanOrEqual(local.VOICE_MAX_TOKENS)
    expect(voiceFail.voice).toMatchObject({ outcome: 'failed', errorClass: 'quota', detail: expect.stringMatching(/insufficient_quota on voice/) })
    expect(voiceFail.lastError).toEqual(chatFail.lastError)
  })

  it('attaches routineHash on completed localVoice results', async () => {
    const { routineVoiceHash } = await import('./voice-coach-script.js')
    const S = state()
    wire.answer = chat(JSON.stringify({
      coach_contract: 1,
      opener: ['{routine}. Steady focus today.'],
      exercises: [
        { id: EX, cue: 'Brace and press.', hit: ['{reps}. Steady pace. {left}'] },
        { id: EX2, cue: 'Pull through the elbows.', hit: ['{reps}. Controlled tempo. {left}'] }
      ],
      record: ['New best on {exercise}.'],
      closer: ['Solid work today.']
    }))
    await local.localVoice(S, { routineId: 'r1', voiceStyle: 'calm' })
    const s = await settle()
    expect(s.voice).toMatchObject({
      outcome: 'ready',
      routineId: 'r1',
      voiceStyle: 'calm',
      lang: 'en',
      routineHash: routineVoiceHash(S.routines[0], 'calm', 'en')
    })
  })

  it('a voice result that arrives after Forget is not written back', async () => {
    let release
    const reached = new Promise(r => { wire.reached = r })
    wire.answer = () => new Promise(resolve => { release = () => resolve(chat(JSON.stringify({ coach_contract: 1, opener: ['Go.'], exercises: [], record: ['Best.'], closer: ['Done.'] }))) })
    await local.localVoice(state(), { routineId: 'r1', voiceStyle: 'calm' })
    await reached // the request is on the wire, so Forget really comes before its answer
    await local.localForget()
    release()
    await new Promise(r => setTimeout(r, 20))
    wire.reached = null
    expect((await local.localStatus()).voice).toBeNull()
  })

  it('a Forget during startup stops the run before it starts', async () => {
    const started = local.localVoice(state(), { routineId: 'r1', voiceStyle: 'calm' })
    await local.localForget() // runs while start() is still awaiting the daily count
    await expect(started).rejects.toMatchObject({ status: 503 })
    expect(wire.calls).toHaveLength(0)
    expect((await local.localStatus()).voice).toBeNull()
  })

  it('a second request during startup sees the slot taken, and a failed startup frees it', async () => {
    const first = local.localVoice(state(), { routineId: 'r1', voiceStyle: 'calm' }) // still awaiting the device file
    await expect(local.localReview(state())).rejects.toMatchObject({ code: 'busy' })
    await first
    local.localCancel()
    device.data = { mode: 'off' }; _resetCoachDevice()
    await expect(local.localReview(state())).rejects.toMatchObject({ code: 'off' })
    expect((await local.localStatus()).job).toBeNull()
  })

  it('localCancel clears the active job without recording a chat error', async () => {
    let release
    wire.answer = () => new Promise(resolve => { release = () => resolve(chat(JSON.stringify(review))) })
    const { job } = await local.localReview(state())
    expect((await local.localStatus()).job?.id).toBe(job.id)
    expect(local.localCancel(job.id)).toEqual({ ok: true })
    const after = await local.localStatus()
    expect(after.job).toBeNull()
    expect(after.lastError).toBeNull()
    expect(after.last).toMatchObject({ id: job.id, outcome: 'cancelled' })
    release?.()
  })
})

// What the voice would have said over 30 made-up workouts (10 weeks, a two-week gap, one with a fifth workout), through the real
// cues. Each workout is built by the app's own session builder (buildSessionEntries) from routines with real slot configs, so
// targets, warm-ups and next weights come from the progression rules; only the reps the lifter logs are scripted (SHORT).
// Two walks over the same history, the speech module mocked to record the lines:
//   Once per rest ("rest", voice-replay.expected.txt): began() at the start, restStarted() after every set (a briefing at each
//     new exercise, a milestone when a rung is crossed), record() on a record set and finished() before the save.
//   After every set ("every", voice-replay-trainer.expected.txt): the same, plus every moment the app drives inside a rest:
//     restLeft() each second, restOver() at 0. Fake timers run, so a line a cue delays by setTimeout is caught too.
// Trainer transcript, one line per spoken line, in order (parsed by voice-guardrails.test.js with one regex):
//   <date> <hh:mm:ss> <kind>[ [<exercise> <warm-up|set> <n>/<m> <weight>x<reps>/<planned>[ rir <n>] rest <sec>]]: <text>
//   kind: start | brief (a briefing or first set line) | rest (restStarted) | call (restLeft) | go (restOver) | record | finish.
//   The bracket is the set just done (reps logged / reps planned, and the effort rating when it has one) and is left out for start, brief and finish.
// The golden files are transcripts to read, not proofs: the checks below are the proof.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { isoOf } from './format.js'
import { buildSessionEntries } from './session-start.js'
import { plannedOf } from './progression.js'
import { isWarmupRow } from './workout-model.js'

vi.mock('./speech.js', () => ({ speak: vi.fn(() => Promise.resolve(true)), hush: vi.fn(), speechRateNum: () => 1, voiceOpts: () => ({ rate: 1, pitch: 1, voice: '' }) }))
vi.mock('./rest-alert.js', () => ({ prepareNative: vi.fn(() => Promise.resolve(true)) }))
const { speak } = await import('./speech.js')
const { cues, bindCueState, _setSaidStore, _resetCueQueue } = await import('./spoken-cues.js')
const { _resetPicks } = await import('./voice-styles.js')

const BENCH = '0025', SQUAT = '0043' // catalogue ids
// The slot configs: rests differ by lift (R77), the curl is a rep range on double progression.
const CFG = {
  [BENCH]: { sets: 4, reps: 8, weight: 80, prog: 'linear', restSec: 150 },
  [SQUAT]: { sets: 4, reps: 8, weight: 70, prog: 'linear', restSec: 150 },
  ohp: { sets: 4, reps: 8, weight: 40, prog: 'linear', restSec: 120 },
  rdl: { sets: 4, reps: 8, weight: 70, prog: 'linear', restSec: 120 },
  row: { sets: 4, reps: 8, weight: 50, prog: 'linear', restSec: 90 },
  curl: { sets: 4, reps: 12, repsMin: 10, weight: 15, inc: 1, prog: 'double', restSec: 40 },
  idp: { sets: 4, reps: 10, weight: 24, prog: 'linear', restSec: 90 },
  lat: { sets: 4, reps: 15, repsMin: 12, weight: 8, inc: 1, prog: 'double', restSec: 40 },
  pd: { sets: 4, reps: 10, weight: 55, prog: 'linear', restSec: 90 },
  lp: { sets: 4, reps: 10, weight: 120, prog: 'linear', restSec: 120 },
  cr: { sets: 4, reps: 12, weight: 60, prog: 'linear', restSec: 60 }
}
// Two warm-ups on a day's first lift. The free Tuesday has none: a quick top-up workout with no first-lift ramp.
const routineOf = (id, name, ids) => ({ id, name, ex: ids.map((x, i) => ({ id: x, ...CFG[x], ...(i === 0 && id !== 'free' ? { warmupSets: 2 } : {}) })) })
const ROUTINES = [routineOf('push', 'Push', [BENCH, 'ohp', 'idp', 'lat']), routineOf('pull', 'Pull A', ['row', 'pd', 'curl', 'cr']), routineOf('legs', 'Legs A', [SQUAT, 'rdl', 'lp', 'cr']), routineOf('upper', 'Upper', [BENCH, 'row', 'pd', 'curl'])]
const FREE = routineOf('free', 'Free', ['curl', 'ohp']) // the free Tuesday: no routine on the day's plan
const CUSTOM = [{ id: 'ohp', n: 'Overhead press' }, { id: 'row', n: 'Row' }, { id: 'curl', n: 'Curl' }, { id: 'rdl', n: 'Romanian deadlift' }, { id: 'idp', n: 'Incline dumbbell press' }, { id: 'lat', n: 'Lateral raise' }, { id: 'pd', n: 'Lat pulldown' }, { id: 'lp', n: 'Leg press' }, { id: 'cr', n: 'Calf raise' }]
const NAME = id => CUSTOM.find(c => c.id === id)?.n ?? { [BENCH]: 'Barbell bench press', [SQUAT]: 'Barbell full squat' }[id]
// Monday Push, Wednesday Pull A, Friday Legs A, Saturday Upper (getDay numbers); a 4-a-week target.
const WEEK = { 1: ['push'], 3: ['pull'], 5: ['legs'], 6: ['upper'] }
const BY_OFFSET = { 0: 'push', 2: 'pull', 4: 'legs', 5: 'upper' } // days from Monday; 1 (Tuesday) is a free workout
// The reps the lifter logs below the plan: { lift: { nth session of it in the walk: { nth work set: reps } } }.
// The overhead press is short on its first day at a new weight (its 3rd session) and short again at the same weight (the 4th).
const SHORT = { ohp: { 3: { 2: 6 }, 4: { 2: 6 } } }
// Effort ratings (reps in reserve) the lifter logs: the squat's last work set every session, and one hard set (0) on a Romanian deadlift.
const RIR = { [SQUAT]: { all: { 4: 2 } }, rdl: { 3: { 2: 0 } } }

const at = (day, hour) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 5).getTime()

// 80 older workouts, four a week for the 20 weeks before the walk, so the 100th falls inside it. Same lifts as the configs.
const OLD = { [BENCH]: [60, 8], [SQUAT]: [70, 8], ohp: [35, 8], rdl: [70, 8], row: [45, 8], curl: [14, 12], idp: [22, 10], lat: [7, 15], pd: [50, 10], lp: [110, 10], cr: [55, 12] } // weight, reps
let oldBench = 0
const older = Array.from({ length: 80 }, (_, i) => {
  const rid = BY_OFFSET[[0, 2, 4, 5][i % 4]]
  const start = at(new Date(2026, 3, 13 + Math.floor(i / 4) * 7 + [0, 2, 4, 5][i % 4]), 18)
  const entries = ROUTINES.find(r => r.id === rid).ex.map(cfg => {
    const w = OLD[cfg.id][0] + (cfg.id === BENCH ? oldBench * 0.5 : 0)
    return { id: cfg.id, rid, target: { ...cfg, weight: w }, planned: plannedOf(cfg), sets: Array.from({ length: cfg.sets }, (_, j) => ({ w, r: OLD[cfg.id][1], done: true, at: start + (j + 1) * 60000 })) }
  })
  if (rid === 'push' || rid === 'upper') oldBench++
  return { d: isoOf(new Date(start)), start, end: start + 55 * 60000, routineIds: [rid], entries, prs: [] }
})
// The walk: ten weeks from Monday 2026-08-31, the sixth and seventh missed (two weeks with no workout), the eighth with a free Tuesday workout.
const WEEKS = [[0, 2, 4, 5], [0, 2, 5], [0, 2, 4], [0, 2, 4, 5], [0, 4, 5], [], [], [0, 1, 2, 4, 5], [0, 2, 4, 5], [0, 2, 4, 5]]
const HOURS = [7, 12, 18, 22, 9, 15, 20, 6]
const walk = WEEKS.flatMap((offs, wi) => offs.map(o => ({ date: new Date(2026, 7, 31 + wi * 7 + o), rid: BY_OFFSET[o] })))

const RECORDS = (() => { const push = walk.flatMap((x, i) => (x.rid === 'push' ? [i] : [])); return [push[3], push[7]] })() // indexes into the walk: two Push days, which have the bench
const said = () => speak.mock.calls.map(c => c[0])
const clock = () => { const d = new Date(); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':') }

// Walks one workout through the real cues; returns its lines as { day, n, time, kind, text, set }. `trainer` also drives
// every second of each rest. Kinds are the trainer's (start, brief, rest, call, go, record, finish); the Once per rest walk
// shows them as start, brief, set and finish, and only a milestone inside an exercise.
function run(base, saved, k, item, i, trainer, seen) {
  const start = at(item.date, HOURS[i % HOURS.length])
  vi.setSystemTime(start)
  const d = isoOf(new Date(start))
  const routine = item.rid ? ROUTINES.find(r => r.id === item.rid) : FREE
  const rid = item.rid
  const entries = buildSessionEntries({ ...base, workouts: saved, active: { d } }, routine).map(e => ({ ...e, n: CUSTOM.find(c => c.id === e.id)?.n, ...(rid ? { rid } : {}) }))
  // Every set ticks at the one before + that one's rest + about 30 s of lifting; warm-ups rest 60 s.
  const steps = []
  let t = start + 60000
  const logged = entries.map((e, ei) => {
    const nth = (seen[e.id] = (seen[e.id] || 0) + 1)
    let work = 0
    return e.sets.map((row, j) => {
      const warm = isWarmupRow(row)
      if (!warm) work++
      const rest = warm ? 60 : e.target.restSec
      const r = SHORT[e.id]?.[nth]?.[work] ?? row.r
      const rir = warm ? undefined : (RIR[e.id]?.all?.[work] ?? RIR[e.id]?.[nth]?.[work])
      steps.push({ ei, j, at: t, rest, r, planned: row.r, rir, warm, n: warm ? j + 1 : work })
      const set = { ...row, r, done: true, at: t, ...(rir != null ? { rir } : {}) }
      t += rest * 1000 + 30000
      return set
    })
  })
  steps.at(-1).last = true
  const end = steps.at(-1).at + 30000
  const w = {
    d, start, end, ...(rid ? { routineIds: [rid] } : {}), prs: RECORDS.includes(i) ? [BENCH] : [],
    entries: entries.map((e, ei) => ({ id: e.id, ...(rid ? { rid } : {}), target: e.target, planned: e.planned, sets: logged[ei] }))
  }
  const live = entries.map(e => ({ ...e, sets: e.sets.map(s => ({ ...s })) }))
  const S = { ...base, workouts: saved, active: { id: `a${i}`, cur: 0, d, start, routineIds: w.routineIds, entries: live } }
  bindCueState(() => S)
  const out = []
  const advanceTo = ms => vi.advanceTimersByTime(ms - Date.now())
  // What was said since the last flush, as lines of `kind` (a rest line that opens the next exercise is its briefing); `ctx` is the set just done.
  let ctx = null
  let recordLines = 0 // trainer mode says a record after the beat, so it comes out of the next rest flush: its first line is the record's
  const flush = (kind, nextName) => {
    for (const text of said()) {
      const brief = kind === 'rest' && nextName && text.startsWith(`${nextName}. `)
      const record = kind === 'rest' && recordLines > 0 && !!recordLines--
      out.push({ time: clock(), kind: record ? 'record' : brief ? 'brief' : kind, text, set: brief || kind === 'finish' ? null : ctx, edge: !!nextName })
    }
    speak.mockClear()
  }
  speak.mockClear()
  cues.began()
  said().forEach((text, n) => out.push({ time: clock(), kind: n === 0 ? 'start' : 'brief', text, set: null }))
  speak.mockClear()
  steps.forEach(st => {
    advanceTo(st.at)
    const e = live[st.ei]
    Object.assign(e.sets[st.j], { r: st.r, done: true, at: st.at, ...(st.rir != null ? { rir: st.rir } : {}) })
    const row = logged[st.ei][st.j]
    const total = e.sets.filter(x => isWarmupRow(x) === st.warm).length
    ctx = `${NAME(e.id)} ${st.warm ? 'warm-up' : 'set'} ${st.n}/${total} ${row.w}x${st.r}/${st.planned}${st.rir != null ? ` rir ${st.rir}` : ''} rest ${st.rest}`
    const nextName = st.j === e.sets.length - 1 ? NAME(live[st.ei + 1]?.id) : null
    if (RECORDS.includes(i) && e.id === BENCH && st.j === e.sets.length - 1) { cues.record(st.ei, st.j); if (trainer) recordLines = 1; else flush('record') }
    if (st.last && !trainer) return
    cues.restStarted(st.ei, st.j, st.last ? 0 : st.rest) // R118: the last set is answered too, with no rest after it
    if (st.last) { vi.advanceTimersByTime(1500); flush('rest', null); return } // the debrief waits one beat
    flush('rest', nextName)
    if (!trainer) return
    for (let left = st.rest - 1; left >= 1; left--) { // useUI calls restLeft down to 1 and restOver at 0
      vi.advanceTimersByTime(1000)
      flush('rest', nextName)
      cues.restLeft(left, st.rest)
      flush('call')
    }
    vi.advanceTimersByTime(1000)
    flush('rest', nextName)
    cues.restOver()
    flush('go')
  })
  advanceTo(end)
  cues.finished(S, w) // before the save, as the app does
  flush('finish')
  saved.push(w)
  const lines = out.map(l => ({ ...l, day: d, n: k }))
  if (trainer) return lines
  // Once per rest: inside an exercise only a milestone is worth reading.
  return lines.flatMap(l => (l.kind === 'rest' ? (l.edge || /all time\.$/.test(l.text) ? [{ ...l, kind: 'set' }] : []) : [{ ...l, kind: l.kind === 'record' ? 'set' : l.kind }]))
}

// What each fact kind looks like in words, to count how often a workout says it.
const KIND = {
  planToday: /orkout \d+( of \d+)? this week\./g, trend: /estimated max on/g, milestone: /all time\./g, streak: /in a row\./g,
  weekVsSamePoint: /workouts? this week, \d+ at this point last week|Last week at this point, it was/g, weekTotal: /lifted this week/g,
  weekLeft: /more to hit your week|week done/g
}
const words = s => s.split(/\s+/).length

describe('voice replay', () => {
  let lines, workouts, trainer
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    // The same history walked twice, each time with a fresh said list and fresh cue state.
    const walkAt = cueLevel => {
      const store = { v: null }
      _setSaidStore(() => store.v, v => { store.v = v })
      _resetCueQueue(); _resetPicks()
      const base = { unit: 'kg', spokenCues: true, cueLevel, cueStyle: 'plain', weekTarget: 4, routines: ROUTINES, week: WEEK, dayPlan: {}, customEx: CUSTOM }
      const saved = [...older], seen = {}
      return { out: walk.flatMap((item, i) => run(base, saved, i + 1, item, i, cueLevel === 'every', seen)), saved }
    }
    try {
      const main = walkAt('rest')
      lines = main.out; workouts = main.saved
      trainer = walkAt('every').out
    } finally { vi.useRealTimers(); _setSaidStore(); bindCueState(null) }
  })
  const of = kind => lines.filter(l => l.kind === kind)

  it('says what the golden file says', async () => {
    const transcript = lines.map(l => `${l.day} ${l.kind}: ${l.text}`).join('\n')
    await expect(transcript).toMatchFileSnapshot('./voice-replay.expected.txt')
  })

  it('says what the trainer golden file says', async () => {
    const transcript = trainer.map(l => `${l.day} ${l.time} ${l.kind}${l.set ? ` [${l.set}]` : ''}: ${l.text}`).join('\n')
    await expect(transcript).toMatchFileSnapshot('./voice-replay-trainer.expected.txt')
  })

  it('the trainer walk drives every moment: a call and a go for every rest, a record on two days', () => {
    const kinds = k => trainer.filter(l => l.kind === k)
    expect(kinds('start')).toHaveLength(30)
    expect(kinds('finish')).toHaveLength(30)
    expect(kinds('record')).toHaveLength(2)
    expect(kinds('call').length).toBeGreaterThan(100) // a "10 seconds" before every rest of 20 s or more
    expect(kinds('go')).toHaveLength(kinds('call').length)
  })

  it('week done is said at most once in a calendar week', () => {
    const weeks = {}
    for (const l of of('finish')) if (/week done/.test(l.text)) { const k = (Date.parse(`${l.day}T12:00:00`) - ((new Date(`${l.day}T12:00:00`).getDay() + 6) % 7) * 864e5); weeks[k] = (weeks[k] || 0) + 1 }
    expect(Object.keys(weeks).length).toBeGreaterThan(0)
    for (const n of Object.values(weeks)) expect(n).toBe(1)
  })

  it('a record is only said on a day that has the lift', () => {
    expect(RECORDS).toHaveLength(2)
    for (const i of RECORDS) expect(['push', 'upper']).toContain(walk[i].rid)
    for (const l of of('finish').filter(l => /new best/i.test(l.text))) expect(l.text).toMatch(/Barbell bench press/)
  })

  it('walks 30 workouts, the 100th among them, with two records', () => {
    expect(of('start')).toHaveLength(30)
    expect(of('finish')).toHaveLength(30)
    expect(of('finish').filter(l => /new best/i.test(l.text))).toHaveLength(2)
    expect(lines.filter(l => /Workout number 100\./.test(l.text))).toHaveLength(1)
    expect(of('brief').length).toBeGreaterThanOrEqual(60) // each workout briefs its first exercise and the second at a rest
  })

  it('never says behind, less or fewer', () => {
    for (const l of lines) expect(l.text, l.text).not.toMatch(/\b(behind|less|fewer)\b/i)
  })

  it('every start has the plan line and every finish says what comes next', () => {
    for (const l of of('start')) expect(l.text, l.text).toMatch(/orkout \d+( of \d+)? this week\./)
    for (const l of of('finish')) expect(l.text, l.text).toMatch(/Tomorrow|Next time|Next is a rest day/)
  })

  // Every lift now moves by its rule and each workout has four, so one of them nearly always has a number that changed (R100 allowed two thirds (R102: kept in round 3, carried to T4); 26 of 30 on this fixture).
  it('the trend is on at most nine in ten starts', () => {
    expect(of('start').filter(l => /estimated max on/.test(l.text)).length).toBeLessThanOrEqual(27)
  })

  it('no fact kind twice in one workout across its start, sets and finish', () => {
    for (const d of new Set(lines.map(l => l.day))) {
      const text = lines.filter(l => l.day === d && l.kind !== 'brief').map(l => l.text).join(' ')
      for (const [kind, re] of Object.entries(KIND)) expect((text.match(re) || []).length, `${d} ${kind}`).toBeLessThanOrEqual(1)
      expect(KIND.weekVsSamePoint.test(text) && KIND.weekTotal.test(text), `${d} one week subject`).toBe(false)
    }
  })

  it('a start is within 50 words plus the plan line, a finish\'s facts within 70', () => {
    const sentences = t => t.split(/(?<=\.)\s/)
    for (const l of of('start')) expect(words(sentences(l.text).filter(s => !/this week\.$/.test(s)).join(' ')), l.text).toBeLessThanOrEqual(50)
    for (const l of of('finish')) {
      const facts = sentences(l.text).filter(s => !/^(Tomorrow|Next)\b|week done\.$|^(Good work|Well earned|Enjoy it)\b/.test(s))
      expect(words(facts.join(' ')), l.text).toBeLessThanOrEqual(70)
    }
  })

  // The count is worked out here from the fixture's dates, not with voice-facts: workouts this week up to a day, and last week up to the same weekday.
  it('says "ahead" only when this week really has more workouts (or more weight) than last week at the same weekday', () => {
    const DAY = 864e5
    const num = d => Date.parse(`${d}T12:00:00`)
    const monday = d => num(d) - ((new Date(num(d)).getDay() + 6) % 7) * DAY
    const thisWeek = d => workouts.filter(w => monday(w.d) === monday(d) && num(w.d) <= num(d))
    const lastWk = d => workouts.filter(w => monday(w.d) === monday(d) - 7 * DAY && num(w.d) <= num(d) - 7 * DAY)
    const upTo = d => thisWeek(d).length
    const lastWeek = d => lastWk(d).length
    const volume = ws => ws.reduce((n, w) => n + w.entries.reduce((m, e) => m + e.sets.reduce((v, x) => v + x.w * x.r, 0), 0), 0)
    let claims = 0
    for (const l of of('finish')) {
      const both = l.text.match(/(\d+) workouts? this week, (\d+) at this point last week/)
      if (both) { claims++; expect([+both[1], +both[2]], l.text).toEqual([upTo(l.day), lastWeek(l.day)]); expect(upTo(l.day), l.text).toBeGreaterThan(lastWeek(l.day)) }
      const before = l.text.match(/Last week at this point, it was (\d+) workouts?/)
      if (before) { claims++; expect(+before[1], l.text).toBe(lastWeek(l.day)); expect(upTo(l.day), l.text).toBeGreaterThan(lastWeek(l.day)) }
      if (/more than at this point last week/.test(l.text)) { claims++; expect(volume(thisWeek(l.day)), l.text).toBeGreaterThan(volume(lastWk(l.day))) } // a volume claim, true with the same count
    }
    expect(claims).toBeGreaterThan(0)
  })
})

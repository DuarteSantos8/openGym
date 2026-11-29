// What the voice would have said over 30 made-up workouts (10 weeks, one missed, one with a fifth workout), through the real
// cues: began() at the start, restStarted() after every set (a briefing at each new exercise, a milestone when a rung is crossed),
// record() on a record set and finished() before the save, with the speech module mocked to record the lines.
// The golden file is a transcript to read, not a proof: the checks below are the proof.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { isoOf } from './format.js'

vi.mock('./speech.js', () => ({ speak: vi.fn(() => Promise.resolve(true)), hush: vi.fn(), speechRateNum: () => 1, voiceOpts: () => ({ rate: 1, pitch: 1, voice: '' }) }))
vi.mock('./rest-alert.js', () => ({ prepareNative: vi.fn(() => Promise.resolve(true)) }))
const { speak } = await import('./speech.js')
const { cues, bindCueState, _setSaidStore } = await import('./spoken-cues.js')

const BENCH = '0025', SQUAT = '0043' // catalogue ids
const ROUTINES = [
  { id: 'push', name: 'Push', ex: [BENCH, 'ohp'] }, { id: 'pull', name: 'Pull A', ex: ['row', 'curl'] },
  { id: 'legs', name: 'Legs A', ex: [SQUAT, 'rdl'] }, { id: 'upper', name: 'Upper', ex: [BENCH, 'row'] }
].map(r => ({ ...r, ex: r.ex.map(id => ({ id })) }))
const CUSTOM = [{ id: 'ohp', n: 'Overhead press' }, { id: 'row', n: 'Row' }, { id: 'curl', n: 'Curl' }, { id: 'rdl', n: 'Romanian deadlift' }]
// Monday Push, Wednesday Pull A, Friday Legs A, Saturday Upper (getDay numbers); a 4-a-week target.
const WEEK = { 1: ['push'], 3: ['pull'], 5: ['legs'], 6: ['upper'] }
const BY_OFFSET = { 0: 'push', 2: 'pull', 4: 'legs', 5: 'upper' } // days from Monday; 1 (Tuesday) is a free workout

const at = (day, hour) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 5).getTime()

// bench goes up 0.5 kg for every bench session; everything else stays put.
function workout(date, hour, rid, benchSessions, over = {}) {
  const start = at(date, hour)
  const ids = rid ? ROUTINES.find(r => r.id === rid).ex.map(e => e.id) : ['curl', 'ohp'] // a free workout
  const entries = ids.map(id => ({
    id, ...(rid ? { rid } : {}),
    sets: Array.from({ length: 3 }, (_, i) => ({ w: id === BENCH ? 60 + benchSessions * 0.5 : 40, r: 8, done: true, at: start + (i + 1) * 60000 }))
  }))
  return { d: isoOf(new Date(start)), start, end: start + 55 * 60000, ...(rid ? { routineIds: [rid] } : {}), entries, prs: [], ...over }
}

// 80 older workouts, four a week for the 20 weeks before the walk, so the 100th falls inside it.
let bench = 0
const older = Array.from({ length: 80 }, (_, i) => {
  const rid = BY_OFFSET[[0, 2, 4, 5][i % 4]]
  const w = workout(new Date(2026, 3, 13 + Math.floor(i / 4) * 7 + [0, 2, 4, 5][i % 4]), 18, rid, bench)
  if (w.entries.some(e => e.id === BENCH)) bench++
  return w
})
// The walk: ten weeks from Monday 2026-08-31, the sixth missed, the seventh with a free Tuesday workout. Day offsets from the Monday.
const WEEKS = [[0, 2, 4, 5], [0, 2, 5], [0, 2, 4], [0, 2, 4, 5], [0, 4, 5], [], [0, 1, 2, 4, 5], [0, 2, 4], [0, 2, 5], [2, 4]]
const HOURS = [7, 12, 18, 22, 9, 15, 20, 6]
const walk = WEEKS.flatMap((offs, wi) => offs.map(o => ({ date: new Date(2026, 7, 31 + wi * 7 + o), rid: BY_OFFSET[o] })))

const RECORDS = (() => { const push = walk.flatMap((x, i) => (x.rid === 'push' ? [i] : [])); return [push[3], push[7]] })() // indexes into the walk: two Push days, which have the bench
const said = () => speak.mock.calls.map(c => c[0])

// Walks one workout through the real cues; returns its lines as { kind: 'start' | 'brief' | 'set' | 'finish', text }.
function run(base, saved, k, item, i) {
  const w = workout(item.date, HOURS[i % HOURS.length], item.rid, bench, RECORDS.includes(i) ? { prs: [BENCH] } : {})
  if (w.entries.some(e => e.id === BENCH)) bench++
  const S = {
    ...base, workouts: saved,
    active: { id: `a${i}`, cur: 0, start: w.start, routineIds: w.routineIds, entries: w.entries.map(e => ({ id: e.id, n: CUSTOM.find(c => c.id === e.id)?.n, rid: e.rid, target: { mode: 'reps' }, sets: e.sets.map(x => ({ w: x.w, r: x.r, done: false })) })) }
  }
  bindCueState(() => S)
  const out = []
  const take = (kind, texts) => texts.forEach((text, n) => out.push({ kind: typeof kind === 'function' ? kind(n, texts.length) : kind, text }))
  const cut = () => { const lines = said(); speak.mockClear(); return lines }
  vi.setSystemTime(w.start)
  speak.mockClear()
  cues.began()
  take(n => (n === 0 ? 'start' : 'brief'), cut())
  S.active.entries.forEach((e, ei) => e.sets.forEach((s, j) => {
    s.done = true; s.at = w.entries[ei].sets[j].at
    vi.setSystemTime(s.at)
    if (RECORDS.includes(i) && e.id === BENCH && j === 2) { cues.record(ei, j); take('set', cut()) }
    const last = ei === S.active.entries.length - 1 && j === e.sets.length - 1
    if (last) return
    cues.restStarted(ei, j, 90)
    const lines = cut()
    if (j === e.sets.length - 1) take((n, len) => (n === len - 1 ? 'brief' : 'set'), lines) // a new exercise: its briefing is the last line
    else take('set', lines.filter(l => /all time\.$/.test(l))) // inside an exercise only a milestone is worth reading
  }))
  vi.setSystemTime(w.end)
  cues.finished(S, w) // before the save, as the app does
  take('finish', cut())
  saved.push(w)
  return out.map(l => ({ ...l, day: w.d, n: k }))
}

// What each fact kind looks like in words, to count how often a workout says it.
const KIND = {
  planToday: /orkout \d+( of \d+)? this week\./g, trend: /estimated max on/g, milestone: /all time\./g, streak: /in a row\./g,
  weekVsSamePoint: /workouts? this week, \d+ at this point last week|Last week at this point, it was/g, weekTotal: /lifted this week/g,
  weekLeft: /more to hit your week|week done/g
}
const words = s => s.split(/\s+/).length

describe('voice replay', () => {
  let lines, workouts
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const store = { v: null }
    _setSaidStore(() => store.v, v => { store.v = v })
    const base = { unit: 'kg', spokenCues: true, cueLevel: 'rest', cueStyle: 'plain', weekTarget: 4, routines: ROUTINES, week: WEEK, dayPlan: {}, customEx: CUSTOM }
    const saved = [...older]
    try { lines = walk.flatMap((item, i) => run(base, saved, i + 1, item, i)) } finally { vi.useRealTimers(); _setSaidStore(); bindCueState(null) }
    workouts = saved
  })
  const of = kind => lines.filter(l => l.kind === kind)

  it('says what the golden file says', async () => {
    const transcript = lines.map(l => `${l.day} ${l.kind}: ${l.text}`).join('\n')
    await expect(transcript).toMatchFileSnapshot('./voice-replay.expected.txt')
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

  it('the trend is on fewer than half of the starts', () => {
    expect(of('start').filter(l => /estimated max on/.test(l.text)).length).toBeLessThan(15)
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

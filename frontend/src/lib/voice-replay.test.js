// What the voice would have said over 30 made-up workouts (10 weeks, one missed): the check on voice-news.js RARITY.
// The walk mirrors spoken-cues.js: start = the greeting, the plan line and at most 1 fact, finish = top 3, and only the facts that made it into the text count as said.
import { describe, expect, it } from 'vitest'
import { factsFor } from './voice-facts.js'
import { rankFacts, noteSaid } from './voice-news.js'
import { startText, finishText, factLine, usedKinds, usedFacts } from './voice-lines.js'
import { isoOf } from './format.js'

const BENCH = '0025', SQUAT = '0043' // catalogue ids
const ROUTINES = [{ id: 'push', name: 'Push' }, { id: 'pull', name: 'Pull' }, { id: 'legs', name: 'Legs' }]
const sets = (w, n = 3) => Array.from({ length: n }, (_, i) => ({ w, r: 8, done: true, at: i + 1 }))

function workout(day, hour, k, over = {}) {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 5).getTime()
  const r = ROUTINES[k % 3]
  const id = { push: BENCH, pull: 'other', legs: SQUAT }[r.id]
  return {
    d: isoOf(new Date(start)), start, end: start + 55 * 60000, routineId: r.id, name: r.name,
    entries: [{ id, rid: r.id, sets: sets(60 + k * 1.25) }], ...over
  }
}

// 72 older workouts: 3 a week for the 24 weeks before the walk, so the 100th falls inside it.
const older = Array.from({ length: 72 }, (_, i) => workout(new Date(2026, 2, 16 + Math.floor(i / 3) * 7 + (i % 3) * 2), 18, i))
// 30 workouts from Monday 2026-08-31: 3 or 4 a week, the sixth week missed. Day offsets from the Monday.
const WEEKS = [[0, 2, 4], [0, 2, 4], [0, 2, 4], [0, 1, 3, 5], [0, 2, 4], [], [0, 1, 3, 5], [0, 1, 3, 5], [0, 2, 4], [0, 2, 4]]
const HOURS = [7, 12, 18, 22, 9, 15, 20, 6]
const RECORDS = [12, 21] // Push days (index % 3 is 0)
const plan = WEEKS.flatMap((offs, wi) => offs.map(o => new Date(2026, 7, 31 + wi * 7 + o)))

function replay() {
  const S0 = { unit: 'kg', cueStyle: 'plain', customEx: [{ id: 'other', n: 'Row' }], workouts: [...older] }
  let said = []
  const lines = []
  plan.forEach((day, i) => {
    const k = 72 + i
    const w = workout(day, HOURS[i % HOURS.length], k, RECORDS.includes(i) ? { prs: [BENCH] } : {})
    const S = { ...S0, active: { start: w.start, entries: w.entries } }
    // The sets are ticked one by one; a rung crossed is said at that rest and dropped at the finish (R5).
    const crossed = []
    const setLines = []
    w.entries[0].sets.forEach((_, j) => {
      const sets = w.entries[0].sets.map((x, n) => ({ ...x, done: n <= j }))
      const ms = factsFor({ ...S0, active: { start: w.start, entries: [{ ...w.entries[0], sets }] } }, 'set', { now: w.start }).find(f => f.kind === 'milestone')
      if (ms) { crossed.push(ms.vals); setLines.push({ text: `${w.d} set: ${factLine(S, ms)}` }) }
    })
    const startFacts = rankFacts(factsFor(S, 'start', { now: w.start }), said, { max: 1, at: w.start })
    const st = startText(S, startFacts)
    said = noteSaid(said, usedFacts(S, startFacts, st), w.start)
    lines.push({ text: `${w.d} start: ${st}`, kinds: usedKinds(S, startFacts, st) })
    lines.push(...setLines)
    const all = factsFor(S, 'finish', { now: w.end, workout: w }).filter(f => !(f.kind === 'milestone' && crossed.some(m => m.what === f.vals.what && m.n === f.vals.n)))
    const finishFacts = rankFacts(all, said, { max: 3, at: w.start })
    const ft = finishText(S, finishFacts, 55)
    said = noteSaid(said, usedFacts(S, finishFacts, ft), w.start)
    lines.push({ text: `${w.d} finish: ${ft}`, finish: true, kinds: usedKinds(S, finishFacts, ft) })
    S0.workouts.push(w)
  })
  return lines
}

describe('voice replay', () => {
  const lines = replay()
  const transcript = lines.map(l => l.text).join('\n')

  it('says what the golden file says', async () => {
    await expect(transcript).toMatchFileSnapshot('./voice-replay.expected.txt')
  })

  it('never says behind, less or fewer', () => {
    expect(transcript).not.toMatch(/\b(behind|less|fewer)\b/i)
  })

  // Records and milestone are events, not trivia (R17): they may repeat. A trend waits for its own number to move (R43), not for the kind's cool-down.
  const noRun = (pick) => {
    const runs = lines.filter(pick).map(l => l.kinds.filter(k => k !== 'dayPart' && k !== 'records' && k !== 'milestone' && k !== 'trend4w'))
    for (let i = 0; i + 4 <= runs.length; i++) {
      for (const k of runs[i]) expect(runs.slice(i, i + 4).every(s => s.includes(k)), `${k} at ${i}`).toBe(false)
    }
  }
  it('no fact kind in 4 starts in a row (the greeting aside)', () => noRun(l => l.kinds && !l.finish))
  it('no start repeats a lift\'s trend with the same number within 14 days', () => {
    const trends = lines.filter(l => l.kinds && !l.finish && l.kinds.includes('trend4w')).map(l => ({ day: l.text.slice(0, 10), what: l.text.match(/max on (.*) is up (.*) over/).slice(1).join('|') }))
    for (const [i, a] of trends.entries()) {
      for (const b of trends.slice(i + 1)) {
        if (a.what === b.what) expect((Date.parse(b.day) - Date.parse(a.day)) / 86400000, `${a.what} ${a.day} ${b.day}`).toBeGreaterThan(14)
      }
    }
  })
  it('no fact kind in 4 finishes in a row', () => noRun(l => l.finish))

  it('a finish never repeats a sentence of its own start', () => {
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].finish) continue
      const day = lines[i].text.split(' ')[0]
      const start = lines.find(l => l.text.startsWith(`${day} start: `)).text.split(' start: ')[1]
      for (const sentence of lines[i].text.split(' finish: ')[1].split(/(?<=\.)\s/).slice(1, -1)) expect(start, sentence).not.toContain(sentence)
    }
  })

  it('every finish is 70 words or fewer', () => {
    for (const l of lines.filter(l => l.finish)) expect(l.text.split(' finish: ')[1].split(/\s+/).length).toBeLessThanOrEqual(70)
  })
})

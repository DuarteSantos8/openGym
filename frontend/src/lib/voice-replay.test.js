// What the voice would have said over 30 made-up workouts (10 weeks, one missed): the check on voice-news.js RARITY.
// The walk mirrors spoken-cues.js: start = top 2 facts, finish = top 3, and only the facts that made it into the text count as said.
import { describe, expect, it } from 'vitest'
import { factsFor } from './voice-facts.js'
import { rankFacts, noteSaid } from './voice-news.js'
import { startText, finishText, factLine } from './voice-lines.js'
import { isoOf } from './format.js'

const usedKinds = (S, facts, text) => facts.filter(f => { const l = factLine(S, f); return l && text.includes(l) }).map(f => f.kind)
const ROUTINES = [{ id: 'push', name: 'Push' }, { id: 'pull', name: 'Pull' }, { id: 'legs', name: 'Legs' }]
const sets = (w, n = 3) => Array.from({ length: n }, (_, i) => ({ w, r: 8, done: true, at: i + 1 }))

function workout(day, hour, k, over = {}) {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 5).getTime()
  const r = ROUTINES[k % 3]
  const bench = r.id === 'push'
  return {
    d: isoOf(new Date(start)), start, end: start + 55 * 60000, routineId: r.id, name: r.name,
    entries: [{ id: bench ? 'bench' : 'other', rid: r.id, sets: sets(bench ? 60 + k * 1.25 : 40 + k) }], ...over
  }
}

// 72 older workouts: 3 a week for the 24 weeks before the walk, so the 100th falls inside it.
const older = Array.from({ length: 72 }, (_, i) => workout(new Date(2026, 2, 16 + Math.floor(i / 3) * 7 + (i % 3) * 2), 18, i))
// 30 workouts from Monday 2026-08-31: 3 or 4 a week, the sixth week missed. Day offsets from the Monday.
const WEEKS = [[0, 2, 4], [0, 2, 4], [0, 2, 4], [0, 1, 3, 5], [0, 2, 4], [], [0, 1, 3, 5], [0, 1, 3, 5], [0, 2, 4], [0, 2, 4]]
const HOURS = [7, 12, 18, 22, 9, 15, 20, 6]
const RECORDS = [11, 21]
const plan = WEEKS.flatMap((offs, wi) => offs.map(o => new Date(2026, 7, 31 + wi * 7 + o)))

function replay() {
  const S0 = { unit: 'kg', cueStyle: 'plain', customEx: [{ id: 'bench', n: 'Bench Press' }, { id: 'other', n: 'Row' }], workouts: [...older] }
  let said = []
  const lines = []
  plan.forEach((day, i) => {
    const k = 72 + i
    const w = workout(day, HOURS[i % HOURS.length], k, RECORDS.includes(i) ? { prs: ['bench'] } : {})
    const S = { ...S0, active: { start: w.start, entries: w.entries } }
    const startFacts = rankFacts(factsFor(S, 'start', { now: w.start }), said, { max: 2 })
    const st = startText(S, startFacts)
    said = noteSaid(said, usedKinds(S, startFacts, st), w.start)
    lines.push({ text: `${w.d} start: ${st}`, kinds: usedKinds(S, startFacts, st) })
    const finishFacts = rankFacts(factsFor(S, 'finish', { now: w.end, workout: w }), said, { max: 3 })
    const ft = finishText(S, finishFacts, 55)
    said = noteSaid(said, usedKinds(S, finishFacts, ft), w.start)
    lines.push({ text: `${w.d} finish: ${ft}` })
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

  it('no fact kind in 4 starts in a row (the greeting aside)', () => {
    const starts = lines.filter(l => l.kinds).map(l => l.kinds.filter(k => k !== 'dayPart'))
    for (let i = 0; i + 4 <= starts.length; i++) {
      for (const k of starts[i]) expect(starts.slice(i, i + 4).every(s => s.includes(k)), `${k} at start ${i}`).toBe(false)
    }
  })

  it('every finish is 70 words or fewer', () => {
    for (const l of lines.filter(l => !l.kinds)) expect(l.text.split(' finish: ')[1].split(/\s+/).length).toBeLessThanOrEqual(70)
  })
})

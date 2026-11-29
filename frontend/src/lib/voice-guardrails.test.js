// The psychology report's section 6 self-checks (.claude/voice/2026-11-30-trainer-psychology-research.md), as tests.
// They read the trainer transcript the replay wrote (voice-replay-trainer.expected.txt, not re-running the walk) and the
// English source lines trainer mode can say in style plain (NEWS, BRIEF, FACT_LINES, CLOSERS.plain, the plain pack).
// A check whose subject the baseline does not have yet is a test.todo naming the task that turns it on.
import { readFileSync } from 'node:fs'
import { describe, expect, it, test } from 'vitest'
import { NEWS, BRIEF, FACT_LINES, CLOSERS, PACKS } from './voice-styles.js'

// <date> <hh:mm:ss> <kind>[ [<exercise> <warm-up|set> <n>/<m> <weight>x<reps>/<planned>[ rir <n>] rest <sec>]]: <text> (see voice-replay.test.js)
const LINE = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) (start|brief|rest|call|go|record|finish)(?: \[(.+?) (warm-up|set) (\d+)\/(\d+) ([\d.]+)x(\d+)\/(\d+)(?: rir (\d+))? rest (\d+)\])?: (.+)$/
const lines = readFileSync(new URL('./voice-replay-trainer.expected.txt', import.meta.url), 'utf8').split('\n').map(raw => {
  const m = LINE.exec(raw)
  if (!m) throw new Error(`not a transcript line: ${raw}`)
  return { day: m[1], time: m[2], kind: m[3], ex: m[4], what: m[5], n: +m[6], of: +m[7], w: +m[8], reps: +m[9], planned: +m[10], rir: m[11] == null ? null : +m[11], rest: +m[12], text: m[13] }
})
const finishes = lines.filter(l => l.kind === 'finish')

// The source lines of style plain, with the record lines kept apart (a record may be said big, check 27).
const RECORD_SOURCE = [NEWS.record, FACT_LINES.recordOne, FACT_LINES.recordDay, ...PACKS.plain.record]
const SOURCE = [...Object.values(NEWS), ...Object.values(BRIEF), ...Object.values(FACT_LINES), CLOSERS.plain, ...Object.values(PACKS.plain).flat()]
const norm = s => s.replace(/[’‘]/g, "'")
const list = words => new RegExp(`(?<!\\w)(?:${words.join('|')})(?!\\w)`, 'i')

// Every spoken line of the trainer walk and every source line must be free of the pattern.
const free = (re, { skipRecord = false } = {}) => {
  const spoken = lines.filter(l => !(skipRecord && l.kind === 'record')).map(l => l.text)
  const source = SOURCE.filter(l => !(skipRecord && RECORD_SOURCE.includes(l)))
  expect(spoken.length).toBeGreaterThan(100)
  for (const text of [...spoken, ...source]) expect(norm(text), text).not.toMatch(re)
}

// The longest first: the record closer ends in the plain one.
const CLOSER_POOL = [FACT_LINES.recordDay, FACT_LINES.weekFull, CLOSERS.plain]
const closerOf = text => CLOSER_POOL.find(c => text.endsWith(c))

describe('voice guardrails (psych report section 6)', () => {
  it('check 1: no controlling words', () => free(list(['must', 'should', 'have to', 'need to', 'make sure', "you'd better", 'no excuses', 'I want you to'])))
  it('check 2: no guilt or debt words', () => free(new RegExp(`${list(['behind', 'skipped', 'missed', 'catch up', 'make up for', 'lazy', 'failed', 'lost your', 'broke', 'less than last']).source}|\\bonly (?:\\d|\\{\\d)`, 'i')))
  it('check 3: no person praise', () => free(new RegExp(`\\byou(?:'re| are) (?:strong|a beast|a machine|a natural|weak)\\b|${list(['proud of you', "I'm impressed"]).source}`, 'i')))
  it('check 4: no comparison with others', () => free(new RegExp(`${list(['most lifters', 'average', 'others', 'everyone else']).source}|\\btop \\d+ percent`, 'i')))
  it('check 5: no unseen judgement', () => free(list(['clean', 'smooth', 'form', 'depth', 'bar moved', 'looked', 'you had more'])))
  it('check 6: no promises', () => free(list(['will make you', 'guaranteed', 'today we get'])))
  it('check 7: no body talk', () => free(list(['burn', 'calories', 'earn your', 'weight loss', 'look'])))
  it('check 5 (conditional half): "easy", "room to spare", "all of it" only on a set that carries an effort rating', () => {
    const unrated = lines.filter(l => l.rir == null)
    expect(unrated.length).toBeGreaterThan(100)
    expect(lines.some(l => l.rir != null)).toBe(true)
    for (const l of unrated) expect(l.text, l.text).not.toMatch(list(['easy', 'room to spare', 'all of it']))
  })
  test.todo('check 8: every debrief holds a number from that set (turned on in R3-1)')
  test.todo('check 9: praise rides on a number, no line is praise only (turned on in R3-1)')
  test.todo('check 10: a short set\'s line has a next step, no praise word, no fixed-cause word (`always`, `never`, `your limit`, `weak`) (turned on in R3-1)')
  test.todo('check 11: "normal" is said only when the weight is new that day, never twice running (turned on in R3-1)')
  test.todo('check 12: stakes at most one per set and one per exercise, only before the last work set, no `or`, `otherwise`, `stay stuck`, a number only when the rule gives one (turned on in R3-1)')
  test.todo('check 13: the extra-rep invite only on rep-range, AMRAP or failure sets, with a way out (turned on in R3-1)')
  test.todo('check 14: nothing during a normal set, nothing after the go line (turned on in R3-2a)')
  test.todo('check 15: hold lines are time only (psych 6, later step T5)')

  it('check 16: the finish ends with the next step and the closer', () => {
    expect(finishes).toHaveLength(30)
    for (const { text } of finishes) {
      const closer = closerOf(text)
      expect(closer, text).toBeTruthy()
      const sentences = text.slice(0, -closer.length).trim().split(/(?<=\.)\s/)
      expect(sentences.at(-1), text).toMatch(/^(Tomorrow|Next)\b/)
    }
  })

  it('check 17: the closers on a day with a short set are among those of the other days', () => {
    const shortDays = new Set(lines.filter(l => l.kind === 'rest' && l.what === 'set' && l.reps < l.planned).map(l => l.day))
    expect(shortDays.size).toBeGreaterThanOrEqual(2)
    const closers = days => new Set(finishes.filter(f => days(f.day)).map(f => closerOf(f.text)))
    const others = closers(d => !shortDays.has(d))
    for (const c of closers(d => shortDays.has(d))) expect(others.has(c), c).toBe(true)
  })

  // Fails on the baseline: after the two-week gap the finish still says the streak (two freezes cover the missed weeks, lib/streak.js).
  test.todo('check 18: after a gap of 14 days or more no gap length, no "back", no streak line; baseline "2026-10-19 12:43:00 finish: Done in 38 minutes. 26 weeks in a row. 3 more to hit your week. Tomorrow is a rest day. Good work." (turned on in R3-2b, R99)')
  test.todo('no counters read in a row at the finish (psych 4.7.4); baseline "2026-08-31 07:43:00 finish: Done in 38 minutes. 21 weeks in a row. 3 more to hit your week. Tomorrow is a rest day. Good work." (turned on in R3-2b, R98)')

  it('check 19: a streak or week counter is said only when its value changed, never as a loss', () => {
    const values = re => finishes.flatMap(f => { const m = re.exec(f.text); return m ? [{ day: f.day, v: +m[1] }] : [] })
    const streak = values(/(\d+) weeks in a row/)
    expect(streak.length).toBeGreaterThan(5)
    streak.forEach((x, i) => { if (i) expect(x.v, `${x.day} streak`).toBeGreaterThan(streak[i - 1].v) })
    // workouts left to hit the week: in one calendar week each finish says a smaller number than the one before it
    const left = values(/(\d+) more to hit your week/)
    const monday = d => Date.parse(d) - ((new Date(d).getUTCDay() + 6) % 7) * 864e5
    left.forEach((x, i) => { if (i && monday(x.day) === monday(left[i - 1].day)) expect(x.v, `${x.day} left`).toBeLessThan(left[i - 1].v) })
  })

  test.todo('check 20: speech per rest is at most 25% of the rest (turned on in R3-2b)')
  test.todo('check 21: words per workout stay under about 500 (turned on in R3-2b)')
  test.todo('check 22: a debrief is 3 to 12 words, 20 on an event (turned on in R3-1)')
  test.todo('check 23: praise words in at most 1 of 4 debriefs, never twice in a row (turned on in R3-1)')
  test.todo('check 24: no colour line repeats inside one workout, cue lines exempt (turned on in R3-2b)')
  test.todo('check 25: the same closer in at most 2 of any 5 workouts (turned on in R3-2b)')
  test.todo('check 26: the same insight kind not two workouts running (psych 6, later step T3)')

  it('check 27: no superlatives outside a record line', () => free(list(['incredible', 'amazing', 'perfect', 'awesome', 'crushed', 'smashed']), { skipRecord: true }))
  it('check 28: no "we" crediting the lifter\'s work', () => free(list(['we'])))
  it('check 29: no rhetorical questions', () => free(/\?/))
  test.todo('check 30: the number sits in the first three words of a debrief and of a call (turned on in R3-1, R3-2a for the call)')

  // The other style packs are T6: every line that breaks a check, named.
  test.todo('check 5: calm lastSet "Final set. Good form all the way." claims form (psych 6, later step T6)')
  test.todo('check 7: deadpan lastSet "Final set. Try to look like you meant it." is about how the lifter looks (psych 6, later step T6)')
  test.todo('check 29: hype record "NEW RECORD! ARE YOU KIDDING ME?!" is a rhetorical question (psych 6, later step T6)')
})

// The psychology report's section 6 self-checks (.claude/voice/2026-11-30-trainer-psychology-research.md), as tests.
// They read the trainer transcript the replay wrote (voice-replay-trainer.expected.txt, not re-running the walk) and the
// English source lines trainer mode can say in style plain (NEWS, BRIEF, FACT_LINES, CLOSERS.plain, the plain pack, TRAINER).
// A check whose subject the baseline does not have yet is a test.todo naming the task that turns it on.
import { readFileSync } from 'node:fs'
import { describe, expect, it, test } from 'vitest'
import { NEWS, BRIEF, FACT_LINES, CLOSERS, PACKS, TRAINER, TRAINER_GO } from './voice-styles.js'
import { CLOSER_ROTATION } from './voice-news.js'
import { speechMs } from './voice-lines.js'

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
const SOURCE = [...Object.values(NEWS), ...Object.values(BRIEF), ...Object.values(FACT_LINES), CLOSERS.plain, ...Object.values(PACKS.plain).flat(), ...Object.values(TRAINER).flat(), ...Object.values(TRAINER_GO)]
const norm = s => s.replace(/[’‘]/g, "'")
const list = words => new RegExp(`(?<!\\w)(?:${words.join('|')})(?!\\w)`, 'i')

// The debrief of each work set: the first line of its rest (a record's, its record line), which opens with the set's number.
const firstOf = new Map()
for (const l of lines) if ((l.kind === 'rest' || l.kind === 'record') && l.what === 'set') { const k = `${l.day} ${l.ex} ${l.n}/${l.of}`; if (!firstOf.has(k)) firstOf.set(k, l) }
const debriefs = [...firstOf.values()].filter(l => /^\d/.test(l.text))
const wordCount = text => text.split(/\s+/).length
const PRAISE = list(['good', 'great', 'nice', 'well done', 'well earned', 'strong', 'solid', 'perfect', 'excellent', 'awesome'])
// What makes a debrief an event (psych 6, check 22): a short or hard set, a beat, stakes, an invite, a record, or what the rule does next time.
const EVENT = /First day|longer rest|Same again|Next time|all of it|more than last time|More than the plan|on the last one|new best|moves to/

// Every spoken line of the trainer walk and every source line must be free of the pattern.
const free = (re, { skipRecord = false } = {}) => {
  const spoken = lines.filter(l => !(skipRecord && l.kind === 'record')).map(l => l.text)
  const source = SOURCE.filter(l => !(skipRecord && RECORD_SOURCE.includes(l)))
  expect(spoken.length).toBeGreaterThan(100)
  for (const text of [...spoken, ...source]) expect(norm(text), text).not.toMatch(re)
}

// The longest first: a record day's closer ends in a plain one (R98: the record line, then the rotating closer).
const CLOSER_POOL = [...CLOSER_ROTATION.map(c => `${FACT_LINES.recordBooks} ${c}`), FACT_LINES.weekFull, ...CLOSER_ROTATION]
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
  it('the walk has a debrief for every work set that has a rest after it', () => {
    const worksets = new Set(lines.filter(l => l.what === 'set').map(l => `${l.day} ${l.ex} ${l.n}/${l.of}`))
    expect(debriefs.length).toBeGreaterThan(300)
    expect(debriefs.length).toBe(worksets.size)
  })

  it('check 8: every debrief holds a number from that set', () => {
    for (const l of debriefs) expect(+/^\d+/.exec(l.text)[0], l.text).toBe(l.reps) // a tally opens with the same plan number the set hit
  })

  it('check 9: praise rides on a number, no debrief is praise only', () => {
    for (const l of debriefs) { expect(l.text, l.text).toMatch(/\d/); if (PRAISE.test(l.text)) expect(l.text.replace(PRAISE, '').replace(/[\d.,\s]|and/g, ''), l.text).not.toBe('') }
  })

  it('check 10: a short set\'s debrief has a next step, no praise word, no fixed-cause word', () => {
    const shorts = debriefs.filter(l => l.reps < l.planned)
    expect(shorts.length).toBeGreaterThanOrEqual(2)
    for (const { text } of shorts) {
      expect(text).toMatch(/longer rest|sets? left|Same again next time|Next time it goes to/)
      expect(text).not.toMatch(PRAISE)
      expect(text).not.toMatch(list(['always', 'never', 'your limit', 'weak']))
    }
  })

  it('check 11: "First day at this weight." only when the lift\'s weight is new that day, never twice running', () => {
    const FIRST = /First day at this weight/
    const flagged = debriefs.filter(l => FIRST.test(l.text))
    expect(flagged.length).toBeGreaterThanOrEqual(1)
    // the weight each lift opened at in the session before it, in the walk's own order
    const lastOpen = {}, prev = new Map()
    for (const l of lines) if (l.what === 'set' && l.n === 1 && !prev.has(`${l.day} ${l.ex}`)) { prev.set(`${l.day} ${l.ex}`, lastOpen[l.ex]); lastOpen[l.ex] = l.w }
    for (const l of flagged) expect(l.w, l.text).not.toBe(prev.get(`${l.day} ${l.ex}`))
    debriefs.forEach((l, i) => { if (i && FIRST.test(l.text)) expect(FIRST.test(debriefs[i - 1].text), l.text).toBe(false) })
    // never for the same lift in two of its sessions running
    const order = [...new Set(lines.filter(l => l.what === 'set' && l.n === 1).map(l => `${l.day} ${l.ex}`))]
    const flaggedKey = new Set(flagged.map(l => `${l.day} ${l.ex}`))
    const lastOf = {}
    for (const k of order) { const ex = k.slice(11); if (flaggedKey.has(k)) expect(flaggedKey.has(lastOf[ex]), k).toBe(false); lastOf[ex] = k }
    const days = flagged.map(l => `${l.ex} ${l.day}`)
    for (const l of flagged) expect(flagged.filter(x => x.ex === l.ex && x.day === l.day), l.text).toHaveLength(1)
    expect(days.length).toBe(new Set(days).size)
  })

  it('check 12: stakes at most one per set and one per exercise, only before the last work set, no threat, the weight the rule gives', () => {
    const STAKES = /All \d+ on the last one and it moves to ([\d.]+) kilos\./g
    const withStakes = debriefs.filter(l => l.text.match(STAKES))
    expect(withStakes.length).toBeGreaterThan(10)
    const perLift = {}
    for (const l of withStakes) {
      expect(l.text.match(STAKES), l.text).toHaveLength(1)
      expect(l.n, l.text).toBe(l.of - 1)
      perLift[`${l.day} ${l.ex}`] = (perLift[`${l.day} ${l.ex}`] || 0) + 1
      expect(l.text).not.toMatch(list(['or', 'otherwise', 'stay stuck', 'miss', 'fail']))
    }
    for (const n of Object.values(perLift)) expect(n).toBe(1)
    // never after a short set in the same exercise
    for (const l of withStakes) expect(lines.some(x => x.day === l.day && x.ex === l.ex && x.what === 'set' && x.reps < x.planned), l.text).toBe(false)
  })

  it('check 13: the extra-rep invite only on a rep-range lift (curl, lateral raise) and with a way out', () => {
    const invites = lines.filter(l => /would be a new best at this weight/.test(l.text))
    for (const l of invites) { expect(l.ex, l.text).toMatch(/^(Curl|Lateral raise)$/); expect(l.text).toMatch(/Only if it.s there\./) }
    for (const line of TRAINER.invite) expect(norm(line)).toMatch(/Only if it's there\.$/)
  })

  // R90: what the voice promises is what the next session opens at. A routine is told by its lifts (the start line has no name on a fifth workout of the week).
  it('"moves to X" (next time, or at stake) is the weight the lift\'s next session in that routine opens at', () => {
    const routineOf = {}
    for (const d of new Set(lines.map(l => l.day))) routineOf[d] = [...new Set(lines.filter(l => l.day === d && l.ex).map(l => l.ex))].join(' + ')
    const days = [...new Set(lines.map(l => l.day))]
    const openedAt = (day, ex) => lines.find(l => l.day === day && l.ex === ex && l.what === 'set' && l.n === 1)?.w
    let claims = 0
    for (const l of debriefs) {
      const said = /moves to ([\d.]+) kilos/.exec(l.text)
      if (!said) continue
      const next = days.slice(days.indexOf(l.day) + 1).find(d => routineOf[d] === routineOf[l.day] && openedAt(d, l.ex) != null)
      if (!next) continue
      claims++
      expect(+said[1], `${l.day} ${l.ex}: ${l.text} -> ${next}`).toBe(openedAt(next, l.ex))
    }
    expect(claims).toBeGreaterThan(20)
  })
  it('check 14: nothing during a normal set, nothing after the go line until the next set is ticked', () => {
    const secs = l => l.time.split(':').reduce((a, x) => a * 60 + +x, 0)
    const setOf = l => `${l.ex} ${l.what} ${l.n}`
    const goes = lines.flatMap((l, i) => (l.kind === 'go' ? [i] : []))
    expect(goes.length).toBeGreaterThan(100)
    for (const i of goes) {
      const go = lines[i], next = lines[i + 1]
      expect(go.text).toBe('When you’re ready.')
      expect(next?.day, go.text).toBe(go.day) // the last go of a workout is followed by that workout's finish
      expect(setOf(next), `${go.day} ${go.time}`).not.toBe(setOf(go)) // the next line belongs to the next set's tick, not to the set just done
      expect(secs(next) - secs(go), `${go.day} ${go.time} -> ${next.time}`).toBeGreaterThanOrEqual(25) // a set takes about 30 s
    }
  })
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
    const closers = days => new Set(finishes.filter(f => days(f.day)).map(f => closerOf(f.text)).map(c => CLOSER_ROTATION.find(r => c.endsWith(r)) || c)) // a record day's closer is the rotating one after its record line
    const others = closers(d => !shortDays.has(d))
    for (const c of closers(d => shortDays.has(d))) expect(others.has(c), c).toBe(true)
  })

  // Two freezes cover the missed weeks (lib/streak.js), so before R99 the finish said the streak on the day back.
  it('check 18: after a gap of 14 days or more no gap length, no "back", no streak line', () => {
    const days = [...new Set(lines.map(l => l.day))]
    const gaps = days.map((d, i) => (i ? (Date.parse(d) - Date.parse(days[i - 1])) / 864e5 : 0))
    const after = days.filter((d, i) => gaps[i] >= 14)
    expect(after.length).toBeGreaterThanOrEqual(1)
    for (const d of after) {
      const finish = finishes.find(f => f.day === d).text
      expect(finish, finish).not.toMatch(/in a row|\bback\b|\d+ (?:days|weeks) (?:since|off|away|without)/)
    }
    expect(finishes.some(f => /in a row/.test(f.text))).toBe(true) // the streak is still said on the other days
  })
  it('no counters read in a row at the finish (psych 4.7.4)', () => {
    const COUNTER = [/\d+ weeks? in a row/, /Workout \d+ this week/, /\d+ more to hit your week/, /workouts? this week, \d+ at this point last week|Last week at this point, it was/]
    for (const { text } of finishes) expect(COUNTER.filter(re => re.test(text)).length, text).toBeLessThanOrEqual(1)
    expect(finishes.some(f => COUNTER.some(re => re.test(f.text)))).toBe(true)
  })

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

  // A rest's speech: its debrief, any numbers, milestone, briefing and note (the call and the go are the cues at the end, not counted).
  const rests = []
  for (const l of lines) {
    if ((l.kind === 'rest' || l.kind === 'record') && l.what) {
      const k = `${l.day} ${l.ex} ${l.what} ${l.n}/${l.of}`
      if (rests.at(-1)?.k !== k) rests.push({ k, sec: l.rest, ms: 0, texts: [], brief: false })
      const r = rests.at(-1); r.ms += speechMs(l.text); r.texts.push(l.text)
    } else if (l.kind === 'brief' && !l.what && rests.at(-1) && !rests.at(-1).closed) { const r = rests.at(-1); r.ms += speechMs(l.text); r.texts.push(l.text); r.brief = true } // the next exercise's briefing
    if (['call', 'go', 'finish'].includes(l.kind) && rests.at(-1)) rests.at(-1).closed = true
  }
  it('check 20: speech per rest is at most 25% of the rest, by speechMs, on rests without a briefing', () => {
    const plain = rests.filter(r => !r.brief)
    expect(plain.length).toBeGreaterThan(300)
    for (const r of plain) expect(r.ms, `${r.k}: ${r.texts.join(' ')}`).toBeLessThanOrEqual(r.sec * 250)
  })
  it('check 20 (rests with a briefing, reported on their own, no bound)', () => {
    expect(rests.filter(r => r.brief).length).toBeGreaterThan(50)
  })
  // R116: the session (everything before the finish) under 500 words, the whole day with its finish under 510.
  it('check 21: words per workout stay under about 500', () => {
    const days = [...new Set(lines.map(l => l.day))]
    expect(days).toHaveLength(30)
    const total = (d, all) => lines.filter(l => l.day === d && (all || l.kind !== 'finish')).map(l => wordCount(l.text)).reduce((a, b) => a + b, 0)
    for (const d of days) { expect(total(d), d).toBeLessThan(500); expect(total(d, true), `${d} with its finish`).toBeLessThan(510) }
  })
  it('check 22: a debrief is 3 to 12 words, 20 on an event (the bare number is allowed when there is nothing else true to say, S8)', () => {
    for (const { text } of debriefs) {
      expect(wordCount(text), text).toBeLessThanOrEqual(EVENT.test(text) ? 20 : 12)
      if (wordCount(text) < 3) expect(text).toMatch(/^\d+\.$/)
    }
  })
  it('check 23: praise words in at most 1 of 4 debriefs, never twice in a row', () => {
    const praised = debriefs.map(l => PRAISE.test(l.text))
    expect(praised.filter(Boolean).length).toBeLessThanOrEqual(debriefs.length / 4)
    praised.forEach((p, i) => { if (i && p) expect(praised[i - 1]).toBe(false) })
  })
  // Cue and information lines are the same words every time on purpose (psych 3.5): the sets left, "Work sets now.", the call, the go,
  // "10 seconds", the next-step lines and the once-per-exercise facts. What is left is colour: acknowledgements, record lines, closers.
  const CUE = /^\d|^(?:\d+ sets? left|Work sets now|10 seconds|When you.re ready|Same again next time|A longer rest is there if you want it|First day at this weight|A bit short of the plan|Next time it goes to|Next one|Last set of)\b/
  // R114: a reps or seconds beat is a plan fact with a digit, but it is said once per exercise, so it repeats nowhere in one exercise.
  const BEAT = /^\d+ (?:reps?|seconds?) more than last time\.$/
  it('check 24 (R114): a rep or second beat is said once per exercise in a workout', () => {
    const seen = new Set()
    for (const l of lines.filter(x => x.ex && x.kind !== 'brief')) for (const sentence of l.text.split(/(?<=[.!?])\s+/)) if (BEAT.test(sentence)) {
      const k = `${l.day} ${l.ex}`
      expect(seen.has(k), `${k}: "${sentence}" twice`).toBe(false)
      seen.add(k)
    }
    expect(seen.size).toBeGreaterThan(3)
  })
  it('check 24: no colour line repeats inside one workout, cue lines exempt', () => {
    let colour = 0
    for (const d of new Set(lines.map(l => l.day))) {
      const seen = new Map()
      for (const l of lines.filter(x => x.day === d && x.kind !== 'brief')) for (const sentence of l.text.split(/(?<=[.!?])\s+/)) {
        if (CUE.test(sentence) || (/\d/.test(sentence) && !BEAT.test(sentence))) continue
        colour++
        expect(seen.has(sentence), `${d}: "${sentence}" in "${seen.get(sentence)}" and "${l.text}"`).toBe(false)
        seen.set(sentence, l.text)
      }
    }
    expect(colour).toBeGreaterThan(30)
  })
  it('check 25: the same closer in at most 2 of any 5 workouts, and never the same as either of the two before', () => {
    const closers = finishes.map(f => closerOf(f.text))
    expect(closers.every(Boolean)).toBe(true)
    const used = closers.map(c => CLOSER_ROTATION.find(r => c.endsWith(r)) || c) // a record day's closer is the rotating one after its record line
    for (let i = 0; i + 5 <= used.length; i++) for (const c of new Set(used.slice(i, i + 5))) expect(used.slice(i, i + 5).filter(x => x === c).length, `${c} in workouts ${i + 1}-${i + 5}`).toBeLessThanOrEqual(2)
    used.forEach((c, i) => { if (i > 1 && CLOSER_ROTATION.includes(c)) expect([used[i - 1], used[i - 2]], `workout ${i + 1}`).not.toContain(c) })
    expect(new Set(used.filter(c => CLOSER_ROTATION.includes(c))).size).toBe(3)
  })
  test.todo('check 26: the same insight kind not two workouts running (psych 6, later step T3)')

  it('check 27: no superlatives outside a record line', () => free(list(['incredible', 'amazing', 'perfect', 'awesome', 'crushed', 'smashed']), { skipRecord: true }))
  it('check 28: no "we" crediting the lifter\'s work', () => free(list(['we'])))
  it('check 29: no rhetorical questions', () => free(/\?/))
  it('check 30: the number sits in the first three words of a debrief', () => {
    for (const { text } of debriefs) expect(text.split(/\s+/).slice(0, 3).join(' '), text).toMatch(/\d/)
  })
  it('check 30 (the call): the number sits in the first three words of a call, and it is the next set\'s planned weight and reps', () => {
    const calls = lines.flatMap((l, i) => (l.kind === 'call' ? [i] : []))
    expect(calls.length).toBeGreaterThan(100)
    let numbered = 0
    for (const i of calls) {
      const c = lines[i]
      expect(c.text.split(/\s+/).slice(0, 3).join(' '), c.text).toMatch(/\d/)
      const m = /^(?:([\d.]+) kilos for )?(\d+) reps?\. 10 seconds\.$/.exec(c.text)
      if (!m) { expect(c.text, 'a call with no numbers is the plain line, said when they were said at the start').toBe('10 seconds'); continue }
      // the next set's own line (its debrief, or its record), the first of that day that is not this set's
      const next = lines.slice(i + 1).find(l => l.day === c.day && (l.kind === 'rest' || l.kind === 'record') && l.ex && `${l.ex} ${l.what} ${l.n}` !== `${c.ex} ${c.what} ${c.n}`)
      if (!next) continue // the last set of a workout has no rest, so no line of its own
      numbered++
      expect([next.w, next.planned], `${c.day} ${c.ex}: ${c.text}`).toEqual([+(m[1] || 0), +m[2]])
    }
    expect(numbered).toBeGreaterThan(100)
  })

  // T6: every style pack (calm, drill, hype, deadpan) passes the hard wording guardrails.
  it('style packs pass checks 2-7 and 27-29 (and check 1 outside drill)', () => {
    const CHECK1 = list(['must', 'should', 'have to', 'need to', 'make sure', "you'd better", 'no excuses', 'I want you to'])
    const CHECK2 = new RegExp(`${list(['behind', 'skipped', 'missed', 'catch up', 'make up for', 'lazy', 'failed', 'lost your', 'broke', 'less than last']).source}|\\bonly (?:\\d|\\{\\d)`, 'i')
    const CHECK3 = new RegExp(`\\byou(?:'re| are) (?:strong|a beast|a machine|a natural|weak)\\b|${list(['proud of you', "I'm impressed"]).source}`, 'i')
    const CHECK4 = new RegExp(`${list(['most lifters', 'average', 'others', 'everyone else']).source}|\\btop \\d+ percent`, 'i')
    const CHECK5 = list(['clean', 'smooth', 'form', 'depth', 'bar moved', 'looked', 'you had more', 'easy', 'room to spare', 'all of it'])
    const CHECK6 = list(['will make you', 'guaranteed', 'today we get'])
    const CHECK7 = list(['burn', 'calories', 'earn your', 'weight loss', 'look'])
    const CHECK27 = list(['incredible', 'amazing', 'perfect', 'awesome', 'crushed', 'smashed'])
    const CHECK28 = list(['we'])
    for (const style of ['calm', 'drill', 'hype', 'deadpan']) {
      for (const [moment, arr] of Object.entries(PACKS[style])) {
        for (const raw of arr) {
          const text = norm(raw)
          if (style !== 'drill') expect(text, `${style}.${moment}`).not.toMatch(CHECK1)
          for (const re of [CHECK2, CHECK3, CHECK4, CHECK5, CHECK6, CHECK7, CHECK28]) expect(text, `${style}.${moment}`).not.toMatch(re)
          if (moment !== 'record') expect(text, `${style}.${moment}`).not.toMatch(CHECK27)
          expect(text, `${style}.${moment}`).not.toMatch(/\?/)
        }
      }
    }
  })
})

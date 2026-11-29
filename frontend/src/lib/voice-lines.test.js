import { describe, expect, it } from 'vitest'
import { factLine, startText, finishText, weightWords, speakableNote, speechMs, durationWords } from './voice-lines.js'
import { FACT_LINES, CLOSERS, NEWS } from './voice-styles.js'
import { CLOSER_ROTATION } from './voice-news.js'
import { _setLangState } from './i18n-core.js'
import de from '../locales/de.js'
import ru from '../locales/ru.js'
import fr from '../locales/fr.js'
import tr from '../locales/tr.js'

const S = { unit: 'kg' }

describe('voice-lines', () => {
  it('starts with the greeting, then the week', () => {
    const facts = [{ kind: 'dayPart', vals: { part: 'evening' } }, { kind: 'weekVsSamePoint', vals: { n: 3, before: 2 } }]
    expect(startText(S, facts)).toBe('Good evening. Let’s get to work. 3 workouts this week, 2 at this point last week.')
  })

  it('finishes with the minutes, the facts and the style closer', () => {
    const facts = [{ kind: 'todayVsUsual', vals: { name: 'Push' } }]
    expect(finishText({ ...S, cueStyle: 'plain' }, facts, 52)).toBe('Done in 52 minutes. More work than your usual Push. Good work.')
    expect(finishText({ ...S, cueStyle: 'calm' }, [], 52)).toBe('Done in 52 minutes. Well done. Rest well.')
    expect(finishText({ ...S, cueStyle: 'nope' }, [], 52)).toBe('Done in 52 minutes. Good work.')
  })

  it('stops adding facts before 70 words, the closer still last', () => {
    const long = { kind: 'weekTotal', vals: { kg: 12000 } }
    const out = finishText(S, Array(6).fill(long), 40)
    expect(out.split('lifted this week').length - 1).toBe(4)
    expect(out.split(/\s+/).length).toBe(58)
    expect(out.endsWith('Good work.')).toBe(true)
  })

  it('counts the closer in the budget: a 5th fact would fit without it (69 words), but not with it (71)', () => {
    const long = { kind: 'weekTotal', vals: { kg: 12000 } }
    const line = factLine(S, long)
    const w = x => x.split(/\s+/).length
    const bare = w(finishText(S, [], 40)) // "Done in 40 minutes. Good work."
    const noCloser = bare - w('Good work.')
    expect(noCloser + 5 * w(line)).toBeLessThanOrEqual(70) // five facts fit without the closer
    expect(noCloser + 5 * w(line) + w('Good work.')).toBeGreaterThan(70) // and not with it
    expect(finishText(S, Array(5).fill(long), 40).split(line).length - 1).toBe(4)
  })

  it('says a trend in the unit the exercise is shown in', () => {
    const lb = { unit: 'kg', exUnit: { bench: { unit: 'lb', _ts: 1 } } }
    expect(factLine(lb, { kind: 'trend4w', vals: { id: 'bench', name: 'Bench Press', kg: 2.5 } })).toBe('Your estimated max on Bench Press is up 6 pounds over 4 weeks.')
    expect(factLine(S, { kind: 'trend4w', vals: { id: 'bench', name: 'Bench Press', kg: 2.5 } })).toBe('Your estimated max on Bench Press is up 3 kilos over 4 weeks.')
  })

  it('says tonnes in the profile unit, in full', () => {
    expect(factLine({ unit: 'lb' }, { kind: 'milestone', vals: { what: 'tonnes', n: 5 } })).toBe('5,000 pounds lifted, all time.')
    expect(factLine(S, { kind: 'weekTotal', vals: { kg: 950.4 } })).toBe('950 kilos lifted this week, more than at this point last week.')
  })

  it('rounds a week of 1,000 or more: tonnes in kilos, hundreds in pounds', () => {
    const week = (p, kg) => factLine(p, { kind: 'weekTotal', vals: { kg } })
    expect(week(S, 7040)).toBe('About 7 tonnes lifted this week, more than at this point last week.')
    expect(week(S, 7460)).toBe('About 7.5 tonnes lifted this week, more than at this point last week.')
    expect(week(S, 1000)).toBe('About 1,000 kilos lifted this week, more than at this point last week.')
    expect(week(S, 9980)).toBe('About 10 tonnes lifted this week, more than at this point last week.')
    expect(week(S, 12345.6)).toBe('About 12 tonnes lifted this week, more than at this point last week.')
    expect(week({ unit: 'lb' }, 15340)).toBe('About 15,300 pounds lifted this week, more than at this point last week.')
    expect(factLine(S, { kind: 'milestone', vals: { what: 'tonnes', n: 5 } })).toBe('5 tonnes lifted, all time.')
  })

  it('cuts a note to the room by the speech rate, and a room cap is a ceiling', () => {
    const two = 'A'.repeat(206) + '. ' + 'B'.repeat(206) + '.'
    expect(speechMs(speakableNote(two, 15000, 1, true))).toBeLessThan(15000)
    expect(speakableNote(two, 15000, 1, true)).toBe('A'.repeat(206) + '.') // the crossing sentence is dropped
    expect(speakableNote(two, 15000)).toBe(two) // the plain cap keeps it whole
    const solid = 'X'.repeat(300) // no space to cut at: still under the ceiling
    expect(speechMs(speakableNote(solid, 5000, 1, true))).toBeLessThan(5000)
    const words = Array.from({ length: 40 }, (_, i) => 'word' + i).join(' ') + '.'
    expect(speechMs(speakableNote(words, 12000, 0.5, true), 0.5)).toBeLessThanOrEqual(12000)
    expect(speechMs(speakableNote(words, 12000, 1, true), 1)).toBeLessThanOrEqual(12000)
  })

  it('says a duration the way a person would', () => {
    expect(durationWords(45)).toBe('45 seconds')
    expect(durationWords(60)).toBe('1 minute')
    expect(durationWords(150)).toBe('2 minutes and 30 seconds')
    expect(durationWords(59 * 60)).toBe('59 minutes')
    expect(durationWords(3600)).toBe('1 hour')
    expect(durationWords(65 * 60)).toBe('1 hour and 5 minutes')
    expect(durationWords(135 * 60)).toBe('2 hours and 15 minutes')
    expect(finishText(S, [], 65)).toBe('Done in 1 hour and 5 minutes. Good work.')
  })

  it('says the plural and the zero cases', () => {
    expect(factLine(S, { kind: 'streak', vals: { weeks: 3 } })).toBe('3 weeks in a row.')
    expect(factLine(S, { kind: 'weekLeft', vals: { left: 0 } })).toBe('That’s your week done.')
    expect(factLine(S, { kind: 'weekLeft', vals: { left: 2 } })).toBe('2 more to hit your week.')
    expect(factLine(S, { kind: 'records', vals: { n: 2, name: '' } })).toBe('2 new bests today.')
  })

  it('stops at the 50 word limit, in ranked order', () => {
    const f = { kind: 'weekTotal', vals: { kg: 5 } }
    const out = startText(S, [{ kind: 'dayPart', vals: { part: 'night' } }, ...Array(6).fill(f)])
    expect(out.split(/\s+/).length).toBeLessThanOrEqual(50)
    expect(out.split('lifted this week').length - 1).toBeLessThan(6)
    expect(out.startsWith('A late one.')).toBe(true)
  })

  it('reads the plural forms of a pack', () => {
    _setLangState('ru', ru)
    try {
      expect(factLine(S, { kind: 'streak', vals: { weeks: 5 } })).toBe('5 недель подряд.')
    } finally { _setLangState('en', null) }
  })

  it('says nothing for an unknown kind', () => {
    expect(factLine(S, { kind: 'zzz', vals: {} })).toBe('')
  })

  it('has every new line in a pack', () => {
    const src = [...Object.values(FACT_LINES), ...Object.values(CLOSERS), ...CLOSER_ROTATION, '{0}. Same as last time.', '{0} week in a row.', '{0} weeks in a row.', '{0} new best today.', '{0} new bests today.']
    expect(src.filter(k => !(k in de))).toEqual([])
    expect(NEWS.closer in de).toBe(true)
    expect(weightWords(1, 'kg')).toBe('1 kilo')
  })
})

describe('speakableNote', () => {
  it('drops symbols and emoji, and keeps the words', () => {
    const out = speakableNote('SESIÓN: máx. ~75 min · 4x8 → RIR 2 💪 *tempo* #3 a_b | c')
    expect(out).not.toMatch(/[~·→*#_|💪]/u)
    expect(out).toContain('4 times 8, then RIR 2')
    expect(out).toContain('RIR 2')
  })
  it('reads gym shorthand: times, at, to; links dropped', () => {
    expect(speakableNote('Do 3x10 @ 80kg')).toBe('Do 3 times 10, at 80kg.')
    expect(speakableNote('4 × 8 then 80 → 85')).toBe('4 times 8 then 80, then 85.')
    expect(speakableNote('4x8 -> RIR 2')).toBe('4 times 8, then RIR 2.')
    expect(speakableNote('See https://example.com/x and www.example.org now')).toBe('See and now.')
    expect(speakableNote('Pause @\n→ Squeeze')).toBe('Pause. Squeeze.')
    expect(speakableNote('60 → 70 → 80')).toBe('60, then 70, then 80.')
    expect(speakableNote('3x10 @ 80 @ RPE 8')).toBe('3 times 10, at 80, at RPE 8.')
    expect(speakableNote('4\nx 8')).toBe('4. x 8.')
    expect(speakableNote('box 4xl size')).toBe('box 4xl size.')
  })
  it('uses note-only words, not the range or place keys', () => {
    try {
      _setLangState('fr', fr); expect(speakableNote('4x8 → RIR 2')).toBe('4 fois 8, puis RIR 2.')
      _setLangState('ru', ru); expect(speakableNote('3x10 @ 80')).toBe('3 по 10, при 80.')
      _setLangState('tr', tr); expect(speakableNote('3x10 @ 80kg')).toBe('3 çarpı 10, 80kg ile.')
    } finally { _setLangState('en', null) }
  })
  it('turns line breaks into sentence ends', () => {
    expect(speakableNote('Grip wide\nElbows in.\n\nPause at the bottom')).toBe('Grip wide. Elbows in. Pause at the bottom.')
  })
  it('stops at the end of the sentence that passes the limit, and keeps that sentence whole', () => {
    const note = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here.`).join(' ')
    const out = speakableNote(note)
    expect(out.endsWith('here.')).toBe(true)
    expect(out.length).toBeLessThan(note.length)
    expect(speechMs(out)).toBeGreaterThanOrEqual(30000)
    expect(speechMs(out.slice(0, out.lastIndexOf('. ') + 1))).toBeLessThan(30000)
  })
  it('drops emoji modifiers, flags and keycaps', () => {
    expect(speakableNote('Nice 👍🏽 go 🇪🇸 do 1️⃣ now')).toBe('Nice go do 1 now.')
  })
  it('does not put a full stop after a colon or comma', () => {
    expect(speakableNote('Warm-up:\n2 sets')).toBe('Warm-up. 2 sets.')
  })
  it('cuts a note with no full stop at a space, never mid-word', () => {
    const out = speakableNote(Array(300).fill('word').join(' '))
    expect(out.endsWith('word')).toBe(true)
    expect(out.split(' ').every(w => w === 'word')).toBe(true)
    expect(speechMs(out)).toBeLessThan(30000)
    expect(speechMs(out)).toBeGreaterThan(28000)
  })
  it('cuts a script with no spaces at the character that reaches the limit', () => {
    const out = speakableNote('ก'.repeat(900))
    expect(speechMs(out)).toBeGreaterThanOrEqual(30000)
    expect(speechMs(out.slice(0, -1))).toBeLessThan(30000)
  })
  it('drops a long sentence that follows a short one, and cuts mixed scripts at the character', () => {
    expect(speakableNote('Setup.\n' + Array(300).fill('word').join(' '))).toBe('Setup.')
    const out = speakableNote('注意 ' + '字'.repeat(800))
    expect(out.length).toBeGreaterThan(400)
    expect(speechMs(out)).toBeGreaterThanOrEqual(30000)
  })
  it('knows sentence ends in other scripts', () => {
    const note = Array.from({ length: 80 }, (_, i) => `第${i}句话在这里。`).join('')
    const out = speakableNote(note)
    expect(out.endsWith('。')).toBe(true)
    expect(out.length).toBeLessThan(note.length)
    expect(speechMs(out)).toBeGreaterThanOrEqual(30000)
    expect(speechMs(out.slice(0, out.lastIndexOf('。', out.length - 2) + 1))).toBeLessThan(30000)
  })
  it('keeps a short note whole and says nothing for none', () => {
    expect(speakableNote('Slow down.')).toBe('Slow down.')
    expect(speakableNote('')).toBe('')
    expect(speakableNote(undefined)).toBe('')
    expect(speakableNote(' · ~ ')).toBe('')
  })

  describe('the weekly plan', () => {
    const dp = (bare = true) => ({ kind: 'dayPart', vals: { part: 'evening', bare } })
    const today = vals => ({ kind: 'planToday', vals })
    it('the start says the session and its place, after the bare greeting', () => {
      expect(startText(S, [dp(), today({ name: 'Pull A', n: 3, of: 4 })])).toBe('Good evening. Welcome to Pull A, workout 3 of 4 this week.')
      expect(startText(S, [dp(), today({ name: '', n: 3, of: 4 })])).toBe('Good evening. Workout 3 of 4 this week.')
      expect(startText(S, [dp(), today({ name: 'Pull A', n: 5, of: 4 })])).toBe('Good evening. Workout 5 this week.')
      expect(startText(S, [dp(false)])).toBe('Good evening. Let’s get to work.')
    })
    it('the bare greeting for each part of the day', () => {
      const bare = part => startText(S, [{ kind: 'dayPart', vals: { part, bare: true } }])
      expect(['morning', 'afternoon', 'evening', 'night'].map(bare)).toEqual(['Good morning.', 'Good afternoon.', 'Good evening.', 'A late one.'])
    })
    it('the finish says week done, then what comes next, then the closer, outside the 70 words', () => {
      const long = { kind: 'weekTotal', vals: { kg: 12000 } }
      const tail = [{ kind: 'weekLeft', vals: { left: 0 } }, { kind: 'planNext', vals: { when: 'tomorrow', rest: true } }]
      const out = finishText(S, [...Array(6).fill(long), ...tail], 40)
      expect(out.endsWith('That’s your week done. Tomorrow is a rest day. Well earned. Enjoy it.')).toBe(true)
    })
    it('two closers replace the style\'s: the week\'s last workout beats a record day, which beats the style', () => {
      const rec = { kind: 'records', vals: { n: 1, name: 'Bench Press' } }
      const week = { kind: 'weekLeft', vals: { left: 0 } }
      const calm = { ...S, cueStyle: 'calm' }
      expect(finishText(calm, [rec], 52)).toBe('Done in 52 minutes. A new best on Bench Press today. A day for the record books. Good work.')
      expect(finishText(calm, [rec, week], 52)).toBe('Done in 52 minutes. A new best on Bench Press today. That’s your week done. Well earned. Enjoy it.')
      expect(finishText(calm, [{ kind: 'weekLeft', vals: { left: 2 } }], 52)).toBe('Done in 52 minutes. 2 more to hit your week. Well done. Rest well.')
    })
    it('a session named for tomorrow is not followed by the week closer: the style or record closer is used', () => {
      const week = { kind: 'weekLeft', vals: { left: 0 } }
      const next = { kind: 'planNext', vals: { when: 'tomorrow', name: 'Upper' } }
      const out = finishText({ ...S, cueStyle: 'calm' }, [week, next], 52)
      expect(out).toBe('Done in 52 minutes. That’s your week done. Tomorrow: Upper. Well done. Rest well.')
      expect(out).not.toContain('Well earned')
      expect(finishText({ ...S, cueStyle: 'calm' }, [{ kind: 'records', vals: { n: 1, name: 'Bench Press' } }, week, next], 52)).toContain('Tomorrow: Upper. A day for the record books. Good work.')
    })
    it('R98: a closer given by trainer mode replaces the style\'s; a record day says the record line, then that closer', () => {
      const rec = { kind: 'records', vals: { n: 1, name: 'Bench Press' } }
      expect(finishText(S, [], 52, 'Nice work today.')).toBe('Done in 52 minutes. Nice work today.')
      expect(finishText(S, [rec], 52, 'Well done today.')).toBe('Done in 52 minutes. A new best on Bench Press today. A day for the record books. Well done today.')
      expect(finishText(S, [rec, { kind: 'weekLeft', vals: { left: 0 } }], 52, 'Well done today.')).toContain('Well earned. Enjoy it.')
    })
    it('the record closer needs the record\'s own line in the text', () => {
      const long = { kind: 'weekTotal', vals: { kg: 12000 } }
      const out = finishText(S, [...Array(6).fill(long), { kind: 'records', vals: { n: 2 } }], 40)
      expect(out).not.toContain('new bests')
      expect(out.endsWith('Good work.')).toBe(true)
      expect(out).not.toContain('record books')
    })
    it('says last week only when the start said the count', () => {
      expect(factLine(S, { kind: 'weekVsSamePoint', vals: { n: 3, before: 2, beforeOnly: true } })).toBe('Last week at this point, it was 2 workouts.')
      expect(factLine(S, { kind: 'weekVsSamePoint', vals: { n: 3, before: 1, beforeOnly: true } })).toBe('Last week at this point, it was 1 workout.')
    })
    it('the record closer does not look ahead: "Tomorrow: Legs A." comes before it, not a rest wish', () => {
      const out = finishText(S, [{ kind: 'records', vals: { n: 2 } }, { kind: 'planNext', vals: { when: 'tomorrow', name: 'Legs A' } }], 40)
      expect(out.endsWith('Tomorrow: Legs A. A day for the record books. Good work.')).toBe(true)
    })
    it('says each next line', () => {
      const next = vals => factLine(S, { kind: 'planNext', vals })
      expect([next({ when: 'tomorrow', name: 'Legs A' }), next({ when: 'next', name: 'B' }), next({ when: 'next', rest: true }), next({ when: 'tomorrow', rest: true })])
        .toEqual(['Tomorrow: Legs A.', 'Next time: B.', 'Next is a rest day.', 'Tomorrow is a rest day.'])
    })
  })
})

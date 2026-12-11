// Turns the facts of voice-facts.js into spoken lines. One neutral set of lines for every style;
// only the closer at the end follows the style. The clock is not read here.
import { t, tn, tnf, dateLocale, getLang } from './i18n-core.js'
import { fmtNum } from './format.js'
import { exUnitOf, shownWeight, profileUnit } from './ex-unit.js'
import { closing } from './voice-news.js'
import { cueStyleOf, NEWS, FACT_LINES as L, CLOSERS } from './voice-styles.js'

/** An exercise name as it is spoken and captioned: first letter capital (catalogue names are lower case). Display only. */
export const spokenName = n => (n ? n.charAt(0).toLocaleUpperCase(dateLocale()) + n.slice(1) : '')

/** A weight said in words, in the unit given ("80 kilos", "45 pounds"). */
export const weightWords = (w, unit) => (unit === 'lb' ? tnf('{0} pound', '{0} pounds', w, fmtNum(w)) : tnf('{0} kilo', '{0} kilos', w, fmtNum(w)))

// About how long a line takes to say, in ms: enough for a clip not to start over it.
export const speechMs = (text, rate = 1) => Math.round((350 + String(text || '').length * 65) / (rate > 0 ? rate : 1))

/** A note as it is said: symbols and emoji dropped, line breaks as sentence ends, cut after the
 *  sentence whose end passes `maxMs` of speech: that sentence stays whole, and a later sentence that
 *  alone passes it is dropped. A first sentence that alone passes it is cut at the last space before
 *  (a space in the first half of the cut does not count; a script with no spaces is cut at the character).
 *  `rate` is the speech rate. With `hard` (a room cap from a short rest) maxMs is a ceiling: the sentence
 *  that would cross it is dropped too.
 *  '' for none. */
export function speakableNote(text, maxMs = 30000, rate = 1, hard = false) {
  // Gym shorthand first, while the symbols are still there (R51): links go, "a @ b" and "a → b" become words, "3x10" "3 times 10".
  const W = '([\\p{L}\\p{N}]+(?:[.,]\\p{N}+)*)'
  // A chain ("60 → 70 → 80") shares its middle word, so each pass converts one link until none is left.
  const link = (str, sep, key) => { for (let prev = ''; prev !== str;) { prev = str; str = str.replace(new RegExp(`${W}[ \\t]*${sep}[ \\t]*${W}`, 'gu'), (_, a, b) => t(key, a, b)) } return str }
  const words = link(link(String(text || '').replace(/(?:https?:\/\/|www\.)\S+/gi, ' '), '@', '{0}, at {1}'), '(?:→|->)', '{0}, then {1}')
    .replace(/(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)[ \t]*[x×][ \t]*(\d+(?:[.,]\d+)?)(?![.,]?\d)/gu, (_, a, b) => t('{0} times {1}', a, b))
  const flat = words.replace(/->|[·•→@~*#_|\uFE0F\u200D\u20E3]|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}/gu, ' ')
    .split(/[\r\n]+/).map(l => l.replace(/\s+/g, ' ').trim()).filter(l => /[\p{L}\p{N}]/u.test(l))
    .map(l => l.replace(/[,;:]$/, '.')).map(l => (/[.!?…。！？।؟۔]$/.test(l) ? l : l + '.')).join(' ')
  let out = ''
  for (const sentence of flat.match(/.+?(?:[.!?…]+(?=\s|$)|[。！？।؟۔]+|$)/gs) || []) {
    if (speechMs(sentence.trim(), rate) >= maxMs) {
      if (out) return out
      let n = 1
      while (n < sentence.length && speechMs(sentence.slice(0, n), rate) < maxMs) n++
      const head = sentence.slice(0, hard && n > 1 ? n - 1 : n) // the first char that crosses is out under a ceiling
      const sp = head.lastIndexOf(' ')
      return (sp > head.length / 2 ? head.slice(0, sp) : head).trim() // a far-back space (mixed scripts) is no word end
    }
    const next = (out + ' ' + sentence.trim()).trim()
    if (hard && out && speechMs(next, rate) >= maxMs) break
    out = next
    if (speechMs(out, rate) >= maxMs) break
  }
  return out
}

/** A length of time in words: "45 seconds", "2 minutes and 30 seconds", "1 hour and 5 minutes" (seconds are dropped from an hour on). */
export function durationWords(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60
  const part = (n, one, other) => tnf(one, other, n, fmtNum(n))
  const hour = n => part(n, '{0} hour', '{0} hours')
  const minute = n => part(n, '{0} minute', '{0} minutes')
  const second = n => part(n, '{0} second', '{0} seconds')
  // lean: these languages say a two-part time with no "and"; add a language here if its voice reads the conjunction stiffly.
  const bare = { ja: '', zh: '', 'zh-TW': '', ko: ' ', th: ' ' }[getLang()]
  const join = parts => (bare !== undefined ? parts.filter(Boolean).join(bare) : new Intl.ListFormat(dateLocale(), { type: 'conjunction' }).format(parts.filter(Boolean)))
  if (h) return join([hour(h), m && minute(m)])
  if (m) return join([minute(m), s && second(s)])
  return second(s)
}

// Volumes are in the profile's unit (R6); the milestone's n is the rung in thousands of it.
const tonnes = n => tnf('{0} tonne', '{0} tonnes', n, fmtNum(n))
const milestoneWords = (S, n) => (profileUnit(S) === 'lb' ? weightWords(n * 1000, 'lb') : tonnes(n))
// A week's total as [words, rounded, spoken]: `spoken` is the amount those words say, so two weeks compare as heard. From 1,000 up it is rounded ("7 tonnes", "7,500 pounds") and the
// line says "About" in its own sentence, so each language puts the word and its case right.
export function weekWords(S, v) {
  const unit = profileUnit(S)
  if (v < 1000) return [weightWords(Math.round(v), unit), false, Math.round(v)]
  if (unit === 'lb') return [weightWords(Math.round(v / 100) * 100, unit), true, Math.round(v / 100) * 100]
  const t1 = Math.round(v / 100) / 10 // one decimal under 10 tonnes, whole from there
  if (t1 === 1) return [weightWords(1000, unit), true, 1000] // "1 tonne" would not agree in a plural pack
  const spoken = t1 < 10 ? t1 : Math.round(v / 1000)
  return [tonnes(spoken), true, spoken * 1000]
}

const LINES = {
  dayPart: (S, v) => t(L[v.bare ? v.part + 'Bare' : v.part]),
  planToday: (S, v) => (v.n > v.of ? t(L.weekCount, v.n) : v.name ? t(v.trainer ? L.planTodayTrainer : L.planToday, v.name, v.n, v.of) : t(L.planTodayFree, v.n, v.of)),
  planNext: (S, v) => t(v.rest ? (v.when === 'tomorrow' ? L.tomorrowRest : L.nextRest) : v.when === 'tomorrow' ? L.tomorrow : L.nextTime, v.name),
  weekCount: (S, v) => t(L.weekCount, v.n),
  weekVsSamePoint: (S, v) => v.beforeOnly ? tn('Last week at this point, it was {0} workout.', 'Last week at this point, it was {0} workouts.', v.before) : t(L.weekVsSamePoint, tn('{0} workout', '{0} workouts', v.n), v.before),
  weekTotal: (S, v) => { const [w, about] = weekWords(S, v.kg); return t(about ? L.weekTotalAbout : L.weekTotal, w) },
  trend4w: (S, v) => t(L.trend4w, v.name, weightWords(Math.round(shownWeight(S, v.id, v.kg)), exUnitOf(S, v.id))),
  todayVsUsual: (S, v) => t(L.todayVsUsual, v.name),
  // LADDERS.sets rungs all end in 0, which is why plain t() reads right in plural packs.
  milestone: (S, v) => (v.what === 'tonnes' ? t(L.tonnes, milestoneWords(S, v.n)) : t(L[v.what], fmtNum(v.n))),
  streak: (S, v) => tn('{0} week in a row.', '{0} weeks in a row.', v.weeks),
  weekLeft: (S, v) => (v.left ? tn(L.weekMore, L.weekMore, v.left) : t(L.weekDone)),
  records: (S, v) => (v.n === 1 ? t(L.recordOne, v.name) : tn('{0} new best today.', '{0} new bests today.', v.n)),
}

/** One fact as a spoken line; '' for a kind not known. */
export const factLine = (S, fact) => LINES[fact?.kind]?.(S, fact.vals || {}) || ''

/** The kinds of `facts` whose line made it into `text` (the word budget cuts the rest): only those count as said.
 *  lean: a substring match, so a line that is part of another would count; compare per fact if lines ever nest. */
export const usedFacts = (S, facts, text) => facts.filter(f => { const l = factLine(S, f); return l && text.includes(l) })
export const usedKinds = (S, facts, text) => usedFacts(S, facts, text).map(f => f.kind)

// lean: counts words badly in Chinese and Japanese; switch to speechMs if those packs read long.
const words = s => s.split(/\s+/).length

// `head` always goes in; each fact after it only while the total stays within `max` words.
// `after` lines (week done, what comes next) go in whole, outside `max`, before `tail`.
function build(S, head, facts, max, tail = '', after = []) {
  const out = head ? [head] : []
  for (const f of facts) {
    const line = factLine(S, f)
    if (!line) continue
    if (words([...out, line, tail].filter(Boolean).join(' ')) > max) break
    out.push(line)
  }
  out.push(...after)
  if (tail) out.push(tail)
  return out.join(' ')
}

/** What is said when a workout starts: the greeting, optional day job, then the facts within 50 words. */
export function startText (S, facts, { extra = '', trainer = false } = {}) {
  const mapped = trainer ? facts.map(x => (x.kind === 'planToday' ? { ...x, vals: { ...x.vals, trainer: true } } : x)) : facts
  if (!extra) return build(S, '', mapped, 50)
  const head = mapped.filter(f => f.kind === 'dayPart' || f.kind === 'planToday')
  const rest = mapped.filter(f => f.kind !== 'dayPart' && f.kind !== 'planToday')
  const lead = [...head.map(f => factLine(S, f)).filter(Boolean), extra].join(' ')
  return build(S, lead, rest, 50)
}

/** What is said at the finish: how long, optional story, then the facts within 70 words, then "week done" and what comes next, then the closer.
 *  The closer (R46): the week's last workout, else a record day when the record's own line made it into the text, else the style's. */
export function finishText(S, facts, minutes, closer = null, { story = '' } = {}) { // `closer`: trainer mode's own (R98), an English source line
  const dur = minutes >= 1 ? t(NEWS.closer, durationWords(minutes * 60)) : ''
  const head = [dur, story].filter(Boolean).join(' ')
  const ranked = facts.filter(f => !closing(f))
  const after = facts.filter(closing).map(f => factLine(S, f)).filter(Boolean)
  const make = tail => build(S, head, ranked, 70, tail, after)
  // A session named for tomorrow is the news, not "well earned" (R74).
  const sessionTomorrow = facts.some(f => f.kind === 'planNext' && f.vals?.when === 'tomorrow' && !f.vals.rest)
  if (!sessionTomorrow && facts.some(f => f.kind === 'weekLeft' && !f.vals?.left)) return make(t(L.weekFull))
  const plain = make(t(closer || CLOSERS[cueStyleOf(S)] || CLOSERS.plain))
  const rec = facts.find(f => f.kind === 'records')
  const alt = rec && make(closer ? `${t(L.recordBooks)} ${t(closer)}` : t(L.recordDay))
  return alt && alt.includes(factLine(S, rec)) ? alt : plain
}

// Formatting + date helpers (ported from the vanilla app, unit taken from the store where needed).
import { dateLocale, getLang, t, tn, tnf, exerciseNameFor, exerciseShortName, exerciseNameClass } from './i18n-core.ts'
import { isoRun } from './bidi.js'
import type { ISODate, Millis, State } from '../types/model.ts'
import type { ExerciseLike } from '../types/training.ts'
export const todayISO = (): ISODate => {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
export const isoOf = (d: Date): ISODate =>
  d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')

export const DAYN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
/**
 * A weekday over its column in a month grid or a week strip: the two-letter name, or a single letter where a
 * language has no such short form (Arabic writes the whole name, wider than the column).
 */
export function dayHead(d: number): string {
  const s = t(DAYS[d]!)
  if (s.length <= 4) return s
  // 2023-01-01 was a Sunday.
  try { return new Intl.DateTimeFormat(dateLocale(), { weekday: 'narrow' }).format(new Date(2023, 0, 1 + d, 12)) } catch { return s }
}
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// toLocaleDateString / toLocaleString build a new Intl formatter on every call, which is most of
// what a long list of dates and weights costs (History with 400 workouts: ~430 ms in fmtDate
// alone). The formatters are kept per locale and options; their output is the same text.
const formatters = new Map<string, unknown>()
const formatter = <O, F>(Kind: { new (locale: string, options?: O): F; name: string }, locale: string, options?: O): F => {
  const key = Kind.name + '|' + locale + '|' + (options ? JSON.stringify(options) : '')
  // The key names the kind, so what comes back is one of those.
  let f = formatters.get(key) as F | undefined
  if (!f) { f = new Kind(locale, options); formatters.set(key, f) }
  return f
}
const DATE_SHORT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
const DATE_LONG: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }
const DATE_SHORT_Y: Intl.DateTimeFormatOptions = { ...DATE_SHORT, year: 'numeric' }
const DATE_LONG_Y: Intl.DateTimeFormatOptions = { ...DATE_LONG, year: 'numeric' }
export function fmtDate(iso: ISODate, long?: boolean, withYear: boolean = false): string {
  const d = new Date(iso + 'T12:00:00')
  const options = long ? (withYear ? DATE_LONG_Y : DATE_LONG) : (withYear ? DATE_SHORT_Y : DATE_SHORT)
  // An unreadable date says "Invalid Date" as it always did; a formatter would throw instead.
  if (Number.isNaN(d.getTime())) return d.toLocaleDateString(dateLocale(), options)
  return formatter(Intl.DateTimeFormat, dateLocale(), options).format(d)
}
export function fmtChatTimestamp(at: Millis | string | Date, now: Millis = Date.now()): string {
  const d = new Date(at)
  const day = isoOf(d)
  const time = d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
  return day === isoOf(new Date(now)) ? time : fmtDate(day) + ' · ' + time
}
// A span of days, e.g. an import's first and last workout. The year is shown when the span
// crosses one or lies outside the current year: "3 Feb – 21 Dec" over two years read as one.
export function fmtDateRange(from: ISODate | null | undefined, to?: ISODate | null, long?: boolean, now: Date = new Date()): string {
  if (!from) return ''
  const last = to || from
  const year = String(now.getFullYear())
  const withYear = from.slice(0, 4) !== last.slice(0, 4) || from.slice(0, 4) !== year
  return from === last ? fmtDate(from, long, withYear) : fmtDate(from, long, withYear) + ' – ' + fmtDate(last, long, withYear)
}
// In the UI language: the Latin h, m and min stood inside Arabic and Ukrainian rows.
export function fmtDur(ms: number): string {
  const m = Math.floor(ms / 60000)
  return m >= 60 ? t('{0}h {1}m', Math.floor(m / 60), m % 60) : t('{0} min', m)
}
// Month and weekday names from the platform, for the two places a pack's one word per key cannot
// serve (#2042): "May" is the short and the long name in English, so packs that answered with the
// short one ("kvě.", "Tra") had it in full headings; and a weekday inside a sentence is lower case
// in most languages, while the pack's stands at the head of a card.
export const monthLong = (month: number): string => capFirst(formatter(Intl.DateTimeFormat, dateLocale(), { month: 'long' } as Intl.DateTimeFormatOptions).format(new Date(2026, month, 15, 12)))
export const weekdayInText = (day: number): string => formatter(Intl.DateTimeFormat, dateLocale(), { weekday: 'long' } as Intl.DateTimeFormatOptions).format(new Date(2026, 1, 1 + day, 12))   // 1 Feb 2026 is a Sunday
// The label of a chart's range button: "3M", "90d" in English, the language's own short unit elsewhere.
export function rangeLabel(n: number, unit: 'day' | 'month' | 'year'): string {
  if (baseEnglish()) return n + (unit === 'day' ? 'd' : unit === 'month' ? 'M' : 'Y')
  return formatter(Intl.NumberFormat, dateLocale(), { style: 'unit', unit, unitDisplay: 'short' } as Intl.NumberFormatOptions).format(n)
}
const baseEnglish = () => (getLang() || 'en') === 'en'
// Imported history has no clock — an unknown duration is left out rather than shown as "0 min".
export const durPart = (ms: number): string[] => (ms >= 60000 ? [fmtDur(ms)] : [])
// Numbers follow the UI language, like the dates above — a hardcoded locale put Swiss
// apostrophes ("7'535 kg") in front of every user, in every language.
// Exercise names are stored lower-case and shown through CSS `capitalize`; text that has no
// element of its own (a toast) capitalises here instead.
export const capWords = (s: unknown): string => String(s || '').replace(/(^|[\s(\-\/])(\p{Ll})/gu, (m: string, pre: string, ch: string) => pre + ch.toUpperCase())
// Sentence case for a label whose words arrive lower-case (a body part, a piece of equipment, a
// muscle, "already in"): the first letter up, the rest as written. Tags and chips used CSS
// `capitalize`, which turned every word into Title Case ("Already In", QA 1.4.7).
export const capFirst = (s: unknown): string => {
  const v = String(s ?? '')
  const first = v.codePointAt(0)
  if (first == null) return v
  const ch = String.fromCodePoint(first)
  let up = ch
  try { up = ch.toLocaleUpperCase(getLang() || undefined) } catch { up = ch.toUpperCase() }
  return up + v.slice(ch.length)
}
// An exercise's display name as plain text, cased the way its element would be on screen
// (exerciseNameClass): for a toast, a dialog title or a picker label, which have no element of
// their own to put the class on.
export const exerciseNameText = (ex: ExerciseLike | null | undefined): string => (exerciseNameClass(ex) ? capWords(exerciseNameFor(ex)) : exerciseNameFor(ex))
/** The same without the English name in brackets (i18n-core exerciseShortName). */
export const exerciseShortText = (ex: ExerciseLike | null | undefined): string => (exerciseNameClass(ex) ? capWords(exerciseShortName(ex)) : exerciseShortName(ex))
/* How many decimals a weight is shown with. One is enough for plate-loadable numbers, but a
 * per-side figure from kg plates lands on .25 and .75 and reading those as .3 and .8 is the
 * complaint in issue #139 — as is microplate work. The setting is read here rather than passed
 * through sixty-odd call sites, the same way the date locale is; App.jsx pushes it whenever
 * `S.wdec` changes.
 *
 * It only ever adds precision that is really there: a whole number still prints whole, and
 * 62.5 is 62.5 either way. Nothing rounds differently in storage — this is display only.
 */
let decimals = 1
export const setWeightDecimals = (n: unknown): void => { decimals = n === 2 ? 2 : 1 }
export const weightDecimals = (): number => decimals
export const fmtNum = (n: number): string => {
  const p = decimals === 2 ? 100 : 10
  // `+ 0` turns a -0 into 0: a change that rounds away ("-0.03") printed "-0".
  return formatter(Intl.NumberFormat, dateLocale(), decimals === 2 ? NUM_2 : NUM_1).format(Math.round(n * p) / p + 0)
}
const NUM_1: Intl.NumberFormatOptions = { maximumFractionDigits: 1 }
const NUM_2: Intl.NumberFormatOptions = { maximumFractionDigits: 2 }
// A number as an input field shows it: two places at most, and a hair off a clean value (the step,
// or a whole or half number) shown as that value. 44.996 lb, a CSV round trip of a lb set stored in
// kg (#657), reads 45; 20.4117 kg, an exercise unpinned from lb, reads 20.41. Display only: the
// field keeps the stored number until it is edited.
export function cleanNum<T>(v: T, step?: unknown): T | number {
  const n = Number(v)
  if (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(n)) return v
  for (const s of [Number(step), 0.5]) {
    if (!(s > 0)) continue
    const c = Math.round(n / s) * s
    if (Math.abs(n - c) < 0.01) return Math.round(c * 100) / 100 + 0
  }
  return Math.round(n * 100) / 100 + 0
}
// Plate sizes keep their quarter: 1.25 and 21.25 are real numbers on a plate and a bar.
export const fmtPlate = (n: number): string => formatter(Intl.NumberFormat, dateLocale()).format(Math.round(n * 100) / 100)
// Volume stays in the profile's unit throughout: the old shorthand turned anything over
// 10 000 into "t", which is wrong for a pound profile and made one list mix "18.8t" with
// "7'535 kg" — two numbers you can't compare at a glance.
// "8,055 kg" stays one left-to-right run in Arabic and Persian (lib/bidi.js), so a line of them
// ("8,055 kg · 78.6 kg") does not run its numbers and units together into "kg · 78.6 kg 8,055".
export const fmtVol = (v: number, unit: string): string => isoRun(fmtNum(v) + ' ' + unit)
/** A weight with its unit, "78.6 kg", isolated the same way. */
export const fmtWeight = (v: number, unit: string): string => isoRun(fmtNum(v) + ' ' + unit)
// Plural forms come from the pack via tn(): three forms in Russian, two in English.
export const exCount = (n: number): string => tn('{0} exercise', '{0} exercises', n)
// "1 set", "2,5 sets", "3/12 sets": `n` picks the word's form, `shown` is what stands before it.
export const setCount = (n: number, shown: unknown = fmtNum(n)): string => tnf('{0} set', '{0} sets', n, shown)
export const routineCount = (n: number): string => tn('{0} routine', '{0} routines', n)
export const changeCount = (n: number): string => tn('{0} change', '{0} changes', n)
// The Sets tile of the finish summary: all the sets logged, then how many of them were work sets,
// said only when some were not: "9 sets", "12 sets · 9 work".
export const setsWorkCount = (n: number, work: number): string => n === work ? setCount(n) : tn('{0} set · {1} work', '{0} sets · {1} work', n, work)

// "5 minutes ago", "yesterday", "now" — in the UI language, from the platform's own rules
// (Intl.RelativeTimeFormat), so no pack has to carry a word for every unit and plural. Used for
// when this device last synced; a time in the future (a clock set back since) reads as now.
export function fmtAgo(ts: Millis, now: Millis = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] = s < 60 ? [0, 'second'] : s < 3600 ? [Math.floor(s / 60), 'minute'] : s < 86400 ? [Math.floor(s / 3600), 'hour'] : [Math.floor(s / 86400), 'day']
  try { return new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' }).format(-n, unit) }
  catch { return new Date(ts).toLocaleString(dateLocale()) }
}

// How long before `dayIso` a logged day was, in calendar days (#363): "yesterday", "3 days ago",
// "2 weeks ago", "last month". For the "Last time (…)" line of a workout, so `dayIso` is the
// session's own day, not the wall clock: a workout logged into the past counts back from its
// day. Whole calendar days at noon, so a DST weekend between the two is not a day short.
// The words come from Intl.RelativeTimeFormat, so no pack carries them; it has no compound form
// ("1 week 1 day ago"), which is why a span rounds down to its coarsest unit. A year or more
// back reads as the date with its year, which says more than "1 year ago". A day after `dayIso`
// (a clock set back) reads as today.
export function fmtDaysAgo(iso: ISODate, dayIso: ISODate = todayISO()): string {
  const at = (s: ISODate) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
  const days = Math.max(0, Math.round((at(dayIso) - at(iso)) / 86400000))
  if (!(days >= 0)) return fmtDate(iso)
  if (days >= 365) return fmtDate(iso, false, true)
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] = days < 7 ? [days, 'day'] : days < 35 ? [Math.floor(days / 7), 'week'] : [Math.max(1, Math.floor(days / 30.44)), 'month']
  try { return new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' }).format(-n, unit) }
  catch { return fmtDate(iso) }
}

/* ---------------------------------------------------------------- week start --
   Where a week begins is a local convention, not a fact: most of Europe starts on
   Monday, most of the Americas and much of Asia on Sunday. The app used to assume
   Monday everywhere — the Plan list, the Home strip, the calendar grid and every
   "this week" total. It is now S.weekStart, a getDay() index, and every one of those
   places asks these helpers instead of writing the assumption down again.

   Monday, Sunday and Saturday (much of the Middle East, #1216) are offered; the helpers
   work for any weekday. */
export const MONDAY = 1
export const SUNDAY = 0
export const SATURDAY = 6
/** The profile's first weekday, defaulting to Monday for every state written before this. */
export const weekStartOf = (S: Pick<State, 'weekStart'> | null | undefined): number => (S?.weekStart === SUNDAY || S?.weekStart === SATURDAY ? S.weekStart : MONDAY)
/** getDay() indices in display order — [1..6,0] for a Monday start, [0..6] for a Sunday one. */
export const weekOrder = (ws: number = MONDAY): number[] => Array.from({ length: 7 }, (_, i) => (ws + i) % 7)
/** How many days a weekday sits past the start of its week. 0..6, so it doubles as a column. */
export const weekDayOffset = (day: number, ws: number = MONDAY): number => (day - ws + 7) % 7

/** The Date (noon local, so DST cannot shift the day) that starts the week `iso` falls in. */
export function startOfWeek(iso: ISODate | null | undefined, ws: number = MONDAY): Date {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() - weekDayOffset(d.getDay(), ws))
  return d
}

/**
 * A key that is equal for two dates in the same week: the ISO date of the week's first day.
 *
 * Only ever compared or used as a map key — never shown, never stored — so it does not need
 * to be an ISO week number, and being one would be a liability here: "2026-35" is defined
 * Monday-first, and there is no Sunday-first equivalent to fall back to.
 */
//
// Memoised: Home's streak and week tally and Stats' weekly charts ask it for every workout on
// every render, and each call parses a Date. The answer only depends on the calendar date and
// the week start (noon local, so not on the time zone), so a string date is safe to remember.
const weekKeys = new Map<string, ISODate>()
export const weekKey = (iso: ISODate | null | undefined, ws: number = MONDAY): ISODate => {
  if (typeof iso !== 'string') return isoOf(startOfWeek(iso, ws))
  const k = ws + '|' + iso
  let v = weekKeys.get(k)
  if (v === undefined) {
    if (weekKeys.size >= 20000) weekKeys.clear()
    v = isoOf(startOfWeek(iso, ws))
    weekKeys.set(k, v)
  }
  return v
}

export const localTZ = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }

export const uid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
// What each accent is called, for a screen reader (Settings' swatches carry no text). The first
// is the brand's own green, the logo's #a3e635, and what a new profile starts on (lib/accent.js
// NEW_ACCENT); 'lime' is the iOS green every profile wore before 1.4.5, kept as "Classic green"
// and still what a profile that never picked one draws (DEFAULT_ACCENT).
export const ACCENT_NAMES = { brand: 'openGym green', lime: 'Classic green', sky: 'Blue', orange: 'Orange', violet: 'Purple', pink: 'Pink', red: 'Red', teal: 'Teal', gold: 'Yellow' }
export const ACCENTS = { brand: '#a3e635', lime: '#30d158', sky: '#0a84ff', orange: '#ff9f0a', violet: '#bf5af2', pink: '#ff375f', red: '#ff453a', teal: '#40c8e0', gold: '#ffd60a' }
// Text drawn on top of that swatch. Matches the --on-acc values in index.css.
export const ACCENT_INK = { brand: '#0c0e12', lime: '#000000', sky: '#ffffff', orange: '#000000', violet: '#ffffff', pink: '#ffffff', red: '#ffffff', teal: '#000000', gold: '#000000' }
// Android color int, opaque. JS bitwise ops are signed, so the high bit is cleared back to unsigned.
export const argb = (hex: string): number => (0xff000000 | parseInt(hex.slice(1), 16)) >>> 0

/** A clock time in the app's language ("18:42", "6:42 PM"). */
export function fmtClock(ms: unknown): string {
  const d = new Date(Number(ms) || 0)
  return d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
}

// Runtime-agnostic core of the i18n module: state, constants and readers (t, dateLocale,
// instrFor, exerciseNameFor, getLang). Plain Node-loadable — the browser-only pieces
// (import.meta.glob lazy
// loads, the React subscription hook) live in i18n.js and re-export from here.
import type { Exercise, LocaleDict, PluralForms } from '../types/library.ts'

export const LANGS: Record<string, string> = {
  en: 'English', de: 'Deutsch', 'de-CH': 'Deutsch (Schweiz)', es: 'Español', fr: 'Français',
  it: 'Italiano', pt: 'Português (Portugal)', 'pt-BR': 'Português (Brasil)', pl: 'Polski', cs: 'Čeština', lt: 'Lietuvių',
  tr: 'Türkçe', ru: 'Русский', uk: 'Українська', zh: '简体中文', 'zh-TW': '繁體中文',
  ja: '日本語', ko: '한국어', hi: 'हिन्दी', bn: 'বাংলা', th: 'ไทย', hu: 'Magyar', sv: 'Svenska', ar: 'العربية',
  id: 'Bahasa Indonesia', vi: 'Tiếng Việt', fa: 'فارسی', da: 'Dansk', he: 'עברית', fi: 'Suomi', ca: 'Català'
}
// Languages with exercise instructions / names, generated from catalogue/i18n by
// scripts/catalogue/build.mjs. A pack can be partial; what it lacks shows in English.
import { INSTR_LANGS, EXERCISE_NAME_LANGS } from './catalogue-langs.js'
// Other names an exercise may be shown by (#903).
import { shownNameOf } from './exercise-aliases.js'
export { INSTR_LANGS, EXERCISE_NAME_LANGS }
// Languages rendered right-to-left; i18n.js setLang applies the direction from this.
export const RTL_LANGS: Set<string> = new Set(['ar', 'fa', 'he'])
export const DATE_LOCALES: Record<string, string> = {
  en: 'en-GB', de: 'de-DE', 'de-CH': 'de-CH', es: 'es-ES', fr: 'fr-FR', it: 'it-IT',
  pt: 'pt-PT', 'pt-BR': 'pt-BR', ca: 'ca-ES',
  pl: 'pl-PL', tr: 'tr-TR', ru: 'ru-RU', uk: 'uk-UA', zh: 'zh-CN', 'zh-TW': 'zh-TW',
  ja: 'ja-JP', ko: 'ko-KR', hi: 'hi-IN', bn: 'bn-BD-u-nu-latn', th: 'th-TH', hu: 'hu-HU', sv: 'sv-SE',
  ar: 'ar-u-nu-latn', id: 'id-ID', vi: 'vi-VN', cs: 'cs-CZ', lt: 'lt-LT', da: 'da-DK', he: 'he-IL', fi: 'fi-FI',
  // The planner uses Gregorian months; keep its labels and numeric inputs on the same calendar and digits.
  fa: 'fa-IR-u-ca-gregory-nu-latn'
}

// Locales derived from another language by a pure text transform rather than carried as their
// own pack. Swiss Standard German has no ß — every one is written ss — so de-CH is de with a
// single substitution. Deriving it keeps one German source of truth: a hand-maintained de-CH
// would be 98.7% identical to de.js (16 of 1265 values differ), and check-locales.mjs would
// then require every future German string to be written twice, forever.
//
// The transform is exact in this direction ONLY. Going back needs vowel length — "Maße" and
// "Masse" both collapse to "Masse" — so de is always the base and never the derivative.
//
// Note this covers orthography, not vocabulary: a Swiss-specific word choice (Velo for
// Fahrrad) would need a real pack. None of the current strings contain one.
export const DERIVED_LOCALES: Record<string, { base: string; transform: (s: string) => string }> = {
  'de-CH': { base: 'de', transform: s => s.replace(/ß/g, 'ss') }
}

// The language whose packs a locale actually loads: a derived locale reads its base's, every
// other language its own. Used for the INSTR_LANGS/EXERCISE_NAME_LANGS membership tests too,
// so de-CH gains instructions and exercise names exactly when de does, with no second entry
// to remember to add.
export const baseLang = (l: string): string => DERIVED_LOCALES[l]?.base || l

// Applies a derived locale's transform to a loaded pack, returning it unchanged for a language
// that is not derived. Packs are trees of strings: the locale pack is flat { source: target },
// instruction packs are { exId: [steps] }, exercise-name packs { exId: name }.
export function derivePack(l: string, pack: unknown): unknown {
  const transform = DERIVED_LOCALES[l]?.transform
  if (!transform || !pack) return pack
  const walk = (v: unknown): unknown =>
    typeof v === 'string' ? transform(v)
      : Array.isArray(v) ? v.map(walk)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, walk(inner)]))
          : v
  return walk(pack)
}

let lang = 'en'                 // set only by _setLangState, called from i18n.js setLang
let dict: LocaleDict = {}       // current locale pack (empty = English fallback)
let instr: Record<string, string[]> | null = null // { exId: [steps] } for the current language, null = English
let exerciseNames: Record<string, string> | null = null // { exId: translated name }, null = original catalogue name
let enInstr: Record<string, string[]> | null = null // { exId: [steps] } in English, loaded on first need (instr/en.js)
let descs: Record<string, string> | null = null // { exId: description } for the current language, when it has any
let enDescs: Record<string, string> | null = null // { exId: description } in English (exercise-desc/en.js)
let detailsLoader: (() => void) | null = null // registered by i18n.js; fetches the two English packs above
let detailsAsked = false
let enParens = true               // whether translated names show the English original in parentheses
let enOnly = false                // whether translated names are replaced entirely by the English original
let version = 0                 // bumped on every setLang; drives the React subscription selector
let wordsVersion = 0            // bumped only when the words or the exercise names change, not for instructions
let instrPending = false        // this language's own steps are on their way: no English ones meanwhile

export const getLang = (): string => lang
export const dateLocale = (): string => DATE_LOCALES[lang] || 'en-GB'
export const getVersion = (): number => version
/**
 * Changes when t() or an exercise's name may read differently, and not when instructions or
 * descriptions arrive: for what is worked out from the words alone (the search index of 5,600
 * exercises, their A to Z), which is thrown away on a change.
 */
export const getWordsVersion = (): number => wordsVersion

// `v` with its {0}, {1}… filled in. A value that brings its own full stop to the end of a sentence
// (a German "22. Dez.") does not get a second one.
function fill(v: string, args: unknown[]): string {
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i]), slot = '{' + i + '}'
    if (/[^.]\.$/.test(a)) v = v.replace(new RegExp('\\{' + i + '\\}\\.(?=\\s|$)', 'g'), () => a)
    v = v.replaceAll(slot, () => a)
  }
  return v
}

// Translate a source string; {0},{1}… are replaced with args (also on the English fallback).
export function t(s: string, ...args: unknown[]): string {
  let v: string | PluralForms = dict[s] || s
  // A plural key (an object of forms, read by tn()) reached through plain t() — a call site
  // that was not moved to tn(). Pick a form rather than crash on replaceAll.
  if (v && typeof v === 'object') {
    const forms = v
    v = (typeof args[0] === 'number' && forms[pluralCategory(args[0])]) || forms.other || forms.many || forms.one || s
  }
  v = fill(v, args)
  return v
}

/* ------------------------------------------------------------------ plurals --
   English has two forms and the source strings are the keys, so a count used to be
   written `t(n === 1 ? '{0} set' : '{0} sets', n)` and every pack inherited that
   two-way split. Russian, Ukrainian and Polish have three (1 подход, 2 подхода,
   5 подходов) and Arabic six, so those packs could only pick the least wrong of two
   — "2 подходов" — or dodge the grammar entirely, which is why the Russian pack
   reads "Упражнений: {0}" where a person would say "2 упражнения".

   The rule itself comes from the platform, the same way fmtAgo takes relative time
   from Intl.RelativeTimeFormat: no pack carries a rule, only its own forms. A pack
   answers a plural key with either a plain string (unchanged, still correct for every
   two-form language) or an object keyed by CLDR category:

     '{0} sets': { one: '{0} подход', few: '{0} подхода', many: '{0} подходов' }

   Keys stay the English plural, so a pack that says nothing new behaves as before. */
const pluralCategory = (n: number): Intl.LDMLPluralRule => {
  try { return new Intl.PluralRules(dateLocale()).select(n) }
  catch { return n === 1 ? 'one' : 'other' }
}

/**
 * A translated count. `one` and `other` are the English source strings, as written at
 * the call site today; `n` picks the form. A pack entry that is an object supplies the
 * forms of the target language, falling back through `other` to the English pair.
 */
export function tn(one: string, other: string, n: number, ...rest: unknown[]): string {
  const forms = dict[other]
  if (forms && typeof forms === 'object') {
    const form = forms[pluralCategory(n)] || forms.other || forms.many || forms.one
    if (form) {
      let v = form
      const args = [n, ...rest]
      v = fill(v, args)
      return v
    }
  }
  return t(n === 1 ? one : other, n, ...rest)
}

/**
 * tn() with the count shown as `shown` (the number formatted for the language: "1,234", "3,5")
 * while `n` still picks the form. The rest of the arguments are {1}, {2}… as in tn().
 */
export function tnf(one: string, other: string, n: number, shown: unknown, ...rest: unknown[]): string {
  const forms = dict[other]
  let v: string | null | undefined = forms && typeof forms === 'object' ? (forms[pluralCategory(n)] || forms.other || forms.many || forms.one) : null
  if (!v) {
    // A pack may keep a word's plural forms under the singular key too: read the form, never the
    // object itself (replaceAll on it threw).
    const single = n === 1 ? dict[one] : null
    const fromOne = typeof single === 'string' ? single : single && typeof single === 'object' ? (single.one || single.other) : null
    v = (n === 1 ? fromOne : (typeof forms === 'string' ? forms : null)) || (n === 1 ? one : other)
  }
  const args = [shown, ...rest]
  v = fill(v, args)
  return v
}

// The English steps and descriptions of 5,000+ exercises are too big to sit in the bundle every
// screen loads, so they come in their own chunk the first time an exercise's details are shown.
// Until it lands the readers return nothing, and the loader's notify re-renders whoever asked.
const askDetails = () => {
  if (detailsAsked || !detailsLoader) return
  detailsAsked = true
  detailsLoader()
}

// A load that failed: the next reader to ask after a pause tries again, and so does the browser
// coming back online. Not at once: every render asks, and offline every try fails at once.
let retryTimer: ReturnType<typeof setTimeout> | null = null
let onOnline: (() => void) | null = null
function clearRetry() {
  // @ts-expect-error clearTimeout(null) does nothing, as meant before the first retry
  clearTimeout(retryTimer)
  retryTimer = null
  if (onOnline && typeof globalThis.removeEventListener === 'function') globalThis.removeEventListener('online', onOnline)
  onOnline = null
}
export function _detailsFailed(retryMs: number = 20000): void {
  clearRetry()
  retryTimer = setTimeout(() => { clearRetry(); detailsAsked = false }, retryMs)
  if (typeof globalThis.addEventListener === 'function') {
    onOnline = () => { clearRetry(); detailsAsked = false; askDetails() }
    globalThis.addEventListener('online', onOnline)
  }
}

// Instructions for an exercise in the current language (English steps as fallback). `st` on the
// exercise itself still wins over nothing: a custom exercise or an older plan file carries its own.
export const instrFor = (ex: Partial<Exercise>): string[] => {
  const own = instr && instr[ex.id!]
  if (own) return own
  if (instrPending) return ex.st || []
  if (!enInstr) askDetails()
  return (enInstr && enInstr[ex.id!]) || ex.st || []
}

// Whether the steps instrFor shows are in the current language rather than the English fallback.
export const instrTranslated = (ex: Partial<Exercise> | null | undefined): boolean => !!(instr && ex && instr[ex.id!])

// A sentence or two on what the exercise is, in the current language when someone has written
// it, otherwise in English. Empty for exercises nobody has described yet and for custom ones.
export const descFor = (ex: Partial<Exercise> | null | undefined): string => {
  if (!ex) return ''
  const own = descs && descs[ex.id!]
  if (own) return own
  if (!enDescs) askDetails()
  return (enDescs && enDescs[ex.id!]) || ex.desc || ''
}

// i18n.js hands over the loader here; core itself never imports a chunk.
export function _setDetailsLoader(fn: (() => void) | null): void { detailsLoader = fn; detailsAsked = false; clearRetry() }

// Called once the English packs (and the language's descriptions, if any) have loaded. A pack
// that did not come (offline, before the worker had it) stays missing, not empty: an empty one
// would show no steps until the next reload. `forLang` is the language the descriptions were
// loaded for: switched away from while they loaded, they are not this language's and are not
// kept (the English packs are the same for every language). False then, and the caller loads
// the current language's own.
export function _setDetails(newEnInstr: Record<string, string[]> | null | undefined, newEnDescs: Record<string, string> | null | undefined, newDescs: Record<string, string> | null | undefined, forLang: string = lang): boolean {
  enInstr = newEnInstr || enInstr
  enDescs = newEnDescs || enDescs
  if (enInstr && enDescs) clearRetry()
  const current = forLang === lang
  if (current) descs = lang === 'en' ? null : (newDescs || null)
  version++
  return current
}

// Built-in catalogue names are bilingual when a translated name pack is active. A pack need not
// be complete: German covers the equipment exercises and not the body-weight ones, and an
// exercise the pack has no entry for keeps its English title, one exercise at a time.
// User-created exercises have no entry in the pack and keep their exact chosen name.
// An exercise shown by one of its other names (#903) carries that name everywhere, as typed.
export const exerciseNameFor = (ex: Partial<Exercise> | null | undefined): string => shownNameOf(ex) || exerciseOwnName(ex)

// The languages that lower-case by rules of their own (the Turkish dotless i). Only these go through
// toLocaleLowerCase: asked for 5,600 names, as an unsearched list does, it took most of the time.
const OWN_CASING = new Set(['tr', 'az', 'lt'])

/** The exercise's own name in the active language, whatever other name it is shown by. */
export const exerciseOwnName = (ex: Partial<Exercise> | null | undefined): string => {
  // A language that chose "English names only" sees the canonical catalogue title, not the
  // translation — and never the parenthetical either. Custom exercises keep their exact name.
  if (enOnly) return ex?.n || ''
  const translated = exerciseNames && ex && exerciseNames[ex.id!]
  if (!translated) return ex?.n || ''
  const own = sentenceCase(translated)
  // Some names (Burpee, Pilates, brand/model terms) are the established term in the target
  // language too. Repeating an identical loanword in parentheses adds noise rather than
  // context. Compared in the active language's own casing rules, where it has its own.
  return (OWN_CASING.has(baseLang(lang)) ? translated.toLocaleLowerCase(lang) : translated.toLowerCase()) === ex.n!.toLowerCase()
      || !enParens
    ? own
    : `${own} ${englishInParens(ex.n)}`
}

/** The shown name without the English one in brackets behind it, for a place too narrow for two
    names: a chip, the workout's Next button. */
export const exerciseShortName = (ex: Partial<Exercise> | null | undefined): string => {
  const shown = shownNameOf(ex)
  if (shown) return shown
  const translated = !enOnly && exerciseNames && ex && exerciseNames[ex.id!]
  return translated ? sentenceCase(translated) : ex?.n || ''
}

// In a right-to-left language the English title in brackets is a left-to-right run inside
// right-to-left text. Left loose, its closing bracket took the paragraph's direction wherever the
// name broke across two lines, and the second line began with it turned round: "(Lunge". A
// first-strong isolate (U+2068 … U+2069) lays the brackets out with the words they hold. The marks
// are invisible and travel with the name to the watch, the widgets and Apple Health.
const englishInParens = (n: string | undefined) => (RTL_LANGS.has(baseLang(lang)) ? `\u2068(${n})\u2069` : `(${n})`)

// Exercise-name packs written in the language's own casing. German capitalises its nouns and
// lower-cases the adjectives in front of them ("Assistiertes hängendes Knieheben"), which
// title-casing on top would undo. Every other pack is stored lower-case, the way EXDB stores
// the English names ("supino com barra"). Left without the title-casing English gets, those
// read all lower-case in every list, card and history row. A new pack goes here only when it
// carries real casing; i18n-core.test.js checks this list against the packs themselves.
export const CASED_NAME_LANGS: string[] = ['de', 'cs', 'fi']
// Lower-case packs for languages that never title-case (#1247): "Подъём На Носки И Приседание С
// Гирей" reads like a bumpy road to a Russian speaker. Their names get a capital first letter
// only, here in the text rather than with CSS, so the watch, widgets and Apple Health get it too,
// and no capitalize class goes on top.
export const SENTENCE_CASE_LANGS: string[] = ['ru', 'uk']
const sentenceCase = (n: string) => (SENTENCE_CASE_LANGS.includes(baseLang(lang)) && n
  ? n[0]!.toLocaleUpperCase(baseLang(lang)) + n.slice(1) : n)
/** True where a translated catalogue name is shown in its own casing, without capitalize. */
export const ownCasedNameLang = (l: string): boolean => CASED_NAME_LANGS.includes(baseLang(l)) || SENTENCE_CASE_LANGS.includes(baseLang(l))

// EXDB stores English names lower-case and the UI title-cases them with CSS. A pack in
// CASED_NAME_LANGS carries its own casing and must not be cased again on top, so the class that
// does the title-casing stays off its translated names. A lower-case pack is title-cased like
// English. That is decided per exercise, not only per language: German covers only part of the
// catalogue, and an exercise it has no entry for shows its lower-case English title, which still
// needs the casing ("push-up" would otherwise sit between "Bankdrücken" and "Kniebeuge"). A custom
// exercise has no pack entry either and keeps the casing it always had, and so does every
// exercise while "English names only" is on, since exerciseNameFor then shows the English title.
// Callers spread this onto the element that holds exerciseNameFor(ex)'s output, nothing else —
// muscle and equipment labels next to it are t() strings and keep their own capitalize.
export const exerciseNameClass = (ex: Partial<Exercise> | null | undefined): string => (shownNameOf(ex) ? '' : exerciseOwnNameClass(ex))
// One of your own exercises is shown exactly as you typed it, in every language: "am Turm" is
// not "Am Turm", and "DB press" stays that too (app test 2026-11-11, P10). Title-casing is the
// catalogue's rule (#290), for names stored lower-case. A name with no exercise behind it (an id
// this build does not know) keeps the catalogue's rule: it is most likely a catalogue name.
export const exerciseOwnNameClass = (ex: Partial<Exercise> | null | undefined): string => (isOwnExercise(ex) ? '' : !enOnly && exerciseNames && ex && exerciseNames[ex.id!]
  && ownCasedNameLang(lang) ? '' : 'capitalize')
// lib/exercises.js knows which exercises are your own (isCustomEx, by where they live) and says
// so here once it has loaded; this module stays free of the catalogue. Until then the flag decides.
let isOwnExercise: (ex: Partial<Exercise> | null | undefined) => boolean = ex => ex?.custom === true
export const bindOwnExercise = (fn: (ex: Partial<Exercise> | null | undefined) => boolean): void => { isOwnExercise = fn }
/** For an element whose own CSS title-cases (a chip, the circuit timer): 'nocap' where the name
    carries its own casing (your own exercise, another name, a German or Czech pack name). */
export const exerciseAsTypedClass = (ex: Partial<Exercise> | null | undefined): string => (exerciseNameClass(ex) ? '' : 'nocap')

// Search both the localized and canonical English title without changing persisted data.
export const exerciseNameSearchText = (ex: Partial<Exercise> | null | undefined): string => {
  const translated = exerciseNames && ex && exerciseNames[ex.id!]
  return translated ? `${translated} ${ex.n}` : (ex?.n || '')
}

/** The names a search compares one by one: the translation, where there is one, and the English name. */
export const exerciseNamesSearched = (ex: Partial<Exercise> | null | undefined): string[] => {
  const translated = exerciseNames && ex && exerciseNames[ex.id!]
  return translated ? [translated, ex.n || ''] : [ex?.n || '']
}

// Called by i18n.js's setLang once the locale pack has been loaded — kept here rather than
// exported as setLang because loading packs requires import.meta.glob, which is Vite-only.
// `dict`, `instr` and `exerciseNames` may be null to reset to their English fallbacks.
// `pending`: the instructions are still being fetched, _setInstr brings them (or says they did not come).
export function _setLangState(newLang: string, newDict?: LocaleDict | null, newInstr?: Record<string, string[]> | null, newExerciseNames?: Record<string, string> | null, showEn: unknown = true, enOnlyFlag: unknown = false, pending: boolean = false): number {
  const was = lang
  lang = LANGS[newLang] ? newLang : 'en'
  // The old language's descriptions are not this one's: English until its own have loaded.
  if (lang !== was) descs = null
  dict = lang === 'en' ? {} : (newDict || {})
  instr = lang === 'en' || !INSTR_LANGS.includes(baseLang(lang)) ? null : (newInstr || null)
  exerciseNames = lang === 'en' || !EXERCISE_NAME_LANGS.includes(baseLang(lang))
    ? null
    : (newExerciseNames || null)
  enParens = !!showEn
  enOnly = !!enOnlyFlag
  instrPending = pending && lang !== 'en'
  version++
  wordsVersion++
  return version
}

/** The current language's instructions, fetched after its words; null when they could not be. */
export function _setInstr(newInstr: Record<string, string[]> | null): void {
  instr = lang === 'en' || !INSTR_LANGS.includes(baseLang(lang)) ? null : newInstr
  instrPending = false
  version++
}

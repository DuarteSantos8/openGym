// Browser-only shell of the i18n module. The runtime-agnostic state and readers live
// in i18n-core.js (plain Node-loadable); this file adds the two pieces that genuinely need
// the browser: `setLang` (which lazy-loads locale packs via import.meta.glob) and the React
// subscription hook `useLang`.

import { useSyncExternalStore } from 'react'
import {
  LANGS, INSTR_LANGS, EXERCISE_NAME_LANGS, DATE_LOCALES, DERIVED_LOCALES, RTL_LANGS,
  getLang, dateLocale, t, tn, tnf, instrFor, exerciseNameFor, exerciseShortName, exerciseNameSearchText, getVersion, getWordsVersion,
  baseLang, derivePack, _setLangState, _setInstr, exerciseNameClass, exerciseOwnName, exerciseOwnNameClass, exerciseAsTypedClass, descFor, instrTranslated, _setDetailsLoader, _setDetails, _detailsFailed
} from './i18n-core.ts'

export {
  LANGS, INSTR_LANGS, EXERCISE_NAME_LANGS, DATE_LOCALES, DERIVED_LOCALES, RTL_LANGS,
  getLang, dateLocale, t, tn, tnf, instrFor, instrTranslated, descFor, exerciseNameFor, exerciseShortName, exerciseNameSearchText, exerciseNameClass, exerciseOwnName, exerciseOwnNameClass, exerciseAsTypedClass, baseLang, getWordsVersion
}

// Vite code-splits locale, instruction and exercise-name packs via import.meta.glob. They are
// lazy, so the production bundle ships English only until another language is selected.
const localePacks = import.meta.glob('../locales/*.js')
const instrPacks = import.meta.glob('../instr/*.js')
const exerciseNamePacks = import.meta.glob('../exercise-names/*.js')
const descPacks = import.meta.glob('../exercise-desc/*.js')

// English steps and descriptions, plus the language's own descriptions where it has some: fetched
// the first time any screen asks for an exercise's details (i18n-core askDetails), and again for
// the descriptions whenever the language changes after that.
let detailsLoaded = false
let descOnline = null
const clearDescRetry = () => {
  if (descOnline && typeof globalThis.removeEventListener === 'function') globalThis.removeEventListener('online', descOnline)
  descOnline = null
}
const retryDescOnOnline = () => {
  clearDescRetry()
  if (typeof globalThis.addEventListener !== 'function') return
  descOnline = () => { clearDescRetry(); loadDetails() }
  globalThis.addEventListener('online', descOnline)
}
async function loadDetails() {
  clearDescRetry()
  const l = getLang()
  const base = baseLang(l)
  const load = async (packs, key) => { try { return packs[key] ? (await packs[key]()).default : null } catch (e) { return null } }
  const loadOpt = async (packs, key) => {
    try { return { ok: true, data: (await packs[key]()).default } } catch (e) { return { ok: false, data: null } }
  }
  const descKey = '../exercise-desc/' + base + '.js'
  const enP = load(instrPacks, '../instr/en.js')
  const enDescP = load(descPacks, '../exercise-desc/en.js')
  const descP = base !== 'en' && descPacks[descKey] ? loadOpt(descPacks, descKey) : null
  const [en, enDesc] = await Promise.all([enP, enDescP])
  // Either English pack missing is a failed load (both always exist): core asks again later.
  if (en && enDesc) detailsLoaded = true
  // The language changed while this loaded (setLang only reloads once a load has finished): the
  // descriptions are the old language's, so the new one's are loaded instead.
  const current = _setDetails(en, enDesc, null, l)
  if (!en || !enDesc) _detailsFailed()
  notify()
  if (!current) return loadDetails()
  if (!descP) return
  const descRes = await descP
  if (l !== getLang()) return loadDetails()
  if (!descRes.ok) { if (en && enDesc) retryDescOnOnline(); return }
  if (descRes.data) {
    const descCurrent = _setDetails(null, null, derivePack(l, descRes.data), l)
    notify()
    if (!descCurrent) return loadDetails()
  }
}
_setDetailsLoader(loadDetails)

// React subscription bookkeeping — kept here, not in core, so core has zero React coupling.
const subs = new Set()
const notify = () => { subs.forEach(f => f()) }
let lastShowEn = undefined
let lastEnOnly = undefined
// The language asked for last, and which load it started: packs of a language left again meanwhile
// are dropped, whichever of the two arrives first.
let wanted = null
let run = 0
let ownInstr = { lang: null, pack: null }   // the instructions already here, so a display switch keeps them

export async function setLang(l, showEn, enOnly) {
  if (!LANGS[l]) l = 'en'
  const show = showEn !== false
  const only = enOnly === true
  wanted = l
  // Both display switches participate in the early-exit, so toggling the parens or the
  // English-only switch re-applies state even when l did not change.
  // A load under way is for a choice taken back since: `run` moves on, so it is dropped.
  if (l === getLang() && getVersion() > 0 && show === lastShowEn && only === lastEnOnly) { run++; return }
  // A derived locale (de-CH) ships no packs of its own: it loads its base language's and
  // transforms the strings on the way through. `l` stays the selected language throughout, so
  // dateLocale() still reports de-CH and formats numbers Swiss-style.
  const mine = ++run
  const stale = () => mine !== run || wanted !== l
  const base = baseLang(l)
  // The words and the exercise names are fetched side by side: one after the other, a start in any
  // language but English waited for every round trip before Home could draw. The instructions are
  // the biggest pack and only an exercise's page shows them, so they come after those two and the
  // app is in the reader's language without waiting for them.
  const pack = async (packs, key, fallback) => { try { return (await packs[key]()).default } catch (e) { return fallback } }
  const withInstr = base !== 'en' && INSTR_LANGS.includes(base)
  const [dict, exerciseNames] = await Promise.all([
    base === 'en' ? {} : pack(localePacks, '../locales/' + base + '.js', {}),
    base === 'en' || !EXERCISE_NAME_LANGS.includes(base) ? null : pack(exerciseNamePacks, '../exercise-names/' + base + '.js', null),
  ])
  if (stale()) return
  lastShowEn = show
  lastEnOnly = only
  const here = withInstr && ownInstr.lang === l ? ownInstr.pack : null
  _setLangState(l, derivePack(l, dict), here, derivePack(l, exerciseNames), show, only, withInstr && !here)
  if (detailsLoaded) loadDetails()
  document.documentElement.lang = l
  document.documentElement.dir = RTL_LANGS.has(l) ? 'rtl' : 'ltr'
  notify()
  if (!withInstr || here) return
  const instr = derivePack(l, await pack(instrPacks, '../instr/' + base + '.js', null))
  // Only this language still being the one on screen matters here: it may have been left and picked
  // again meanwhile, which starts no load of its own.
  if (getLang() !== l) return
  if (instr) ownInstr = { lang: l, pack: instr }
  _setInstr(instr)
  notify()
}

/** Called after every language change (the Apple Watch link sends the watch its new words). */
export function onLangChange(fn) { subs.add(fn); return () => subs.delete(fn) }

// Re-renders the subscribing component (and its children) whenever the language changes.
export function useLang() {
  return useSyncExternalStore(fn => { subs.add(fn); return () => subs.delete(fn) }, getVersion)
}

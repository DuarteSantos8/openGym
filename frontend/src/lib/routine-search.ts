// Finding a routine by typing (#2108, first by @skrillmurray in #2225): in Plan and in every list
// that offers routines, once there are enough of them that scrolling is the slower way.
// Every word typed has to appear somewhere in the routine: its name, its folder, or the name of an
// exercise in it (as shown, in English, or one of your other names for it). Case and accents do
// not matter, the way the exercise search reads them (lib/exercises.ts normalizeStr). The short forms
// that search knows work here too ("rdl", "db", "hex bar", "KH" in German): the routines that have
// the words as typed come first, then the ones that have what they stand for.
import { exerciseNameSearchText } from './i18n-core.ts'
import { exerciseAliases } from './exercise-aliases.js'
import { EXIDX, normalizeStr, queryVariants, textHasWord } from './exercises.ts'
import type { Routine } from '../types/model.ts'

/** From this many routines on, a list of them gets a search field. */
export const ROUTINE_SEARCH_FROM = 6

// The Greek final sigma is the same letter, and a hyphen is a space here: "Push-Pull" is found by "push pull".
const fold = (s: unknown): string => normalizeStr(typeof s === 'string' ? s : '').replace(/ς/g, 'σ').replace(/[\s\-‐-―]+/g, ' ').trim()

const textOf = (r: Routine): string => fold([
  r.name, r.folder,
  ...(Array.isArray(r.ex) ? r.ex : []).flatMap(e => {
    const ex = EXIDX[e?.id]
    return ex ? [exerciseNameSearchText(ex), ...exerciseAliases(ex)] : []
  }),
].filter(x => typeof x === 'string').join(' \n '))

/** The routines `query` finds, in the order given but the ones with the words as typed first; all of them for an empty one. */
export function searchRoutines<R extends Routine>(routines: R[] | null | undefined, query: string): R[] {
  const all = Array.isArray(routines) ? routines : []
  const words = fold(query).split(' ').filter(Boolean)
  if (!words.length) return all
  const literal: R[] = [], meant: R[] = []
  const readings = queryVariants(words.join(' '))
  for (const r of all) {
    const text = textOf(r)
    if (words.every(w => text.includes(w))) literal.push(r)
    else if (readings.some(tokens => tokens.every(tok => textHasWord(text, tok)))) meant.push(r)
  }
  return meant.length ? [...literal, ...meant] : literal
}

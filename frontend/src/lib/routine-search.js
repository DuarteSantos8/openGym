// Finding a routine by typing (#2108): with dozens of them in folders, scrolling Plan for "the one
// with hip thrusts" stopped working. A routine matches when every word typed appears in its name,
// its folder or the name of an exercise in it, ignoring case and accents ("elevacao" finds
// "Elevação"), the way the exercise search reads (lib/exercises.ts normalizeStr). Pure: the
// exercise names come in as `nameOf(id)`, so the shown, translated name is the one searched.
import { normalizeStr } from './exercises.ts'
import { folderOf } from './routine-folders.js'

/** The list is long enough for a search field to help. */
export const ROUTINE_SEARCH_MIN = 6

// Turkish ı has no dot to strip, so "ISINMA" (→ isinma) would miss "ısınma": folded to i here.
const fold = v => normalizeStr(v).replace(/ı/g, 'i')
const words = q => fold(q).split(/\s+/).filter(Boolean)

/** The routines matching `query`, in the order given; every routine for a blank query. */
export function matchRoutines(routines, query, nameOf = () => '') {
  const want = words(query)
  const list = Array.isArray(routines) ? routines.filter(Boolean) : []
  if (!want.length) return list
  return list.filter(r => {
    const hay = fold([r.name, folderOf(r), ...(r.ex || []).map(e => (e && e.id != null ? nameOf(e.id) : ''))].join(' \n '))
    return want.every(w => hay.includes(w))
  })
}

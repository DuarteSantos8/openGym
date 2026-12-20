// A backup someone edited by hand, or one a broken disk gave back, can hold rows that are not rows:
// a `null` among the workouts, a routine without its exercise list. Every screen reads those lists
// expecting objects, so one such row left Home, History, Stats and the Library on "Something went
// wrong" until the profile was reset. The import drops what cannot be a row and keeps the rest:
// a backup with one bad line still brings everything else back.
//
// Set values are not capped: a set of 1,000,000 reps is the person's own.

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
const rows = (list, ok = isObj) => (Array.isArray(list) ? list.filter(ok) : [])

// A legacy summary has no sets to validate, so require identity, calendar day and volume. An
// emptied entry list with a positive volume is one too (an older client's unit switch kept the
// number but not the sets); a row already marked needs nothing.
function legacySummary(w) {
  if (!isObj(w) || typeof w.id !== 'string' || !w.id.trim()) return false
  const emptied = Array.isArray(w.entries) && w.entries.length === 0 && w.volumeOnly !== true
  if (w.entries != null && !emptied) return false
  if (typeof w.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.d)) return false
  const day = Date.parse(w.d)
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== w.d) return false
  const vol = typeof w.vol === 'string' && w.vol.trim() ? Number(w.vol) : w.vol
  return Number.isFinite(vol) && (emptied ? vol > 0 : vol >= 0)
}

/**
 * `state` with unreadable rows removed and legacy summaries made safe for array readers.
 * Returns { state, dropped }, keeping the original object when no changes are needed.
 */
export function dropBrokenRows(state) {
  if (!isObj(state)) return { state, dropped: 0 }
  if (Array.isArray(state.workouts) && state.workouts.some(legacySummary)) {
    state = { ...state, workouts: state.workouts.map(w => legacySummary(w)
      ? { ...w, vol: Number(w.vol), entries: [], volumeOnly: true } : w) }
  }
  let dropped = 0
  const out = { ...state }
  const clean = (key, fix) => {
    if (!(key in state)) return
    const before = Array.isArray(state[key]) ? state[key] : []
    const after = fix(before)
    const changed = !Array.isArray(state[key]) || after.length !== before.length || after.some((r, i) => r !== before[i])
    if (changed) { out[key] = after; dropped += Math.max(1, before.length - after.length) }
  }
  // A workout is an object with its entries; an entry is an object with an exercise id and sets.
  clean('workouts', list => rows(list, w => isObj(w) && Array.isArray(w.entries)).map(w => {
    const entries = rows(w.entries, e => isObj(e) && e.id != null && Array.isArray(e.sets))
    const fixed = entries.map(e => (e.sets.every(isObj) ? e : { ...e, sets: rows(e.sets) }))
    return fixed.length === w.entries.length && fixed.every((e, i) => e === w.entries[i]) ? w : { ...w, entries: fixed }
  }))
  // A routine is an object with an id and its exercise list.
  clean('routines', list => rows(list, r => isObj(r) && r.id != null).map(r => {
    const ex = rows(r.ex, e => isObj(e) && e.id != null)
    return Array.isArray(r.ex) && ex.length === r.ex.length ? r : { ...r, ex }
  }))
  // A weigh-in needs its day and a weight that is a number.
  clean('bodyweight', list => rows(list, b => isObj(b) && typeof b.d === 'string' && typeof b.w === 'number' && Number.isFinite(b.w)))
  clean('measurements', list => rows(list, m => isObj(m) && typeof m.d === 'string'))
  clean('customEx', list => rows(list, c => isObj(c) && c.id != null))
  return dropped ? { state: out, dropped } : { state, dropped: 0 }
}

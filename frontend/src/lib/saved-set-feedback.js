// UI-only identity for a successfully saved active set. Never serialize it into a workout,
// sync payload, backup or deleted-row undo token. Each successful tick gets a fresh marker.
const markers = new WeakMap()

export function markSavedRow(row) {
  const marker = {}
  markers.set(row, marker)
  return marker
}

export function containsSavedRow(active, marker) {
  return active.entries.some(e => e.sets.some(row => row.done && markers.get(row) === marker))
}

// draftOf clones the active workout *before* its mutation. Carry identity only to those exact
// clones, not to replacement, copied or reinserted rows. Indexes are valid only at this point,
// before any insertion, deletion, navigation or reorder. A row already unticked loses its marker.
export function carrySavedRowMarkers(before, clone) {
  if (!Array.isArray(before?.entries)) return
  before.entries.forEach((entry, idx) => {
    if (!Array.isArray(entry?.sets)) return
    entry.sets.forEach((row, i) => {
      const marker = row?.done && markers.get(row)
      const copy = clone?.entries?.[idx]?.sets?.[i]
      if (marker && copy) markers.set(copy, marker)
    })
  })
}

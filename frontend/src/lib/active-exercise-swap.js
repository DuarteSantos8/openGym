import { supersetUnits, unitOf } from './history.ts'
import { hasCompletedWork } from './workout-model.ts'
import { pinText, swapPinsOf } from './swap-pins.ts'

function hasLoggedSet(entry) {
  return Array.isArray(entry?.sets) && entry.sets.some(hasCompletedWork)
}

/**
 * Swap one exact active-workout occurrence.
 *
 * Unlogged occurrences are replaced in place. Logged results are never relabelled: after explicit
 * confirmation, the replacement is inserted beside the original. A logged group member also
 * requires an explicit choice to keep the replacement in the group or detach it after the group.
 */
export function swapActiveExercise(active, index, replacement, {
  loggedConfirmed = false,
  groupDisposition
} = {}) {
  if (!active || !Array.isArray(active.entries) || !replacement || index < 0 || index >= active.entries.length) return null

  const current = active.entries[index]
  if (!hasLoggedSet(current)) {
    const pinned = current.notePin && pinText(current.note)
    const pins = swapPinsOf(current).filter(p => p.id !== String(current.id))
    if (pinned) pins.push({ id: String(current.id), note: pinned })
    // Swapped back to an exercise that left a pin here: its note is its own again.
    const back = pins.find(p => p.id === String(replacement.id))
    const keep = pins.filter(p => p !== back)
    // A note typed on the exercise in between was not pinned, so it lives only here: it goes under the pin.
    const typed = back && !pinned ? pinText(current.note) : ''
    const metadata = Object.fromEntries(Object.entries(current).filter(([key]) => (
      !['id', 'target', 'plan', 'planned', 'dayEdit', 'carried', 'sets', 'sg', 'swapPins', ...(pinned || back ? ['note', 'notePin'] : [])].includes(key)
    )))
    active.entries[index] = {
      ...metadata, ...replacement, ...(current.sg ? { sg: current.sg } : {}),
      // Still a slot of a day edited on its own (lib/day-entry.ts); the day's numbers were the other exercise's.
      ...(current.dayEdit?.at != null ? { dayEdit: { at: current.dayEdit.at } } : {}),
      // What the slot was before, kept to the end of the session and into the saved workout: the
      // replacement did the slot's job, so lib/leftovers.js must not offer the original next time.
      swapFrom: [...(Array.isArray(current.swapFrom) ? current.swapFrom : []), current.id],
      ...(keep.length ? { swapPins: keep } : {}),
      ...(back ? { note: typed && typed !== back.note ? `${back.note}\n${typed}` : back.note, notePin: true } : {}),
    }
    active.cur = index
    return { inserted: false, index }
  }

  if (!loggedConfirmed) return { needsConfirmation: true, grouped: !!current.sg, index }
  if (current.sg && !['keep', 'detach'].includes(groupDisposition)) {
    return { needsConfirmation: true, grouped: true, index }
  }

  const unit = unitOf(supersetUnits(active.entries), index)
  const keepGroup = current.sg && groupDisposition === 'keep'
  const insertAt = keepGroup ? index + 1 : (unit.length > 1 ? unit.at(-1) + 1 : index + 1)
  active.entries.splice(insertAt, 0, {
    ...replacement,
    // A swap does not change which routine the slot belongs to — carry its `rid` the same
    // way `sg` is carried, so a combined session's WorkoutDetail groups stay contiguous.
    ...(current.rid ? { rid: current.rid } : {}),
    ...(keepGroup ? { sg: current.sg } : {})
  })
  active.cur = insertAt
  return { inserted: true, index: insertAt }
}

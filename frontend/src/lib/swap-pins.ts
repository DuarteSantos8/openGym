// The pinned notes of the exercises a workout slot was swapped away from, kept on the entry beside
// `swapFrom` as `swapPins: [{ id, note }]` (lib/active-exercise-swap.js). A pin is a reminder about
// one exercise ("narrower grip on the bar"), so it must not come up for the one that took its
// place, and it must not be lost either (#2093): pinnedNoteFor reads it from here the next time its
// own exercise is done. Older apps ignore the field.
export interface SwapPin { id: string; note: string }

export const pinText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

export function swapPinsOf(entry: { swapPins?: unknown } | null | undefined): SwapPin[] {
  const pins = Array.isArray(entry?.swapPins) ? entry.swapPins as ({ id?: unknown; note?: unknown } | null)[] : []
  return pins.filter(p => p && p.id != null && pinText(p.note)).map(p => ({ id: String(p!.id), note: pinText(p!.note) }))
}

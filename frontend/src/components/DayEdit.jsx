// "Edit for today" / "Edit for this day" (1.4.8, lib/day-edit.ts): the doors into the routine
// editor's day mode (views/RoutineEdit.jsx at /plan/r/:id/day/:iso). From the preview before a
// start, Home's today row and the day sheet of any date from today on. A date with one routine
// opens it straight away; a date with several asks which one first.
import { useStore } from '../store/useStore.js'
import { menuSheet } from '../sheets.jsx'
import { t } from '../lib/i18n.js'
import { exCount, todayISO } from '../lib/format.ts'
import { glyphOf } from '../lib/glyphs.js'
import { nav, closeThenNav } from '../lib/nav.js'
import { dayEditOf, dayEditedIds } from '../lib/day-edit.ts'

export const dayEditPath = (iso, rid) => `/plan/r/${encodeURIComponent(rid)}/day/${iso}`

/** Whether any of `ids` is edited for `iso`. */
export const anyDayEdited = (S, iso, ids) => {
  const edited = new Set(dayEditedIds(S, iso))
  return [].concat(ids || []).some(id => edited.has(id))
}

/** The "edited for today" / "edited for this day" marker's words. */
export const editedLabel = iso => (iso === todayISO() ? t('edited for today') : t('edited for this day'))

/**
 * Opens the day editor for `iso` on one of `ids` (the date's routines). `close`, when given, is
 * the sheet this was opened from: it closes and the editor takes its history entry.
 */
export function editDay(iso, ids, close = null) {
  const S = useStore.getState().S
  const routines = [].concat(ids || []).map(id => (S.routines || []).find(r => r.id === id)).filter(Boolean)
  if (!routines.length) { close?.(); return }
  if (routines.length === 1) {
    if (close) closeThenNav(close, dayEditPath(iso, routines[0].id)); else nav(dayEditPath(iso, routines[0].id))
    return
  }
  close?.()
  menuSheet({
    title: iso === todayISO() ? t('Edit for today') : t('Edit for this day'),
    items: routines.map(r => {
      const e = dayEditOf(S, iso, r.id)
      return { icon: glyphOf(r.emoji), label: r.name, chevron: true,
        sub: exCount((e ? e.ex : r.ex || []).length) + (e ? ' · ' + editedLabel(iso) : ''),
        onClick: () => nav(dayEditPath(iso, r.id)) }
    }),
  })
}

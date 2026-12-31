// A trained day's workouts by name in the month calendar (#1713, lib/calendar-names.ts), and the
// room a cell has for them, measured where it is shown: a 320 px phone, a tablet, large text.
import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtDate, fmtDur, fmtVol } from '../lib/format.ts'
import { sessionVolume } from '../lib/history.ts'
import { nameLines, roughWidth } from '../lib/calendar-names.ts'

// The cell's width on a 320 px phone, for a page that has no layout (tests, a very old engine).
const SMALLEST = 34

/** `ref` for the grid, and `{ room, width }` of a day's cell while `on`. */
export function useDayRoom(on, key) {
  const ref = useRef(null)
  const [at, setAt] = useState({ room: SMALLEST - 2, width: roughWidth })
  useLayoutEffect(() => {
    const grid = ref.current
    if (!on || !grid) return undefined
    const read = () => {
      const cell = grid.querySelector('.cal-d')
      const cs = getComputedStyle(grid)
      const px = 0.6875 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16)   // --fs-caption2
      let ctx = null
      try { ctx = document.createElement('canvas').getContext('2d') } catch { /* no canvas: the rough width */ }
      if (ctx) ctx.font = `500 ${px}px ${cs.fontFamily || 'sans-serif'}`
      const width = ctx ? s => ctx.measureText(s).width : s => roughWidth(s, px)
      setAt({ room: (cell?.offsetWidth || SMALLEST) - 2, width })
    }
    read()
    if (typeof ResizeObserver !== 'function') return undefined
    const ro = new ResizeObserver(read)
    ro.observe(grid)
    return () => ro.disconnect()
  }, [on, key])
  return [ref, at]
}

const nameOf = w => w.name || t('Workout')

/** "Mon 7 Dec: Legs · 4,200 kg, Run · 32 min": the day in full, for a screen reader and the tooltip. */
export function dayWorkoutsLabel(iso, ws, S) {
  return fmtDate(iso, true) + ': ' + ws.map(w => {
    const vol = sessionVolume(w, S), ms = (w.end || 0) - (w.start || 0)
    return [nameOf(w), vol > 0 ? fmtVol(vol, S.unit) : ms > 0 ? fmtDur(ms) : ''].filter(Boolean).join(' · ')
  }).join(', ')
}

/** One workout takes two lines, two take one each, more are the first and a count. Null: nothing fits. */
export function DayNames({ ws, room, width }) {
  const one = ws.length === 1
  const lines = one ? nameLines(nameOf(ws[0]), room, { width })
    : [...(ws.length === 2 ? ws : ws.slice(0, 1)).flatMap(w => nameLines(nameOf(w), room, { lines: 1, width })), ...(ws.length > 2 ? ['+' + (ws.length - 1)] : [])]
  if (!lines.length) return <i className="done" />
  return lines.map((l, i) => <span key={i} className="cal-n" dir="auto">{l}</span>)
}

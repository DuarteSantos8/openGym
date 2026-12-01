// My Hayden (views/MyHayden.jsx): every piece of kit Hayden can earn, in the order it usually
// comes, with what earns it, whether it is earned, and how close the next one is. The kit itself
// is decided in lib/police/kit.js; this only lays it out. Pure.
import { KIT, kitOf } from './kit.js'
import { weekTally, stripesOf } from './road.js'
import { readiness } from './standards.js'
import { SHORT } from './ready-ring.js'

export const SHELF = KIT.map(k => ({ ...k, gear: [k.id] }))

/**
 * [{ id, name, gear, how, earned, next, progress }] in kit order. `next` marks the first one not
 * earned yet; `progress` ({ pct, text }) says how close an unearned one is, where there is a
 * number to it.
 */
export function gearShelf(S, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const P = S?.police || {}
  const got = new Set(kitOf(S, today).filter(k => k.got).map(k => k.id))
  const prog = {}
  const w = weekTally(S, today)
  if (w.target) prog.whistle = { pct: Math.round(Math.min(w.done, w.target) / w.target * 100), text: `${Math.min(w.done, w.target)} of ${w.target} this week` }
  const ready = readiness(P.results || [], P.beepTarget)
  const closest = ready.rows.filter(x => x.ev).sort((a, b) => b.ev.pct - a.ev.pct)[0]
  if (closest) prog.bolt = { pct: closest.ev.pct, text: `Closest: ${SHORT[closest.std.id].toLowerCase()} ${closest.ev.pct}%` }
  const st = Math.min(stripesOf(S, today), 4)
  prog.stripes = { pct: st * 25, text: `${st} of 4 weeks` }
  prog.badge = { pct: Math.round(ready.passed / ready.total * 100), text: `${ready.passed} of ${ready.total} at the mark` }
  const items = SHELF.map(item => ({ ...item, earned: got.has(item.id) }))
  const next = items.find(i => !i.earned)
  return items.map(i => ({ ...i, next: i === next, progress: i.earned ? null : prog[i.id] || null }))
}

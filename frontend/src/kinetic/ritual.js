import { useUI } from '../store/useUI.js'
import { exView, viewEntry } from '../lib/ex-unit.js'
import { sessionGymView } from '../lib/gym-inventory.js'
import { baseWeightFor, inventoryFor, loadKindFor, rowLoad } from '../lib/plates.js'
import { exOr } from '../lib/exercises.js'
import { fmtNum } from '../lib/format.js'
import { tourRunning } from '../lib/tour.js'
import { bellOf } from './HeatBar.jsx'
import { lowMotion } from './motion.js'

// Start and Finish as something you lift. The workout is already running, or already saved, behind
// it: closing it early never loses or delays anything.
// Scripts whose letters stand alone, so a word may be taken apart. Arabic, Hindi or Thai letters join.
export const LETTERS = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{N}\p{P}\p{S}\s]+$/u

const KEY = 'gym_ritual' // how many were seen on this device; 'off' in the browser tests
const seen = () => { try { return localStorage.getItem(KEY) } catch { return null } }

const allowed = () => !lowMotion() && !tourRunning() && seen() !== 'off' && !navigator.connection?.saveData &&
  typeof WebGL2RenderingContext !== 'undefined' && typeof HTMLDialogElement?.prototype.showModal === 'function'

// After three it no longer needs introducing, so it plays faster.
export const ritualPace = () => Number(seen()) > 3 ? 1.4 : 1
const count = () => { try { localStorage.setItem(KEY, String((Number(seen()) || 0) + 1)) } catch { /* private mode */ } }

// What to lift for an exercise: its own plates, its own bell, or the blank plate Finish will stamp.
export function ironFor(S, entry) {
  const blank = { kind: 'blank' }
  if (!entry) return blank
  const gym = sessionGymView(S)
  const view = exView(gym, entry.id)
  // In the exercise's own unit, like the plates and the bar it is loaded from.
  const w = (viewEntry(gym, entry).sets || []).reduce((top, s) => Math.max(top, Number(s.w) || 0), 0)
  const kind = loadKindFor(view, { ...entry.target, id: entry.id })
  if (kind === 'pairs') {
    const stock = inventoryFor(view)
    const load = rowLoad(kind, w, baseWeightFor(view, entry.id), stock)
    return load ? { kind, plates: load.plates, max: stock[0]?.w || 1 } : { kind, plates: [], max: 1 }
  }
  const bell = kind === 'none' ? bellOf(exOr(entry.id).eq) : null
  return bell ? { kind: bell, label: w ? fmtNum(w) : '' } : blank
}

const open = ritual => { count(); useUI.setState({ ritual }) }
export const endRitual = () => useUI.setState({ ritual: null })

export function startRitual(S) {
  const A = S.active
  if (!A?.entries.length || !allowed()) return
  open({ at: 'start', id: A.id, name: A.name, iron: ironFor(S, A.entries[0]) })
}

export function finishRitual(S, entries, plate) {
  const last = entries.filter(e => e.sets?.some(s => s.done)).at(-1)
  if (!last || !allowed()) return
  open({ at: 'finish', id: plate.id, name: plate.name, plate, iron: ironFor(S, { ...last, sets: last.sets.filter(s => s.done) }) })
}

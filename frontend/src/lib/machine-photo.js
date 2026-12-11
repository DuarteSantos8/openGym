// Swap by photo: the machine you are standing at, found in the library from a picture of it.
//
// The machine on the plan is taken, you walk to another one, and typing its name mid-set is the
// slow part. So the swap sheet can open the camera instead. The picture goes to the Coach's
// provider with one question, "what is this", and the answer is a closed set of words:
//
//   { kind, eq, brand, model, attachment, movement, target, confidence, gym }
//
// `kind` is one of the machine kinds (lib/machine-kinds.js), `eq` a catalogue equipment value.
// The model never names an exercise id: 5,632 ids do not fit a prompt, and an id it made up
// would look exactly like a real one. Which exercises fit is decided here, from the catalogue,
// the way every other pick in the app is: a kind narrows the library to a few dozen rows at most,
// the swapped exercise's muscle and the words the model read off the machine rank them, and the
// person taps one. Nothing here is applied without that tap.
//
// When nothing fits (a machine the catalogue does not have), customDraft() fills in the "Create
// your own exercise" form from the same answer, so the new exercise is one Save away.
import { KIND_IDS, KIND_BY_ID, MACHINE_EQ, NO_MACHINE } from './machine-kinds.js'
import { searchExercises } from './exercises.js'
import { cleanBrand } from './gym-split.js'

// What a picture of gym kit can show. Body weight, bands and balls are not something you
// photograph instead of the machine you wanted.
export const PHOTO_EQ = [
  ...MACHINE_EQ, 'cable', 'barbell', 'ez barbell', 'trap bar', 'dumbbell', 'kettlebell', 'landmine',
  'stationary bike', 'elliptical machine', 'skierg machine', 'stepmill machine', 'upper body ergometer',
]
const KINDS = new Set(KIND_IDS)
const EQS = new Set(PHOTO_EQ)
const TEXT_MAX = 60

// Below this the answer still narrows the list, but nothing is preselected.
export const SURE_CONFIDENCE = 0.6
const SURE_MARGIN = 2

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const text = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) : '')
const lower = v => text(v).toLowerCase()

/**
 * The provider's answer, cleaned: anything outside the closed sets is dropped rather than
 * guessed at. Null when it is not an answer at all. `targets`, when given, is the set of the
 * catalogue's target muscles; a target outside it is dropped too.
 */
export function cleanObservation(raw, { targets } = {}) {
  if (!isMap(raw)) return null
  const kind = KINDS.has(raw.kind) && raw.kind !== NO_MACHINE ? raw.kind : null
  let eq = EQS.has(raw.eq) ? raw.eq : null
  // A kind without an equipment value is still a machine.
  if (kind && !eq) eq = kind === 'smith' ? 'smith machine' : kind === 'assisted-pullup' ? 'assisted' : 'leverage machine'
  const target = lower(raw.target)
  const c = Number(raw.confidence)
  return {
    kind,
    eq,
    brand: cleanBrand(raw.brand),
    model: text(raw.model),
    attachment: lower(raw.attachment),
    movement: lower(raw.movement),
    target: target && (!targets || targets.has(target)) ? target : '',
    confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0,
    // Explicitly false only: a picture of a car park is not a machine the catalogue lacks.
    gym: raw.gym !== false,
  }
}

/** The exercises a kind or an equipment value reaches. A custom exercise counts once it carries the kind. */
function poolOf(list, obs) {
  if (obs.kind && obs.kind !== 'other') return list.filter(e => e && e.mk === obs.kind)
  if (obs.kind === 'other') return list.filter(e => e && e.mk === 'other')
  if (obs.eq) return list.filter(e => e && e.eq === obs.eq)
  return []
}

/**
 * The exercises a photographed machine may be, best first.
 *
 *   list       the library to pick from (catalogue and custom exercises)
 *   obs        a cleanObservation() answer
 *   like       the exercise being swapped away from: its muscle is what the swap is for
 *   usage      { [exId]: count } of past use, so your own usual pick ranks up
 *   brands     Map(exId -> [brand]) of brands logged per gym (lib/brand-search.js brandIndex)
 *   available  (ex) => bool, the active gym profile's filter. Only ranks: you are standing at it.
 *
 * Returns { candidates: [{ ex, score, why: [...] }], sure, unknown }. `sure` means the first
 * one may be preselected (still one tap to confirm). `unknown` means offer the custom form.
 */
export function photoCandidates(list, obs, { like = null, usage = {}, brands = null, available = () => true, max = 5 } = {}) {
  if (!obs || !obs.gym) return { candidates: [], sure: false, unknown: !!obs && !obs.gym ? false : true }
  const pool = poolOf(Array.isArray(list) ? list : [], obs).filter(e => !like || e.id !== like.id)
  if (!pool.length) return { candidates: [], sure: false, unknown: true }

  // The words read off the machine or its movement. The first few hits count a little more.
  const words = [obs.movement, obs.attachment].filter(Boolean).join(' ')
  const hits = words ? searchExercises(pool, words) : []
  const rank = new Map(hits.map((e, i) => [e.id, i]))
  const brandKey = cleanBrand(obs.brand).toLowerCase()
  const tg = obs.target || (like && like.tg) || ''

  const scored = pool.map(ex => {
    let score = 0
    const why = []
    if (rank.has(ex.id)) { score += 4 + (rank.get(ex.id) < 3 ? 1 : 0); why.push('movement') }
    if (tg && ex.tg === tg) { score += 3; why.push('muscle') }
    else if (like && like.bp && ex.bp === like.bp) score += 1
    if (brandKey && brands && (brands.get(ex.id) || []).some(b => cleanBrand(b).toLowerCase() === brandKey)) { score += 3; why.push('brand') }
    const used = Math.min(3, +usage[ex.id] || 0)
    if (used) { score += used * 0.5; why.push('yours') }
    if (available(ex)) score += 1
    return { ex, score, why }
  })
  // Stable: equal scores keep the library's own order.
  scored.sort((a, b) => b.score - a.score)
  const candidates = scored.slice(0, Math.max(1, max))
  const [first, second] = candidates
  const sure = obs.confidence >= SURE_CONFIDENCE && first.why.length > 0 && (!second || first.score - second.score >= SURE_MARGIN)
  return { candidates, sure, unknown: false }
}

const capital = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : ''

/**
 * What the "Create your own exercise" form opens with when the machine is not in the library:
 * a name, the equipment, the muscle and the kind, plus the brand for the gym split. The person
 * still reads it and taps Save; the photo itself is only attached if they keep it.
 */
export function customDraft(obs, like = null) {
  if (!obs) return null
  const kindLabel = obs.kind ? KIND_BY_ID[obs.kind]?.label() : ''
  const n = capital(obs.movement) || capital(kindLabel) || capital(obs.eq) || ''
  const tg = obs.target || (like && like.tg) || ''
  return {
    n: obs.brand && n && !n.toLowerCase().includes(obs.brand.toLowerCase()) ? `${n} (${obs.brand})` : n,
    eq: obs.eq || 'leverage machine',
    ...(obs.kind ? { mk: obs.kind } : {}),
    ...(like && like.bp ? { bp: like.bp } : {}),
    ...(tg ? { primaries: [tg] } : {}),
    ...(obs.brand ? { brand: obs.brand } : {}),
  }
}

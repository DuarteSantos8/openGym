// Saved foods: favourites and recipes, one optional synced collection (S.nutritionFoods), read
// only through visibleOptionalEntries and the normalizers below (docs/product/DATA_CONTRACTS.md).
//
//   { schemaVersion: 1, id, kind: 'favorite', label, createdAt, amountG | amountMl | serving,
//     <nutrients>, source?, externalId?, contentFingerprint?, sourceSnapshot?, editedFromSource? }
//   { schemaVersion: 1, id, kind: 'recipe', label, createdAt, servings, ingredients: [snapshot],
//     preparedTotal?: { amount, unit: 'g' | 'mL' } }
//
// A favourite is a portion of a food, as the diary keeps one, without a day or a meal. A recipe
// holds snapshots of its ingredients (a label, a portion and its totals), never a reference to a
// favourite, an entry or another recipe, so a recipe can never contain itself. Using either one
// makes a new diary entry: nothing logged ever points back here, so editing or deleting a saved
// food never changes a meal that was logged from it.
//
// A record this app cannot read (a later schema, a malformed one) stays exactly as it was saved:
// it is never listed, never edited and never removed by a favourite's removal.
import { visibleOptionalEntries, highestStamp } from '../sync-merge.js'
import { sourceSnapshot as copySourceSnapshot, sourceFingerprint } from './food-source.js'
import { ALL_NUTRIENTS, entryId, roundAmount, rescaledNutrients, servingAmount, createEntry } from './entry.js'
import { canonicalSupported } from '../../../../api/coach/core/nutrition-read.js'

export const FOODS_KEY = 'nutritionFoods'
const key = FOODS_KEY
// Input bounds, not dietary guidance: a pot of 0.01 to 1000 servings, 100 ingredients of up to
// 100 kg or 100 L each, and up to 100 servings logged at once. A serving of a recipe saved here
// stays within what one diary entry may hold (entryMax, canonicalSupported's own bound).
export const LIMITS = { servings: 1000, minServings: 0.01, ingredients: 100, ingredientAmount: 100000, logServings: 100, preparedTotal: 1000000, entryMax: 1000000 }

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/
const PROBE = { schemaVersion: 1, id: '00000000-0000-4000-8000-000000000000', day: '2000-01-01', timeZone: 'UTC' }
// Fields of a diary entry that file it somewhere: a saved food has none of them.
const FILING = ['day', 'meal', 'timeZone', 'occurredAt', 'createdBy', 'idempotencyKey']
const PROVENANCE = ['source', 'externalId', 'contentFingerprint']
const goodLabel = v => typeof v === 'string' && !!v.trim() && v.trim().length <= 200
function label(v) {
  if (!goodLabel(v)) throw new Error('label')
  return v.trim()
}
const positive = (v, max) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max

// The portion and the totals of a food, under the diary's own rules (canonicalSupported): the
// amount matches its serving, the numbers are known or absent, never a guess.
const portionSupported = x => canonicalSupported({ ...x, ...PROBE })
const amountOf = x => x.amountG ?? x.amountMl

function portionOf(x) {
  const out = {}
  if (x.serving !== undefined) out.serving = { label: x.serving.label, count: x.serving.count, size: x.serving.size, unit: x.serving.unit }
  if (typeof x.amountG === 'number') out.amountG = x.amountG
  else if (typeof x.amountMl === 'number') out.amountMl = x.amountMl
  return out
}
function nutrientsOf(x) {
  const out = {}
  for (const k of ALL_NUTRIENTS) if (typeof x[k] === 'number') out[k] = x[k]
  return out
}
const createdOk = r => !Object.hasOwn(r, 'createdAt') || (typeof r.createdAt === 'string' && INSTANT.test(r.createdAt))

export function favouriteSupported(r) {
  if (!isMap(r) || r.kind !== 'favorite' || r.schemaVersion !== 1 || typeof r.id !== 'string' || !UUID.test(r.id)) return false
  if (FILING.some(k => Object.hasOwn(r, k)) || !createdOk(r) || Object.hasOwn(r, 'ingredients')) return false
  return portionSupported(r)
}

function ingredientSupported(i) {
  if (!isMap(i) || ['kind', 'ingredients', 'id', 'servings'].some(k => Object.hasOwn(i, k))) return false
  return portionSupported(i) && positive(amountOf(i), LIMITS.ingredientAmount)
}
const preparedOk = p => p === undefined || (isMap(p) && ['g', 'mL'].includes(p.unit) && positive(p.amount, LIMITS.preparedTotal))

export function recipeSupported(r) {
  if (!isMap(r) || r.kind !== 'recipe' || r.schemaVersion !== 1 || typeof r.id !== 'string' || !UUID.test(r.id)) return false
  if (!goodLabel(r.label) || !createdOk(r) || !positive(r.servings, LIMITS.servings) || !preparedOk(r.preparedTotal)) return false
  return Array.isArray(r.ingredients) && r.ingredients.length > 0 && r.ingredients.length <= LIMITS.ingredients && r.ingredients.every(ingredientSupported)
}

// What makes two favourites the same food: the name (case and spacing aside), the portion, the
// totals and where they came from. A fetch time does not make another food.
const stable = v => JSON.stringify(v, (_k, x) => isMap(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x)
export function favouriteKey(x) {
  if (!isMap(x) || typeof x.label !== 'string') return null
  return stable({
    label: x.label.trim().replace(/\s+/g, ' ').toLowerCase(), ...portionOf(x), ...nutrientsOf(x),
    source: typeof x.source === 'string' ? x.source : 'manual', externalId: x.externalId ?? null,
    contentFingerprint: x.contentFingerprint ?? null, editedFromSource: x.editedFromSource === true,
  })
}

const visible = S => visibleOptionalEntries(S, key)
const order = (a, b) => {
  const la = a.label.toLowerCase(), lb = b.label.toLowerCase()
  return la < lb ? -1 : la > lb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
const matches = (r, query) => !query || r.label.toLowerCase().includes(String(query).trim().toLowerCase())
const rowsOf = S => Array.isArray(S?.[key]) ? S[key] : []
const deletedAt = (S, id) => Number(S?.deleted?.[key]?.[id]) || 0
// When a favourite was last removed, per food: the latest removal of any copy of it.
function removals(S) {
  const at = new Map()
  for (const r of rowsOf(S)) {
    const t = isMap(r) ? deletedAt(S, r.id) : 0
    if (t > 0 && favouriteSupported(r)) { const k = favouriteKey(r); at.set(k, Math.max(at.get(k) || 0, t)) }
  }
  return at
}

// The collection read once: each record validated and keyed once per change of the collection or
// of its removals, however many toggles and lists ask (a toggle on every diary row used to check
// every favourite again on every change of the store). The store's changes share the arrays they
// leave alone, so a change elsewhere reads nothing again.
const views = new WeakMap()
const NONE = []
function view(S) {
  const rows = rowsOf(S).length ? rowsOf(S) : NONE, del = S?.deleted?.[key]
  const hit = views.get(rows)
  if (hit && hit.length === rows.length && (hit.del === del || stable(hit.del ?? null) === stable(del ?? null))) {
    hit.del = del
    return hit.value
  }
  const removedAt = removals(S), groups = new Map(), recipes = []
  let unsupported = 0
  const rank = x => `${x.createdAt || ''}:${x.id}`
  for (const r of visible(S)) {
    if (favouriteSupported(r)) {
      const k = favouriteKey(r)
      // Saved offline on two devices and removed on one before it saw the other's copy, the other
      // copy came back with the merge. A copy no newer than the food's last removal is that
      // removal's; a copy saved after it is a new favourite.
      const removed = removedAt.get(k)
      if (removed && removed >= (Number(r._ts) || 0)) continue
      const old = groups.get(k)
      if (!old || rank(r) < rank(old)) groups.set(k, r)
    } else if (recipeSupported(r)) recipes.push(r)
    else unsupported++
  }
  const value = {
    favourites: Object.freeze([...groups.values()].sort(order)),
    keys: new Set(groups.keys()),
    recipes: Object.freeze(recipes.sort(order)),
    unsupported,
  }
  views.set(rows, { length: rows.length, del, value })
  return value
}
const foodKeys = new WeakMap()
function keyOf(food) {
  if (!isMap(food)) return null
  if (!foodKeys.has(food)) foodKeys.set(food, favouriteKey(food))
  return foodKeys.get(food)
}

/**
 * Every favourite, once: two devices that saved the same food offline show one of them, and a
 * copy no newer than the food's last removal stays removed. Read only, shared between callers.
 */
export function visibleFavourites(S, { query = '' } = {}) {
  const all = view(S).favourites
  return query ? all.filter(r => matches(r, query)) : all
}
export function visibleRecipes(S, { query = '' } = {}) {
  const all = view(S).recipes
  return query ? all.filter(r => matches(r, query)) : all
}
/** Saved records this app cannot read: kept unchanged, counted so the person knows they exist. */
export function unsupportedFoods(S) {
  return view(S).unsupported
}
export function isFavourite(S, food) {
  const k = keyOf(food)
  return !!k && view(S).keys.has(k)
}

/** A favourite of a diary entry, a reused food or a looked-up product. Nothing is written. */
export function favouriteFrom(food, { now = new Date() } = {}) {
  if (!isMap(food) || (Object.hasOwn(food, 'schemaVersion') && food.schemaVersion !== 1) || food.kind === 'recipe' || Object.hasOwn(food, 'ingredients')) throw new Error('unsupported')
  const fav = { schemaVersion: 1, id: entryId(), kind: 'favorite', label: label(food.label), createdAt: now.toISOString(), ...portionOf(food), ...nutrientsOf(food) }
  for (const k of PROVENANCE) if (food[k] != null) fav[k] = food[k]
  if (food.sourceSnapshot !== undefined) {
    const snapshot = copySourceSnapshot(food.sourceSnapshot)
    if (snapshot.source !== food.source || snapshot.externalId !== food.externalId || sourceFingerprint(snapshot) !== food.contentFingerprint) throw new Error('source-provenance')
    fav.sourceSnapshot = snapshot
  }
  if (food.editedFromSource === true) fav.editedFromSource = true
  if (!favouriteSupported(fav)) throw new Error('unsupported')
  return fav
}
/** Saves a food once: the same content saved again is the favourite already there. */
export function saveFavourite(S, food, opts) {
  const k = favouriteKey(food)
  const old = k && visibleFavourites(S).find(r => favouriteKey(r) === k)
  if (old) return old
  const fav = favouriteFrom(food, opts)
  // Saved again after a removal: newer than it, as the store's own stamp would make it.
  const removed = removals(S).get(favouriteKey(fav))
  if (removed) fav._ts = removed + 1
  S[key] = [...(Array.isArray(S[key]) ? S[key] : []), fav]
  return fav
}
const stampOf = S => Math.max(Date.now(), highestStamp(S)) + 1
/**
 * Removes the favourite of a food: every copy of it this copy holds. A copy another device saved
 * offline and this one has not seen yet is no newer than this removal, so it stays hidden when it
 * arrives (view, above); a copy saved after the removal is a new favourite.
 */
export function removeFavourite(S, food) {
  const k = favouriteKey(food)
  if (!k) return
  const ids = visible(S).filter(r => favouriteSupported(r) && favouriteKey(r) === k).map(r => r.id)
  if (!ids.length) return
  const at = stampOf(S)
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], ...Object.fromEntries(ids.map(id => [id, at])) } }
}

/** An ingredient: a snapshot of a food's portion and totals. A recipe is never one. */
export function ingredientFrom(food) {
  if (!isMap(food) || food.kind === 'recipe' || Object.hasOwn(food, 'ingredients') || (Object.hasOwn(food, 'schemaVersion') && food.schemaVersion !== 1)) throw new Error('unsupported')
  const out = { label: label(food.label), ...portionOf(food), ...nutrientsOf(food) }
  if (!ingredientSupported(out)) throw new Error('ingredient')
  return out
}
/**
 * An ingredient typed by hand: a name, an amount in g or mL and the totals of that amount. A
 * blank total is unknown, never a zero; anything else that is not a number in bounds is refused.
 */
export function handIngredient({ label: name, amount, unit, ...values }) {
  if (!['g', 'mL'].includes(unit)) throw new Error('unit')
  const out = { label: name, ...servingAmount({ amount, unit }) }
  for (const k of ALL_NUTRIENTS) {
    const v = values[k]
    if (v == null || (typeof v === 'string' && !v.trim())) continue
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
    if (!Number.isFinite(n) || n < 0 || n > 1000000) throw new Error('number')
    out[k] = roundAmount(n)
  }
  return ingredientFrom(out)
}
/** The ingredient at another quantity, in its own unit; its totals scale, unknowns stay unknown. */
export function rescaleIngredient(base, amount) {
  if (!ingredientSupported(base)) throw new Error('ingredient')
  const s = base.serving
  const how = s ? { amount, unit: 'serving', servingLabel: s.label, servingSize: s.size, servingUnit: s.unit } : { amount, unit: base.amountG != null ? 'g' : 'mL' }
  const scaled = rescaledNutrients(base, how)
  if (!scaled) throw new Error('amount')
  return ingredientFrom({ label: base.label, ...servingAmount(how), ...scaled })
}

function recipeFields(input) {
  const out = { label: label(input.label) }
  if (!positive(input.servings, LIMITS.servings) || input.servings < LIMITS.minServings) throw new Error('servings')
  out.servings = input.servings
  if (!Array.isArray(input.ingredients) || !input.ingredients.length || input.ingredients.length > LIMITS.ingredients) throw new Error('ingredients')
  out.ingredients = input.ingredients.map(i => {
    if (!ingredientSupported(i)) throw new Error('ingredient')
    return ingredientFrom(i)
  })
  if (input.preparedTotal != null) {
    if (!preparedOk(input.preparedTotal)) throw new Error('prepared')
    out.preparedTotal = { amount: input.preparedTotal.amount, unit: input.preparedTotal.unit }
  }
  // One serving has to fit one diary entry, and to have an amount when the recipe has a total.
  for (const k of ALL_NUTRIENTS) {
    if (out.ingredients.reduce((sum, i) => sum + (typeof i[k] === 'number' ? i[k] : 0), 0) / out.servings > LIMITS.entryMax) throw new Error('too-large')
  }
  const { total } = recipePortion(out)
  if (total) {
    const per = total.amount / out.servings
    if (per > LIMITS.entryMax) throw new Error('too-large')
    if (!(roundAmount(per) > 0)) throw new Error('too-small')
  }
  return out
}
export function createRecipe(input, { now = new Date() } = {}) {
  const r = { schemaVersion: 1, id: entryId(), kind: 'recipe', createdAt: now.toISOString(), ...recipeFields(input) }
  if (!recipeSupported(r)) throw new Error('unsupported')
  return r
}
/** The recipe with new fields; its id and creation time stay. A cleared cooked total is removed. */
export function editRecipe(recipe, input) {
  if (!recipeSupported(recipe)) throw new Error('unsupported')
  const next = { ...recipe, ...recipeFields({ ...recipe, ...input }) }
  if (Object.hasOwn(input, 'preparedTotal') && input.preparedTotal == null) delete next.preparedTotal
  if (!recipeSupported(next)) throw new Error('unsupported')
  return next
}
export function addRecipe(S, recipe) {
  if (!recipeSupported(recipe)) throw new Error('unsupported')
  if ((Array.isArray(S[key]) ? S[key] : []).some(r => r?.id === recipe.id)) throw new Error('duplicate')
  S[key] = [...(S[key] || []), recipe]
}
export function changeRecipe(S, id, next) {
  const current = visible(S).find(r => r.id === id)
  if (!current || !recipeSupported(current)) throw new Error('missing')
  if (!recipeSupported(next) || next.id !== id) throw new Error('unsupported')
  S[key] = S[key].map(r => r?.id === id ? next : r)
}
export function deleteFood(S, id) {
  if (!visible(S).some(r => r.id === id)) return
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], [id]: stampOf(S) } }
}
// Caller joins available copies before undo. Change visibility only, never field ownership.
export function undoFood(S, id, knownCopies = []) {
  if (!(Array.isArray(S[key]) && S[key].some(r => r?.id === id)) || !(S.deleted?.[key]?.[id] > 0)) return
  const at = [S, ...knownCopies].reduce((n, copy) => Math.max(n, highestStamp(copy)), Date.now()) + 1
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], [id]: -at } }
}
const data = r => stable(Object.fromEntries(Object.entries(isMap(r) ? r : {}).filter(([k]) => !k.startsWith('_'))))
/**
 * Whether the Undo of a deletion still applies: the deletion is the one this Undo made (no other
 * device deleted or restored the record since) and the record is as it was when it was deleted
 * (no edit from another device arrived in between). `removed` is { id, stamp, record }.
 */
export function canUndoFood(S, removed) {
  if (!removed || Number(S?.deleted?.[key]?.[removed.id]) !== removed.stamp) return false
  const current = (Array.isArray(S?.[key]) ? S[key] : []).find(r => r?.id === removed.id)
  return !!current && data(current) === data(removed.record)
}

/** Totals of one serving. A nutrient any ingredient lacks is incomplete: `missing` counts them. */
export function recipeTotals(recipe) {
  const out = {}
  for (const k of ALL_NUTRIENTS) {
    let sum = 0, missing = 0
    for (const i of recipe.ingredients) typeof i[k] === 'number' ? sum += i[k] : missing++
    out[k] = { value: roundAmount(sum / recipe.servings), missing }
  }
  return out
}
/**
 * The total a serving is a share of: the cooked total the person entered, else the ingredients'
 * own weight or volume when they are all in one unit. Grams and millilitres are never added up:
 * no density is assumed, so a recipe that mixes them has no total until the person gives one.
 */
export function recipePortion(recipe) {
  let g = 0, ml = 0
  for (const i of recipe.ingredients) typeof i.amountG === 'number' ? g += i.amountG : ml += i.amountMl
  const mixed = g > 0 && ml > 0
  const total = recipe.preparedTotal ? { amount: recipe.preparedTotal.amount, unit: recipe.preparedTotal.unit }
    : mixed ? null : g > 0 ? { amount: roundAmount(g), unit: 'g' } : { amount: roundAmount(ml), unit: 'mL' }
  return { mixed, total }
}
/**
 * `count` servings of a recipe as a new diary entry, filed on `day` and `meal`: an ordinary
 * canonical entry (source 'recipe'), readable by any client of the diary. A nutrient an
 * ingredient does not know is left out, never counted as zero. Its amount is a serving of the
 * recipe's total, when it has one; without one the entry has no amount. Nothing is written.
 */
export function recipeEntry(recipe, { count, day, meal, now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  if (!recipeSupported(recipe)) throw new Error('unsupported')
  const n = typeof count === 'string' && count.trim() ? Number(count) : count
  if (!positive(n, LIMITS.logServings)) throw new Error('count')
  const input = { label: recipe.label, day, meal }
  for (const k of ALL_NUTRIENTS) {
    if (!recipe.ingredients.every(i => typeof i[k] === 'number')) continue
    input[k] = roundAmount(recipe.ingredients.reduce((sum, i) => sum + i[k], 0) * n / recipe.servings)
  }
  // The amount is the share of the total, from unrounded numbers, rounded once: 3 of 3 servings of
  // 100 g are 100 g. The diary's serving form must hold count x size exactly (canonicalSupported),
  // so it is used only when the rounded serving gives that same amount; otherwise the entry holds
  // the plain amount, which every reader (and the entry sheet's rescale) takes as it is.
  const { total } = recipePortion(recipe)
  if (total) {
    const amount = roundAmount(total.amount * n / recipe.servings)
    if (!(amount > 0)) throw new Error('tiny')
    const size = roundAmount(total.amount / recipe.servings)
    if (size > 0 && roundAmount(roundAmount(n) * size) === amount) Object.assign(input, { amount: n, unit: 'serving', servingLabel: recipe.label, servingSize: size, servingUnit: total.unit })
    else Object.assign(input, { amount, unit: total.unit })
  }
  return createEntry(input, { now, timeZone, source: 'recipe' })
}

// The words of one plate line (lib/plates.js rowLoad), shared by the set list and the focus card.
// The first line of an exercise names the bar it counts with, so a log that leaves the bar out
// (10 kg plates logged as 20 kg) sees why "5 per side" is said, and a weight under the bar says
// that instead of "Bar only" (Discord, 2026-11-04).
import { t } from './i18n-core.js'
import { fmtPlate } from './format.js'

// Runs of the same plate collapse to a count: 45 x10 and a 25 read "(10) 45 + 25", a lone plate stays bare.
function groups(plates) {
  const parts = []
  for (let i = 0; i < plates.length; ) {
    let n = 1
    while (i + n < plates.length && plates[i + n] === plates[i]) n++
    parts.push((n > 1 ? '(' + n + ') ' : '') + fmtPlate(plates[i]))
    i += n
  }
  return parts
}
const condense = plates => groups(plates).join(' + ')

// What changes from the last set's plates (lib/plates.js plateDelta): "-(2) 10 +(4) 45 +25".
export function plateMoves({ strip, add }) {
  return [...groups(strip).map(g => '\u2212' + g), ...groups(add).map(g => '+' + g)].join(' ')
}

// `bar`: the base is a real bar. A plate-loaded machine with a weight of its own is no "50 lb bar".
export function plateText(L, { unit, base = 0, first = false, bar = true } = {}) {
  if (!L) return ''
  if (L.underBar && bar) return t('Lighter than the {0} bar', fmtPlate(L.bar) + ' ' + unit)
  if (L.barOnly) return t('Bar only')
  const stack = condense(L.plates) || '–'
  if (L.kind !== 'pairs') return t('Load {0}', stack)
  return first && bar && base > 0 ? t('{0} per side on a {1} bar', stack, fmtPlate(base) + ' ' + unit) : t('{0} per side', stack)
}

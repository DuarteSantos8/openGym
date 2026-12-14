import { dateLocale } from '../i18n-core.js'
const formats = new Map()
// Nutrition's saved amounts have three decimal places, independent of workout weight display.
export function formatNutrition(value) {
  const locale = dateLocale()
  if (!formats.has(locale)) formats.set(locale, new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }))
  return formats.get(locale).format(value)
}

/** Did none of `entries` entries give the value? Then the total is unknown, not a zero. */
export const noneKnown = (unknown, entries) => entries > 0 && unknown >= entries
/**
 * A total of the diary ({ value, unknown } of lib/nutrition/diary.js) over `entries` entries.
 * When no entry gave the value the sum is not an intake of zero: it is shown as unknown ('–',
 * as the Home card does), and the note beside it says how many entries did not say.
 */
export function formatTotal({ value, unknown } = {}, entries = 0) {
  return noneKnown(unknown, entries) ? '–' : formatNutrition(value)
}

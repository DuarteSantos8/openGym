import MetricCard from '../MetricCard.jsx'
import { t, tn } from '../../lib/i18n.js'
import { formatTotal } from '../../lib/nutrition/format.js'
import { dailyTotals, nutritionDays, optionalTotals } from '../../lib/nutrition/diary.js'
import { targetsOf, withTarget } from '../../lib/nutrition/targets.js'
export const nutrientLabels = () => ({ energyKcal: t('Energy (kcal)'), proteinG: t('Protein (g)'), carbohydrateG: t('Carbohydrate (g)'), fatG: t('Fat (g)'), fiberG: t('Fiber (g)'), sugarsG: t('Sugars (g)'), sodiumMg: t('Sodium (mg)') })
export default function DiarySummary({ S, day }) {
  const totals = dailyTotals(S, day), optional = optionalTotals(S, day), labels = nutrientLabels(), targets = targetsOf(S)
  const entries = (nutritionDays(S, { from: day, to: day, includeUndated: false })[day] || []).length
  // The optional totals of the day, and only those: a nutrient no entry of the day knows is
  // unknown, not a zero, and it is left out of the summary. One of the four that no entry
  // knows reads as unknown ('–'), never as a zero intake.
  const card = (key, total) => <MetricCard key={key} label={labels[key]} value={withTarget(formatTotal(total, entries), targets[key])}>
    <span className="ss">{tn('{0} entry unknown', '{0} entries unknown', total.unknown)}</span>
  </MetricCard>
  return <section aria-label={t('Daily totals')} className="nutrition-summary">
    {Object.entries(totals).map(([key, total]) => card(key, total))}
    {Object.entries(optional).map(([key, total]) => card(key, total))}
  </section>
}

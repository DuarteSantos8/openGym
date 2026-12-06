import { countedS } from './counted-log.js'
import { hasEffort, hasEstimableEffort } from './effort.js'
import { entryTimes } from './exercise-time.js'
import { isOn } from './modules.js'
import { groupHidden, statsSectionOrder } from './page-layout.js'

// Both the Stats page and its Customize sheet need the same current section list, including
// when the sheet was opened from Settings and when Reset brings a hidden section back.
export function statsSections(profile) {
  const S = countedS(profile)
  const effortOn = isOn(S, 'effort')
  const effortCard = effortOn && (hasEffort(S) || hasEstimableEffort(S))
  const timeCard = (S?.workouts || []).some(w => entryTimes(w).length)
  const gone = id => groupHidden(S, 'stats', id)
  // Lifts always stays. With Effort off, the time per exercise card moves to Lifts.
  const visible = {
    overview: !gone('overview'),
    body: isOn(S, 'body') && !gone('body'),
    lifts: true,
    effort: (effortCard || (effortOn && timeCard)) && !gone('effort'),
  }
  return { ids: statsSectionOrder(S).filter(id => visible[id]), visible, effortCard, timeCard }
}

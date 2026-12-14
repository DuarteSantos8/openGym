import { POLICY_NAME } from './progression.ts'
import { dateLocale, t } from './i18n-core.ts'

/**
 * Presentation-only view of a progression result. The engine remains the source of truth for
 * both the outcome and its explanation; this helper only makes the policy behind that result
 * explicit in the workout guidance.
 */
// The training-max rules' reasons name the rule already ("5/3/1 week 2: …", "Accumulation starts
// at …"), so the workout leaves the label off them instead of reading "5/3/1 · 5/3/1 week 2"
// (QA 1.4.7). Read off the English source, which every translation follows.
const NAMES_RULE = { wendler: /5\/3\/1/, accumulation: /Accumulation|Intensification/ }

export function progressionGuidance(plan) {
  // A running programme's target (lib/programmes.js) explains itself, whatever the policy.
  if (plan?.kind === 'programme' && plan.why) return { policyLabel: 'Programme', why: plan.why, prog: plan.prog || null }
  // A deload week of your own (lib/deload-cycle.js) says so, whatever the policy.
  if (plan?.kind === 'deloadweek' && plan.why) return { policyLabel: 'Deload week', why: plan.why, prog: plan.prog || null }
  if (!plan?.why || plan.kind === 'off' || plan.policy === 'off') return null
  const policyLabel = POLICY_NAME[plan.policy]
  if (!policyLabel) return null
  return { policyLabel, why: plan.why, ...(NAMES_RULE[plan.policy]?.test(String(plan.why[0])) ? { named: true } : {}) }
}

// These arguments mix weights, time, counts and labels. Localize the fractional
// values without applying the weight display precision to a training prescription.
export function progressionReasonText([key, ...args]) {
  return t(key, ...args.map(value => Number.isFinite(value) && !Number.isInteger(value)
    ? value.toLocaleString(dateLocale(), { useGrouping: false, maximumFractionDigits: 20 })
    : value))
}

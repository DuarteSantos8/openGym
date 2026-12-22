// The calendar's plan, fetched: the server reads the strength sessions planned on Intervals.icu
// (GET /api/integrations/plan) and lib/calendar-plan.ts makes them the day plan. This runs when
// the app opens and when it comes back to the front, at most every ten minutes, and at once from
// the Intervals.icu sheet. A failed read changes nothing: the plan stays as it was last read.
import { api } from './api.js'
import { todayISO } from './format.ts'
import { t } from './i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { applyCalendarPlan, clearCalendarPlan, unmatchedNames } from './calendar-plan.ts'

export const PLAN_EVERY_MS = 10 * 60_000
export const PLAN_DAYS = 14
const TOLD_KEY = 'gym_calplan_told'
const TOLD_MAX = 40

let lastAt = 0
let last = null
let inflight = null

/** The answer read last ({ on, from, to, events } or { on, error }), or null before the first. */
export const lastCalendarPlan = () => last

// The fields the plan touches, copied, to see whether a read changes anything before writing:
// an unchanged plan writes nothing, so opening the app does not push a new copy every time.
const probeOf = S => structuredClone({ routines: S.routines, dayPlan: S.dayPlan, dayPlanIds: S.dayPlanIds, calPins: S.calPins, calLinks: S.calLinks })

/** Puts an answer into the day plan (also after a name was matched by hand). */
export function applyLast(res = last, today = todayISO()) {
  const { S, update } = useStore.getState()
  if (!res) return
  if (!res.on) {
    if (S.calPins) update(s => { clearCalendarPlan(s, today) })
    return
  }
  if (res.error) return
  if (applyCalendarPlan(probeOf(S), res, today)) update(s => { applyCalendarPlan(s, res, today) })
}

/** Reads the plan (not more often than every ten minutes unless `force`) and applies it. */
export function refreshCalendarPlan({ force = false } = {}) {
  if (inflight) return inflight
  if (!force && last && Date.now() - lastAt < PLAN_EVERY_MS) return Promise.resolve(last)
  const today = todayISO()
  inflight = api(`/api/integrations/plan?from=${today}&days=${PLAN_DAYS}`)
    .then(res => {
      lastAt = Date.now()
      last = res && typeof res === 'object' ? res : null
      applyLast(last, today)
      tellUnmatched(last, today)
      return last
    })
    .catch(() => last)
    .finally(() => { inflight = null })
  return inflight
}

// A calendar name that plans nothing is said once, so the day does not quietly stay empty.
function tellUnmatched(res, today) {
  if (!res?.on || res.error) return
  const names = unmatchedNames(useStore.getState().S, res, today)
  if (!names.length) return
  let told = []
  try { told = JSON.parse(localStorage.getItem(TOLD_KEY) || '[]') } catch { /* a fresh list */ }
  if (!Array.isArray(told)) told = []
  const fresh = names.filter(n => !told.includes(n))
  if (!fresh.length) return
  try { localStorage.setItem(TOLD_KEY, JSON.stringify([...told, ...fresh].slice(-TOLD_MAX))) } catch { /* said again next time */ }
  useUI.getState().toast(t('Intervals.icu planned {0}. Pick its routine in Settings, Integrations, Intervals.icu.', fresh[0]), { ms: 6000 })
}

// For the tests: forget what was read.
export function _resetCalendarPlan() { lastAt = 0; last = null; inflight = null }

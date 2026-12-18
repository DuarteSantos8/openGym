import { plateStack, validRack } from './plates.js'

// Everything here uses the exercise's display unit. A calculated percentage can
// fall below the bar or between plates. Never turn it into a heavier load.
export function percentLoad(estimate, percent, kind, base = 0, inventory = []) {
  if (!Number.isFinite(estimate) || estimate <= 0 || estimate > 10000 || !(percent > 0 && percent <= 100)) return null
  const target = estimate * percent / 100
  if (kind !== 'pairs' && kind !== 'single') return { target }
  if (!Number.isFinite(base) || base < 0 || !validRack(inventory)) return null
  const sides = kind === 'pairs' ? 2 : 1
  const stock = sides === 2 ? inventory : inventory.map(p => ({ ...p, n: p.n * 2 }))
  if (!validRack(stock)) return null
  const { plates } = plateStack((target - base) / sides, stock)
  const total = base + sides * plates.reduce((sum, weight) => sum + weight, 0)
  return { target, plates, total: total > 0 && total <= target ? total : null }
}

// Mirror the editor's five-rep starting point for any recorded rep threshold.
export function recordTarget(row, step, assisted) {
  if (!row?.best || !(step > 0)) return null
  const w = Math.round((row.best.w + (assisted ? -step : step)) * 100) / 100
  return w > 0 && Number.isFinite(w) ? { w, r: row.r } : null
}

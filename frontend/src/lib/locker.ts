// Which locker is yours today (#1096, first by @skrillmurray in #2218): a short note on Home's
// check-in card. It stays on this device, belongs to no workout and is never synced or backed up,
// and it is gone the next day. A session that runs past midnight keeps it: it lasts to the end of
// its day or LINGER_MS, whichever is later.
import { todayISO } from './format.ts'

const KEY = 'og_locker'
export const LOCKER_MAX = 16
const LINGER_MS = 6 * 3600 * 1000

export const cleanLocker = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, LOCKER_MAX).trim() : '')

/** Today's locker number, or '' for none. An old one is removed on the way. */
export function lockerNumber(now: number = Date.now()): string {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return ''
    const v = JSON.parse(raw) as { n?: unknown; d?: unknown; at?: unknown } | null
    const n = cleanLocker(v?.n)
    const age = now - Number(v?.at)
    if (n && (v?.d === todayISO() || (age >= 0 && age < LINGER_MS))) return n
    localStorage.removeItem(KEY)
  } catch { /* storage closed or not ours: no number */ }
  return ''
}

/** Keeps `value` for today; an empty one clears it. Returns what was kept. */
export function setLocker(value: unknown, now: number = Date.now()): string {
  const n = cleanLocker(value)
  try {
    if (n) localStorage.setItem(KEY, JSON.stringify({ n, d: todayISO(), at: now }))
    else localStorage.removeItem(KEY)
  } catch { /* private mode: it lasts as long as the page */ }
  return n
}

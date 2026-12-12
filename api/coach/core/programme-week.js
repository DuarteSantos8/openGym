/* Where a running programme stands: which week of the block, and for one whose weeks move on by
 * the sessions it asks for, how many of this week's are done and what it still owes.
 *
 * The rule itself is core/programme-progress.js, the canonical engine the app reads too
 * (frontend/src/lib/programmes.js programmeStatus), so the Coach is told exactly the week the app
 * shows and there is no second implementation to drift (B10). This file only finds the running
 * programme and hands it over. frontend/src/lib/programme-week-parity.test.js runs both over the
 * same profiles.
 *
 * Read-only and pure: dates are calendar dates (YYYY-MM-DD). `today` is the caller's date. */
import { programmeProgress } from './programme-progress.js';

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * `{ week, weeks, done, paused, advance, sessions?, again? }` for the running programme on
 * `today`, as the app's programmeStatus reads it; null with none running or its programme gone.
 * By each scheduled routine (B10) `sessions` also carries `credited` and `remaining`.
 */
export function programmeWeek(S, today) {
  const run = S?.programme;
  if (!isMap(run) || !isISO(run.startedOn) || !isISO(today)) return null;
  const p = isMap(S.programmes) && typeof run.id === 'string' ? S.programmes[run.id] : null;
  if (!isMap(p) || typeof p.id !== 'string' || !p.id) return null;
  return programmeProgress(S, p, run, today);
}

/* Exercises kept per gym (S.exGym), for the numbers the Coach and a trainer are given: a stall or
 * a record is never worked out across two gyms' machines. The app's own copy with the reasoning is
 * frontend/src/lib/gym-split.js, which this side cannot import; frontend gym-split.compare.test.js
 * holds the two together. */
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const clean = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40).toLocaleLowerCase() : '');

const splitOf = (S, id) => (isMap(S?.exGym) && isMap(S.exGym[id]) && S.exGym[id].split === true ? S.exGym[id] : null);
const nowAt = (S, id) => {
  const gym = isMap(S?.active) && isMap(S.active.gym) && S.active.gym.id != null ? S.active.gym.id : S?.activeEquipId ?? null;
  const brands = splitOf(S, id)?.brands;
  return { gym, brand: gym != null && isMap(brands) ? clean(brands[gym]) : '' };
};
const doneAt = (w, en) => ({ gym: isMap(w?.gym) && w.gym.id != null ? w.gym.id : null, brand: clean(en?.brand) });
const matches = (a, b) => (a.brand && b.brand ? a.brand === b.brand : a.gym != null && a.gym === b.gym);
const nowhere = c => c.gym == null && !c.brand;

/** The workouts with each exercise kept per gym left in only where it is done now, or, while it was
 *  never done there, where it was done last. The same list when nothing is kept per gym. */
export function placedWorkouts(S) {
  let ws = list(S?.workouts);
  for (const id of Object.keys(isMap(S?.exGym) ? S.exGym : {})) {
    if (!splitOf(S, id)) continue;
    const own = ws.flatMap(w => list(w?.entries).filter(e => e?.id === id).map(e => doneAt(w, e)));
    if (!own.length) continue;
    const at = nowAt(S, id), last = own[own.length - 1];
    const keep = own.some(c => matches(c, at)) ? c => matches(c, at)
      : own.some(nowhere) ? nowhere
        : c => matches(c, last);
    ws = ws.map(w => (list(w?.entries).some(e => e?.id === id)
      ? { ...w, entries: w.entries.filter(e => e?.id !== id || keep(doneAt(w, e))) } : w));
  }
  return ws;
}

/** `(w, en)` → a number for the place an entry of an exercise kept per gym was done at, null for
 *  every other exercise. A number and never the gym's name: that stays home. A session without a
 *  gym of its own is the running one (`today`) when `running` is set, so it is where they are now. */
export function placeNumbers(S) {
  const seen = new Map();
  const keyOf = c => (c.brand ? 'b:' + c.brand : 'g:' + c.gym);
  const number = c => {
    const key = keyOf(c);
    if (!seen.has(key)) seen.set(key, seen.size + 1);
    return seen.get(key);
  };
  for (const w of list(S?.workouts)) for (const en of list(w?.entries)) if (splitOf(S, en?.id)) number(doneAt(w, en));
  return (w, en, running = false) => (splitOf(S, en?.id) ? number(running ? nowAt(S, en.id) : doneAt(w, en)) : null);
}

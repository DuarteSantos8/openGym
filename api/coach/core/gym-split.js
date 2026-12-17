// The gym split, as the Coach reads it (#71). Hand-copied from frontend/src/lib/gym-split.js
// (isGymSplit, currentGymId, contextOf, entryContext, matchesContext and the unlabelled
// stand-in of gymSplitView), because the api image cannot import the frontend and the phones run
// this same core. coach-parity.test.js holds the two together on shared fixtures.
//
// An exercise kept per gym (S.exGym[id].split) is read only from the sessions that match where
// the person is now; every other exercise is read in full, exactly as before.

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const BRAND_MAX = 40;
const cleanBrand = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, BRAND_MAX) : '');
const sameBrand = (a, b) => cleanBrand(a).toLocaleLowerCase() === cleanBrand(b).toLocaleLowerCase();
const entryOf = (S, exId) => (isMap(S?.exGym) && isMap(S.exGym[exId]) ? S.exGym[exId] : null);

export const isGymSplit = (S, exId) => entryOf(S, exId)?.split === true;
export const currentGymId = S => (isMap(S?.active) && isMap(S.active.gym) && S.active.gym.id != null ? S.active.gym.id : S?.activeEquipId ?? null);
const brandAt = (S, exId, gymId) => {
  const b = entryOf(S, exId)?.brands;
  return gymId != null && isMap(b) ? cleanBrand(b[gymId]) : '';
};
export const contextOf = (S, exId) => {
  const gym = currentGymId(S);
  return { gym, brand: brandAt(S, exId, gym) };
};
export const entryContext = (w, en) => ({ gym: isMap(w?.gym) && w.gym.id != null ? w.gym.id : null, brand: cleanBrand(en?.brand) });
export function matchesContext(entryCtx, ctx) {
  if (entryCtx.brand && ctx.brand) return sameBrand(entryCtx.brand, ctx.brand);
  return entryCtx.gym != null && entryCtx.gym === ctx.gym;
}
const unlabelled = c => c.gym == null && !c.brand;

/**
 * `(w, en) => boolean`: whether a saved entry counts at the current place. True for every entry
 * of an exercise that is not split. For a split one: the matching sessions, else (nothing
 * matches yet) only the ones logged before any gym existed. Null when nothing is split at all.
 */
export function splitKeeper(S) {
  if (!isMap(S?.exGym) || !Object.keys(S.exGym).some(id => isGymSplit(S, id))) return null;
  const plan = new Map();
  const planOf = id => {
    let p = plan.get(id);
    if (p) return p;
    const ctx = contextOf(S, id);
    let anyMatch = false;
    for (const w of Array.isArray(S.workouts) ? S.workouts : []) {
      for (const e of Array.isArray(w?.entries) ? w.entries : []) {
        if (e && e.id === id && matchesContext(entryContext(w, e), ctx)) { anyMatch = true; break; }
      }
      if (anyMatch) break;
    }
    p = { ctx, anyMatch };
    plan.set(id, p);
    return p;
  };
  return (w, en) => {
    if (!en || !isGymSplit(S, en.id)) return true;
    const { ctx, anyMatch } = planOf(en.id);
    const c = entryContext(w, en);
    return anyMatch ? matchesContext(c, ctx) : unlabelled(c);
  };
}

/* Equipment for the plan generator.
 *
 * kitFits is frontend/src/lib/equipment.js eqAvailable, read off a plan-pool entry's fields
 * (eq, known, acc, mk; api/domain/plan-pool-data.js) instead of the catalogue row, because
 * the api cannot import the app. frontend/src/lib/plan-kit-parity.test.js runs both over every
 * pool entry: change them together.
 */

const BODY_WEIGHT = 'body weight';
const NO_MACHINE = 'none';

/** Whether a pool entry can be done with `kit` (equipment values and accessories) and `machines` (machine kinds, or null). */
export function kitFits(entry, kit, machines) {
  const have = kit || [];
  const kind = Array.isArray(machines) && machines.length ? entry.mk : null;
  if (kind) {
    if (kind !== NO_MACHINE && !machines.includes(kind)) return false;
  } else if (entry.eq && entry.eq !== BODY_WEIGHT) {
    // An equipment value no profile can tick stays available, as in eqAvailable.
    if (!entry.known) return true;
    if (!have.includes(entry.eq)) return false;
  }
  return entry.acc.every(a => have.includes(a));
}

// The kit each "Find my plan" equipment answer stands for: what its starter plan is written for.
// The gym has none here; the caller passes the active equipment profile's list, or every value.
export const BUCKET_KIT = Object.freeze({
  gym: null,
  dumbbells: Object.freeze(['dumbbell', BODY_WEIGHT]),
  bands: Object.freeze(['band', BODY_WEIGHT]),
  none: Object.freeze([BODY_WEIGHT]),
  hotel: Object.freeze([BODY_WEIGHT]),
});

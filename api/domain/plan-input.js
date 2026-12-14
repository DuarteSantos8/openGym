/* The plan generator's input rules: how answers become days, a dose and a kit, and how a muscle's
 * weekly range is read the way Settings shows it. Moved here from frontend/src/lib/planner.js and
 * muscle-targets.js so the Coach's draft (coach-draft.js) uses the same rules; the app imports
 * them back, so there is one copy. Design: docs/superpowers/specs/2026-12-08-plan-generator-design.md
 * §5.6 and docs/superpowers/specs/2026-12-08-plan-generator-coach-design.md §6.
 */
import { BUCKET_KIT } from './plan-kit.js';
import { TARGET_MUSCLES } from './plan-pool-data.js';
import { DEFAULT_REST } from './session-minutes.js';

// The main groups, in body order, with their default [low, high] weekly working sets.
export const DEFAULT_TARGETS = {
  chest: [10, 20],
  lats: [10, 20],
  'upper-back': [6, 16],
  // Pressing already trains the front of the shoulder, so its own range starts low (RP's
  // landmarks put front delts' MEV near zero for anyone who benches); the side and rear heads
  // are the ones that need sets of their own.
  'front-delts': [4, 12],
  'side-delts': [8, 20],
  'rear-delts': [6, 16],
  biceps: [8, 18],
  triceps: [6, 16],
  quadriceps: [8, 18],
  hamstring: [6, 16],
  gluteal: [4, 16],
  calves: [8, 16],
  abs: [6, 16],
};
export const TARGET_MAX = 40;

/** The `[low, high]` range of a muscle: the profile's own when it set one, else the default. */
// Ranges saved before the 1.4.5 split (#638): "Shoulders" set the side and rear heads' (the ones
// that need their own sets), "Lats & upper back" both of its halves. A range set since wins.
const LEGACY_TARGET = { 'side-delts': 'deltoids', 'rear-delts': 'deltoids', lats: 'upper-back' };
const savedTargetOf = (S, slug) => S?.muscleTargets?.[slug] ?? (LEGACY_TARGET[slug] ? S?.muscleTargets?.[LEGACY_TARGET[slug]] : undefined);
function validRange(own) {
  if (Array.isArray(own) && own.length === 2) {
    const lo = Math.round(Number(own[0])), hi = Math.round(Number(own[1]));
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && hi >= lo && hi <= TARGET_MAX) return [lo, hi];
  }
  return null;
}
/** A valid saved range, without falling back to an app default. */
export function personalTargetOf(S, slug) {
  const own = savedTargetOf(S, slug);
  if (!Array.isArray(own) || !own.every(value => typeof value === 'number' || (typeof value === 'string' && value.trim()))) return null;
  return validRange(own);
}
export function targetOf(S, slug) {
  return validRange(savedTargetOf(S, slug)) ?? (DEFAULT_TARGETS[slug] ? [...DEFAULT_TARGETS[slug]] : null);
}
/** Every target muscle's range as Settings and Stats show it, or null when the profile never set one. */
export function targetsOf(S) {
  return S?.muscleTargets ? Object.fromEntries(TARGET_MUSCLES.map(m => [m, targetOf(S, m)])) : null;
}

export const levelFor = experience => (experience === 'regular' ? 'intermediate' : 'beginner');

// The most days a week the plan will ask of someone: three when they have never lifted, four
// with a little behind them. More is not better in the first months, recovered is.
export const MAX_DAYS = Object.freeze({ never: 3, some: 4, regular: 5 });

const AWAY = { dumbbells: 'dumbbells', bands: 'bands', none: 'home-bw', hotel: 'hotel' };

function planIdFor(a, days, caution) {
  if (AWAY[a.equipment]) return AWAY[a.equipment];
  if (a.experience === 'never') return 'full-body';
  // Five sets of five heavy is an hour's work and no place to start gently.
  if (a.goal === 'strength' && days <= 3 && a.minutes >= 60 && !caution) return '5x5';
  if (days >= 5 && a.experience === 'regular') return 'ppl';
  if (days >= 4) return 'upper-lower';
  return 'full-body';
}

// Where a new lifter starts, by goal. Rest in seconds.
const BEGINNER_DOSE = {
  general: { sets: 2, reps: 12, rest: 75 },
  muscle: { sets: 3, reps: 10, rest: 90 },
  strength: { sets: 3, reps: 8, rest: 120 },
  fatloss: { sets: 2, reps: 12, rest: 60 },
  mobility: { sets: 2, reps: 12, rest: 60 },
};
// For someone who trains already the plans are right as written; only these goals change them.
const TRAINED_DOSE = {
  fatloss: { sets: 3, reps: 12, rest: 60 },
  mobility: { sets: 2, reps: 12, rest: 60 },
};
const GENTLE_DOSE = { sets: 2, reps: 12, rest: 90 };

/** The starter plan's dose for answers `a` (null: the plan as written). Find my plan uses it too. */
export function doseFor(a, planId, caution) {
  if (caution) return { ...GENTLE_DOSE };
  if (levelFor(a.experience) === 'beginner') return { ...BEGINNER_DOSE[a.goal] };
  if (a.goal === 'strength' && planId !== '5x5') return { sets: 4, reps: 6, rest: 150 };
  return TRAINED_DOSE[a.goal] ? { ...TRAINED_DOSE[a.goal] } : null;
}
export { planIdFor };

// What a trained lifter starts at when the goal leaves the written plan as it is (§5.6).
const TRAINED_DEFAULT = { sets: 3, reps: 10, rest: DEFAULT_REST };

/**
 * The generator's input for clean answers `a` ({ goal, days, minutes, equipment, experience }), or
 * null where it does not apply: the mobility goal, and 5x5 when `allow5x5` (Find my plan hands
 * that plan out as written; a draft gets the full-body plan instead). `kit` is the resolved list
 * for the gym bucket; the other buckets use BUCKET_KIT.
 */
export function buildInput(a, caution, { kit, machines, targets } = {}, allow5x5) {
  if (a.goal === 'mobility') return null;
  const days = Math.min(a.days, MAX_DAYS[a.experience]);
  let planId = planIdFor(a, days, caution);
  if (planId === '5x5') {
    if (allow5x5) return null;
    planId = 'full-body';
  }
  return {
    goal: a.goal, days, minutes: a.minutes,
    kit: BUCKET_KIT[a.equipment] ? [...BUCKET_KIT[a.equipment]] : [...(kit || [])],
    machines: machines || null, caution,
    dose: doseFor(a, planId, caution) || { ...TRAINED_DEFAULT },
    targets: targets || null, maxDays: MAX_DAYS[a.experience], planId,
  };
}

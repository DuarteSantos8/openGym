/* What a user can share with a friend on the same server (docs/FRIENDS.md).
 * Pure data and helpers, no node imports. Friends are always read-only ('off' or 'view');
 * measurements, progress photos, notes and nutrition are never shared between friends. */

export const FRIEND_CATEGORIES = ['metrics', 'plans', 'workouts', 'bodyweight'];
export const FRIEND_LEVELS = ['off', 'view'];

// Default sharing settings when connecting with a friend: progress, plan and workouts on; body weight off.
export const FRIEND_DEFAULTS = {
  metrics: 'view',
  plans: 'view',
  workouts: 'view',
  bodyweight: 'off',
};

/** Clean a friend scope map: every allowed category present as 'off' or 'view'; all others dropped. */
export function cleanFriendScopes(input, fallback = null) {
  const out = {};
  for (const id of FRIEND_CATEGORIES) {
    const raw = input && typeof input === 'object' ? input[id] : undefined;
    if (raw === 'view' || raw === 'off') out[id] = raw;
    else if (fallback && typeof fallback === 'object' && (fallback[id] === 'view' || fallback[id] === 'off')) out[id] = fallback[id];
    else out[id] = 'off';
  }
  return out;
}

/** True when none of the friend categories are shared. */
export const friendSharesNothing = scopes =>
  FRIEND_CATEGORIES.every(id => !scopes || scopes[id] !== 'view');

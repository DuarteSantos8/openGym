/* The generated plan (plan-generator.js) as a plan bundle, so the MCP server can offer it as a
 * draft that an assistant can explain or adjust. It passes validatePlan like any plan from
 * elsewhere (api/test/plan-names.test.js). Design §5.10. */

// Also the routine names and glyphs of a generated plan in "Find my plan" (frontend/src/lib/planner.js).
export const NAMES = {
  'full-a': 'Full Body A', 'full-b': 'Full Body B', 'full-c': 'Full Body C',
  'upper-1': 'Upper 1', 'lower-1': 'Lower 1', 'upper-2': 'Upper 2', 'lower-2': 'Lower 2',
  upper: 'Upper', lower: 'Lower', push: 'Push', pull: 'Pull', legs: 'Legs',
};
export const EMOJI = { full: 'figureStrength', upper: 'barbell', lower: 'legs', push: 'barbell', pull: 'pullup', legs: 'legs' };
const DAY_WHY = {
  full: 'Every main movement once: a squat or hinge, a press and a pull.',
  upper: 'Horizontal and vertical pressing and pulling.',
  lower: 'Squat, hinge and single-leg work.',
  push: 'Pressing, plus whatever the week still needs.',
  pull: 'Rows and pulldowns, plus whatever the week still needs.',
  legs: 'Squat, hinge and single-leg work.',
};
const PATTERN = {
  squat: 'a squat', lunge: 'single-leg work', hinge: 'a hip hinge', 'push-h': 'a horizontal press',
  'push-v': 'an overhead press', 'pull-h': 'a row', 'pull-v': 'a vertical pull', core: 'core work',
};
const exWhy = why => {
  const [kind, what] = why.split(':');
  return kind === 'pattern' ? `This day's ${PATTERN[what] || what}.` : `Extra weekly sets for the ${what.replace('-', ' ')}.`;
};

/** `plan` from generatePlan as a plan bundle: { coach_contract, opengym_plan, name, summary, basedOn, week, routines, customEx }.
 *  `coach_contract` is the bundle's version stamp from when it was the AI Coach's answer shape; it is
 *  kept so what clients already read from the MCP draft does not change. */
export function toCoachPlan(plan, { name, summary }) {
  const routines = plan.sessions.map((s, i) => ({
    id: 'r' + (i + 1),
    name: NAMES[s.key] || s.key,
    emoji: EMOJI[s.kind] || 'figureStrength',
    why: DAY_WHY[s.kind] || '',
    ex: s.items.map(item => (item.mode === 'time'
      ? { id: item.id, sets: item.sets, mode: 'time', sec: item.seconds, why: exWhy(item.why) }
      : { id: item.id, sets: item.sets, mode: 'reps', reps: item.reps, why: exWhy(item.why) })),
  }));
  const week = {};
  for (let d = 0; d <= 6; d++) week[String(d)] = 'rest';
  plan.sessions.forEach((s, i) => { week[String(s.day)] = routines[i].id; });
  return { coach_contract: 1, opengym_plan: 1, name, summary, basedOn: 'no history yet', week, routines, customEx: [] };
}

/* The generated plan as a plan bundle (api/domain/plan-names.js), which the MCP server's draft_plan
 * offers. It must pass the same validator any plan from outside the app's own editor does. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePlan } from '../domain/plan-generator.js';
import { toCoachPlan } from '../domain/plan-names.js';
import { validatePlan } from '../domain/validate.js';
import { POOL } from '../domain/plan-pool-data.js';

const EVERYTHING = [...new Set(POOL.map(e => e.eq)), 'bench', 'adjustable bench', 'pull-up bar'].sort();
const input = over => ({
  goal: 'muscle', days: 3, minutes: 45, kit: EVERYTHING, machines: null, caution: false,
  dose: { sets: 3, reps: 10, rest: 90 }, targets: null, maxDays: 4, planId: 'full-body', ...over,
});
const named = {
  'gym 3x45': input(),
  'gym 4x60 strength': input({ goal: 'strength', days: 4, minutes: 60, planId: 'upper-lower', dose: { sets: 4, reps: 6, rest: 150 } }),
  'home 2x30': input({ goal: 'general', days: 2, minutes: 30, kit: ['body weight'], planId: 'home-bw', dose: { sets: 2, reps: 12, rest: 75 } }),
};

for (const [label, inp] of Object.entries(named)) {
  test(`${label}: the plan bundle passes validatePlan`, () => {
    const plan = generatePlan(inp);
    const bundle = toCoachPlan(plan, { name: 'Generated plan', summary: 'Built from movement patterns.' });
    assert.equal(bundle.coach_contract, 1);
    assert.equal(bundle.opengym_plan, 1);
    assert.deepEqual(Object.keys(bundle.week), ['0', '1', '2', '3', '4', '5', '6']);
    const res = validatePlan(bundle);
    assert.ok(res.ok, JSON.stringify(res.errors));
    assert.equal(bundle.routines.length, plan.sessions.length);
    for (const s of plan.sessions) assert.equal(bundle.week[String(s.day)], bundle.routines[plan.sessions.indexOf(s)].id);
  });
}

test('holds become time with seconds, the rest reps', () => {
  const plan = generatePlan(named['home 2x30']);
  const bundle = toCoachPlan(plan, { name: 'Home', summary: 'x' });
  const items = plan.sessions.flatMap(s => s.items), ex = bundle.routines.flatMap(r => r.ex);
  items.forEach((item, i) => {
    if (item.mode === 'time') assert.deepEqual([ex[i].mode, ex[i].sec], ['time', item.seconds]);
    else assert.deepEqual([ex[i].mode, ex[i].reps], ['reps', item.reps]);
    assert.equal(ex[i].sets, item.sets);
  });
  assert.ok(items.some(i => i.mode === 'time'));
});

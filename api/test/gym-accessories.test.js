/* Accessories (the bench, the adjustable bench, the pull-up bar, the dip bars): kit the equipment
 * value never names, read from the app's equipment profile the way the machines are. With the app
 * filtering by a profile, no exercise that needs kit the profile lacks is offered, and the
 * validator sends a plan that names one back for repair. No filtering profile, no change: a plan's
 * own equipment list has no accessory chips, so it cannot say "no bar". */
import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan } from '../domain/validate.js';
import { gymAccessories, equipmentAllows, LIBRARY, LIB_BY_ID, librarySlice, swapSlice, ACCESSORIES } from '../domain/library.js';

const SKIN_THE_CAT = '3304';
const CHEST_DIP = '0251';
const CHIN_UP = LIBRARY.find(e => e.n === 'chin-up').id;
const PUSH_UP = LIBRARY.find(e => e.n === 'push-up').id;
const homeState = (equipment, { on = true, accV = 4 } = {}) => ({
  equipFilterOn: on, activeEquipId: 'h',
  equipProfiles: [{ id: 'h', name: 'Home', equipment, accV }]
});

test('the library index carries the accessories the app reads off each exercise', () => {
  assert.deepEqual(ACCESSORIES, ['bench', 'adjustable bench', 'pull-up bar', 'dip bars']);
  assert.deepEqual(LIB_BY_ID.get(SKIN_THE_CAT).acc, ['pull-up bar']);
  assert.deepEqual(LIB_BY_ID.get(CHIN_UP).acc, ['pull-up bar']);
  assert.deepEqual(LIB_BY_ID.get(CHEST_DIP).acc, ['dip bars']);
  assert.equal(LIB_BY_ID.get(PUSH_UP).acc, undefined);
});

test('the active profile\'s accessories, only while the app filters by it', () => {
  assert.deepEqual(gymAccessories(homeState(['body weight', 'pull-up bar'])), ['pull-up bar']);
  assert.deepEqual(gymAccessories(homeState(['body weight'])), []);
  assert.equal(gymAccessories(homeState(['body weight'], { on: false })), null);
  assert.equal(gymAccessories({}), null);
  // A profile saved before the accessories existed keeps what the app gives it (equipment.js
  // profileEquipment): all of them before version 1, the dip bars with gym kit before version 4.
  assert.deepEqual(gymAccessories(homeState(['dumbbell'], { accV: 0 })), ACCESSORIES);
  assert.deepEqual(gymAccessories(homeState(['barbell', 'bench'], { accV: 3 })), ['bench', 'dip bars']);
  assert.deepEqual(gymAccessories(homeState(['dumbbell'], { accV: 3 })), []);
});

test('equipmentAllows reads the accessories when it is given them', () => {
  assert.equal(equipmentAllows([], SKIN_THE_CAT), true, 'no accessory list: nothing to gate on');
  assert.equal(equipmentAllows([], SKIN_THE_CAT, []), false);
  assert.equal(equipmentAllows(['body weight'], SKIN_THE_CAT, []), false);
  assert.equal(equipmentAllows(['body weight'], SKIN_THE_CAT, ['pull-up bar']), true);
  assert.equal(equipmentAllows(['body weight'], CHEST_DIP, ['pull-up bar']), false);
  assert.equal(equipmentAllows(['body weight'], PUSH_UP, []), true);
  assert.equal(equipmentAllows(['dumbbell'], CHIN_UP, ['pull-up bar']), true, 'body weight is never gated by the equipment list');
});

test('the library slice and the swap slice leave out what needs a missing accessory', () => {
  const kit = ['body weight'];
  const S = homeState(kit);
  const bare = librarySlice(S, kit, { max: 6000 });
  for (const e of bare) assert.ok(!(LIB_BY_ID.get(e.id)?.acc || []).length, `${e.id} ${e.n} needs ${LIB_BY_ID.get(e.id)?.acc}`);
  assert.ok(bare.some(e => e.id === PUSH_UP));
  const withBar = librarySlice(homeState(['body weight', 'pull-up bar']), kit, { max: 6000 });
  assert.ok(withBar.some(e => e.id === CHIN_UP));
  assert.ok(!withBar.some(e => e.id === CHEST_DIP));
  // No equipment stated: the profile's accessories still hold.
  assert.ok(!librarySlice(S, [], { max: 6000 }).some(e => e.id === CHIN_UP));
  // Not filtering: the whole catalogue, as before.
  assert.ok(librarySlice(homeState(kit, { on: false }), kit, { max: 6000 }).some(e => e.id === CHIN_UP));
  const swap = swapSlice(S, kit, PUSH_UP, { max: 200 });
  assert.ok(!swap.some(e => (LIB_BY_ID.get(e.id)?.acc || []).length));
});

test('a plan that needs a missing accessory goes back for repair', () => {
  const plan = id => ({ routines: [{ name: 'Pull', ex: [{ id, sets: 3, reps: 8 }] }] });
  const r = validatePlan(plan(CHIN_UP), { equipment: ['body weight'], offered: new Set(), accessories: [] });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /needs equipment the user does not have/);
  assert.equal(validatePlan(plan(CHIN_UP), { equipment: ['body weight'], offered: new Set(), accessories: ['pull-up bar'] }).ok, true);
  assert.equal(validatePlan(plan(CHIN_UP), { equipment: ['body weight'], offered: new Set() }).ok, true, 'no accessory list: as before');
  // A plan's own equipment list names no accessories, so with no filtering profile a chin-up stays fine.
  assert.equal(validatePlan(plan(CHIN_UP), { equipment: ['dumbbell', 'barbell'], offered: new Set() }).ok, true);
});

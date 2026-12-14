/* The meal action (C3): the one thing the Coach may write to the food diary, and only when the
 * person shared that diary with it (core/categories.js). What a meal may carry, what it may
 * not, and the fact that an answer around a refused meal still stands.
 *
 * The diary's own rules live in the app (frontend/src/lib/nutrition/entry.js). The api cannot
 * import the frontend, so the list of meals and nutrients is copied here and pinned against
 * the original below, the way the other copied rules are.
 *
 * The ask path's own rules are checked here too, because this is where the ask path is
 * exercised: the meal is what the Coach may do from a chat answer, and the weekday is what
 * the same answer may schedule a routine on. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MEALS as APP_MEALS, NUTRIENTS as APP_NUTRIENTS, createEntry, entryAmount, normalizeEntry } from '../../frontend/src/lib/nutrition/entry.js';
import { MEAL_UNITS as CARD_UNITS, MEAL_NUTRIENTS as CARD_NUTRIENTS, mealEntries } from '../../frontend/src/lib/coach-meal.js';
import { tempData } from './helpers.mjs';

tempData();
const { validateMeal, validateAsk, MEALS, MEAL_UNITS, MEAL_NUTRIENTS, MEAL_ITEMS_MAX } = await import('../coach/core/validate-output.js');
const { sortActions, ACTION_TYPES } = await import('../coach/core/ask-actions.js');
const { askSchema, ASK_SCHEMA } = await import('../coach/core/schemas.js');
const { strictSchema } = await import('../coach/core/adapters/openai.js');
const { buildPromptParts } = await import('../coach/core/prompt.js');
const { build } = await import('../coach/core/payload.js');
const { runPipeline } = await import('../coach/core/pipeline.js');

const NOW = Date.parse('2026-12-13T12:00:00Z');
const CTX = { nutrition: true, today: '2026-12-13' };
const meal = (over = {}) => ({
  type: 'meal', day: '2026-12-13', meal: 'lunch',
  items: [{ label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10, carbohydrateG: 50, fatG: 6 }],
  ...over
});
// The food diary is the Nutrition module's (opt-in): on here, unless a test says otherwise.
const payloadOf = (share = {}, modules = { nutrition: true }) => build({ coach: { share }, modules, routines: [] }, { handle: 'h'.repeat(16), kind: 'ask', note: 'log my lunch', now: NOW });

test('the meals, units and nutrients are the app\'s own', () => {
  assert.deepEqual(MEALS, APP_MEALS);
  assert.deepEqual(MEAL_NUTRIENTS, APP_NUTRIENTS);
  assert.equal(MEAL_ITEMS_MAX, 8);
  assert.ok(ACTION_TYPES.includes('meal'));
});

/* The diary's rules live in the app and are copied into the api (the api cannot import the
 * frontend at runtime) and once more into the app's own meal card. Three copies of one list
 * drift apart silently, so they are pinned here: the api's, the card's and the diary's own.
 *
 * The units are pinned by what the diary does with them, not by a list written out again:
 * entry.js files a gram as an amountG, a millilitre as an amountMl and a serving as a count
 * of what one weighs, and entryAmount() says which is which. */
const DIARY_DAY = '2026-12-13';
const diaryUnits = () => ['g', 'mL', 'serving'].map(unit => {
  const input = { label: 'Oats', day: DIARY_DAY, meal: 'lunch', amount: 2, unit };
  if (unit === 'serving') { input.servingLabel = 'a serving'; input.servingSize = 100; input.servingUnit = 'g'; }
  const entry = createEntry(input, { now: new Date('2026-12-13T12:00:00Z'), timeZone: 'UTC' });
  return entryAmount(entry)?.unit;
});
// The meal action spells the millilitre the way the model writes it; the diary calls it mL.
const diaryUnit = unit => (unit === 'ml' ? 'mL' : unit);

test('the meal units and nutrients are the diary\'s own, on every side', () => {
  // The nutrients: the diary's list, in the api and in the card.
  assert.deepEqual(MEAL_NUTRIENTS, APP_NUTRIENTS);
  assert.deepEqual(CARD_NUTRIENTS, APP_NUTRIENTS);
  assert.deepEqual(MEAL_NUTRIENTS, CARD_NUTRIENTS);
  // The units: the diary's own, read out of the diary's rules.
  assert.deepEqual(MEAL_UNITS.map(diaryUnit), diaryUnits());
  assert.deepEqual(CARD_UNITS, MEAL_UNITS);
  // And every one of them is a unit the card files an entry the diary takes.
  for (const unit of MEAL_UNITS) {
    const [entry] = mealEntries({ type: 'meal', day: DIARY_DAY, meal: 'lunch', items: [{ label: 'Oats', amount: 20, unit }] }, { owner: { id: 'm1', index: 0 } });
    assert.equal(normalizeEntry(entry).supported, true, `${unit} is a unit the diary takes`);
  }
});

test('a meal the diary can take is accepted, and a nutrient it does not know stays unknown', () => {
  const v = validateMeal(meal({ items: [{ label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10 }] }), CTX);
  assert.equal(v.ok, true, v.error);
  assert.equal(v.meal.day, '2026-12-13');
  assert.equal(v.meal.meal, 'lunch');
  assert.deepEqual(v.meal.items[0], { label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10 });
  assert.equal('fatG' in v.meal.items[0], false, 'a nutrient nobody gave is unknown, never a zero');
});

test('a meal is refused when the food diary is not shared with the Coach', () => {
  const v = validateMeal(meal(), { today: '2026-12-13' });
  assert.equal(v.ok, false);
  assert.match(v.error, /food diary/);
});

test('a unit the diary does not know is refused', () => {
  const v = validateMeal(meal({ items: [{ label: 'Oats', amount: 80, unit: 'cup' }] }), CTX);
  assert.equal(v.ok, false);
  assert.match(v.error, /unit/);
});

test('a nutrient that is negative or not a number is refused', () => {
  assert.equal(validateMeal(meal({ items: [{ label: 'Oats', amount: 80, unit: 'g', proteinG: -1 }] }), CTX).ok, false);
  assert.equal(validateMeal(meal({ items: [{ label: 'Oats', amount: 80, unit: 'g', proteinG: 'lots' }] }), CTX).ok, false);
  assert.equal(validateMeal(meal({ items: [{ label: 'Oats', amount: 80, unit: 'g', energyKcal: Infinity }] }), CTX).ok, false);
});

test('more than eight items, and an amount that is not one, are refused', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ label: 'Food ' + i, amount: 10, unit: 'g' }));
  assert.equal(validateMeal(meal({ items: many }), CTX).ok, false);
  assert.equal(validateMeal(meal({ items: [{ label: 'Oats', amount: 0, unit: 'g' }] }), CTX).ok, false);
  assert.equal(validateMeal(meal({ items: [{ label: 'Oats', amount: -5, unit: 'g' }] }), CTX).ok, false);
  assert.equal(validateMeal(meal({ items: [] }), CTX).ok, false);
});

test('a meal is filed for a day that has happened: today, or a day in the past week', () => {
  // A meal is food that was eaten, not a plan for a meal still to come: the day may never
  // be later than the day the question was asked.
  assert.equal(validateMeal(meal({ day: '2026-12-14' }), CTX).ok, false, 'tomorrow has not happened');
  assert.equal(validateMeal(meal({ day: '2026-12-13' }), CTX).ok, true, 'today is today');
  assert.equal(validateMeal(meal({ day: '2026-12-06' }), CTX).ok, true, 'a week back is the window');
  assert.equal(validateMeal(meal({ day: '2026-12-05' }), CTX).ok, false, 'eight days back is too far');
  assert.equal(validateMeal(meal({ day: 'sometime' }), CTX).ok, false);
});

test('a meal for a day that has not happened is dropped, and the answer around it still stands', () => {
  const data = { answer: 'Here is the lunch you described.', actions: [meal({ day: '2026-12-14' })] };
  const sorted = sortActions(data, payloadOf({ nutrition: true }), data.answer, {});
  assert.equal(sorted.ok, true, 'the answer is not refused for what one action says');
  assert.equal(sorted.actions.length, 0, 'the meal is not shown');
  assert.match((sorted.dropped || []).join(' '), /day/);
});

test('sortActions takes a meal and leaves the rest of the answer alone', () => {
  const data = { answer: 'Here is the lunch you described.', actions: [meal()] };
  const sorted = sortActions(data, payloadOf({ nutrition: true }), data.answer, {});
  assert.equal(sorted.ok, true, (sorted.errors || []).join('; '));
  assert.equal(sorted.actions.length, 1);
  assert.equal(sorted.actions[0].type, 'meal');
  assert.equal(sorted.actions[0].day, '2026-12-13');
  assert.equal(sorted.actions[0].items[0].label, 'Oats');
});

test('a meal the diary cannot take is dropped, and the answer around it still stands', () => {
  const data = { answer: 'Here is the lunch you described.', actions: [meal({ items: [{ label: 'Oats', amount: 80, unit: 'cup' }] })] };
  const sorted = sortActions(data, payloadOf({ nutrition: true }), data.answer, {});
  assert.equal(sorted.ok, true, 'the answer is not refused for what one action says');
  assert.equal(sorted.actions.length, 0, 'the meal is not shown');
  assert.match((sorted.dropped || []).join(' '), /unit/);
});

test('no meal is proposed while the Nutrition module is off, shared or not: the app could not take it', () => {
  // The app's card writes only with the module on and the diary shared (components/CoachActions.jsx),
  // so the server offers a meal on the same two conditions.
  for (const modules of [{}, { nutrition: false }]) {
    const p = payloadOf({ nutrition: true }, modules);
    assert.equal(p.nutritionConsent, undefined, JSON.stringify(modules));
    const data = { answer: 'Here is the lunch you described.', actions: [meal()] };
    const sorted = sortActions(data, p, data.answer, {});
    assert.equal(sorted.ok, true);
    assert.equal(sorted.actions.length, 0, 'the meal is not shown');
    assert.equal(askSchema(p.nutritionConsent === true).properties.actions.items.properties.type.enum.includes('meal'), false);
    assert.equal(buildPromptParts('ask', p).system.includes('`meal`'), false);
  }
  assert.equal(payloadOf({ nutrition: true }).nutritionConsent, true);
  assert.equal(payloadOf({}).nutritionConsent, undefined, 'the module alone shares nothing');
});

test('the schema holds the meal action only when the food diary is shared', () => {
  const without = askSchema(false);
  const with_ = askSchema(true);
  const types = s => s.properties.actions.items.properties.type.enum;
  assert.equal(types(without).includes('meal'), false);
  assert.equal(types(with_).includes('meal'), true);
  assert.deepEqual(types(without), ASK_SCHEMA.properties.actions.items.properties.type.enum);
  // The food of a meal and the exercises of a routine share one array, so it declares both.
  const item = with_.properties.actions.items.properties.items.items;
  assert.ok(item.properties.label && item.properties.amount && item.properties.unit);
  assert.ok(item.properties.energyKcal && item.properties.proteinG);
});

test('the prompt tells the model about the meal only when the food diary is shared', () => {
  const off = buildPromptParts('ask', payloadOf({}));
  const on = buildPromptParts('ask', payloadOf({ nutrition: true }));
  assert.equal(off.system.includes('`meal`'), false, 'a profile who did not share the diary is never told');
  assert.equal(on.system.includes('`meal`'), true);
  assert.equal(on.user.includes('nutritionConsent'), false, 'the switch itself never reaches the model');
});

test('the prompt tells the model a meal is food that was eaten, never a plan', () => {
  const on = buildPromptParts('ask', payloadOf({ nutrition: true }));
  assert.match(on.system, /past seven days/, 'the window is in the prompt');
  assert.match(on.system, /never a plan/i, 'a meal still to come is not a meal');
  assert.doesNotMatch(on.system, /what they could eat next/, 'the old wording offered a future meal');
});

test('the rules half of the ask prompt is the same for every job of one profile', () => {
  // The prefix cache depends on it: the rules are the same text for every question of a
  // profile that shared the diary, and the profile that did not gets a different one.
  const one = buildPromptParts('ask', payloadOf({ nutrition: true }));
  const two = buildPromptParts('ask', build({ coach: { share: { nutrition: true } }, modules: { nutrition: true }, routines: [{ id: 'r1', name: 'A', ex: [] }] }, { handle: 'h'.repeat(16), kind: 'ask', note: 'and tomorrow?', now: NOW }));
  assert.equal(one.system, two.system);
  assert.notEqual(one.system, buildPromptParts('ask', payloadOf({})).system);
});

test('the ask shape stays flat: no type union, so a grammar sampler can read it', () => {
  // A meal's day is a date and a schedule's is a weekday number, and one key holds both. The
  // shape says string and the validator reads either, because a union of types is what a
  // grammar sampler cannot read (schemas.js says so at the top).
  assert.equal(/"type":\[/.test(JSON.stringify(askSchema(true))), false);
  assert.equal(/"type":\[/.test(JSON.stringify(askSchema(false))), false);
  const strict = strictSchema(askSchema(true));
  assert.equal(strict.properties.actions.items.properties.type.enum.includes('meal'), true);
  assert.equal(strict.properties.actions.items.properties.items.items.properties.label.type, 'string');
});

test('an ask that returns a meal while the diary is not shared is dropped', async () => {
  const adapter = { spawns: false, async invoke() {
    return { code: 0, text: JSON.stringify({ coach_contract: 1, answer: 'Here it is.', actions: [meal()] }) };
  } };
  const off = await runPipeline({ adapter, cfg: {}, kind: 'ask', payload: payloadOf({}) });
  assert.equal(off.ok, true, JSON.stringify(off.errors));
  assert.equal(off.result.actions, undefined, 'no action reaches the screen');
  const on = await runPipeline({ adapter, cfg: {}, kind: 'ask', payload: payloadOf({ nutrition: true }) });
  assert.equal(on.ok, true, JSON.stringify(on.errors));
  assert.equal(on.result.actions.length, 1);
  assert.equal(on.result.actions[0].type, 'meal');
});

test('the validator refuses a meal when the answer is validated without the diary', () => {
  const v = validateAsk({ coach_contract: 1, answer: 'Here it is.', actions: [meal()] }, payloadOf({}));
  assert.equal(v.ok, true, 'the answer stands');
  assert.equal(v.proposal.actions, undefined, 'the meal does not');
});

/* A weekday is a weekday: 0 to 6, and nothing else. The answer says which range it takes, so
 * a day outside it is refused with that message and not with a stranger's. */
const weekPlan = { plan: { routines: [{ id: 'r1', name: 'Legs', ex: [] }], week: {} }, library: [], routineLibrary: [] };
const scheduleOn = day => {
  const data = { answer: 'On that day.', actions: [{ type: 'schedule', day, routineId: 'r1' }] };
  return sortActions(data, weekPlan, data.answer, {});
};

test('a weekday is 0 to 6, and the refusal says so', () => {
  const saturday = scheduleOn(6);
  assert.equal(saturday.ok, true, JSON.stringify(saturday.errors));
  assert.equal(saturday.proposal.changes[0].target.weekday, 6);
  for (const day of [7, 12, -1]) {
    const bad = scheduleOn(day);
    assert.equal(bad.ok, false, `${day} is not a weekday`);
    assert.match(bad.errors.join(' '), /weekday number 0-6/, `${day} is refused with the range it accepts`);
  }
});

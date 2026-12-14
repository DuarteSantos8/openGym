/* A combined day carried into a revision.
 *
 * A chat answer can propose a plan with two routines on one weekday (core/ask-actions.js): that
 * day is a list of routine ids. The person then asks for a change in the chat, which is a refine
 * of that proposal, and the refine went out with the create schema, whose weekdays are single
 * strings. A schema-constrained decoder cannot write a list there, so the revision either failed
 * or came back with one of the two routines gone from that day. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers.mjs';

tempData();
const { runPipeline } = await import('../coach/core/pipeline.js');
const { buildPromptParts } = await import('../coach/core/prompt.js');
const { build } = await import('../coach/core/payload.js');
const { SCHEMAS, CREATE_SCHEMA, schemaFor } = await import('../coach/core/schemas.js');
const { strictSchema } = await import('../coach/core/adapters/openai.js');
const { geminiSchema } = await import('../coach/core/adapters/gemini.js');

const DAYS = ['0', '1', '2', '3', '4', '5', '6'];
const S = {
  lang: 'en', unit: 'kg',
  routines: [{ id: 'mine', name: 'Mine', ex: [{ id: '0025', sets: 3, reps: 8 }] }],
  week: { 1: ['mine'] },
  workouts: [], bodyweight: [],
  coach: { consent: { agreedAt: 'x', version: 1 }, profile: { goal: 'muscle', daysPerWeek: 2, equipment: ['barbell'] }, log: [] }
};
const routines = [
  { id: 'r0', name: 'Push', emoji: 'arm', ex: [{ id: '0025', sets: 3, mode: 'reps', reps: 8 }] },
  { id: 'r1', name: 'Legs', emoji: 'legs', ex: [{ id: '0043', sets: 3, mode: 'reps', reps: 8 }] }
];
// What a chat answer with two routines on Monday is pending as.
const combined = { opengym_plan: 1, name: 'Coach routines', summary: 'Two on Monday.', week: { 1: ['r0', 'r1'], 4: 'r1' }, routines, customEx: [] };
const single = { ...combined, week: { 1: 'r0', 4: 'r1' } };
const payloadFor = previous => build(S, { handle: 'h'.repeat(16), kind: 'create', refine: 'make Legs a little shorter', previous });

function stub(answers) {
  const calls = [];
  return { calls, adapter: { spawns: false, async invoke(req) { calls.push(req); return { code: 0, text: answers[calls.length - 1] }; } } };
}
const dayTypes = schema => [].concat(schema.properties.week.properties['1'].type);

test('a revision of a plan with a combined day is sent a schema whose weekdays can hold a list', async () => {
  const answer = { coach_contract: 1, name: 'Coach routines', summary: 'Legs is shorter.', week: { 0: 'rest', 1: ['r0', 'r1'], 2: 'rest', 3: 'rest', 4: 'r1', 5: 'rest', 6: 'rest' }, routines };
  const s = stub([JSON.stringify(answer)]);
  const r = await runPipeline({ adapter: s.adapter, cfg: {}, kind: 'create', payload: payloadFor(combined) });
  assert.equal(r.ok, true, JSON.stringify(r.errors));

  const week = s.calls[0].schema.properties.week;
  for (const d of DAYS) {
    assert.deepEqual([].concat(week.properties[d].type).sort(), ['array', 'string'], `week["${d}"] takes one id or a list`);
    assert.deepEqual(week.properties[d].items, { type: 'string' });
  }
  // Everything else about the week is what the create schema guarantees.
  assert.deepEqual(week.required.slice().sort(), DAYS);
  assert.equal(week.additionalProperties, false);
  assert.equal(s.calls[0].schema.properties.routines, CREATE_SCHEMA.properties.routines);
  // No anyOf/oneOf: the llama.cpp grammar converter takes a type union, not those.
  assert.ok(!/anyOf|oneOf|allOf|\$ref/.test(JSON.stringify(s.calls[0].schema)));

  // Both routines stay on Monday, in the order they were proposed.
  assert.deepEqual(r.result.bundle.week, { 1: ['r0', 'r1'], 4: 'r1' });
});

test('a revision of a plan with one routine a day keeps the create schema as it was', () => {
  assert.equal(schemaFor('refine', payloadFor(single)), SCHEMAS.refine);
  assert.equal(SCHEMAS.refine, CREATE_SCHEMA);
  assert.deepEqual(dayTypes(SCHEMAS.refine), ['string']);
  // A fresh plan never makes a combined day, and the other tasks keep their own schema.
  assert.equal(schemaFor('create', payloadFor(combined)), CREATE_SCHEMA);
  assert.equal(schemaFor('review', {}), SCHEMAS.review);
  assert.equal(schemaFor('nope', {}), null);
});

test('the list-or-id weekday survives the strict copy, and Gemini, which has no union type, gets none', () => {
  const schema = schemaFor('refine', payloadFor(combined));
  const strict = strictSchema(schema);
  assert.deepEqual(strict.properties.week.properties['1'], schema.properties.week.properties['1'], 'not an object: nothing to close');
  assert.deepEqual(strictSchema(strict), strict);
  // responseSchema cannot say "string or list", so this one revision goes out on the JSON
  // mime type and the validator, the path a review already takes on Gemini.
  assert.equal(geminiSchema(schema), null);
  assert.ok(geminiSchema(SCHEMAS.refine), 'a refine without a combined day keeps its Gemini schema');
});

test('the refine rules say a combined day goes back as the same list', () => {
  const { system, task } = buildPromptParts('create', payloadFor(combined));
  assert.equal(task, 'refine');
  assert.match(system, /holds a list of routine ids is a combined day: send it back as that list, the same ids in the same order/);
});

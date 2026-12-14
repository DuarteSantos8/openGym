/* Mobility and cool-down blocks (N19, upstream #57): a routine slot's optional `block`, 'mobility'
   or 'cooldown'. A plan from outside the app (the MCP server, a library import) may put a slot in
   one; the validator keeps the two it knows and drops anything else. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan } from '../domain/validate.js';

test('a proposed plan may put a slot in a block; anything else is dropped, not an error', () => {
  const out = validatePlan({ summary: 's', routines: [{ id: 'r1', name: 'A', ex: [
    { id: '0001', sets: 2, reps: 10, block: 'mobility' },
    { id: '0009', sets: 3, reps: 8 },
    { id: '0043', sets: 1, reps: 10, block: 'stretch' }
  ] }], week: { 1: 'r1' } });
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assert.deepEqual(out.bundle.routines[0].ex.map(e => e.block), ['mobility', undefined, undefined]);
});

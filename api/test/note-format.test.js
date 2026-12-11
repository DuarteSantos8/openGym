/* The note parser: bold, italic, strikethrough and "- " lists, nothing else.
 * Anything that does not close cleanly stays literal text, so a note never loses a character.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNote, plainNote } from '../coach/core/note-format.js';

const { deepEqual, equal, ok } = assert;
const line = (...children) => ({ type: 'line', children });
const n = (type, ...children) => ({ type, children });

test('parseNote: inline pairs', () => {
  deepEqual(parseNote('**left shoulder** pinched'), [line(n('b', 'left shoulder'), ' pinched')]);
  deepEqual(parseNote('felt *much* better, _really_'), [line('felt ', n('i', 'much'), ' better, ', n('i', 'really'))]);
  deepEqual(parseNote('~~add weight~~'), [line(n('s', 'add weight'))]);
  deepEqual(parseNote('**a *b* c**'), [line(n('b', 'a ', n('i', 'b'), ' c'))]);
  deepEqual(parseNote('*a* b'), [line(n('i', 'a'), ' b')]);
});

test('parseNote: lists and lines', () => {
  deepEqual(parseNote('Next:\n- elbows tucked\n* slower **down**\nok'), [
    line('Next:'),
    { type: 'ul', items: [['elbows tucked'], ['slower ', n('b', 'down')]] },
    line('ok')]);
  deepEqual(parseNote('* *x*'), [{ type: 'ul', items: [[n('i', 'x')]] }]);
  deepEqual(parseNote('a\r\nb'), [line('a'), line('b')]);
  equal(parseNote('a\n\nb').length, 3);
});

test('parseNote: unmatched or ambiguous markers stay literal', () => {
  for (const s of ['3*10', '5 x 5 * 2', '2*3*4', 'a_b_c', 'snake_case_name', '**', '****', '* ', '** open', 'close **', '** spaced **', '~', '*a', '[form](https://x.y)', 'https://x.y'])
    deepEqual(parseNote(s), [line(s)], s);
  deepEqual(parseNote('*a\nb*'), [line('*a'), line('b*')]);
});

test('parseNote: a pair around nothing but markers stays literal', () => {
  for (const s of ['Felt ***** today', 'Rating: *****', '~~~~~~~~~~', '**** ****', '**_**']) {
    deepEqual(parseNote(s), [line(s)], s);
    equal(plainNote(s), s);
  }
});

test('parseNote: unicode and empty input', () => {
  deepEqual(parseNote('*привет* **左肩** _café_')[0].children.filter(c => typeof c !== 'string').map(c => c.type), ['i', 'b', 'i']);
  deepEqual(parseNote(''), []);
  deepEqual(parseNote(null), []);
  deepEqual(parseNote(undefined), []);
});

test('plainNote', () => {
  equal(plainNote('**left shoulder** pinched\n- elbows *tucked*\n* slower'), 'left shoulder pinched\n- elbows tucked\n- slower');
  equal(plainNote('3*10 and a_b'), '3*10 and a_b');
  equal(plainNote('****'), '****');
  equal(plainNote(''), '');
  equal(plainNote(null), '');
});

test('parseNote: triple stars nest, double underscores stay literal', () => {
  deepEqual(parseNote('**a**'), [line(n('b', 'a'))]);
  deepEqual(parseNote('***a***'), [line(n('b', n('i', 'a')))]);
  deepEqual(parseNote('__a__'), [line('__a__')]);
});

test('parseNote: trailing extra marker stays literal after the pair', () => {
  deepEqual(parseNote('**a***'), [line(n('b', 'a*'))]);
  deepEqual(parseNote('~~a~~~'), [line(n('s', 'a~'))]);
});

// Best of 3, 250 ms ceiling: a normal parse at the cap is about 60 ms on a slow laptop, the cubic version took over 3 s.
const best = fn => Math.min(...[0, 1, 2].map(() => { const t0 = performance.now(); fn(); return performance.now() - t0; }));

test('parseNote is linear on hostile input', () => {
  ok(best(() => { parseNote('*'.repeat(2000)); parseNote('**a '.repeat(500)); }) < 250);
});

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
  for (const s of ['3*10', '5 x 5 * 2', '2*3*4', 'a_b_c', 'snake_case_name', '**', '****', '* ', '** open', 'close **', '** spaced **', '~', '*a'])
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

test('parseNote: links', () => {
  const a = (href, ...children) => ({ type: 'a', href, children });
  deepEqual(parseNote('see [form video](https://youtu.be/xk3Qz) now'), [{ type: 'line', children: ['see ', a('https://youtu.be/xk3Qz', 'form video'), ' now'] }]);
  deepEqual(parseNote('[**big** cue](HTTPS://X.y/a)')[0].children, [a('https://X.y/a', { type: 'b', children: ['big'] }, ' cue')]);
  deepEqual(parseNote('see https://x.y/a. ok')[0].children, ['see ', a('https://x.y/a', 'https://x.y/a'), '. ok']);
  deepEqual(parseNote('(https://x.y)')[0].children, ['(', a('https://x.y', 'https://x.y'), ')']);
  deepEqual(parseNote('https://x.y/a_(b)')[0].children, [a('https://x.y/a_(b)', 'https://x.y/a_(b)')]);
  deepEqual(parseNote('https://x.y/a_b_c*d*e~~f~~')[0].children, [a('https://x.y/a_b_c*d*e~~f~~', 'https://x.y/a_b_c*d*e~~f~~')]);
  deepEqual(parseNote('**[a](https://x.y)** and [b](http://z.w)')[0].children, [{ type: 'b', children: [a('https://x.y', 'a')] }, ' and ', a('http://z.w', 'b')]);
  deepEqual(parseNote('- watch https://x.y'), [{ type: 'ul', items: [['watch ', a('https://x.y', 'https://x.y')]] }]);
  for (const s of ['[x](javascript:alert(1))', '[x](data:text/html,x)', '[x](//x.y)', '[x](www.x.y)', '[x](https://a b)', '[](https://x.y)', '[x](https://)', 'javascript:alert(1)', 'www.x.y', 'https://', 'xhttps://x.y', '[a]'])
    deepEqual(parseNote(s), [{ type: 'line', children: [s] }]);
});

test('parseNote: a ( right after ] starts no bare address; closing markers after one', () => {
  const a = (href, ...children) => ({ type: 'a', href, children });
  const L = (...children) => [{ type: 'line', children }];
  deepEqual(parseNote('[a] (https://x.y)'), L('[a] (', a('https://x.y', 'https://x.y'), ')'));
  deepEqual(parseNote('**see https://x.y**'), L(n('b', 'see ', a('https://x.y', 'https://x.y'))));
  deepEqual(parseNote('*see https://x.y*'), L(n('i', 'see ', a('https://x.y', 'https://x.y'))));
  deepEqual(parseNote('~~old https://x.y~~'), L(n('s', 'old ', a('https://x.y', 'https://x.y'))));
  deepEqual(parseNote('see https://x.y/a_'), L('see ', a('https://x.y/a_', 'https://x.y/a_')));
  deepEqual(parseNote('see https://x.y/a**'), L('see ', a('https://x.y/a**', 'https://x.y/a**')));
  deepEqual(parseNote('**https://x.y**'), L(n('b', a('https://x.y', 'https://x.y'))));
});

test('parseNote: an address with a control character or lone surrogate is refused', () => {
  for (const s of ['[x](https://x.y\u0000)', 'https://x.y\u0000', 'https://x.y/\u0001', 'https://x.y/\u007f', 'https://x.y/\ud800', '[x](https://x.y/\udc00)'])
    deepEqual(parseNote(s), [{ type: 'line', children: [s] }], JSON.stringify(s));
  ok(parseNote('https://x.y/\ud83d\ude00')[0].children[0].type === 'a'); // a valid pair is fine
});

test('parseNote: a link inside link text stays out', () => {
  deepEqual(parseNote('[**[a](https://q.r)**](https://z.w)'), [{ type: 'line', children: [{ type: 'a', href: 'https://q.r', children: ['**[a'] }, '**](https://z.w)'] }]);
});

test('parseNote: link scans stay bounded on hostile input', () => {
  for (const s of ['*x[a]('.repeat(333), '_x[a]('.repeat(333), '*x[a](https://'.repeat(150)]) {
    const t0 = performance.now();
    parseNote(s);
    const dt = performance.now() - t0;
    ok(dt < 100, `${s.slice(0, 14)} x${s.length} took ${dt.toFixed(0)} ms`);
  }
});

test('parseNote: a very long line is not parsed, and plainNote returns it unchanged', () => {
  for (const s of ['*x[a]('.repeat(16000), 'a **b** '.repeat(12500), '- ' + '*x[a]('.repeat(16000)]) {
    const t0 = performance.now();
    const out = plainNote(s);
    ok(performance.now() - t0 < 100);
    equal(out, s);
  }
  deepEqual(parseNote('**b** ' + 'x'.repeat(4000)).length, 1);
  equal(parseNote('**b** ' + 'x'.repeat(4000))[0].children.length, 1);
});

test('plainNote: links', () => {
  equal(plainNote('see [form video](https://youtu.be/xk3Qz), then https://x.y/a.'), 'see form video (https://youtu.be/xk3Qz), then https://x.y/a.');
  equal(plainNote('[https://x.y](https://x.y)'), 'https://x.y');
  equal(plainNote('HTTPS://x.y'), 'HTTPS://x.y');
});

test('parseNote: links are linear on hostile input', () => {
  const t0 = performance.now();
  parseNote('[a]('.repeat(500));
  parseNote('https://x.y/'.repeat(160));
  ok(performance.now() - t0 < 100);
});

test('parseNote: a link text that shows another address stays literal', () => {
  const lit = s => [{ type: 'line', children: [s] }];
  for (const s of ['[https://paypal.com](https://evil.y)', '[www.paypal.com](https://evil.y)', '[HTTPS://PayPal.com](https://evil.y)'])
    deepEqual(parseNote(s), lit(s), s);
  deepEqual(parseNote('[https://x.y](https://x.y)')[0].children.map(c => c.type), ['a']);
  deepEqual(parseNote('[HTTPS://x.y](https://x.y)')[0].children.map(c => c.type), ['a']);
  deepEqual(parseNote('[my paypal](https://x.y)')[0].children.map(c => c.type), ['a']);
  // whatever a hostile note parses to, no link shows an address that is not its own
  const flatText = ns => ns.map(c => (typeof c === 'string' ? c : flatText(c.children))).join('');
  const links = ns => ns.flatMap(c => (typeof c === 'string' ? [] : c.type === 'a' ? [c] : links(c.children)));
  for (const s of ['[https://paypal.com](https://evil.y)', '[**https://paypal.com**](https://evil.y)', '[www.a.b](https://evil.y) https://paypal.com', '[a [https://p.q](https://e.v)](https://z.w)', '[ http://p.q](https://evil.y)', '[ https://paypal.com ](https://evil.y)'])
    for (const l of links(parseNote(s).flatMap(b => b.children))) {
      const t = flatText(l.children).trim();
      ok(!/^(https?:\/\/|www\.)/i.test(t) || t.replace(/^https?/i, m => m.toLowerCase()) === l.href, `${s} -> ${t} vs ${l.href}`);
    }
});

test('parseNote: a link text must show something', () => {
  for (const s of ['[ ](https://x.y)', '[\u200b](https://x.y)', '[\u00a0](https://x.y)', '[\u2060](https://x.y)', '[ \u200b\u2060 ](https://x.y)', '[\u0001](https://x.y)'])
    deepEqual(parseNote(s), [{ type: 'line', children: [s] }], JSON.stringify(s));
  deepEqual(parseNote('[\u200ba](https://x.y)')[0].children.map(c => c.type), ['a']);
});

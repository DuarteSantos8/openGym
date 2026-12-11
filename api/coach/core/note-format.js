/* Note formatting: **bold**, *italic* / _italic_, ~~strike~~ and "- " / "* " lists, nothing else.
 * One hand scanner, no regex backtracking. A marker that does not close cleanly stays literal,
 * so no character of a note is ever lost.
 */

const WS = /\s/;
const WORD = /[\p{L}\p{N}]/u;
const TYPES = { '**': 'b', '~~': 's', '*': 'i', _: 'i' };

// lean: worst case quadratic; fine while notes are capped at NOTE_MAX (2000). Rework if the cap is lifted.
// Index of the closer for the opener at `i`, or -1.
function findCloser(s, i, m) {
  const one = m.length === 1;
  for (let j = i + m.length + 1; j + m.length <= s.length; j++) {
    if (!s.startsWith(m, j) || WS.test(s[j - 1])) continue;
    if (!one && s[j + 2] === m[0]) continue; // in a run of 3+, close on the last two so *** nests
    if (one && (s[j - 1] === m || s[j + 1] === m || WORD.test(s[j + 1] || ''))) continue;
    return j;
  }
  return -1;
}

function inline(s) {
  const out = [];
  let buf = '';
  let i = 0;
  while (i < s.length) {
    const m = ['**', '~~', s[i]].find(k => TYPES[k] && s.startsWith(k, i));
    const next = m ? s[i + m.length] : undefined;
    const ok = m && next !== undefined && !WS.test(next)
      && (m.length === 2 || (next !== m && !WORD.test(s[i - 1] || '')));
    let j = ok ? findCloser(s, i, m) : -1;
    if (j >= 0 && !/[^*_~\s]/.test(s.slice(i + m.length, j))) j = -1; // a pair around only markers stays literal
    if (j < 0) { buf += s[i++]; continue; }
    if (buf) out.push(buf);
    buf = '';
    out.push({ type: TYPES[m], children: inline(s.slice(i + m.length, j)) });
    i = j + m.length;
  }
  if (buf) out.push(buf);
  return out;
}

export function parseNote(text) {
  if (typeof text !== 'string' || !text) return [];
  const blocks = [];
  for (const l of text.split(/\r?\n/)) {
    if (/^[-*] \S/.test(l)) {
      const last = blocks[blocks.length - 1];
      const item = inline(l.slice(2));
      if (last?.type === 'ul') last.items.push(item);
      else blocks.push({ type: 'ul', items: [item] });
    } else blocks.push({ type: 'line', children: inline(l) });
  }
  return blocks;
}

const flat = nodes => nodes.map(c => (typeof c === 'string' ? c : flat(c.children))).join('');

export function plainNote(text) {
  return parseNote(text)
    .flatMap(b => (b.type === 'ul' ? b.items.map(it => '- ' + flat(it)) : [flat(b.children)]))
    .join('\n');
}

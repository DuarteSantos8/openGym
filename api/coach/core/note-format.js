/* Note formatting: **bold**, *italic* / _italic_, ~~strike~~, links and "- " / "* " lists, nothing else.
 * One hand scanner, no regex backtracking. A marker that does not close cleanly stays literal,
 * so no character of a note is ever lost.
 */

const WS = /\s/;
const WORD = /[\p{L}\p{N}]/u;
const TYPES = { '**': 'b', '~~': 's', '*': 'i', _: 'i' };

// control characters and lone surrogates: new URL would strip them, so the raw address must never carry them
const BAD = /[\u0000-\u001f\u007f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
// a link text needs one character a reader can see: not space, control or invisible format characters
export const SHOWN = /[^\s\p{Cc}\p{Z}\p{Cf}]/u;
export const SCHEME = /^https?:\/\//i;

// A link atom starting at `i`: explicit [text](url) or a bare address. Returns { end, node } or null.
// Only http(s) ever links; the scheme is lower-cased in href, the rest stays as typed.
function linkAt(s, i, m) {
  let text, url, end;
  if (s[i] === '[') {
    const k = s.indexOf(']', i + 1);
    if (k <= i + 1 || s[k + 1] !== '(' || !SHOWN.test(s.slice(i + 1, k))) return null;
    let depth = 0, j = k + 2;
    for (; j < s.length; j++) {
      const c = s[j];
      if (WS.test(c)) return null;
      if (c === '(') depth++;
      else if (c === ')' && depth-- === 0) break;
    }
    if (j >= s.length) return null;
    text = s.slice(i + 1, k);
    url = s.slice(k + 2, j);
    end = j + 1;
  } else {
    if (!SCHEME.test(s.slice(i, i + 8)) || (i > 0 && !WS.test(s[i - 1]) && (s[i - 1] !== '(' || s[i - 2] === ']'))) return null;
    let e = i;
    while (e < s.length && !WS.test(s[e])) e++;
    for (;;) { // trim sentence punctuation, a ")" with no "(" of its own, and the closer of the open pair `m`
      const c = s[e - 1], body = s.slice(i, e);
      if (m && body.endsWith(m) && body.length > m.length) e -= m.length;
      else if (c && '.,;:!?'.includes(c) || c === ')' && body.split(')').length > body.split('(').length) e--;
      else break;
    }
    url = s.slice(i, e);
    end = e;
  }
  if (!SCHEME.test(url) || BAD.test(url)) return null;
  const href = lowerScheme(url);
  try { new URL(href); } catch { return null; }
  return { end, href, text };
}

// lean: each opener rescans its line (quadratic) and link lookups are memoised per position, so a line costs O(n^2);
// parseNote skips lines over LONG_LINE. Rework if that cap is lifted.
// Index of the closer for the opener at `i`, or -1. Link addresses are skipped whole; `link` is the memoised linkAt, or null.
function findCloser(s, i, m, link) {
  const one = m.length === 1;
  for (let j = i + m.length; j + m.length <= s.length; j++) {
    if (!s.startsWith(m, j)) {
      const l = link && (s[j] === '[' || s[j] === 'h' || s[j] === 'H') && link(j, m);
      if (l) j = l.end - 1;
      continue;
    }
    if (j === i + m.length || WS.test(s[j - 1])) continue;
    if (!one && s[j + 2] === m[0]) continue; // in a run of 3+, close on the last two so *** nests
    if (one && (s[j - 1] === m || s[j + 1] === m || WORD.test(s[j + 1] || ''))) continue;
    return j;
  }
  return -1;
}

const flat = nodes => nodes.map(c => (typeof c === 'string' ? c : flat(c.children))).join('');
export const lowerScheme = t => t.replace(SCHEME, m => m.toLowerCase());
// A link whose visible text is another address would send a reader somewhere else than it says.
const misleading = (kids, href) => {
  const t = flat(kids).trim();
  return /^(https?:\/\/|www\.)/i.test(t) && lowerScheme(t) !== href;
};

// `links` is false inside a link's own text: no links in links.
function inline(s, links = true) {
  const out = [];
  const memo = new Map();
  const link = links ? (j, m) => {
    const k = j + (m || '') + '|';
    if (!memo.has(k)) memo.set(k, linkAt(s, j, m));
    return memo.get(k);
  } : null;
  let buf = '';
  let i = 0;
  while (i < s.length) {
    const l = link && (s[i] === '[' || s[i] === 'h' || s[i] === 'H') && link(i);
    const kids = l && (l.text === undefined ? [s.slice(i, l.end)] : inline(l.text, false));
    if (kids && !misleading(kids, l.href)) {
      if (buf) out.push(buf);
      buf = '';
      out.push({ type: 'a', href: l.href, children: kids });
      i = l.end;
      continue;
    }
    const m = ['**', '~~', s[i]].find(k => TYPES[k] && s.startsWith(k, i));
    const next = m ? s[i + m.length] : undefined;
    const ok = m && next !== undefined && !WS.test(next)
      && (m.length === 2 || (next !== m && !WORD.test(s[i - 1] || '')));
    let j = ok ? findCloser(s, i, m, link) : -1;
    if (j >= 0 && !/[^*_~\s]/.test(s.slice(i + m.length, j))) j = -1; // a pair around only markers stays literal
    if (j < 0) { buf += s[i++]; continue; }
    if (buf) out.push(buf);
    buf = '';
    out.push({ type: TYPES[m], children: inline(s.slice(i + m.length, j), links) });
    i = j + m.length;
  }
  if (buf) out.push(buf);
  return out;
}

// A line this long is left as plain text: bounds the parse time on the server and in the app.
export const LONG_LINE = 4000;
const parseLine = l => (l.length > LONG_LINE ? [l] : inline(l));

export function parseNote(text) {
  if (typeof text !== 'string' || !text) return [];
  const blocks = [];
  for (const l of text.split(/\r?\n/)) {
    if (/^[-*] \S/.test(l)) {
      const last = blocks[blocks.length - 1];
      const item = parseLine(l.slice(2));
      if (last?.type === 'ul') last.items.push(item);
      else blocks.push({ type: 'ul', items: [item] });
    } else blocks.push({ type: 'line', children: parseLine(l) });
  }
  return blocks;
}

const plain = nodes => nodes.map(c => {
  if (typeof c === 'string') return c;
  const t = plain(c.children);
  return c.type === 'a' && lowerScheme(t) !== c.href ? `${t} (${c.href})` : t;
}).join('');

export function plainNote(text) {
  return parseNote(text)
    .flatMap(b => (b.type === 'ul' ? b.items.map(it => '- ' + plain(it)) : [plain(b.children)]))
    .join('\n');
}

import { describe, expect, test } from 'vitest'
import { toggleMark, toggleList, insertLink, activeMarks, linkOk } from './note-edit.ts'
import { parseNote, plainNote } from '../../../api/coach/core/note-format.js'

// "a [bc] d" -> value + selection; "ab|" -> caret
const at = s => {
  const c = s.indexOf('|')
  if (c >= 0) return { value: s.replace('|', ''), start: c, end: c }
  const start = s.indexOf('[')
  const end = s.indexOf(']') - 1
  return { value: s.replace('[', '').replace(']', ''), start, end }
}
const show = e => {
  if (!e) return null
  const { value: v, start, end } = e
  return start === end ? v.slice(0, start) + '|' + v.slice(start) : v.slice(0, start) + '[' + v.slice(start, end) + ']' + v.slice(end)
}
const mark = (s, m, max = 140) => { const x = at(s); return show(toggleMark(x.value, x.start, x.end, m, max)) }
const list = (s, max = 140) => { const x = at(s); return show(toggleList(x.value, x.start, x.end, max)) }
const kinds = (nodes, out = []) => {
  for (const n of nodes) {
    if (typeof n === 'string') continue
    out.push(n.type)
    kinds(n.children ?? n.items?.flat() ?? [], out)
  }
  return out
}
const has = (value, type) => kinds(parseNote(value)).includes(type)

describe('toggleMark', () => {
  test('wraps a selection and unwraps it again', () => {
    expect(mark('a [bc] d', '**')).toBe('a **[bc]** d')
    expect(mark('a **[bc]** d', '**')).toBe('a [bc] d')
  })
  test('unwraps when the selection holds the marks', () => {
    expect(mark('a [**bc**] d', '**')).toBe('a [bc] d')
  })
  test('a caret gets an empty pair, and the empty pair goes away', () => {
    expect(mark('ab |', '**')).toBe('ab **|**')
    expect(mark('ab **|**', '**')).toBe('ab |')
  })
  test('outer spaces stay outside the marks', () => {
    expect(mark('a[ bc ]d', '**')).toBe('a **[bc]** d')
  })
  test('several lines: each non-empty line on its own', () => {
    const x = at('[ab\ncd]')
    expect(toggleMark(x.value, x.start, x.end, '**', 140).value).toBe('**ab**\n**cd**')
    const y = at('[ab\n\ncd]')
    expect(toggleMark(y.value, y.start, y.end, '**', 140).value).toBe('**ab**\n\n**cd**')
  })
  test('several lines toggle back', () => {
    const x = at('[ab\ncd]')
    const on = toggleMark(x.value, x.start, x.end, '**', 140)
    const off = toggleMark(on.value, on.start, on.end, '**', 140)
    expect(off.value).toBe('ab\ncd')
    expect(off.start).toBe(x.start)
    expect(off.end).toBe(x.end)
  })
  test('italic inside bold leaves the bold stars alone', () => {
    expect(mark('**a [b] c**', '*')).toBe('**a *[b]* c**')
    expect(mark('**a *[b]* c**', '*')).toBe('**a [b] c**')
  })
  test('bold of an italic keeps the italic', () => {
    expect(mark('***[x]***', '**')).toBe('*[x]*')
    expect(mark('**[x]**', '*')).toBe('***[x]***')
  })
  test('strike', () => {
    expect(mark('a [bc] d', '~~')).toBe('a ~~[bc]~~ d')
    expect(mark('a ~~[bc]~~ d', '~~')).toBe('a [bc] d')
  })
  test('nothing to mark gives null', () => {
    expect(mark('a [ ] b', '**')).toBeNull()
  })
  test('a result over max gives null, one at max passes', () => {
    const x = 'x'.repeat(138)
    expect(toggleMark(x, 0, 138, '**', 140)).toBeNull()
    expect(toggleMark('x'.repeat(136), 0, 136, '**', 140).value).toHaveLength(140)
    expect(toggleMark('x', 1, 1, '**', 1)).toBeNull()
  })
  test('the result parses to the mark', () => {
    expect(has(toggleMark('a bc d', 2, 4, '**', 140).value, 'b')).toBe(true)
    expect(has(toggleMark('a bc d', 2, 4, '*', 140).value, 'i')).toBe(true)
    expect(has(toggleMark('a bc d', 2, 4, '~~', 140).value, 's')).toBe(true)
    expect(has(toggleMark('ab\ncd', 0, 5, '**', 140).value, 'b')).toBe(true)
  })
})

describe('toggleList', () => {
  test('caret: adds then removes the marker', () => {
    expect(list('ab|')).toBe('- ab|')
    expect(list('- ab|')).toBe('ab|')
  })
  test('a star line counts as a list line', () => {
    expect(list('* ab|')).toBe('ab|')
  })
  test('an empty line gets a marker to type after', () => {
    expect(list('|')).toBe('- |')
  })
  test('mixed lines all become list lines, then all lose it', () => {
    const x = at('[a\n- b\nc]')
    const on = toggleList(x.value, x.start, x.end, 140)
    expect(on.value).toBe('- a\n- b\n- c')
    expect(parseNote(on.value)[0].items).toHaveLength(3)
    const off = toggleList(on.value, on.start, on.end, 140)
    expect(off.value).toBe('a\nb\nc')
  })
  test('a selection ending at a line start leaves that line alone', () => {
    const v = 'a\nb'
    expect(toggleList(v, 0, 2, 140).value).toBe('- a\nb')
  })
  test('blank lines in a selection are skipped', () => {
    const v = 'a\n\nb'
    expect(toggleList(v, 0, v.length, 140).value).toBe('- a\n\n- b')
  })
  test('over max gives null', () => {
    expect(toggleList('x'.repeat(139), 0, 0, 140)).toBeNull()
    expect(toggleList('x'.repeat(138), 0, 0, 140).value).toHaveLength(140)
  })
})

describe('fix round 1', () => {
  test('a list marker on an empty or blank line comes off again', () => {
    expect(list('|')).toBe('- |')
    expect(list('- |')).toBe('|')
    const x = at('  |')
    const on = toggleList(x.value, x.start, x.end, 140)
    expect(on.value).toBe('-   ')
    expect(toggleList(on.value, on.start, on.end, 140).value).toBe('  ')
  })
  test('italic on part of a word gives null, around whole words works', () => {
    expect(toggleMark('hello', 1, 3, '*', 140)).toBeNull()
    expect(toggleMark('hello', 0, 3, '*', 140)).toBeNull()
    expect(toggleMark('hello', 2, 5, '*', 140)).toBeNull()
    expect(toggleMark('héllo wörld', 1, 2, '*', 140)).toBeNull()
    expect(toggleMark('a1', 1, 2, '*', 140)).toBeNull()
    expect(toggleMark('hello world', 0, 5, '*', 140).value).toBe('*hello* world')
    expect(toggleMark('hello, world', 0, 5, '*', 140).value).toBe('*hello*, world')
    expect(toggleMark('hello', 1, 3, '**', 140).value).toBe('h**el**lo')
    expect(toggleMark('hello', 1, 3, '~~', 140).value).toBe('h~~el~~lo')
  })
  test('a caret press inside a marked run takes that run\'s marks off and keeps the caret on its character', () => {
    expect(mark('**ab|c**', '**')).toBe('ab|c')
    expect(mark('**a *b|c* d**', '*')).toBe('**a b|c d**')
    expect(mark('**a *b|c* d**', '**')).toBe('a *b|c* d')
    expect(mark('~~ab|c~~', '~~')).toBe('ab|c')
    expect(mark('*ab|c*', '*')).toBe('ab|c')
    // the run's inner edges
    for (const m of ['**', '*', '~~']) {
      expect(mark(m + '|ab' + m, m), m).toBe('|ab')
      expect(mark(m + 'ab|' + m, m), m).toBe('ab|')
    }
    // the same press again on plain text opens an empty pair, so the two toggle each other
    expect(mark('ab |', '**')).toBe('ab **|**')
    expect(mark('ab |', '*')).toBe('ab *|*')
    expect(mark('ab **|**', '**')).toBe('ab |')
  })
  test('a selection edge inside a surrogate pair moves to the code point start', () => {
    const v = 'a\u{1F600}b'
    expect(toggleMark(v, 2, 3, '**', 140).value).toBe('a**\u{1F600}**b')
  })
})

describe('insertLink', () => {
  const ins = (s, url, max = 140) => { const x = at(s); return toggleResult(insertLink(x.value, x.start, x.end, url, max)) }
  const toggleResult = e => (e ? { ...e, shown: show(e) } : null)
  test('selection becomes the link text, caret after the )', () => {
    const e = insertLink('see form', 4, 8, 'https://x.y', 140)
    expect(e.value).toBe('see [form](https://x.y)')
    expect(e.start).toBe(e.end)
    expect(e.end).toBe(e.value.length)
    expect(has(e.value, 'a')).toBe(true)
  })
  test('selection spaces stay outside the brackets', () => {
    expect(insertLink('see form x', 3, 9, 'https://x.y', 140).value).toBe('see [form](https://x.y) x')
  })
  test('no selection: the bare address at the caret', () => {
    const e = insertLink('see ', 4, 4, 'https://x.y', 140)
    expect(e.value).toBe('see https://x.y')
    expect(e.start).toBe(15)
    expect(has(e.value, 'a')).toBe(true)
  })
  test('a bare address gets a space where it would stick to a word', () => {
    const e = insertLink('abcd', 2, 2, 'https://x.y', 140)
    expect(e.value).toBe('ab https://x.y cd')
    expect(e.start).toBe(14)
    expect(parseNote(e.value)[0].children.some(n => n.type === 'a')).toBe(true)
  })
  test('an address ending in a dot goes in the explicit form', () => {
    const e = insertLink('', 0, 0, 'https://x.y/a.', 140)
    expect(e.value).toBe('[https://x.y/a.](https://x.y/a.)')
    expect(has(e.value, 'a')).toBe(true)
  })
  test('bad addresses give null', () => {
    expect(insertLink('a', 0, 1, 'https://x.y)', 140)).toBeNull()
    expect(insertLink('a', 0, 1, 'https://x .y', 140)).toBeNull()
    expect(insertLink('a', 0, 1, 'javascript:alert(1)', 140)).toBeNull()
    expect(insertLink('a', 0, 0, '', 140)).toBeNull()
  })
  test('text the parser would not link gives null', () => {
    expect(insertLink('a]b', 0, 3, 'https://x.y', 140)).toBeNull()
    expect(insertLink('a\nb', 0, 3, 'https://x.y', 140)).toBeNull()
    expect(insertLink('https://other.z', 0, 15, 'https://x.y', 140)).toBeNull()
  })
  test('over max gives null', () => {
    expect(insertLink('see form', 4, 8, 'https://x.y', 20)).toBeNull()
    expect(insertLink('see form', 4, 8, 'https://x.y', 23).value).toHaveLength(23)
  })
})

describe('linkOk', () => {
  test('http and https', () => {
    expect(linkOk('https://x.y')).toBe(true)
    expect(linkOk('http://x.y')).toBe(true)
    expect(linkOk('HTTPS://x.y/a(b)')).toBe(true)
  })
  test('everything else is out', () => {
    for (const u of ['x.y', 'javascript:alert(1)', 'https://', '', 'https://x .y', 'https://x.y)', 'https://x.y/(a', 'https://x\u0000.y', 'https://x.y/\ud800', 'https://x.y\n']) {
      expect(linkOk(u), JSON.stringify(u)).toBe(false)
    }
  })
  test('agrees with the parser', () => {
    const parts = ['https://', 'http://', 'x', '.y', '(', ')', ' ', '/', '[', ']', '\u0007', '%', '?']
    let seed = 7
    const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
    for (let k = 0; k < 600; k++) {
      let u = ''
      for (let j = rnd(6); j >= 0; j--) u += parts[rnd(parts.length)]
      const links = kinds(parseNote('[a](' + u + ')')).filter(t => t === 'a').length
      if (linkOk(u)) expect(links, JSON.stringify(u)).toBe(1)
    }
  })
})

describe('activeMarks', () => {
  const am = s => { const x = at(s); return activeMarks(x.value, x.start, x.end) }
  test('bold, italic, strike, plain', () => {
    expect(am('**ab|c**')).toEqual({ b: true, i: false, s: false })
    expect(am('*a|b*')).toEqual({ b: false, i: true, s: false })
    expect(am('~~a|b~~')).toEqual({ b: false, i: false, s: true })
    expect(am('plain|')).toEqual({ b: false, i: false, s: false })
  })
  test('nested marks, and the caret outside', () => {
    expect(am('**a *b|* c**')).toEqual({ b: true, i: true, s: false })
    expect(am('**ab**|')).toEqual({ b: false, i: false, s: false })
    expect(am('|**ab**')).toEqual({ b: false, i: false, s: false })
  })
  test('a selection inside the mark', () => {
    expect(am('**a[b]c**').b).toBe(true)
  })
  test('reads the caret line only', () => {
    expect(am('**ab\nc|d**')).toEqual({ b: false, i: false, s: false })
    expect(am('**a|b**\ncd')).toEqual({ b: true, i: false, s: false })
  })
  test('a list line', () => {
    expect(am('- **a|b**').b).toBe(true)
  })
})

// Review fixes: marks already inside the selection, list lines, and a caret touching a word.
const val = (s, m) => { const x = at(s); return toggleMark(x.value, x.start, x.end, m, 140)?.value ?? null }
describe('toggleMark over text that already carries marks', () => {
  test('strips the same mark inside, then wraps once', () => {
    expect(val('[**ab** cd]', '**')).toBe('**ab cd**')
    expect(val('[*ab* cd]', '*')).toBe('*ab cd*')
    expect(val('[~~ab~~ cd]', '~~')).toBe('~~ab cd~~')
    expect(val('[**a** **b**]', '**')).toBe('**a b**')
  })
  test('keeps the plain text', () => {
    for (const [v, m] of [['**ab** cd', '**'], ['*ab* cd', '*'], ['~~ab~~ cd', '~~'], ['**a** **b**', '**']]) {
      const r = toggleMark(v, 0, v.length, m, 140)
      expect(plainNote(r.value)).toBe(plainNote(v))
    }
  })
  test('activeMarks reports a mark only when one run holds the whole selection', () => {
    const x = at('**a[** **b]**')
    expect(activeMarks(x.value, x.start, x.end).b).toBe(false)
  })
})
describe('toggleMark on list lines', () => {
  test('leaves the list marker outside the mark', () => {
    expect(val('[- ab\n- cd]', '**')).toBe('- **ab**\n- **cd**')
    expect(val('[- ab]', '**')).toBe('- **ab**')
    expect(val('[* ab]', '~~')).toBe('* ~~ab~~')
  })
})
describe('toggleMark caret italic', () => {
  test('against a word it wraps the word; in white space it opens an empty pair', () => {
    expect(val('abc|', '*')).toBe('*abc*')
    expect(val('a|bc', '*')).toBe('*abc*')
    expect(val('|abc', '*')).toBe('*abc*')
    expect(val('abc |', '*')).toBe('abc **')
  })
})

describe('toggleMark caret in a run that cannot be taken apart', () => {
  test('does nothing rather than guess (stars from other marks tangled around the caret)', () => {
    expect(activeMarks('**~~(***b]*', 4, 4).b).toBe(true)
    expect(toggleMark('**~~(***b]*', 4, 4, '**', 140)).toBeNull()
  })
})
describe('toggleMark caret on a word', () => {
  test('wraps the whole word and keeps the caret on its character', () => {
    expect(mark('left sho|ulder', '**')).toBe('left **sho|ulder**')
    expect(mark('shoulder|', '*')).toBe('*shoulder|*')
    expect(mark('|shoulder x', '~~')).toBe('~~|shoulder~~ x')
    expect(mark('über 12|3 x', '**')).toBe('über **12|3** x')
  })
  test('white space or an empty line still gets an empty pair, and a word typed inside it comes out marked', () => {
    expect(mark('a |', '**')).toBe('a **|**')
    expect(mark('|', '*')).toBe('*|*')
    expect(mark('a |\nb', '~~')).toBe('a ~~|~~\nb')
    for (const [m, type] of [['**', 'b'], ['*', 'i'], ['~~', 's']]) {
      const e = toggleMark('a ', 2, 2, m, 140)
      const typed = e.value.slice(0, e.start) + 'x' + e.value.slice(e.end)
      expect(kinds(parseNote(typed)), m).toContain(type)
    }
  })
  test('a wrap that would pass max does nothing', () => {
    expect(toggleMark('shoulder', 3, 3, '**', 11)).toBeNull()
    expect(toggleMark('shoulder', 3, 3, '**', 12)?.value).toBe('**shoulder**')
  })
})

// small deterministic generator
const gen = (seed) => {
  let s = seed
  return n => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n
}

describe('properties', () => {
  test('toggling a mark twice gives the text back', () => {
    const rnd = gen(42)
    const alpha = ['a', 'b', ' ', '\n', '-', 'c', '.']
    for (const m of ['**', '*', '~~']) {
      for (let k = 0; k < 400; k++) {
        let v = ''
        for (let j = rnd(9); j > 0; j--) v += alpha[rnd(alpha.length)]
        const s = rnd(v.length + 1)
        const e = s + rnd(v.length - s + 1)
        const once = toggleMark(v, s, e, m, 1000)
        if (!once) continue
        const twice = toggleMark(once.value, once.start, once.end, m, 1000)
        const ctx = JSON.stringify({ v, s, e, m })
        expect(twice, ctx).not.toBeNull()
        expect(twice.value, ctx).toBe(v)
        const vs = v.slice(s, e)
        const listHead = (s === 0 || v[s - 1] === '\n') && /^[-*] /.test(vs) // the marker stays out of the mark
        if (vs === vs.trim() && !vs.includes('\n') && !listHead) {
          expect(twice.start, ctx).toBe(s)
          expect(twice.end, ctx).toBe(e)
        }
        // typing around a mark never throws
        parseNote(once.value)
      }
    }
  })
  test('bold keeps the plain text of the note', () => {
    const rnd = gen(99)
    const alpha = ['a', 'b', ' ', '\n', 'c', '.', ' ', '**', '*', '~~', '~', '-']
    for (const m of ['**', '*', '~~']) {
      for (let k = 0; k < 600; k++) {
        let v = ''
        for (let j = rnd(12); j > 0; j--) v += alpha[rnd(alpha.length)]
        const s = rnd(v.length + 1)
        const e = s + rnd(v.length - s + 1)
        const r = s < e && toggleMark(v, s, e, m, 1000) // a caret only adds an empty pair, which stays literal
        if (!r) continue
        expect(plainNote(r.value), JSON.stringify({ v, s, e, m })).toBe(plainNote(v))
      }
    }
  })
  test('lists toggled twice give the text back; parse never throws on any result', () => {
    const rnd = gen(5)
    const alpha = ['a', ' ', '\n', '-', '*', 'b', '[', ']', '(', ')', '_', '~']
    for (let k = 0; k < 500; k++) {
      let v = ''
      for (let j = rnd(12); j > 0; j--) v += alpha[rnd(alpha.length)]
      const s = rnd(v.length + 1)
      const e = s + rnd(v.length - s + 1)
      for (const r of [toggleList(v, s, e, 1000), toggleMark(v, s, e, '*', 1000), toggleMark(v, s, e, '~~', 1000), insertLink(v, s, e, 'https://x.y', 1000)]) {
        if (r) { parseNote(r.value); expect(r.start).toBeLessThanOrEqual(r.end); expect(r.end).toBeLessThanOrEqual(r.value.length) }
      }
    }
  })
})

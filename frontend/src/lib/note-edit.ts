// Text edits behind the note formatting bar. Pure: text and a selection in, text and a new selection out.
// A note stays the plain text a person could type by hand (**bold**, *italic*, ~~strike~~, [text](url), "- " lists),
// and every result must read back the same through the parser in api/coach/core/note-format.js.
// null means "nothing to do" or "the result would pass max": the caller leaves the text alone.

import { parseNote, plainNote } from '../../../api/coach/core/note-format.js'

export interface Edit { value: string, start: number, end: number }
export type Mark = '**' | '*' | '~~'

interface Splice { from: number, to: number, text: string }
type Node = string | { type: string, children?: Node[], items?: Node[][] }

const WS = /\s/
// these three mirror the parser: a link address carries no control character or lone surrogate, a link text shows something
const BAD = /[\u0000-\u001f\u007f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const SHOWN = /[^\s\p{Cc}\p{Z}\p{Cf}]/u
const SCHEME = /^https?:\/\//i
const WORD = /[\p{L}\p{N}]/u
// an edge that falls inside a surrogate pair moves back to the start of that code point
const whole = (v: string, i: number): number => (i > 0 && i < v.length && /[\udc00-\udfff]/.test(v[i] ?? '') && /[\ud800-\udbff]/.test(v[i - 1] ?? '') ? i - 1 : i)
const wordBefore = (v: string, i: number): boolean => WORD.test([...v.slice(Math.max(0, i - 2), i)].pop() ?? '')
const wordAfter = (v: string, i: number): boolean => WORD.test(String.fromCodePoint(v.codePointAt(i) ?? 32))
const lowerScheme = (t: string): string => t.replace(SCHEME, m => m.toLowerCase())

const build = (value: string, sp: Splice[]): string => {
  let out = ''
  let p = 0
  for (const s of sp) { out += value.slice(p, s.from) + s.text; p = s.to }
  return out + value.slice(p)
}

// Where a position of the old text lands in the new one. An insertion exactly at an end position stays after it.
const shift = (sp: Splice[], pos: number, isEnd: boolean): number => {
  let d = 0
  for (const s of sp) {
    if (s.to < pos || (s.to === pos && !(isEnd && s.from === s.to))) d += s.text.length - (s.to - s.from)
    else if (s.from < pos) d -= pos - s.from
  }
  return pos + d
}

// Trimmed [a, b) of each non-empty line of the selection; spaces and blank lines stay out.
function segments (value: string, start: number, end: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let p = start
  for (const part of value.slice(start, end).split('\n')) {
    let a = p
    let b = p + part.length
    while (a < b && WS.test(value[a] ?? '')) a++
    while (b > a && WS.test(value[b - 1] ?? '')) b--
    // a list line's "- " stays outside the mark, or the line stops being a list
    if ((a === 0 || value[a - 1] === '\n') && /^[-*] /.test(value.slice(a, b))) { a += 2; while (a < b && WS.test(value[a] ?? '')) a++ }
    if (a < b) out.push([a, b])
    p += part.length + 1
  }
  return out
}

export function toggleMark (value: string, start: number, end: number, mark: Mark, max: number): Edit | null {
  start = whole(value, start)
  end = whole(value, end)
  // a caret in or against a word (not inside a run of this mark) marks the whole word and stays on its character
  if (start === end && !activeMarks(value, start, end)[mark === '**' ? 'b' : mark === '*' ? 'i' : 's']) {
    let l = start
    let r = start
    while (l > 0 && wordBefore(value, l)) l -= ([...value.slice(Math.max(0, l - 2), l)].pop() ?? ' ').length
    while (r < value.length && wordAfter(value, r)) r += String.fromCodePoint(value.codePointAt(r) ?? 32).length
    if (l < r) {
      const e = toggleMark(value, l, r, mark, max)
      return e && { value: e.value, start: start + mark.length, end: start + mark.length }
    }
  }
  const c = mark[0] ?? ''
  const n = mark.length
  // the stars on both sides: bold needs two, italic an odd number (so `***x***` is both)
  const on = (l: number, r: number): boolean => { const m = Math.min(l, r); return n === 1 ? m % 2 === 1 : m >= 2 }
  // this mark's own delimiters inside a piece of text (italic: a lone star; bold and strike: the pair)
  const own = n === 1 ? /(?<!\*)\*(?!\*)/g : n === 2 && c === '*' ? /\*\*/g : /~~/g
  const spans: Array<[number, number]> = start === end ? [[start, start]] : segments(value, start, end)
  if (!spans.length) return null
  const info = spans.map(([a, b]) => {
    let l = a
    while (value[l - 1] === c) l--
    let a2 = a // first content char past marks already inside the selection
    while (a2 < b && value[a2] === c) a2++
    let r = b
    while (value[r] === c) r++
    let b1 = b
    while (b1 > a2 && value[b1 - 1] === c) b1--
    // marked: one pair wraps all of it; own marks inside mean several runs, which a pair of stars cannot be
    return { a, b, a2, b1, marked: (a === b || b1 > a2) && on(a2 - l, r - b1) && !(a < b && new RegExp(own).test(value.slice(a2, b1))) }
  })
  const remove = info.every(i => i.marked)
  const kind = mark === '**' ? 'b' : mark === '*' ? 'i' : 's'
  if (!remove && start === end && activeMarks(value, start, end)[kind]) return unwrap(value, start, mark, kind)
  // the parser shows an italic star literally when it touches a letter or digit on the outside
  if (!remove && mark === '*' && info.some(i => wordBefore(value, i.a) || wordAfter(value, i.b))) return null
  const sp: Splice[] = info.flatMap((i): Splice[] => {
    if (remove) return [{ from: i.a2 - n, to: i.a2, text: '' }, { from: i.b1, to: i.b1 + n, text: '' }]
    if (i.marked) return []
    if (i.a === i.b) return [{ from: i.a, to: i.a, text: mark + mark }]
    // the same mark already inside is taken out first, so the new pair is the only one
    const inner = [...value.slice(i.a, i.b).matchAll(own)].map((m): Splice => ({ from: i.a + m.index, to: i.a + m.index + m[0].length, text: '' }))
    return [{ from: i.a, to: i.a, text: mark }, ...inner, { from: i.b, to: i.b, text: mark }]
  })
  const next = build(value, sp)
  if (next.length > max) return null
  // whatever the edit did, the words must read back the same
  if (start !== end && plainNote(next) !== plainNote(value)) return null
  const first = info[0]
  const last = info[info.length - 1]
  if (!first || !last) return null
  if (!remove && first.a === first.b) return { value: next, start: first.a + n, end: first.a + n }
  return {
    value: next,
    start: shift(sp, remove ? first.a2 : first.a, false),
    end: shift(sp, remove ? last.b1 : last.b, true)
  }
}

// A caret inside a marked run: take off that run's own pair, nearest first, and keep the caret on its character.
// A pair counts when the words read back the same and the mark is gone at the caret. null when none does.
function unwrap (value: string, pos: number, mark: Mark, kind: 'b' | 'i' | 's'): Edit | null {
  const n = mark.length
  const ls = pos === 0 ? 0 : value.lastIndexOf('\n', pos - 1) + 1
  const nl = value.indexOf('\n', pos)
  const le = nl < 0 ? value.length : nl
  const plain = plainNote(value)
  let tries = 0
  for (let j = pos - n; j >= ls; j--) {
    if (!value.startsWith(mark, j)) continue
    for (let k = pos; k + n <= le; k++) {
      if (!value.startsWith(mark, k) || ++tries > 200) continue
      const sp: Splice[] = [{ from: j, to: j + n, text: '' }, { from: k, to: k + n, text: '' }]
      const next = build(value, sp)
      const caret = shift(sp, pos, false)
      if (plainNote(next) === plain && !activeMarks(next, caret, caret)[kind]) return { value: next, start: caret, end: caret }
    }
  }
  return null
}

export function toggleList (value: string, start: number, end: number, max: number): Edit | null {
  start = whole(value, start)
  end = whole(value, end)
  const e = end > start && value[end - 1] === '\n' ? end - 1 : end // a selection ending at a line start leaves that line out
  const from = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
  const nl = value.indexOf('\n', e)
  const lines: Array<[number, string]> = []
  let p = from
  for (const l of value.slice(from, nl < 0 ? value.length : nl).split('\n')) { lines.push([p, l]); p += l.length + 1 }
  const touched = lines.length === 1 ? lines : lines.filter(([, l]) => l.trim() !== '')
  if (!touched.length) return null
  const isList = (l: string): boolean => /^[-*] (\S|\s*$)/.test(l) // a bare marker counts, so a second press takes it off
  const remove = touched.every(([, l]) => isList(l))
  const sp: Splice[] = touched.flatMap(([q, l]): Splice[] =>
    remove ? [{ from: q, to: q + 2, text: '' }] : isList(l) ? [] : [{ from: q, to: q, text: '- ' }])
  const next = build(value, sp)
  if (next.length > max) return null
  return { value: next, start: shift(sp, start, false), end: shift(sp, end, false) }
}

export function linkOk (url: string): boolean {
  if (!SCHEME.test(url) || /\s/.test(url) || BAD.test(url)) return false
  let depth = 0
  for (const ch of url) {
    if (ch === '(') depth++
    else if (ch === ')' && depth-- === 0) return false
  }
  if (depth !== 0) return false
  try { new URL(lowerScheme(url)) } catch { return false }
  return true
}

export function insertLink (value: string, start: number, end: number, url: string, max: number): Edit | null {
  if (!linkOk(url)) return null
  let a = start
  let b = end
  while (a < b && WS.test(value[a] ?? '')) a++
  while (b > a && WS.test(value[b - 1] ?? '')) b--
  const text = value.slice(a, b)
  let ins: string
  let pad: [string, string] = ['', '']
  if (text) {
    // the parser leaves these literal: a text with ] or a line break, nothing visible, or another address than the link's
    if (/[\]\n]/.test(text) || !SHOWN.test(text)) return null
    if (/^(https?:\/\/|www\.)/i.test(text) && lowerScheme(text) !== lowerScheme(url)) return null
    ins = `[${text}](${url})`
  } else {
    a = b = start
    // a bare address links only after a space or at the start, and the parser trims closing punctuation
    ins = /[.,;:!?]$/.test(url) ? `[${url}](${url})` : url
    pad = [a > 0 && !WS.test(value[a - 1] ?? '') ? ' ' : '', b < value.length && !WS.test(value[b] ?? '') ? ' ' : '']
  }
  const next = value.slice(0, a) + pad[0] + ins + pad[1] + value.slice(b)
  if (next.length > max) return null
  const caret = a + pad[0].length + ins.length
  return { value: next, start: caret, end: caret }
}

// Sentinels (private-use characters) go into the line at the selection; the parse tree then tells which marks wrap them.
const OPEN = '\ue001'
const CLOSE = '\ue000'
const pathTo = (nodes: Node[], ch: string, acc: Node[]): Node[] | null => {
  for (const nd of nodes) {
    if (typeof nd === 'string') { if (nd.includes(ch)) return acc } else {
      const r = pathTo(nd.children ?? [], ch, [...acc, nd])
      if (r) return r
    }
  }
  return null
}

export function activeMarks (value: string, start: number, end: number): { b: boolean, i: boolean, s: boolean } {
  const none = { b: false, i: false, s: false }
  if (value.slice(start, end).includes('\n')) return none
  const ls = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
  const nl = value.indexOf('\n', end)
  const line = value.slice(ls, nl < 0 ? value.length : nl)
  const s = start - ls
  const e = end - ls
  const block = (parseNote(line.slice(0, s) + OPEN + line.slice(s, e) + CLOSE + line.slice(e)) as unknown as Array<{ type: string, children?: Node[], items?: Node[][] }>)[0]
  const kids = block?.type === 'ul' ? block.items?.[0] : block?.children
  const p1 = pathTo(kids ?? [], OPEN, [])
  const p2 = pathTo(kids ?? [], CLOSE, [])
  if (!p1 || !p2) return none
  // one mark node holds both ends: "**a** **b**" cut from a to b is two bold runs, not one
  const both = (t: string): boolean => p1.some(nd => typeof nd !== 'string' && nd.type === t && p2.includes(nd))
  return { b: both('b'), i: both('i'), s: both('s') }
}

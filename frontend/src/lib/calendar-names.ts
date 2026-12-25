// The month calendar with each workout's name on its day (#1713): what of a name fits a day's cell,
// and the choice between names and the plain dots, kept on this device. A cell is some 34 px wide on
// a 320 px phone, so a name is laid out in words first and shortened only when it has to be:
// "Upper Body A" is Upper / Body A where that fits, else Upper / A, since the last short word is what
// tells two such days apart. The whole name is always in the day's label and one tap away.
export type Measure = (text: string) => number

const FONT_PX = 11
/** A rough width for a browser that cannot measure text: wide scripts a full em, the rest by class. */
export const roughWidth = (text: string, px: number = FONT_PX): number => [...text].reduce((n, ch) =>
  n + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 1 : /[ .,'’:;|iljtfr1()]/.test(ch) ? 0.32 : /[mwMW]/.test(ch) ? 0.85 : /[A-Z]/.test(ch) ? 0.68 : 0.55), 0) * px

// Letters as they are read: a Thai or Hindi vowel sign stays with its letter.
const letters = (word: string): string[] => {
  try { return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word)].map(s => s.segment) } catch { return [...word] }
}
const SPACELESS = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/

/**
 * The lines a name takes in `room` px, at most `lines` of them; [] when not even two letters fit
 * (the caller shows its dot then). `width` measures a text.
 */
export function nameLines(name: string, room: number, { lines = 2, width = roughWidth }: { lines?: number; width?: Measure } = {}): string[] {
  const fits = (s: string) => width(s) <= room
  const words = String(name || '').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w))
  const first = words[0]
  if (!first) return []
  const cut = (word: string): string => {
    const ls = letters(word)
    for (let n = ls.length - 1; n > 0; n--) { const s = ls.slice(0, n).join('') + '…'; if (fits(s)) return s }
    return ''
  }
  // Japanese and Chinese have no spaces to break at, and may break between any two characters.
  if (lines > 1 && words.length === 1 && SPACELESS.test(first) && !fits(first)) {
    const ls = letters(first)
    let n = ls.length
    while (n > 0 && !fits(ls.slice(0, n).join(''))) n--
    if (!n) return []
    const rest = ls.slice(n).join('')
    return [ls.slice(0, n).join(''), fits(rest) ? rest : cut(rest)].filter(Boolean)
  }
  const out: string[] = []
  for (const w of words) {
    const last = out[out.length - 1]
    if (last !== undefined && fits(last + ' ' + w)) out[out.length - 1] = last + ' ' + w
    else out.push(w)
  }
  if (out.length <= lines && out.every(fits)) return out
  // As many whole words from `at` on as a line holds; `more` marks the ones that are left out.
  const fill = (at: number, end: number, more: (n: number) => boolean): [string, number] => {
    for (let n = end; n > at; n--) {
      const s = words.slice(at, n).join(' ') + (more(n) ? '…' : '')
      if (fits(s)) return [s, n]
    }
    return ['', at]
  }
  const count = words.length
  const tail = words[count - 1]!
  // One line, or a short last word that takes the second: the first says when words are missing,
  // unless there is room for no more than the first word itself.
  const short = lines > 1 && count > 1 && letters(tail).length <= 3 && fits(tail)
  if (lines < 2 || count < 2 || short) {
    const end = short ? count - 1 : count
    const head = fill(0, end, n => n < end)[0] || (fits(first) ? first : cut(first))
    return head ? (short ? [head, tail] : [head]) : []
  }
  const [line, used] = fill(0, count - 1, () => false)
  const head = line || cut(first)
  if (!head) return []
  const at = line ? used : 1
  return [head, fill(at, count, n => n < count)[0] || cut(words[at]!)].filter(Boolean)
}

const KEY = 'og_cal_names'
export const calendarNames = (): boolean => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export function setCalendarNames(on: boolean): void {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY) } catch { /* private mode: it lasts as long as the page */ }
}

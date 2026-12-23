// Pure-JS helpers for Watch S4 circular-screen pairing code & server URL keyboards.
import { PAIR_ALPHABET, PAIR_CODE_LENGTH, cleanCode, cleanServer, formatCode, isValidCode } from './relay-client.js'

export var PAIR_PAGES = [
  PAIR_ALPHABET.slice(0, 16).split(''),
  PAIR_ALPHABET.slice(16, 32).split('')
]

export var URL_QUICK_CHIPS = ['.com', '.cn', '.org', '.net', '.io', ':', '/', '-', '.']

export var URL_PAGES = [
  { label: 'a-l', keys: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'] },
  { label: 'm-z', keys: ['m', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z'] },
  { label: '数字', keys: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '-'] },
  { label: '常用', keys: ['.com', '.cn', '.org', '.net', '.io', '.top', ':', '/', '_', '?', '=', '&'] }
]

export function appendPairChar (current, ch) {
  var c = cleanCode(current)
  var next = cleanCode(ch)
  if (!next) return c
  return (c + next).slice(0, PAIR_CODE_LENGTH)
}

export function backspacePair (current) {
  var c = cleanCode(current)
  return c.slice(0, Math.max(0, c.length - 1))
}

export function pairDisplay (current) {
  var c = cleanCode(current)
  return {
    raw: c,
    formatted: formatCode(c),
    length: c.length,
    complete: isValidCode(c)
  }
}

export function ensureUrlPrefix (current) {
  var s = typeof current === 'string' ? current : ''
  if (!s) return 'https://'
  return s
}

export function appendUrlText (current, text) {
  var base = typeof current === 'string' ? current : ''
  if (!text) return base
  if ((base + text).length > 160) return base
  return base + text
}

export function backspaceUrl (current) {
  var s = typeof current === 'string' ? current : ''
  if (s === 'https://' || s === 'http://') return s
  return s.slice(0, Math.max(0, s.length - 1))
}

export function toggleUrlScheme (current) {
  var s = ensureUrlPrefix(current)
  if (s.indexOf('https://') === 0) return 'http://' + s.slice(8)
  if (s.indexOf('http://') === 0) return 'https://' + s.slice(7)
  return 'https://' + s
}

export function urlPreview (current) {
  var cleaned = cleanServer(current)
  return {
    raw: typeof current === 'string' ? current : '',
    cleaned: cleaned,
    valid: !!cleaned
  }
}

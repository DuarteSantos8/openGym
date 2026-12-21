import { describe, expect, it } from 'vitest'
import { headersToText, parseHeadersText, headersOf } from './coach-headers.js'

describe('parseHeadersText', () => {
  it('reads one Name: value per line, names lower-cased the way the server stores them', () => {
    expect(parseHeadersText('x-opencode-session: 550e8400\n\n  X-Title: openGym  ')).toEqual({
      headers: { 'x-opencode-session': '550e8400', 'x-title': 'openGym' }
    })
  })
  it('a value may hold a colon', () => {
    expect(parseHeadersText('x-route: a:b:c').headers).toEqual({ 'x-route': 'a:b:c' })
  })
  it('an empty field is none', () => {
    expect(parseHeadersText('')).toEqual({ headers: null })
    expect(parseHeadersText('  \n ')).toEqual({ headers: null })
  })
  it('names the line that is not Name: value', () => {
    expect(parseHeadersText('x-ok: 1\njust text')).toEqual({ error: 'line', line: 'just text' })
    expect(parseHeadersText(': value')).toEqual({ error: 'line', line: ': value' })
    expect(parseHeadersText('x-empty:')).toEqual({ error: 'line', line: 'x-empty:' })
  })
  it('refuses what the server refuses: auth framing, transport, bad names, too many', () => {
    expect(parseHeadersText('Authorization: Bearer x')).toMatchObject({ error: 'invalid' })
    expect(parseHeadersText('Content-Type: text/plain').detail).toMatch(/reserved/)
    expect(parseHeadersText('bad name: 1')).toMatchObject({ error: 'invalid' })
    const nine = Array.from({ length: 9 }, (_, i) => `x-h${i}: v`).join('\n')
    expect(parseHeadersText(nine)).toMatchObject({ error: 'invalid' })
  })
})

describe('headersToText / headersOf', () => {
  it('round-trips a stored map', () => {
    const h = { 'x-opencode-session': 'abc', 'x-title': 'openGym' }
    expect(parseHeadersText(headersToText(h)).headers).toEqual(h)
  })
  it('reads none from nothing or a hand-edited file the validator refuses', () => {
    expect(headersToText(null)).toBe('')
    expect(headersOf({})).toBeNull()
    expect(headersOf({ headers: ['x'] })).toBeNull()
    expect(headersOf({ headers: { authorization: 'Bearer x' } })).toBeNull()
    expect(headersOf({ headers: { 'X-Title': 'og' } })).toEqual({ 'x-title': 'og' })
  })
})

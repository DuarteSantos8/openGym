import { describe, expect, it } from 'vitest'
import { COMMENT_MAX, cardSocial, withBump, cardOf, commentLength, commentLeft, canSend, authorOf, bumpersLine } from './social-feed.ts'
import type { Thread } from './social-feed.ts'

const row = (id: string, text: string, extra = {}) => ({ id, by: 'Ana', text, at: 1, ...extra })

describe('cardSocial', () => {
  it('reads the counts the feed sends', () => {
    expect(cardSocial({ social: { bumps: 3, bumped: true, comments: 2, last: row('cm_1', 'nice') } }))
      .toEqual({ bumps: 3, bumped: true, comments: 2, last: row('cm_1', 'nice') })
  })
  it('is all zero for a server without bumps and comments, or nonsense', () => {
    const none = { bumps: 0, bumped: false, comments: 0, last: null }
    expect(cardSocial({})).toEqual(none)
    expect(cardSocial(null)).toEqual(none)
    expect(cardSocial({ social: { bumps: -2, bumped: 'yes' as unknown as boolean, comments: NaN, last: { id: 3 } as unknown as null } })).toEqual(none)
  })
})

describe('withBump', () => {
  const s = { bumps: 2, bumped: false, comments: 0, last: null }
  it('adds yours and takes it back', () => {
    expect(withBump(s, true)).toEqual({ ...s, bumps: 3, bumped: true })
    expect(withBump(withBump(s, true), false)).toEqual(s)
  })
  it('changes nothing when it is already so, and never goes below 0', () => {
    expect(withBump(s, false)).toBe(s)
    expect(withBump({ ...s, bumps: 0, bumped: true }, false).bumps).toBe(0)
  })
})

describe('cardOf', () => {
  it('the card after the sheet changed the thread: counts and the newest comment', () => {
    const th: Thread = { bumps: 1, bumped: true, bumpers: [{ me: true }], comments: [row('cm_1', 'a'), row('cm_2', 'b')], mine: false }
    expect(cardOf(th)).toEqual({ bumps: 1, bumped: true, comments: 2, last: row('cm_2', 'b') })
    expect(cardOf({ ...th, comments: [] }).last).toBe(null)
  })
})

describe('comment length', () => {
  it('counts characters of the trimmed text, as the server does', () => {
    expect(commentLength('  hi  ')).toBe(2)
    expect(commentLength('💪💪')).toBe(2)
    expect(commentLeft('x'.repeat(COMMENT_MAX))).toBe(0)
    expect(commentLeft('💪'.repeat(COMMENT_MAX + 1))).toBe(-1)
  })
  it('sends something written that fits', () => {
    expect(canSend('Strong!')).toBe(true)
    expect(canSend('   \n ')).toBe(false)
    expect(canSend('x'.repeat(COMMENT_MAX + 1))).toBe(false)
  })
})

describe('names', () => {
  it('your own comment is yours', () => {
    expect(authorOf(row('cm_1', 'a', { mine: true }), 'You')).toBe('You')
    expect(authorOf(row('cm_1', 'a'), 'You')).toBe('Ana')
    expect(authorOf({ ...row('cm_1', 'a'), by: '' }, 'You')).toBe('?')
  })
  it('who bumped: you first, at most three names, then how many more', () => {
    const more = (n: number) => `${n} more`
    expect(bumpersLine([], { you: 'You', more })).toBe('')
    expect(bumpersLine([{ name: 'Ana' }, { me: true }], { you: 'You', more })).toBe('You, Ana')
    expect(bumpersLine([{ name: 'Ana' }, { name: 'Ben' }, { name: 'Cat' }, { name: 'Dan' }, { me: true }], { you: 'You', more, join: a => a.join(' + ') }))
      .toBe('You + Ana + Ben + 2 more')
  })
})

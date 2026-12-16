import { describe, expect, it } from 'vitest'
import { misplacedLabels, supersetLabel } from './supersets.ts'

describe('misplacedLabels: one label is one run of neighbours', () => {
  it('no label, an empty one or a missing one is never misplaced', () => {
    expect(misplacedLabels([])).toEqual([])
    expect(misplacedLabels([null, '', undefined, '', null])).toEqual([])
  })

  it('neighbours with one label, and several labels each in its own run, are clean', () => {
    expect(misplacedLabels(['a', 'a', 'a'])).toEqual([])
    expect(misplacedLabels(['a', 'a', null, 'b', 'b', '', 'c'])).toEqual([])
  })

  it('every exercise past the split is named, not only the first', () => {
    expect(misplacedLabels(['a', null, 'a', 'a'])).toEqual([2, 3])
    expect(misplacedLabels(['a', 'a', 'b', 'a', 'b'])).toEqual([3, 4])
  })
})

describe('supersetLabel: a label as the tools read it', () => {
  it('nothing is the empty label', () => {
    expect(supersetLabel(undefined)).toBe('')
    expect(supersetLabel(null)).toBe('')
    expect(supersetLabel('   ')).toBe('')
  })

  it('control characters out and the ends trimmed', () => {
    expect(supersetLabel(' A\u0001B\u007f ')).toBe('a b')
  })

  it('20 characters at most, and one case', () => {
    expect(supersetLabel('Push Pair Number One Two')).toBe('push pair number one')
    expect(supersetLabel('A')).toBe(supersetLabel('a'))
  })
})

// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { WORDS, incompleteDelete, leftBehind } from './incomplete-delete.js'

/* What a person is told when the server could not remove everything with their account
   (`complete: false` and `left`, api/server.js removeAccount). The server's names are its own, in
   the third person; the sentence is the person's. */

describe('leftBehind', () => {
  it('names what stayed in the person’s own words', () => {
    expect(leftBehind(['their sharing log', 'their photos and videos'])).toEqual(['your sharing log', 'your photos and videos'])
    expect(leftBehind(['the account record'])).toEqual(['your account record'])
  })

  it('keeps a name it does not know, so nothing is ever left out', () => {
    expect(leftBehind(['something new the server said'])).toEqual(['something new the server said'])
  })

  it('answers nothing for no list', () => {
    expect(leftBehind(undefined)).toEqual([])
    expect(leftBehind(null)).toEqual([])
    expect(leftBehind('their sharing log')).toEqual([])
  })
})

describe('incompleteDelete', () => {
  it('says the delete did not finish, names what stayed and who was told', () => {
    const said = incompleteDelete(['their sharing log', 'the account record'])
    expect(said).toContain('did not finish')
    expect(said).toContain('your sharing log, your account record could not be removed')
    expect(said).toContain('server admin')
  })

  it('still says so when the server named nothing', () => {
    const said = incompleteDelete([])
    expect(said).toContain('did not finish')
    expect(said).toContain('server admin')
  })
})

// Everything this module shows a person goes through t(), so every pack needs it. The sentences
// are literals the source-string gate sees; the words in WORDS reach t() at run time, which no
// gate can see, so they are pinned here.
const packs = import.meta.glob('../locales/*.js', { eager: true })
const SAID = [
  'Your account is gone',
  'Your account is gone, but the delete did not finish: {0} could not be removed. The server admin has been told.',
  'Your account is gone, but the delete did not finish. The server admin has been told what could not be removed.'
]

describe('every locale pack', () => {
  const entries = Object.entries(packs)
  it('is loaded', () => { expect(entries.length).toBeGreaterThanOrEqual(25) })
  it.each(entries)('%s translates every word and sentence of an unfinished delete', (_path, mod) => {
    const pack = mod.default
    for (const phrase of [...SAID, ...Object.values(WORDS)]) {
      expect(Object.hasOwn(pack, phrase), phrase).toBe(true)
      expect(typeof pack[phrase], phrase).toBe('string')
      expect(pack[phrase].trim(), phrase).not.toBe('')
      expect(pack[phrase], phrase).not.toBe(phrase)
    }
    expect(pack[SAID[1]]).toContain('{0}')
    expect(pack[SAID[0]]).not.toContain('{0}')
    expect(pack[SAID[2]]).not.toContain('{0}')
  })
})

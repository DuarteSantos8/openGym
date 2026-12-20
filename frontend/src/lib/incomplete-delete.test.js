// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { incompleteDelete, leftBehind } from './incomplete-delete.js'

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

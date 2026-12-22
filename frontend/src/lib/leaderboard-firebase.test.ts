// Unit tests for the pure helpers in leaderboard-firebase.ts. The Firebase SDK
// is only imported inside init(), so importing this module in a test does not
// pull in the SDK or touch the network.

import { describe, expect, it } from 'vitest'
import { makeInviteCode } from './leaderboard-firebase.ts'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // Crockford base32, no lookalikes

describe('makeInviteCode', () => {
  it('defaults to a 10-char code', () => {
    expect(makeInviteCode()).toHaveLength(10)
  })

  it('honours a custom length', () => {
    expect(makeInviteCode(6)).toHaveLength(6)
    expect(makeInviteCode(16)).toHaveLength(16)
  })

  it('only uses the Crockford base32 alphabet', () => {
    const code = makeInviteCode(32)
    for (const ch of code) expect(ALPHABET).toContain(ch)
  })

  it('avoids the lookalike characters 0/O, 1/I/L, U', () => {
    // The alphabet simply does not contain them; assert over many draws.
    const many = makeInviteCode(200)
    expect(many).not.toMatch(/[OILU]/)
  })

  it('is non-deterministic between calls', () => {
    const a = makeInviteCode()
    const b = makeInviteCode()
    expect(a).not.toBe(b)
  })
})
import { describe, expect, it } from 'vitest'
import { firebaseConfig, friendsEnabled } from './leaderboard-config.ts'

// A complete env, the way Vite fills import.meta.env from .env.local.
const FULL: Record<string, string> = {
  VITE_FIREBASE_API_KEY: '***',
  VITE_FIREBASE_AUTH_DOMAIN: 'example.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'example',
  VITE_FIREBASE_STORAGE_BUCKET: 'example.firebasestorage.app',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789000',
  VITE_FIREBASE_APP_ID: '1:123456789000:web:abcdef1234567890',
}

describe('firebaseConfig', () => {
  it('returns the six web config values when all are set', () => {
    expect(firebaseConfig(FULL)).toEqual({
      apiKey: '***',
      authDomain: 'example.firebaseapp.com',
      projectId: 'example',
      storageBucket: 'example.firebasestorage.app',
      messagingSenderId: '123456789000',
      appId: '1:123456789000:web:abcdef1234567890',
    })
  })

  it('is null when one value is missing', () => {
    const partial = { ...FULL }
    delete partial.VITE_FIREBASE_PROJECT_ID
    expect(firebaseConfig(partial)).toBeNull()
  })

  it('is null for an empty env', () => {
    expect(firebaseConfig({})).toBeNull()
  })

  it('treats empty strings as missing', () => {
    const empty = { ...FULL, VITE_FIREBASE_AUTH_DOMAIN: '' }
    expect(firebaseConfig(empty)).toBeNull()
  })

  it('ignores unrelated env vars', () => {
    const noisy = { ...FULL, VITE_OTHER: 'x', NODE_ENV: 'test' }
    expect(firebaseConfig(noisy)).toEqual(firebaseConfig(FULL))
  })
})

describe('friendsEnabled', () => {
  it('is true with a full config and false without (the feature hides itself)', () => {
    expect(friendsEnabled(FULL)).toBe(true)
    expect(friendsEnabled({})).toBe(false)
    expect(friendsEnabled({ VITE_FIREBASE_API_KEY: '***' })).toBe(false)
  })
})
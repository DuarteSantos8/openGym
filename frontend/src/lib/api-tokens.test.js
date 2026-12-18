// Settings → API tokens draws its categories from a copy of api/tokens.js TOKEN_CATEGORIES (the api
// image cannot import the frontend); the two lists must agree, Daily vitals (view only) included.
import { describe, expect, it } from 'vitest'
import { TOKEN_CATEGORIES } from './api-tokens.js'
import { TOKEN_CATEGORIES as API_CATEGORIES } from '../../../api/tokens.js'

describe('token categories', () => {
  it('match the server’s, each with the same most it can reach', () => {
    expect(TOKEN_CATEGORIES).toEqual(API_CATEGORIES)
    expect(TOKEN_CATEGORIES.find(c => c.id === 'vitals')).toEqual({ id: 'vitals', max: 'view' })
  })
})

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { POLICIES } from './progression.js'

// The API cannot import the frontend, so the plan validator (api/domain/validate.js) keeps its own
// copy of the rule ids. A rule added here and not there is refused in every imported plan (N9).
const copyIn = rel => {
  const src = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const m = src.match(/const POLICIES = \[([^\]]*)\]/)
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : null
}

describe('the progression rule ids exist once, copied by hand', () => {
  it('the plan validator lists the same rules as the app', () => {
    expect(copyIn('../../../api/domain/validate.js')).toEqual(POLICIES)
  })
})

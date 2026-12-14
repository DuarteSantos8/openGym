import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { POLICIES } from './progression.js'

// The API cannot import the frontend, so the plan validator (api/domain/validate.js) and the
// Coach's payload keep their own copy of the rule ids. A rule added here and not there is stripped from every Coach plan (N9).
const copyIn = rel => {
  const src = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const m = src.match(/const POLICIES = \[([^\]]*)\]/)
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : null
}

describe('the progression rule ids exist once, copied by hand', () => {
  it('the plan validator lists the same rules as the app', () => {
    expect(copyIn('../../../api/domain/validate.js')).toEqual(POLICIES)
  })
  it('the Coach payload lists the same rules as the app', () => {
    expect(copyIn('../../../api/coach/core/payload.js')).toEqual(POLICIES)
  })
})

// The total a sum-of-reps rule aims at decides a hit in the app and in the Coach's stall count
// alike, so the Coach's copy of sumTargetOf must read the same, semicolons aside.
const bodyOf = (rel, name) => {
  const src = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const m = src.match(new RegExp('function ' + name + '\\(cfg\\) \\{\\n([\\s\\S]*?)\\n\\}'))
  return m ? m[1].replace(/;$/gm, '').replace(/\s+/g, ' ').trim() : null
}

describe('sumTargetOf exists twice, copied by hand', () => {
  it('the Coach payload aims at the same total as the app', () => {
    const app = bodyOf('./progression.js', 'sumTargetOf')
    expect(app).toBeTruthy()
    expect(bodyOf('../../../api/coach/core/payload.js', 'sumTargetOf')).toBe(app)
  })
})

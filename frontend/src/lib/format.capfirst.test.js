// QA 1.4.7 (build 86): .tag and .chip capitalised every word ("Already In", "Deine Bänder
// Hinzufügen"). The CSS is gone; labels whose words arrive lower-case go through capFirst.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { capFirst } from './format.ts'

describe('sentence case for tags and chips', () => {
  it('raises the first letter only', () => {
    expect(capFirst('already in')).toBe('Already in')
    expect(capFirst('upper arms')).toBe('Upper arms')
    expect(capFirst('Deine Bänder hinzufügen')).toBe('Deine Bänder hinzufügen')
    expect(capFirst('ézé')).toBe('Ézé')
    expect(capFirst('胸')).toBe('胸')
    expect(capFirst('')).toBe('')
    expect(capFirst(null)).toBe('')
  })
  it('.tag and .chip no longer capitalise every word', () => {
    const css = readFileSync(`${process.cwd()}/src/index.css`, 'utf8')
    const rule = sel => css.match(new RegExp(`\\n${sel.replace('.', '\\.')}\\{([^}]*)\\}`))?.[1] || ''
    expect(rule('.tag')).toContain('border-radius')
    expect(rule('.tag')).not.toContain('capitalize')
    expect(rule('.chip')).toContain('border-radius')
    expect(rule('.chip')).not.toContain('capitalize')
  })
})

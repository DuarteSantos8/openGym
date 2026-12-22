import { describe, expect, it } from 'vitest'
import { LEGAL_EMAIL, LEGAL_PAGES, inline, legalProblem, legalState, openPoints } from './legal.js'

const done = { privacy: { title: 'P', blocks: [{ p: 'Settled.' }] } }

describe('the legal pages of the hosted service', () => {
  it('stay out until a build says otherwise', () => {
    expect(legalState(undefined)).toBe(null)
    expect(legalState('')).toBe(null)
    expect(legalProblem(undefined, { production: true })).toBe(null)
  })
  it('show as a draft anywhere but in a production release', () => {
    expect(legalState('draft')).toEqual({ draft: true })
    expect(legalProblem('draft', { production: true })).toMatch(/production/)
  })
  it('cannot take effect while a point is open, and can once none is', () => {
    expect(openPoints(done)).toEqual([])
    expect(legalProblem('2027-01-31', { pages: done })).toBe(null)
    const open = { privacy: { title: 'P', blocks: [{ p: 'Up to [LAWYER: amount].' }] } }
    expect(legalProblem('2027-01-31', { pages: open })).toMatch(/1 open point/)
  })
  it('take a real date only', () => {
    for (const bad of ['', 'yes', '2027-02-30', '31.1.2027', ' 2027-01-31']) expect(legalProblem(bad, { pages: done }), bad).toMatch(/YYYY-MM-DD/)
  })
  it('say who runs the service, the law and the contact', () => {
    const text = JSON.stringify(LEGAL_PAGES)
    expect(Object.keys(LEGAL_PAGES)).toEqual(['privacy', 'terms', 'health'])
    for (const s of ['Soren Sadr', 'State of Delaware', LEGAL_EMAIL]) expect(text).toContain(s)
  })
  it('splits a line into bold, links and open points', () => {
    expect(inline('**Export.** See [atg.wa.gov](https://atg.wa.gov/x) now. [LAWYER: confirm.]')).toEqual([
      { b: 'Export.' }, ' See ', { a: 'atg.wa.gov', href: 'https://atg.wa.gov/x' }, ' now. ', { mark: '[LAWYER: confirm.]' }])
  })
})

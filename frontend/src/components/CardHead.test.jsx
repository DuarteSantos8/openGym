// @vitest-environment happy-dom
// A card that opens something (CardHead `open`): its text is one button, and the name a screen
// reader or voice control hears holds every word printed on it, in the order shown (WCAG 2.5.3,
// axe label-content-name-mismatch). The name used to be the title alone, with the eyebrow and
// subtitle as a description, so "Last workout Push day" on screen was named "Push day".
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import CardHead from './CardHead.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const render = node => act(() => root.render(node))

const buttonText = el => {
  const content = el.cloneNode(true)
  content.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove())
  return content.textContent.trim()
}
/** What is visible on the button, piece by piece (the icon is aria-hidden and has no words). */
const visible = el => [...el.querySelectorAll('.card-head-t > span')].map(s => s.textContent.trim())

describe('CardHead that opens something: its accessible name', () => {
  it('holds the eyebrow, the title and the subtitle, in the order they are shown', () => {
    render(<CardHead icon="chart" eyebrow="Last week" title="Your week" sub="3 workouts, 42 sets" open={{ onClick: () => {} }} />)
    const main = host.querySelector('.tap-main')
    expect(main.tagName).toBe('BUTTON')
    expect(visible(main)).toEqual(['Last week', 'Your week', '3 workouts, 42 sets'])
    expect(buttonText(main)).toBe('Last week Your week 3 workouts, 42 sets')
    expect(buttonText(main)).toContain(visible(main).join(' '))
    // Nothing is read twice: the words are the name, not also a description.
    expect(main.hasAttribute('aria-describedby')).toBe(false)
  })
  it('with only a title, is the title', () => {
    render(<CardHead icon="qr" title="Check in" open={{ onClick: () => {}, haspopup: 'dialog' }} />)
    const main = host.querySelector('.tap-main')
    expect(buttonText(main)).toBe('Check in')
    expect(main.getAttribute('aria-haspopup')).toBe('dialog')
    expect(main.hasAttribute('aria-describedby')).toBe(false)
  })
  it('with a title and a subtitle, has both', () => {
    render(<CardHead glyph="*" title="5 day streak" sub="Best 9" open={{ onClick: () => {} }} />)
    expect(buttonText(host.querySelector('.tap-main'))).toBe('5 day streak Best 9')
  })
  it('keeps a title id given through titleProps', () => {
    render(<CardHead eyebrow="Recap" title="Your week" titleProps={{ id: 'my-title' }} open={{ onClick: () => {} }} />)
    const main = host.querySelector('.tap-main')
    expect(document.getElementById('my-title').textContent).toBe('Your week')
    expect(buttonText(main)).toBe('Recap Your week')
  })
  it('the trailing control stays a sibling, outside the button', () => {
    render(<CardHead title="Your week" open={{ onClick: () => {} }} action={<button type="button" aria-label="Put it away">x</button>} />)
    const main = host.querySelector('.tap-main')
    expect(main.contains(host.querySelector('[aria-label="Put it away"]'))).toBe(false)
    expect(buttonText(main)).toBe('Your week')
  })
})

// axe reads the button's visible text by joining its pieces, and with nothing between the lines it
// got "At the gymCheck in", which the spaced name does not contain (seen in e2e/a11y.e2e.mjs).
describe('CardHead text', () => {
  it('has a space between its lines, so text read off it does not run the words together', () => {
    render(<CardHead eyebrow="At the gym" title="Check in" sub="Scan the code" open={{ onClick: () => {} }} />)
    expect(host.querySelector('.card-head-t').textContent).toBe('At the gym Check in Scan the code')
  })
  it('a folding card (toggle) reads the same way', () => {
    render(<CardHead eyebrow="Challenges" title="2 of 5 done" toggle={{ expanded: false, onToggle: () => {} }} />)
    expect(host.querySelector('.card-head-toggle').textContent.trim()).toBe('Challenges 2 of 5 done')
  })
})

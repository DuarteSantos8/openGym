// @vitest-environment happy-dom
// Every page off a tab has the bar a Settings page has (components/SubHead.jsx): back with the name of
// where it goes, the title in the middle, the actions at the end. Pages used to lay out their own.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import SubHead from '../components/SubHead.jsx'

const read = f => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8')
const PAGES = ['Admin', 'Assistants', 'CheckIn', 'CoachSetup', 'Community', 'History', 'Journal', 'Measurements', 'Muscles', 'Programmes',
  'ProgressPhotos', 'RoutineEdit', 'StructuralBalance', 'Tools']

describe('the bar of a page off a tab', () => {
  it.each(PAGES)('%s uses the shared one, and no header of its own', name => {
    const src = read(`./${name}.jsx`)
    expect(src).toContain('<SubHead ')
    expect(src).not.toContain('className="hdr')
  })
  it('has the classes of the Settings bar, in reading order: back, title, actions, the line below', () => {
    const el = document.createElement('div')
    el.innerHTML = renderToStaticMarkup(createElement(SubHead, { back: '/stats', onBack: () => {}, label: 'Stats', title: 'Tools', sub: 'Numbers', actions: createElement('button', null, 'More') }))
    expect([...el.querySelector('.sp-nav').children].map(x => x.className + ':' + x.textContent)).toEqual(['sp-back:Stats', 'sp-title:Tools', 'sp-acts:More', 'sp-sub:Numbers'])
    expect(el.querySelector('h1').textContent).toBe('Tools')
    expect(el.querySelector('.sp-back').dataset.back).toBe('/stats')
    expect(read('./Settings.jsx')).toMatch(/className="sp-nav"[\s\S]*className="sp-back"[\s\S]*className="sp-title"/)
  })
})

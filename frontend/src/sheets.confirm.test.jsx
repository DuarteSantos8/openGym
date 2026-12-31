// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { confirmSheet } from './sheets.jsx'
import { useUI } from './store/useUI.js'

it('a confirm breaks a long routine name instead of cutting it off at the edge (#2262)', () => {
  confirmSheet({ title: 'Undo?', message: 'Oberkörperkrafttrainingsprogramm stays' })
  const html = renderToStaticMarkup(createElement('div', null, useUI.getState().sheets.at(-1).render(() => {})))
  expect(html).toMatch(/<h3 style="[^"]*overflow-wrap:anywhere/)
  expect(html).toMatch(/<div class="muted" style="[^"]*overflow-wrap:anywhere[^"]*">Oberk/)
})

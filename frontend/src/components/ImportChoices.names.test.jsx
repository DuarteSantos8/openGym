// @vitest-environment happy-dom
// QA 1.4.7: the import's "Becomes …" line read the catalogue name lower-case, mid-sentence
// ("Becomes barbell full squat"), where every list shows it title-cased.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import ImportChoices, { freshChoices } from './ImportChoices.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { act(() => root.unmount()); host.remove() })

it('names the exercise a file name becomes the way lists show it', () => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const names = [{ key: 'squat', name: 'Squat', id: '0043', sets: 3 }]
  act(() => root.render(<ImportChoices names={names} choices={freshChoices()} setChoices={() => {}} remembered={new Set()}
    bounds={{}} notesSeen={0} effortSeen={0} onMenu={() => {}} onLibrary={() => {}} />))
  act(() => host.querySelector('.imp-choices-h').click())
  expect(host.querySelector('.imp-name .ss').textContent).toBe('Becomes Barbell Full Squat')
})

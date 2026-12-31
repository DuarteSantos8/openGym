// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { toStickyStart } from './use-stuck.js'

const at = (top, position = 'sticky') => {
  const win = { scrollY: 900, scrollTo: vi.fn(), getComputedStyle: () => ({ position, top: '50px' }) }
  toStickyStart({ current: { getBoundingClientRect: () => ({ top }) } }, { current: {} }, win)
  return win.scrollTo
}
it('from far down, the results of a new search begin right below the pinned bar', () => {
  expect(at(-600)).toHaveBeenCalledWith({ top: 250, behavior: 'instant' })
})
it('a page that is not that far down, or a bar that is not pinned, stays where it is', () => {
  expect(at(80)).not.toHaveBeenCalled()
  expect(at(-600, 'static')).not.toHaveBeenCalled()
})

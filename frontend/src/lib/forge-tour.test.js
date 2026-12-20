// @vitest-environment happy-dom
// frontend/public/forge/tour.js against a stand-in page. The public tour page reads its
// preferences live: the motion switch lives in localStorage, which another tab can change, and
// the browser can turn the data saver on while the page is open. A video that must not play is
// taken out of the page, so it stops loading and seeking.
import { beforeAll, describe, expect, it } from 'vitest'

beforeAll(async () => {
  // The script registers its listeners as it loads, so it is loaded once, here.
  await import('../../public/forge/tour.js')
})

describe('the public tour page reads its preferences live', () => {
  it('plays the video while the motion is on', () => {
    expect(document.querySelector('video')).toBeTruthy()
  })

  it('another tab turning the motion off removes the video', () => {
    localStorage.setItem('iv_forge_static', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' }))
    expect(document.querySelector('video')).toBeNull()
  })

  it('the motion coming back puts the video in the page again', () => {
    localStorage.removeItem('iv_forge_static')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: null }))
    expect(document.querySelector('video')).toBeTruthy()
  })
})

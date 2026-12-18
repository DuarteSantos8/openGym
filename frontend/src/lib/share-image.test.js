// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shareImage, saveImage, toPng } from './share-image.js'

// How a picture leaves the app: the browser's share sheet where it can share files, else a
// download. Cancelling the share sheet is the person's answer, not an error; a share that really
// fails must not swallow the picture.
const blob = () => new Blob(['png'], { type: 'image/png' })
const NAME = 'opengym-workout-2026-12-15.png'

let downloads, toast, createdUrls, revokedUrls, originalCreate, originalRevoke
const setNav = (key, value) => Object.defineProperty(navigator, key, { configurable: true, writable: true, value })

beforeEach(() => {
  downloads = []
  toast = vi.fn()
  createdUrls = []
  revokedUrls = []
  originalCreate = URL.createObjectURL
  originalRevoke = URL.revokeObjectURL
  URL.createObjectURL = vi.fn(() => { const u = `blob:test/${createdUrls.length}`; createdUrls.push(u); return u })
  URL.revokeObjectURL = vi.fn(u => { revokedUrls.push(u) })
  // A download is an anchor with a `download` name that is clicked; nothing is navigated here.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads.push({ name: this.download, href: this.getAttribute('href') }) })
})
afterEach(() => {
  vi.restoreAllMocks()
  URL.createObjectURL = originalCreate
  URL.revokeObjectURL = originalRevoke
  delete navigator.canShare
  delete navigator.share
})

describe('shareImage: the browser share sheet where it can share files', () => {
  it('hands the picture to navigator.share as a PNG file with the title, and downloads nothing', async () => {
    const share = vi.fn(async () => {})
    setNav('canShare', vi.fn(() => true))
    setNav('share', share)
    const done = await shareImage(blob(), NAME, 'Leg day', toast)
    expect(done).toBe(true)
    expect(share).toHaveBeenCalledTimes(1)
    const arg = share.mock.calls[0][0]
    expect(arg.title).toBe('Leg day')
    expect(arg.files).toHaveLength(1)
    expect(arg.files[0].name).toBe(NAME)
    expect(arg.files[0].type).toBe('image/png')
    expect(downloads).toEqual([])
    expect(toast).not.toHaveBeenCalled()
  })

  it('asks canShare about the very file it would share', async () => {
    const canShare = vi.fn(() => true)
    setNav('canShare', canShare)
    setNav('share', vi.fn(async () => {}))
    await shareImage(blob(), NAME, 'Leg day', toast)
    expect(canShare).toHaveBeenCalledTimes(1)
    expect(canShare.mock.calls[0][0].files[0].name).toBe(NAME)
  })
})

describe('shareImage: where the browser cannot share files', () => {
  it('without navigator.canShare it downloads the picture under its name and says so', async () => {
    const done = await shareImage(blob(), NAME, 'Leg day', toast)
    expect(done).toBe(true)
    expect(downloads).toEqual([{ name: NAME, href: createdUrls[0] }])
    expect(revokedUrls).toEqual(createdUrls)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('Image saved')
  })

  it('a browser that can share links but not files still downloads, and never opens a share sheet', async () => {
    const share = vi.fn(async () => {})
    setNav('canShare', vi.fn(() => false))
    setNav('share', share)
    const done = await shareImage(blob(), NAME, 'Leg day', toast)
    expect(done).toBe(true)
    expect(share).not.toHaveBeenCalled()
    expect(downloads).toHaveLength(1)
    expect(downloads[0].name).toBe(NAME)
    expect(toast).toHaveBeenCalledWith('Image saved')
  })

  it('no picture is nothing to share: false, no sheet, no download', async () => {
    const share = vi.fn(async () => {})
    setNav('canShare', vi.fn(() => true))
    setNav('share', share)
    expect(await shareImage(null, NAME, 'Leg day', toast)).toBe(false)
    expect(share).not.toHaveBeenCalled()
    expect(downloads).toEqual([])
    expect(toast).not.toHaveBeenCalled()
  })

  it('works without a toast callback', async () => {
    await expect(shareImage(blob(), NAME, 'Leg day')).resolves.toBe(true)
    expect(downloads).toHaveLength(1)
  })
})

describe('shareImage: the person dismisses the share sheet', () => {
  // The callers close their card on anything but false (ShareCard, ShareWorkout), so a dismissal
  // resolves true; what matters here is that it is neither a download nor a message.
  const dismissals = {
    'a DOMException AbortError (Chrome, Safari)': () => new DOMException('Share canceled', 'AbortError'),
    'an AbortError with another message (Firefox)': () => Object.assign(new Error('Abort due to cancellation of share.'), { name: 'AbortError' }),
    'an error that only says it was cancelled': () => new Error('The share was cancelled by the user')
  }
  for (const [label, make] of Object.entries(dismissals)) {
    it(`${label} is not an error: no download, no toast, no rejection`, async () => {
      const share = vi.fn(async () => { throw make() })
      setNav('canShare', vi.fn(() => true))
      setNav('share', share)
      const done = await shareImage(blob(), NAME, 'Leg day', toast)
      expect(done).toBe(true)
      expect(share).toHaveBeenCalledTimes(1)
      expect(downloads).toEqual([])
      expect(createdUrls).toEqual([])
      expect(toast).not.toHaveBeenCalled()
    })
  }
})

describe('shareImage: a share that really fails', () => {
  const failures = {
    'the browser refusing the share (NotAllowedError)': () => Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }),
    'a share it cannot build (TypeError)': () => new TypeError('Invalid share data'),
    'a share sheet that is not there (DataError)': () => Object.assign(new Error('Share failed'), { name: 'DataError' })
  }
  for (const [label, make] of Object.entries(failures)) {
    it(`${label} does not lose the picture: it is downloaded and the person is told`, async () => {
      const share = vi.fn(async () => { throw make() })
      setNav('canShare', vi.fn(() => true))
      setNav('share', share)
      const done = await shareImage(blob(), NAME, 'Leg day', toast)
      expect(done).toBe(true)
      expect(share).toHaveBeenCalledTimes(1)
      expect(downloads).toEqual([{ name: NAME, href: createdUrls[0] }])
      expect(revokedUrls).toEqual(createdUrls)
      expect(toast).toHaveBeenCalledWith('Image saved')
    })
  }

  it('a canShare that promises files but a share that does not exist falls back to the download', async () => {
    setNav('canShare', vi.fn(() => true))
    const done = await shareImage(blob(), NAME, 'Leg day', toast)
    expect(done).toBe(true)
    expect(downloads).toHaveLength(1)
    expect(toast).toHaveBeenCalledWith('Image saved')
  })
})

describe('saveImage: a download, never the share sheet', () => {
  it('downloads under the name and says so, even where the browser can share files', async () => {
    const share = vi.fn(async () => {})
    setNav('canShare', vi.fn(() => true))
    setNav('share', share)
    const done = await saveImage(blob(), NAME, 'Leg day', toast)
    expect(done).toBe(true)
    expect(share).not.toHaveBeenCalled()
    expect(downloads).toEqual([{ name: NAME, href: createdUrls[0] }])
    expect(revokedUrls).toEqual(createdUrls)
    expect(toast).toHaveBeenCalledWith('Image saved')
  })

  it('no picture is false and downloads nothing', async () => {
    expect(await saveImage(null, NAME, 'Leg day', toast)).toBe(false)
    expect(downloads).toEqual([])
    expect(toast).not.toHaveBeenCalled()
  })
})

// Chrome encodes a toBlob PNG only in idle time, so on a page that gives it none the callback can
// come a second (or, in the headless shell, about seven) later, and the share sheet sits on an
// empty preview with both buttons off. toPng must not wait on that.
describe('toPng: a picture that does not wait on idle time', () => {
  const pngUrl = 'data:image/png;base64,' + btoa('\x89PNG-bytes')
  afterEach(() => vi.useRealTimers())

  it('uses the toBlob picture when it arrives in time', async () => {
    const quick = blob()
    const canvas = { toBlob: cb => setTimeout(() => cb(quick), 5), toDataURL: vi.fn(() => pngUrl) }
    expect(await toPng(canvas)).toBe(quick)
    expect(canvas.toDataURL).not.toHaveBeenCalled()
  })

  it('encodes the picture itself when toBlob is held back, and ignores the late callback', async () => {
    vi.useFakeTimers()
    let late
    const canvas = { toBlob: cb => { late = cb }, toDataURL: vi.fn(() => pngUrl) }
    const result = toPng(canvas)
    await vi.advanceTimersByTimeAsync(400)
    const got = await result
    expect(got).toBeInstanceOf(Blob)
    expect(got.type).toBe('image/png')
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(Uint8Array.from('\x89PNG-bytes', c => c.charCodeAt(0)))
    late(blob())
    expect(canvas.toDataURL).toHaveBeenCalledTimes(1)
  })

  it('resolves to null, so the sheet says it could not create the image, when no encoder works', async () => {
    vi.useFakeTimers()
    const canvas = { toBlob: () => {}, toDataURL: () => { throw new Error('tainted') } }
    const result = toPng(canvas)
    await vi.advanceTimersByTimeAsync(400)
    expect(await result).toBe(null)
    expect(await toPng({ toBlob: () => { throw new Error('no') }, toDataURL: () => 'data:,' })).toBe(null)
  })
})

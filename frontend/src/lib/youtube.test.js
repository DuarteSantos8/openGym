import { describe, it, expect } from 'vitest'
import { youtubeId, youtubeLinks, youtubeTimes } from './youtube.js'

describe('YouTube exercise links', () => {
  it('accepts only known hosts and complete video IDs', () => {
    for (const url of ['https://youtu.be/99QhMQoxmOk', 'youtube.com/watch?v=99QhMQoxmOk', 'https://m.youtube.com/shorts/99QhMQoxmOk', 'https://www.youtube-nocookie.com/embed/99QhMQoxmOk']) {
      expect(youtubeId(url)).toBe('99QhMQoxmOk')
    }
    for (const url of ['https://youtube.com.evil.test/watch?v=99QhMQoxmOk', 'javascript:alert(1)', 'https://user@youtube.com/watch?v=99QhMQoxmOk', 'https://youtube.com:8443/watch?v=99QhMQoxmOk', 'https://youtube.com/playlist?list=99QhMQoxmOk', 'https://youtu.be/x', null]) expect(youtubeId(url)).toBeNull()
  })
  it('reads where to start and stop, as plain seconds or 1m30s (#1430)', () => {
    const at = q => youtubeTimes('https://www.youtube.com/watch?v=99QhMQoxmOk' + q)
    expect(at('&t=620s')).toEqual({ start: 620 })
    expect(at('&t=620')).toEqual({ start: 620 })
    expect(at('&t=1m30s')).toEqual({ start: 90 })
    expect(at('&t=1h2m3s')).toEqual({ start: 3723 })
    expect(at('&start=10&end=25')).toEqual({ start: 10, end: 25 })
    expect(at('&end=1m')).toEqual({ end: 60 })
    expect(youtubeTimes('youtu.be/99QhMQoxmOk?si=abc&t=75')).toEqual({ start: 75 })
  })
  it('ignores a time it cannot read, and an end that is not after the start', () => {
    const at = q => youtubeTimes('https://youtu.be/99QhMQoxmOk' + q)
    for (const q of ['', '?t=', '?t=0', '?t=-5', '?t=1.5', '?t=1e3', '?t=10:20', '?t=30s1m', '?t=5%26autoplay=0', '?t=99999', '?start=x&end=y', '?t=%20620']) expect(at(q)).toEqual({})
    expect(at('?t=90&end=90')).toEqual({ start: 90 })
    expect(at('?t=90&end=30')).toEqual({ start: 90 })
    expect(youtubeTimes('https://example.org/?t=90')).toEqual({})
    expect(youtubeTimes(null)).toEqual({})
  })
  it('keeps two parts of one video apart, and the same part once', () => {
    const v = 'https://youtu.be/99QhMQoxmOk'
    expect(youtubeLinks(`Setup ${v}?t=30 mistakes ${v}?t=200 again ${v}?start=30`)).toEqual([v + '?start=30', v + '?t=200'])
  })
  it('extracts and deduplicates video references without treating other links as embeds', () => {
    expect(youtubeLinks('Squat: https://www.youtube.com/watch?v=99QhMQoxmOk; same: https://youtu.be/99QhMQoxmOk\nOther: https://example.org')).toEqual(['https://youtu.be/99QhMQoxmOk'])
  })
})

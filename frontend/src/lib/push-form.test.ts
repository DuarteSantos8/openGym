import { describe, expect, it } from 'vitest'
import { formRefused, pushForms, pushInit, rememberForm, rememberedForm, REFUSED_MS } from './push-form.ts'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } } }

describe('how the sync push carries the profile (#1947)', () => {
  it('offers only what the server says it takes', () => {
    expect(pushForms(null)).toEqual(['json'])
    expect(pushForms({ gzip_body: true })).toEqual(['gzip', 'json'])
    expect(pushForms({ gzip_body: true, raw_body: true })).toEqual(['gzip', 'json', 'raw'])
    expect(pushForms({ gzip_body: true, raw_body: true }, 'raw')).toEqual(['raw'])
    // Remembered from a server that has since gone back a version: it does not know raw.
    expect(pushForms({ gzip_body: true }, 'raw')).toEqual(['gzip', 'json'])
  })

  it('sends raw as a type a firewall does not take apart and an older app never sent', () => {
    expect(pushInit('raw', '{}')).toEqual({ method: 'PUT', body: '{}', headers: { 'Content-Type': 'application/octet-stream' } })
    expect(pushInit('gzip', '{}')).toEqual({ method: 'PUT', body: '{}', gzip: true })
    expect(pushInit('json', '{}')).toEqual({ method: 'PUT', body: '{}' })
  })

  it('tells a refused form from a refusal, a slow line and a sign-in', () => {
    expect(formRefused({ status: 403, data: {} }, 'json')).toBe('refused')
    expect(formRefused({ status: 406, data: {} }, 'gzip')).toBe('refused')
    expect(formRefused({}, 'json')).toBe('silent')
    expect(formRefused({ code: 'timeout' }, 'json')).toBe(null)
    expect(formRefused({ status: 403, data: { error: 'cross-origin request refused' } }, 'gzip')).toBe(null)
    expect(formRefused({ status: 400, data: { error: 'invalid gzip' } }, 'gzip')).toBe('refused')
    expect(formRefused({ status: 400, data: { error: 'invalid json' } }, 'json')).toBe(null)
    for (const status of [401, 407, 409, 413, 429, 500, 502]) expect(formRefused({ status, data: {} }, 'json')).toBe(null)
  })

  it('remembers what got through, for that server and for a while', () => {
    const s = mem()
    rememberForm('https://a', 'raw', REFUSED_MS, 1000, s)
    expect(rememberedForm('https://a', 2000, s)).toBe('raw')
    expect(rememberedForm('https://b', 2000, s)).toBe(null)
    expect(rememberedForm('https://a', 1000 + REFUSED_MS, s)).toBe(null)
    expect(rememberedForm('https://a', -1, s)).toBe(null)   // a clock set back: asked again
  })
})

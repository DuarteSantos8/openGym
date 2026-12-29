// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import * as s from './coach-local-session.js'

beforeEach(() => localStorage.clear())

describe('the phone BYOK session (localStorage JSONL)', () => {
  it('writes a session_meta line, appends a turn, and reads it back for the model and the UI', () => {
    s.localSessionTurnStart({ turnId: 't1', kind: 'ask', model: 'm', lang: 'en', payload: { question: 'hi?' } })
    s.localSessionTranscript({ type: 'message', role: 'assistant', text: 'hello' }, 't1')
    s.localSessionUiMessage({ role: 'coach', kind: 'applied', text: 'Applied' })
    expect(s.localSessionLines()[0].type).toBe('session_meta')
    expect(s.localSessionModel().map(m => m.text)).toEqual(['hi?', 'hello'])
    expect(s.localSessionUi().some(x => x.kind === 'applied')).toBe(true)
  })

  it('a compacted boundary hides everything at or below it; reset clears the session', () => {
    s.localSessionTurnStart({ turnId: 't1', kind: 'ask', model: 'm', lang: 'en', payload: { question: 'old' } })
    const upTo = Math.max(...s.localSessionLines().map(l => l.ordinal))
    s.localSessionCompactedRecord(upTo, 'summary')
    s.localSessionTurnStart({ turnId: 't2', kind: 'ask', model: 'm', lang: 'en', payload: { question: 'new' } })
    expect(s.localSessionModel().map(m => m.text)).toEqual(['new'])
    expect(s.localSessionCompacted().summary).toBe('summary')
    s.localSessionReset()
    expect(s.localSessionLines()).toEqual([])
  })
})

describe('importing the old synced chat (1.4.7)', () => {
  it('imports once, before the session has a conversation of its own', () => {
    const chat = [
      { id: 'a', at: 1, role: 'user', kind: 'text', text: 'hello' },
      { id: 'b', at: 2, role: 'coach', kind: 'text', text: 'hi there' },
      { id: 'c', at: 3, role: 'coach', kind: 'applied', text: 'Applied' }
    ]
    expect(s.localSessionImportChat(chat)).toBe(true)
    expect(s.localSessionModel().map(m => [m.role, m.text])).toEqual([['user', 'hello'], ['coach', 'hi there']])
    expect(s.localSessionUi().some(m => m.kind === 'applied')).toBe(true)
    expect(s.localSessionImportChat(chat)).toBe(false)
    expect(s.localSessionModel().filter(m => m.text === 'hello')).toHaveLength(1)
  })

  it('refuses to import over a session that already has a turn', () => {
    s.localSessionTurnStart({ turnId: 't1', kind: 'ask', model: 'm', lang: 'en', payload: { question: 'asked here' } })
    expect(s.localSessionImportChat([{ id: 'a', at: 1, role: 'user', kind: 'text', text: 'old' }])).toBe(false)
    expect(s.localSessionModel().map(m => m.text)).toEqual(['asked here'])
  })
})

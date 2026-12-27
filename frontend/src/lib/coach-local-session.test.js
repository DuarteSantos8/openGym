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

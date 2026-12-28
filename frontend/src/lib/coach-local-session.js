/* The phone's own Coach session (BYOK, no server): the same JSONL as api/coach/core/session.js,
 * kept in localStorage. api/coach/sessions.js is its server counterpart; this is the phone-sized
 * one — a single `kind: "coach"` session, no archive, no trim. */
import {
  SESSION_VERSION, SESSION_TYPES as T, parseSession, latestCompacted, modelEntries, uiEntries,
  worldStateOf, worldStateRow, transcriptRow
} from '../../../api/coach/core/session.js'

const KEY = 'gym_coach_session'
// Bumped by localSessionReset (a sign-out, an account switch): an in-flight BYOK job checks this
// before writing, so a reply for the previous account cannot land in the next one's session.
let gen = 0
export const localSessionGen = () => gen
const read = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
const write = text => { try { localStorage.setItem(KEY, text) } catch { /* quota */ } }

export function localSessionLines() { return parseSession(read()) }
export function localSessionModel() { return modelEntries(localSessionLines()) }
export function localSessionUi() { return uiEntries(localSessionLines()) }
export function localSessionCompacted() {
  const c = latestCompacted(localSessionLines())
  return c && c.summary ? { upTo: c.upTo, summary: c.summary } : null
}
export function localSessionReset() { gen++; try { localStorage.removeItem(KEY) } catch { /* nothing */ } }

/** Append rows `{type, payload}`; writes the session_meta line on first use. */
export function localSessionAppend(rows) {
  let text = read()
  if (!text) {
    const now = new Date().toISOString()
    text = JSON.stringify({
      timestamp: now, ordinal: 0, type: T.META,
      payload: { session_id: 'local', kind: 'coach', created_at: now, v: SESSION_VERSION }
    }) + '\n'
  }
  let ord = 0
  for (const l of parseSession(text)) if (Number.isFinite(l.ordinal)) ord = Math.max(ord, l.ordinal)
  let out = ''
  for (const r of rows) {
    ord += 1
    out += JSON.stringify({ timestamp: new Date().toISOString(), ordinal: ord, type: r.type, payload: r.payload }) + '\n'
  }
  write(text + (text.endsWith('\n') ? '' : '\n') + out)
}

/** Import the old synced chat (`S.coach.chat`, 1.4.7) into this device's session, once: only
 *  while the session has no conversation of its own. Same mapping as the server's
 *  importCoachChat — text lines as response_item, the rest as ui_message rows. */
export function localSessionImportChat(chat) {
  if (!Array.isArray(chat) || !chat.length) return false
  if (localSessionLines().some(l => l.type !== T.META)) return false
  const rows = []
  for (const m of chat) {
    if (!m || typeof m !== 'object') continue
    const at = Number.isFinite(m.at) ? m.at : Date.now()
    if (m.role === 'user' && m.kind === 'text' && typeof m.text === 'string' && m.text.trim()) {
      rows.push({ type: T.ITEM, payload: { id: m.id || ('u-' + at + '-' + rows.length), turn_id: 'import-' + (m.id || at), type: 'message', role: 'user', content: [{ type: 'input_text', text: m.text }], at, kind: 'text' } })
    } else if (m.role === 'coach' && (m.kind === 'text' || m.kind === 'nochange') && typeof m.text === 'string' && m.text.trim()) {
      rows.push({
        type: T.ITEM,
        payload: {
          id: m.id || ('a-' + at + '-' + rows.length), turn_id: 'import-' + (m.id || at), type: 'message', role: 'assistant',
          content: [{ type: 'output_text', text: m.text }], at, kind: m.kind,
          ...(Array.isArray(m.actions) && m.actions.length ? { actions: m.actions.slice(0, 6) } : {}),
          ...(Array.isArray(m.sources) && m.sources.length ? { sources: m.sources.slice(0, 8) } : {})
        }
      })
    } else {
      rows.push({ type: T.UI, payload: { ...m } })
    }
  }
  if (!rows.length) return false
  localSessionAppend(rows)
  return true
}

/** The turn's context, world state and user line — written before the loop runs (as the server's
 *  execute() does). `turnId` names the turn; nothing is written when the text is empty. */
export function localSessionTurnStart({ turnId, kind, model, lang, payload }) {
  const prev = worldStateOf(localSessionLines())
  const rows = [{ type: T.TURN, payload: { turn_id: turnId, task: kind, model: model || null, lang: lang || null } }]
  if (!prev) rows.push({ type: T.WORLD, payload: { full: true, state: payload } })
  else {
    const row = worldStateRow(prev, payload)
    if (row) rows.push({ type: T.WORLD, payload: row })
  }
  const userText = kind === 'ask' ? (payload.question || '') : (payload.userNote || '')
  if (userText) rows.push({
    type: T.ITEM,
    payload: { id: 'u-' + turnId, turn_id: turnId, type: 'message', role: 'user', content: [{ type: 'input_text', text: userText }], at: Date.now(), kind: 'text' }
  })
  localSessionAppend(rows)
}

export function localSessionTranscript(item, turnId) {
  const row = transcriptRow(item, turnId)
  if (row) localSessionAppend([row])
}

export function localSessionCompactedRecord(upTo, summary) {
  localSessionAppend([{ type: T.COMPACTED, payload: { up_to: upTo, summary } }])
}

export function localSessionUiMessage(entry) {
  const id = entry && entry.id ? String(entry.id) : 'ui_' + Math.random().toString(36).slice(2, 12)
  // The same line may have just been imported from the state chat it was optimistically written
  // to: one id, one row.
  if (localSessionLines().some(l => l.type === T.UI && l.payload && l.payload.id === id)) return
  localSessionAppend([{
    type: T.UI,
    payload: { id, turn_id: 'ui-' + Math.random().toString(36).slice(2, 10), role: entry.role === 'user' ? 'user' : 'coach', kind: entry.kind || 'text', text: String(entry.text || ''), at: Date.now(), ...(entry.ref != null ? { ref: entry.ref } : {}) }
  }])
}

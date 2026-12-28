/* The Coach session file format: one JSONL file per conversation, shared by the server
 * (api/coach/sessions.js) and the phone's local Coach (no node: imports here).
 *
 * Every line is `{ timestamp, ordinal, type, payload }` — the codex RolloutLine envelope
 * (`protocol/src/protocol.rs`). The item types the Coach writes:
 *
 *   session_meta   the birth certificate: session_id, kind, created_at, v, app_version
 *   turn_context   one turn's task/model/lang/prompt_hash/turn_id
 *   world_state    what the model was shown as payload: { full: true, state } or { full:false, patch }
 *   response_item  what the model saw / said: message (user|assistant), function_call, function_call_output
 *   ui_message     user-visible chat lines that are not model-visible (applied, dismissed, error, …)
 *   compacted      an incremental summary of everything up to `up_to` (inclusive)
 *   title          a rename record (last one wins); only used once there are several sessions
 *
 * Readers must tolerate a half-written last line (a crash mid-append) — parseSession skips
 * anything that is not a complete JSON object with a `type`.
 */

export const SESSION_VERSION = 1;

export const SESSION_TYPES = Object.freeze({
  META: 'session_meta',
  TURN: 'turn_context',
  WORLD: 'world_state',
  ITEM: 'response_item',
  UI: 'ui_message',
  COMPACTED: 'compacted',
  TITLE: 'title'
});

/** The text of a response_item message's content array. */
export function contentText(content) {
  if (!Array.isArray(content)) return '';
  let out = '';
  for (const c of content) if (c && typeof c === 'object' && typeof c.text === 'string') out += c.text;
  return out.trim();
}

/** Parse a whole session file (or a fragment). Bad / partial lines are skipped. */
export function parseSession(text) {
  const lines = [];
  for (const raw of String(text == null ? '' : text).split('\n')) {
    const s = raw.trim();
    if (!s) continue;
    let o;
    try { o = JSON.parse(s); } catch { continue; }
    if (!o || typeof o !== 'object' || typeof o.type !== 'string' || !('payload' in o)) continue;
    lines.push(o);
  }
  // Order by ordinal; a line without one keeps its place at the end (nothing we write lacks it).
  lines.sort((a, b) => (Number.isFinite(a.ordinal) ? a.ordinal : Number.MAX_SAFE_INTEGER)
    - (Number.isFinite(b.ordinal) ? b.ordinal : Number.MAX_SAFE_INTEGER));
  return lines;
}

export function sessionMeta(lines) {
  const l = (lines || []).find(x => x.type === SESSION_TYPES.META);
  return l && l.payload && typeof l.payload === 'object' ? l.payload : null;
}

/** The last title record's value, or null. */
export function sessionTitle(lines) {
  let title = null;
  for (const l of lines || []) if (l.type === SESSION_TYPES.TITLE) {
    const t = l.payload && l.payload.title;
    if (typeof t === 'string') title = t;
  }
  return title;
}

/** The newest compacted record: { ordinal, upTo, summary } or null. */
export function latestCompacted(lines) {
  let out = null;
  for (const l of lines || []) if (l.type === SESSION_TYPES.COMPACTED) {
    const p = l.payload || {};
    out = {
      ordinal: l.ordinal,
      upTo: Number.isFinite(p.up_to) ? p.up_to : -1,
      summary: typeof p.summary === 'string' ? p.summary : '',
      at: Date.parse(l.timestamp) || 0
    };
  }
  return out;
}

/** Everything a reader may believe: lines with ordinal > compacted.up_to (the boundary is inclusive). */
export function liveLines(lines) {
  const c = latestCompacted(lines);
  const upTo = c ? c.upTo : -1;
  return (lines || []).filter(l => !Number.isFinite(l.ordinal) || l.ordinal > upTo);
}

/**
 * What the model gets as conversation history (before the current turn):
 * [{ ordinal, role: 'user'|'coach', kind: 'text', text }] — the same shape S.coach.chat
 * entries had, so conversation.js (chatHistory → splitConversation) reads them unchanged.
 * `function_call` / `function_call_output` are deliberately left out: the next turn's prompt
 * does not replay old tool traffic (it stays in the file for replay / audit).
 */
export function modelEntries(lines) {
  const out = [];
  for (const l of liveLines(lines)) {
    if (l.type !== SESSION_TYPES.ITEM) continue;
    const p = l.payload || {};
    if (p.type !== 'message') continue;
    const role = p.role === 'user' ? 'user' : p.role === 'assistant' ? 'coach' : null;
    if (!role) continue;
    const text = contentText(p.content);
    if (!text) continue;
    out.push({
      ordinal: l.ordinal,
      role, kind: 'text', text,
      ...(p.id != null ? { id: p.id } : {}),
      ...(p.at != null ? { at: p.at } : {}),
      ...(p.ref != null ? { ref: p.ref } : {})
    });
  }
  return out;
}

/**
 * What the chat screen renders: model-visible messages + ui_message rows, in ordinal order,
 * with one `kind:'compacted'` marker where the summary boundary is (the UI shows "earlier
 * messages compressed", never the summary text).
 */
export function uiEntries(lines) {
  const c = latestCompacted(lines);
  const upTo = c ? c.upTo : -1;
  const out = [];
  // One marker, at the boundary: before the first entry kept after it (a compaction record is
  // appended at the end of the file, so trusting its own ordinal would put it after turns it
  // already covers, and every earlier record would add a second marker).
  let marked = false;
  for (const l of lines || []) {
    if (l.type === SESSION_TYPES.COMPACTED) continue;
    if (Number.isFinite(l.ordinal) && l.ordinal <= upTo) continue;
    if (c && !marked) {
      marked = true;
      out.push({ id: 'compacted-' + (c.ordinal ?? ''), role: 'coach', kind: 'compacted', text: '', at: c.at || 0 });
    }
    if (l.type === SESSION_TYPES.UI) {
      const p = l.payload || {};
      out.push({ ...p, role: p.role === 'coach' ? 'coach' : 'user', kind: p.kind || 'text', text: p.text || '' });
      continue;
    }
    if (l.type !== SESSION_TYPES.ITEM) continue;
    const p = l.payload || {};
    if (p.type !== 'message') continue;
    const role = p.role === 'user' ? 'user' : p.role === 'assistant' ? 'coach' : null;
    if (!role) continue;
    const text = contentText(p.content);
    if (!text) continue;
    out.push({
      ...(p.id != null ? { id: p.id } : {}),
      role, kind: 'text', text,
      ...(p.at != null ? { at: p.at } : {}),
      ...(p.turn_id != null ? { turn_id: p.turn_id } : {}),
      ...(p.ref != null ? { ref: p.ref } : {}),
      ...(Array.isArray(p.actions) && p.actions.length ? { actions: p.actions } : {}),
      ...(Array.isArray(p.sources) && p.sources.length ? { sources: p.sources } : {})
    });
  }
  // Everything live was compacted away: the boundary is still shown.
  if (c && !marked) out.push({ id: 'compacted-' + (c.ordinal ?? ''), role: 'coach', kind: 'compacted', text: '', at: c.at || 0 });
  return out;
}

/** The world state as last written: full baseline + patches, merged. Null when none recorded. */
export function worldStateOf(lines) {
  let state = null;
  for (const l of lines || []) {
    if (l.type !== SESSION_TYPES.WORLD || !l.payload) continue;
    if (l.payload.full) state = l.payload.state || null;
    else if (state) {
      const patch = l.payload.patch && typeof l.payload.patch === 'object' ? l.payload.patch : null;
      const removed = Array.isArray(l.payload.removed) ? l.payload.removed : null;
      if (!patch && !removed) continue;
      const next = { ...state, ...(patch || {}) };
      for (const k of removed || []) delete next[k];
      state = next;
    }
  }
  return state;
}

/** Top-level key diff of a payload against the recorded world state; null when unchanged.
 *  `patch` holds the keys that changed or appeared; `removed` the keys the payload no longer
 *  has (an ask's `today` is only there while a workout is running). */
export function worldStateDiff(prev, next) {
  if (!prev || typeof prev !== 'object') return null;
  const patch = {};
  let changed = false;
  for (const k of Object.keys(next || {})) {
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) { patch[k] = next[k]; changed = true; }
  }
  const removed = Object.keys(prev).filter(k => !next || !Object.prototype.hasOwnProperty.call(next, k));
  return changed || removed.length ? { patch, removed } : null;
}

/** The `world_state` row payload for `next` after `prev`, or null when nothing changed. */
export function worldStateRow(prev, next) {
  const d = worldStateDiff(prev, next);
  if (!d) return null;
  return {
    full: false,
    ...(Object.keys(d.patch).length ? { patch: d.patch } : {}),
    ...(d.removed.length ? { removed: d.removed } : {})
  };
}

/**
 * One transcript item (what core/agent.js reports through `onTranscript`) as a session row.
 * Shared by the server (api/coach/jobs.js) and the phone's BYOK Coach (lib/coach-local.js).
 */
export function transcriptRow(item, turnId) {
  if (!item || typeof item !== 'object') return null;
  if (item.type === 'function_call') {
    return { type: SESSION_TYPES.ITEM, payload: { type: 'function_call', call_id: item.call_id, name: item.name, arguments: item.arguments, turn_id: turnId } };
  }
  if (item.type === 'function_call_output') {
    return { type: SESSION_TYPES.ITEM, payload: { type: 'function_call_output', call_id: item.call_id, output: item.output, turn_id: turnId } };
  }
  if (item.type === 'message' && item.text) {
    return {
      type: SESSION_TYPES.ITEM,
      payload: {
        id: 'a-' + turnId, turn_id: turnId, type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: item.text }], at: Date.now(), kind: 'text',
        ...(Array.isArray(item.actions) && item.actions.length ? { actions: item.actions.slice(0, 6) } : {}),
        ...(Array.isArray(item.sources) && item.sources.length ? { sources: item.sources.slice(0, 8) } : {})
      }
    };
  }
  return null;
}

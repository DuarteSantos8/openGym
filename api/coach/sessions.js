/* The Coach's sessions on disk: one JSONL file per conversation, under DATA_DIR/sessions/<uid>/.
 *
 * The file format lives in core/session.js (shared with the phone). This module is the server
 * side: the session id lookup, the append + trim/archive/cleanup machinery, and the one-time
 * import of the old `S.coach.chat` history.
 *
 * There is no index file: listing scans the directory (at most 50 files) for the first line's
 * session_meta, the tail's timestamp and preview. With no shared index there is no cross-session
 * write to race on. Everything here is synchronous (like the rest of the Coach's file code), so
 * inside Node's single thread one append cannot interleave another.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';
import {
  SESSION_VERSION, SESSION_TYPES as T, parseSession, sessionMeta, sessionTitle,
  latestCompacted, modelEntries, uiEntries, contentText, worldStateOf, worldStateDiff, worldStateRow, transcriptRow
} from './core/session.js';
import { chatHistory, digestConversation, CONVERSATION_SUMMARY_TOKENS } from './core/conversation.js';
import { estimateTokens } from './core/context-window.js';

const DATA = process.env.DATA_DIR || '/data';
const SESSIONS_DIR = path.join(DATA, 'sessions');

export const TRIM_BYTES = 5 * 1024 * 1024;
export const TRIM_KEEP_RATIO = 0.3;
export const MAX_ACTIVE = 50;
export const ARCHIVED_DAYS = 20;

const safe = s => String(s == null ? '' : s).replace(/[^a-zA-Z0-9_-]/g, '');
const userDir = uid => path.join(SESSIONS_DIR, safe(uid));
const archivedDir = uid => path.join(userDir(uid), 'archived');
const trashDir = uid => path.join(userDir(uid), 'trash');
const fileOf = (uid, sid) => path.join(userDir(uid), safe(sid) + '.jsonl');
const archivedFileOf = (uid, sid) => path.join(archivedDir(uid), safe(sid) + '.jsonl');

const APP_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || null; }
  catch { return null; }
})();

/* A generation counter per uid: forget() bumps it, and a job that started before checks it
 * before writing so a late append cannot bring the deleted session back (FR-51). */
const generation = new Map();
export const generationOf = uid => generation.get(safe(uid)) || 0;

// Set by the job runner (api/coach/jobs.js): whether this session has a job queued or running.
// A running job holds ordinals from the file it read; trimming renumbers them underneath it.
let busyCheck = null;
export function setBusyCheck(fn) { busyCheck = typeof fn === 'function' ? fn : null; }
const isBusy = (uid, sid) => { try { return !!(busyCheck && busyCheck(uid, sid)); } catch { return false; } };

const newId = () => 'ses_' + crypto.randomBytes(9).toString('hex');
const nowISO = () => new Date().toISOString();

/** Parse the file if it exists; null otherwise. */
export function readSession(uid, sid) {
  const file = fileOf(uid, sid);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const lines = parseSession(text);
  return { id: sid, path: file, lines, meta: sessionMeta(lines), title: sessionTitle(lines) };
}

/** The highest ordinal on disk (tail read — the file can be MBs; fall back to the whole file). */
function lastOrdinalOf(file) {
  let st;
  try { st = fs.statSync(file); } catch { return 0; }
  if (!st.size) return 0;
  const n = Math.min(st.size, 32 * 1024);
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(n);
    try { fs.readSync(fd, buf, 0, n, st.size - n); } finally { fs.closeSync(fd); }
    const parts = buf.toString('utf8').split('\n');
    for (let i = parts.length - 1; i >= 0; i--) {
      const s = parts[i].trim();
      if (!s) continue;
      try { const o = JSON.parse(s); if (Number.isFinite(o.ordinal)) return o.ordinal; } catch { /* partial line */ }
    }
  } catch { /* fall through to the full read */ }
  try {
    let m = 0;
    for (const l of parseSession(fs.readFileSync(file, 'utf8'))) if (Number.isFinite(l.ordinal)) m = Math.max(m, l.ordinal);
    return m;
  } catch { return 0; }
}

/** One JSONL line for the codex-shaped envelope. */
function toLine(row, ordinal, timestamp) {
  return JSON.stringify({ timestamp: timestamp || nowISO(), ordinal, type: row.type, payload: row.payload ?? {} });
}

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }

/** Create a fresh session file with its session_meta line. */
export function create(uid, { kind, id = null, extra = {}, chatImport = null } = {}) {
  const sid = id || newId();
  ensureDir(userDir(uid));
  const createdAt = nowISO();
  const meta = {
    session_id: sid,
    kind,
    created_at: createdAt,
    v: SESSION_VERSION,
    ...(APP_VERSION ? { app_version: APP_VERSION } : {}),
    ...(chatImport ? { imported_from_chat: true } : {}),
    ...extra
  };
  const lines = [toLine({ type: T.META, payload: meta }, 0, createdAt)];
  if (chatImport && chatImport.length) {
    let i = 0;
    for (const row of chatImport) lines.push(toLine(row, ++i, row.timestamp || createdAt));
  }
  atomicWrite(fileOf(uid, sid), lines.join('\n') + '\n', 0o600);
  try { cleanup(uid); } catch { /* lazy cleanup never fails a write */ }
  return sid;
}

/** Read a slice of a file without loading the whole thing (list() over 50 x 5 MB files). */
function readSlice(file, start, length) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, Math.min(start, size));
    const len = Math.max(0, Math.min(length, size - from));
    const buf = Buffer.alloc(len);
    if (len) fs.readSync(fd, buf, 0, len, from);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

/** All sessions in the active (or archived) directory, newest first. */
export function list(uid, { archived = false } = {}) {
  const dir = archived ? archivedDir(uid) : userDir(uid);
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.jsonl')); } catch { return []; }
  const out = [];
  for (const name of names) {
    const f = path.join(dir, name);
    let st;
    try { st = fs.statSync(f); } catch { continue; }
    if (!st.size) continue;
    // Head: the session_meta line. Tail: the last line's timestamp, the last message for the
    // preview and the newest title record (within the tail; titles are append records).
    const head = readSlice(f, 0, Math.min(4096, st.size));
    const nl = head.indexOf('\n');
    const firstLine = nl >= 0 ? head.slice(0, nl) : head;
    let meta = null;
    try { const o = JSON.parse(firstLine); if (o && o.type === T.META) meta = o.payload; } catch { /* corrupt head */ }
    if (!meta) continue;
    const tail = readSlice(f, Math.max(0, st.size - 16384), 16384);
    let updatedAt = null, preview = '', title = null;
    for (const s of tail.split('\n').reverse()) {
      const t = s.trim();
      if (!t) continue;
      let o; try { o = JSON.parse(t); } catch { continue; }
      if (!updatedAt && typeof o.timestamp === 'string') updatedAt = o.timestamp;
      if (!preview && o.type === T.ITEM && o.payload && o.payload.type === 'message' && o.payload.role !== 'user') {
        preview = String(contentText(o.payload.content) || '').slice(0, 120);
      }
      if (!preview && o.type === T.UI && o.payload && o.payload.kind === 'text') preview = String(o.payload.text || '').slice(0, 120);
      if (!title && o.type === T.TITLE && o.payload && typeof o.payload.title === 'string') title = o.payload.title;
      if (updatedAt && preview && title) break;
    }
    // A trimmed file rewrites its title right after the summary, at the top of the file.
    if (title == null) {
      for (const s of head.split('\n')) {
        let o; try { o = JSON.parse(s.trim()); } catch { continue; }
        if (o.type === T.TITLE && o.payload && typeof o.payload.title === 'string') title = o.payload.title;
      }
    }
    out.push({
      id: meta.session_id || name.replace(/\.jsonl$/, ''),
      kind: meta.kind || null,
      title,
      createdAt: meta.created_at || null,
      updatedAt: updatedAt || meta.created_at || null,
      preview,
      archived: !!archived
    });
  }
  out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return out;
}

/** The single coach session for this profile, created on first use (synchronous on purpose). */
export function getOrCreateCoach(uid) {
  const coach = list(uid).find(s => s.kind === 'coach');
  if (coach) return coach.id;
  return create(uid, { kind: 'coach' });
}

/** Append rows `{type, payload}` to a session; assigns timestamp + ordinal. */
export function append(uid, sid, rows) {
  const file = fileOf(uid, sid);
  if (!fs.existsSync(file)) return null;
  let ord = lastOrdinalOf(file);
  const out = [];
  const lines = [];
  for (const row of rows) {
    const ts = row.timestamp || nowISO();
    ord += 1;
    lines.push(toLine(row, ord, ts));
    out.push({ ordinal: ord, timestamp: ts });
  }
  if (lines.length) {
    // A crash can leave a half-written last line with no newline. Appending straight onto it
    // would make one unparseable line and swallow the row: close the fragment off first.
    let lead = '';
    try {
      const size = fs.statSync(file).size;
      if (size > 0) {
        const fd = fs.openSync(file, 'r');
        const last = Buffer.alloc(1);
        try { fs.readSync(fd, last, 0, 1, size - 1); } finally { fs.closeSync(fd); }
        if (last[0] !== 0x0a) lead = '\n';
      }
    } catch { /* treat as complete */ }
    fs.appendFileSync(file, lead + lines.join('\n') + '\n');
  }
  return out;
}

/** `readForModel(uid, sid)` — chat-shaped entries for the loop (after the compacted boundary). */
/** Whether this turn's assistant reply is already in the session (an ask's answer row). */
export function hasAnswerFor(uid, sid, turnId) {
  const s = readSession(uid, sid);
  if (!s) return false;
  return s.lines.some(l => l.type === T.ITEM && l.payload && l.payload.role === 'assistant'
    && l.payload.turn_id === turnId && contentText(l.payload.content));
}

export function modelHistory(uid, sid) {
  const s = readSession(uid, sid);
  return s ? modelEntries(s.lines) : [];
}

/** What the chat screen renders. */
export function uiHistory(uid, sid) {
  const s = readSession(uid, sid);
  return s ? uiEntries(s.lines) : [];
}

/** The latest compacted summary (`{upTo, summary}`) or null. */
export function compactedOf(uid, sid) {
  const s = readSession(uid, sid);
  const c = s ? latestCompacted(s.lines) : null;
  return c && c.summary ? { upTo: c.upTo, summary: c.summary } : null;
}

export { worldStateOf, worldStateDiff, worldStateRow } from './core/session.js';

export function appendTitle(uid, sid, title) {
  return append(uid, sid, [{ type: T.TITLE, payload: { title: String(title || '').slice(0, 120) } }]);
}

export function appendCompacted(uid, sid, upTo, summary) {
  return append(uid, sid, [{ type: T.COMPACTED, payload: { up_to: upTo, summary } }]);
}

/* ---------- archive / remove / forget ---------- */

export function archive(uid, sid) {
  const from = fileOf(uid, sid), to = archivedFileOf(uid, sid);
  if (!fs.existsSync(from)) return false;
  ensureDir(archivedDir(uid));
  fs.renameSync(from, to);
  const now = new Date();
  try { fs.utimesSync(to, now, now); } catch { /* best effort: the 20-day clock needs it */ }
  return true;
}

export function unarchive(uid, sid) {
  const from = archivedFileOf(uid, sid), to = fileOf(uid, sid);
  if (!fs.existsSync(from)) return false;
  fs.renameSync(from, to);
  return true;
}

export function remove(uid, sid) {
  try { fs.unlinkSync(fileOf(uid, sid)); } catch { /* not there */ }
  try { fs.unlinkSync(archivedFileOf(uid, sid)); } catch { /* not there */ }
  // The copies trim dropped into trash are this session's too: a delete removes them as well.
  const prefix = safe(sid) + '.';
  try {
    for (const n of fs.readdirSync(trashDir(uid))) {
      if (n.startsWith(prefix) && n.endsWith('.jsonl')) { try { fs.unlinkSync(path.join(trashDir(uid), n)); } catch { /* gone */ } }
    }
  } catch { /* no trash dir */ }
  return true;
}

/** Consent withdrawn / Coach off / account deleted: everything the server held for them. */
export function forget(uid) {
  generation.set(safe(uid), generationOf(uid) + 1);
  try { fs.rmSync(userDir(uid), { recursive: true, force: true }); } catch { /* nothing there */ }
}

/** Lazy cleanup: archive the oldest beyond MAX_ACTIVE (coach exempt), drop archived past TTL. */
export function cleanup(uid) {
  const active = list(uid);
  if (active.length > MAX_ACTIVE) {
    // Oldest first; the coach session is never auto-archived (getOrCreateCoach would otherwise
    // create a new empty one and the lifter's thread would silently vanish).
    const over = active.length - MAX_ACTIVE;
    const candidates = active.slice().reverse().filter(s => s.kind !== 'coach');
    for (const s of candidates.slice(0, over)) archive(uid, s.id);
  }
  // Archived older than ARCHIVED_DAYS (mtime = archive time, set by archive()).
  const cutoff = Date.now() - ARCHIVED_DAYS * 86400000;
  let names = [];
  try { names = fs.readdirSync(archivedDir(uid)).filter(n => n.endsWith('.jsonl')); } catch { /* none */ }
  for (const n of names) {
    const f = path.join(archivedDir(uid), n);
    try { if (fs.statSync(f).mtimeMs < cutoff) fs.unlinkSync(f); } catch { /* gone */ }
  }
  let trashed = [];
  try { trashed = fs.readdirSync(trashDir(uid)); } catch { /* none */ }
  for (const n of trashed) {
    const f = path.join(trashDir(uid), n);
    try { if (fs.statSync(f).mtimeMs < cutoff) fs.unlinkSync(f); } catch { /* gone */ }
  }
  // Trim session files that grew past the threshold (only when a compacted boundary exists).
  for (const s of active) trimIfNeeded(uid, s.id);
}

/* ---------- trim ---------- */

/** Cut points at turn ends, oldest first: the last ordinal before each turn but the newest. */
function turnBoundaries(lines) {
  const turns = (lines || []).filter(l => l.type === T.TURN && Number.isFinite(l.ordinal));
  const out = [];
  for (let i = 1; i < turns.length; i++) {
    let upTo = turns[i].ordinal - 1;
    for (const l of lines) if (Number.isFinite(l.ordinal) && l.ordinal < turns[i].ordinal) upTo = Math.max(upTo, l.ordinal);
    out.push({ upTo, summary: '' });
  }
  return out;
}

/**
 * Once a session file passes TRIM_BYTES, drop everything up to the newest compacted boundary
 * (what the model and the UI already treat as summarised — nothing it can still see), renumber,
 * and rewrite the file (atomicWrite). The dropped chunk goes to trash/<sid>.<seq>.jsonl
 * (deleted 20 days later by cleanup; or never looked at again).
 *
 * Cutting only at the newest boundary is what keeps the trimmed file's model/UI history the
 * same as before the trim: an older boundary's summary does not cover the turns between it and
 * the newest one, and keeping that summary would bring back turns the newest summary already
 * covers. A file that reached the threshold with no boundary yet is cut at a turn end instead
 * and gets a digest of the dropped turns as its first summary — a last resort, so a long
 * tool-heavy conversation cannot grow without bound.
 */
export function trimIfNeeded(uid, sid) {
  if (isBusy(uid, sid)) return null;                 // a running job still holds these ordinals
  const file = fileOf(uid, sid);
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  if (st.size <= TRIM_BYTES) return null;
  const lines = parseSession(fs.readFileSync(file, 'utf8'));
  const meta = sessionMeta(lines);
  if (!meta) return null;
  const title = sessionTitle(lines);
  const compacts = lines.filter(l => l.type === T.COMPACTED);
  const newest = compacts.length ? compacts[compacts.length - 1] : null;
  const newestUpTo = newest && Number.isFinite(newest.payload && newest.payload.up_to) ? newest.payload.up_to : -1;
  const target = Math.floor(st.size * TRIM_KEEP_RATIO);
  const sizeOf = ls => ls.reduce((n, l) => n + JSON.stringify(l).length + 1, 0);
  const isDroppable = l => Number.isFinite(l.ordinal) && l.type !== T.META && l.type !== T.COMPACTED
    && l.type !== T.TITLE && l.type !== T.WORLD;
  let chosen = null;
  if (newest && lines.some(l => isDroppable(l) && l.ordinal <= newestUpTo)) {
    // 1) Cut at the newest summary boundary: everything up to it is already compressed, so the
    //    model and the UI lose nothing they could still see.
    chosen = {
      upTo: newestUpTo,
      summary: String((newest.payload && newest.payload.summary) || ''),
      digest: !!(newest.payload && newest.payload.digest),
      kept: lines.filter(l => !Number.isFinite(l.ordinal) || l.ordinal > newestUpTo)
    };
  } else {
    // 2) Nothing more can be cut at a boundary (no compaction yet, or the boundary is already
    //    the first row): cut at a turn end and carry a digest of what was dropped, after the
    //    summary that already covers what came before it.
    const carry = newest && newest.payload ? String(newest.payload.summary || '') : '';
    const fromOrd = newest ? newestUpTo : -1;
    for (const b of turnBoundaries(lines)) {
      if (!(b.upTo > fromOrd)) continue;
      const kept = lines.filter(l => !Number.isFinite(l.ordinal) || l.ordinal > b.upTo);
      chosen = { ...b, kept, digest: true, carry };
      if (sizeOf(kept) <= target) break;
    }
    if (!chosen) return null;
  }
  const kept = chosen.kept;
  const droppable = lines.filter(l => isDroppable(l) && l.ordinal <= chosen.upTo);
  if (!droppable.length) return null;                // already trimmed at this boundary
  const summary = chosen.digest
    ? (() => {
      // The carried digest and the newly dropped turns share the same 800-token ceiling: when
      // the carry fills it, re-digest the carry's lines together with the new ones (newest
      // wins) rather than dropping the new turns from the summary.
      const dropped = chatHistory(modelEntries(lines.filter(l => Number.isFinite(l.ordinal) && l.ordinal <= chosen.upTo)));
      const carry = chosen.carry || '';
      const room = Math.max(0, CONVERSATION_SUMMARY_TOKENS - (carry ? estimateTokens(carry) + 2 : 0));
      if (room <= 0) {
        const prior = carry.split('\n').filter(Boolean).map(line => {
          const m = line.match(/^(Lifter|Coach): (.*)$/);
          return m ? { role: m[1] === 'Lifter' ? 'user' : 'coach', content: m[2] } : null;
        }).filter(Boolean);
        return digestConversation([...prior, ...dropped], CONVERSATION_SUMMARY_TOKENS);
      }
      return [carry, digestConversation(dropped, room)].filter(Boolean).join('\n');
    })()
    : chosen.summary;

  // Renumber: session_meta 0 → compacted 1 (up_to 1, the newest summary) → optional title 2 →
  // kept items from 3.
  let ord = 0;
  const out = [];
  const ts = nowISO();
  out.push(toLine({ type: T.META, payload: meta }, ord++, ts));
  out.push(toLine({ type: T.COMPACTED, payload: { up_to: 1, summary, ...(chosen.digest ? { digest: true } : {}) } }, ord++, ts));
  if (title != null) out.push(toLine({ type: T.TITLE, payload: { title } }, ord++, ts));

  // The kept lines (everything after the chosen boundary's up_to); world_state is rewritten as
  // one fresh full snapshot so a patch never floats without its baseline.
  const items = kept.filter(l => l.type !== T.META && l.type !== T.COMPACTED && l.type !== T.TITLE && l.type !== T.WORLD);
  const world = worldStateOf(lines);
  if (world) out.push(toLine({ type: T.WORLD, payload: { full: true, state: world } }, ord++, ts));
  for (const l of items) {
    const { timestamp, ordinal: _o, ...rest } = l;
    out.push(toLine(rest, ord++, timestamp || ts));
  }

  // Trash the dropped chunk for a while (never mixed with archived sessions).
  try {
    ensureDir(trashDir(uid));
    let seq = 1;
    while (fs.existsSync(path.join(trashDir(uid), `${safe(sid)}.${seq}.jsonl`))) seq++;
    if (droppable.length) fs.writeFileSync(path.join(trashDir(uid), `${safe(sid)}.${seq}.jsonl`), droppable.map(l => JSON.stringify(l)).join('\n') + '\n', { mode: 0o600 });
  } catch { /* the trim itself already succeeded in memory; trash is a courtesy */ }

  atomicWrite(file, out.join('\n') + '\n', 0o600);
  return { before: st.size, after: out.reduce((n, s) => n + s.length + 1, 0), kept: items.length };
}

/* ---------- the old S.coach.chat history, imported once ---------- */

/**
 * One-time import of `S.coach.chat` (the 1.4.7 chat) into a coach session. Idempotent: a coach
 * session that already exists (or a session_meta carrying imported_from_chat) means nothing is
 * done. Returns the session id when it imported something, else null.
 */
const importMark = uid => path.join(userDir(uid), '.coach-imported');

export function importCoachChat(uid, chat) {
  if (!Array.isArray(chat) || !chat.length) return null;
  // Once imported (or once the profile has its Coach session), never again — even after the
  // session is deleted: the old synced chat must not come back from the dead.
  if (fs.existsSync(importMark(uid))) return null;
  const existing = list(uid).find(s => s.kind === 'coach');
  if (existing) { markImported(uid); return null; }
  const rows = [];
  for (const m of chat) {
    if (!m || typeof m !== 'object') continue;
    const at = Number.isFinite(m.at) ? m.at : Date.now();
    if (m.role === 'user' && m.kind === 'text' && typeof m.text === 'string' && m.text.trim()) {
      rows.push({ type: T.ITEM, payload: { id: m.id || newId(), turn_id: 'import-' + (m.id || at), type: 'message', role: 'user', content: [{ type: 'input_text', text: m.text }], at, kind: 'text' } });
    } else if (m.role === 'coach' && (m.kind === 'text' || m.kind === 'nochange') && typeof m.text === 'string' && m.text.trim()) {
      rows.push({
        type: T.ITEM,
        payload: {
          id: m.id || newId(), turn_id: 'import-' + (m.id || at), type: 'message', role: 'assistant',
          content: [{ type: 'output_text', text: m.text }], at, kind: m.kind,
          ...(Array.isArray(m.actions) && m.actions.length ? { actions: m.actions.slice(0, 6) } : {}),
          ...(Array.isArray(m.sources) && m.sources.length ? { sources: m.sources.slice(0, 8) } : {})
        }
      });
    } else {
      rows.push({ type: T.UI, payload: { ...m } });
    }
  }
  if (!rows.length) return null;
  const sid = create(uid, { kind: 'coach', chatImport: rows });
  markImported(uid);
  return sid;
}

function markImported(uid) {
  try { ensureDir(userDir(uid)); fs.writeFileSync(importMark(uid), nowISO(), { mode: 0o600 }); } catch { /* retried next touch */ }
}

/** Boot sweep: every uid's sessions get the lazy cleanup a write would give them. */
export function sweep() {
  let uids = [];
  try { uids = fs.readdirSync(SESSIONS_DIR); } catch { return 0; }
  for (const u of uids) cleanup(u);
  return uids.length;
}

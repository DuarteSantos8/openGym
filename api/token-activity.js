/* What each API token did to a profile (docs/API_TOKENS.md, "Activity"): every write a token made,
 * every write it was refused, and when a token was created or revoked. One file per profile,
 * DATA_DIR/token-activity/<uid>.json, outside the synced document, so no sync merge touches it and
 * no token can read it (only the session route GET /api/tokens/activity does). Always on: it is not
 * the sharing log (TRAINERS) nor the admin audit log (AUDIT_LOG). Kept for keepDays (90) and never
 * more than maxEntries (500) lines. Removed with the account.
 *
 * A token cannot push its own writes out of the log by being refused over and over:
 *   - every refusal from one token within ten minutes of its last one is one line with a count
 *     (`n`, `codes`), whatever the key, the tool label or the code; the line keeps the latest;
 *   - refusals have their own small cap (refusedMax), and past the whole cap they go first, so a
 *     write, a create or a revoke is never dropped to make room for a refusal;
 *   - a folded count is saved to disk at most once a minute per profile (the line in memory, which
 *     the route lists, is always current); a write, a create, a revoke or a new refusal line is
 *     saved at once.
 * A refused key and a tool label are text the token chose: only a plain key ([A-Za-z0-9_], up to
 * 40) is kept, anything else reads "(other)"; the tool label is a plain tool name or nothing.
 * Lines are kept oldest first and in time order (a folded line moves to the end), so a page can end
 * at a line (`next`, a cursor) rather than at a time that other lines may share. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite } from './durable.js';

const DAY = 86400000;
const FOLD_MS = 10 * 60000;
const SAVE_MS = 60000;
export const ACTIVITY_MAX = 500;
export const ACTIVITY_REFUSED_MAX = 50;
export const ACTIVITY_DAYS = 90;
export const ACTIVITY_KEYS_MAX = 20;
export const ACTIVITY_CACHE_MAX = 200;
export const ACTIVITY_EVENTS = ['create', 'revoke', 'write', 'refused'];

const safe = uid => String(uid).replace(/[^a-zA-Z0-9_-]/g, '');
const TOOL_RE = /^[a-z_]{1,40}$/;
const KEY_RE = /^[A-Za-z0-9_]{1,40}$/;
/** The X-OpenGym-Tool label: a plain tool name, or nothing. */
export const toolName = v => (typeof v === 'string' && TOOL_RE.test(v) ? v : undefined);
/** A key as the log keeps it: a plain key, or "(other)". */
export const activityKey = v => (typeof v === 'string' && KEY_RE.test(v) ? v : '(other)');
// A page cursor: `<ts>.<id>` of the oldest line a page returned.
const CURSOR_RE = /^(\d{1,16})\.(a_[A-Za-z0-9_-]{1,20})$/;

const str = (v, n) => String(v).slice(0, n);
const keyList = keys => (Array.isArray(keys) ? keys.map(activityKey) : []);
const CODES_MAX = 5;

export function createTokenActivity({ dir, maxEntries = ACTIVITY_MAX, refusedMax = ACTIVITY_REFUSED_MAX, keepDays = ACTIVITY_DAYS,
  cacheMax = ACTIVITY_CACHE_MAX, saveMs = SAVE_MS, now = Date.now } = {}) {
  const file = uid => path.join(dir, safe(uid) + '.json');
  // Most recently used last; a profile that has to leave is saved first if it holds a count not yet saved.
  const cache = new Map();
  const savedAt = new Map();    // uid → when its file was last written (by `now`)
  const pending = new Map();    // uid → the timer that saves a folded count
  const cut = (t = now()) => (keepDays > 0 ? t - keepDays * DAY : -Infinity);
  const deferMs = Math.max(1, Number(saveMs) || SAVE_MS);

  function remember(k, doc) {
    cache.delete(k);
    cache.set(k, doc);
    while (cache.size > Math.max(1, cacheMax)) {
      const [old] = cache.keys();
      if (pending.has(old)) save(old, cache.get(old), now());
      cache.delete(old);
      savedAt.delete(old);
    }
  }
  function read(uid) {
    const k = safe(uid);
    if (cache.has(k)) { const doc = cache.get(k); remember(k, doc); return doc; }
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file(uid), 'utf8')); } catch { doc = null; }
    if (!doc || !Array.isArray(doc.log)) doc = { v: 1, log: [] };
    remember(k, doc);
    return doc;
  }
  // The age limit, then the refusals' own cap, then the whole cap with refusals dropped first.
  function trim(doc, t) {
    const c = cut(t);
    let log = doc.log.filter(e => e && e.ts >= c);
    const drop = new Set();
    const refused = log.filter(e => e.ev === 'refused');
    for (const e of refused.slice(0, Math.max(0, refused.length - refusedMax))) drop.add(e);
    let over = log.length - drop.size - maxEntries;
    for (const e of refused) { if (over <= 0) break; if (!drop.has(e)) { drop.add(e); over--; } }
    for (const e of log) { if (over <= 0) break; if (!drop.has(e)) { drop.add(e); over--; } }
    if (drop.size) log = log.filter(e => !drop.has(e));
    doc.log = log;
  }
  function save(k, doc, t) {
    const p = pending.get(k);
    if (p) { clearTimeout(p); pending.delete(k); }
    trim(doc, t);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    atomicWrite(path.join(dir, k + '.json'), JSON.stringify(doc), 0o600);
    savedAt.set(k, t);
  }
  // A folded count: saved now if the last save is a minute old, else once the minute is up.
  // The deferred timer must catch: mkdirSync and atomicWrite can throw (disk full, unwritable
  // dir), and an uncaught timer exception would take down the whole API process. Synchronous
  // record() paths are already wrapped by noteTokenActivity() in server.js.
  function saveSoon(k, doc, t) {
    const last = savedAt.get(k);
    if (last == null || t - last >= deferMs) return save(k, doc, t);
    if (pending.has(k)) return;
    const timer = setTimeout(() => {
      pending.delete(k);
      const d = cache.get(k);
      if (!d) return;
      try { save(k, d, now()); }
      catch (e) { console.error('token activity', e.message); }
    }, deferMs);
    timer.unref?.();
    pending.set(k, timer);
  }

  return {
    /** One event. `token` is the stored row (id, name, connector); `scopes` only for create. */
    record(uid, { ev, token, tool, categories, keys, counts, scopes, code, key } = {}) {
      const k = safe(uid);
      if (!k || !ACTIVITY_EVENTS.includes(ev)) return null;
      const doc = read(uid);
      const t = now();
      const label = toolName(tool);
      const assistant = token?.connector?.assistant;
      const tokenId = token?.id ? str(token.id, 40) : null;
      if (ev === 'refused') {
        // Every refusal from this token within ten minutes of its last one goes on that line.
        const i = doc.log.findLastIndex(e => e.ev === 'refused' && e.tokenId === tokenId);
        const last = i >= 0 ? doc.log[i] : null;
        if (last && t - last.ts <= FOLD_MS && t >= last.ts) {
          last.n = (last.n || 1) + 1;
          last.ts = Math.max(t, doc.log[doc.log.length - 1].ts);
          if (code) last.code = str(code, 30); else delete last.code;
          if (key != null) last.key = activityKey(key); else delete last.key;
          if (label) last.tool = label; else delete last.tool;
          if (code) {
            const c = str(code, 30);
            last.codes ||= {};
            if (Object.hasOwn(last.codes, c) || Object.keys(last.codes).length < CODES_MAX) last.codes[c] = (last.codes[c] || 0) + 1;
          }
          // Kept in time order: the line moves to the end.
          if (i !== doc.log.length - 1) { doc.log.splice(i, 1); doc.log.push(last); }
          saveSoon(k, doc, t);
          return last;
        }
      }
      const all = keyList(keys);
      const held = scopes && typeof scopes === 'object'
        ? Object.fromEntries(Object.entries(scopes).filter(([, lv]) => lv === 'view' || lv === 'apply')) : null;
      const entry = {
        id: 'a_' + crypto.randomBytes(6).toString('base64url'), ts: t, ev,
        tokenId, tokenName: str(token?.name || '', 60),
        ...(assistant ? { assistant: str(assistant, 20) } : {}),
        ...(label ? { tool: label } : {}),
        ...(Array.isArray(categories) && categories.length ? { categories: categories.map(c => str(c, 20)) } : {}),
        ...(all.length ? { keys: all.slice(0, ACTIVITY_KEYS_MAX) } : {}),
        ...(all.length > ACTIVITY_KEYS_MAX ? { more: all.length - ACTIVITY_KEYS_MAX } : {}),
        ...(counts && typeof counts === 'object' && Object.keys(counts).length ? { counts } : {}),
        ...(held ? { scopes: held } : {}),
        ...(code ? { code: str(code, 30) } : {}),
        ...(key != null ? { key: activityKey(key) } : {}),
        ...(ev === 'refused' ? { n: 1, ...(code ? { codes: { [str(code, 30)]: 1 } } : {}) } : {}),
      };
      // Time order even if the clock stepped back: never ahead of the line before it.
      const prev = doc.log[doc.log.length - 1];
      if (prev && prev.ts > entry.ts) entry.ts = prev.ts;
      doc.log.push(entry);
      save(k, doc, t);
      return entry;
    },
    /**
     * Newest first; `id` keeps one token's lines, `limit` up to 200. `before` pages: the `next`
     * cursor of the page before (`<ts>.<id>`), or, as before, a time in ms (`nextBefore`). A page
     * paged by time never ends inside a millisecond, so no line that shares it is left behind.
     */
    list(uid, { id, limit = 50, before } = {}) {
      const n = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 50));
      const c = cut();
      let all = read(uid).log.filter(e => e.ts >= c && (!id || e.tokenId === id));
      const cur = typeof before === 'string' ? CURSOR_RE.exec(before) : null;
      if (cur) {
        const cts = Number(cur[1]);
        const at = all.findIndex(e => e.id === cur[2]);
        // The cursor's line where it was: everything older. Moved (folded since) or gone: every
        // line up to its time, which may repeat a line of that millisecond but never skips one.
        all = at >= 0 && all[at].ts === cts ? all.slice(0, at) : all.filter(e => e.ts <= cts && e.id !== cur[2]);
      } else if (Number.isFinite(before) || (typeof before === 'string' && /^\d{1,16}$/.test(before))) {
        const b = Number(before);
        all = all.filter(e => e.ts < b);
      }
      let from = Math.max(0, all.length - n);
      // Paged by time (or the first page): take the rest of the millisecond the page would end in.
      if (!cur) while (from > 0 && all[from - 1].ts === all[from].ts) from--;
      const rows = all.slice(from).reverse();
      const more = from > 0;
      const oldest = rows[rows.length - 1];
      return { entries: rows, nextBefore: more ? oldest.ts : null, next: more ? `${oldest.ts}.${oldest.id}` : null };
    },
    /** Saves every folded count not yet on disk (the timers do it within a minute anyway). */
    flush() {
      for (const k of [...pending.keys()]) { const d = cache.get(k); if (d) save(k, d, now()); else { clearTimeout(pending.get(k)); pending.delete(k); } }
    },
    /** How many profiles' logs are held in memory (tests). */
    cached: () => cache.size,
    /** Account deleted: its token log goes with it. One that was never written is nothing to
     *  remove; one that will not go is thrown, so the account's delete hears about it instead of
     *  reporting a clean one while the log is still on disk. */
    remove(uid) {
      const k = safe(uid);
      const p = pending.get(k);
      if (p) { clearTimeout(p); pending.delete(k); }
      cache.delete(k);
      savedAt.delete(k);
      try { fs.unlinkSync(file(uid)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    },
  };
}

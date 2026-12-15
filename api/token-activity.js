/* What each API token did to a profile (docs/API_TOKENS.md, "Activity"): every write a token made,
 * every write it was refused, and when a token was created or revoked. One file per profile,
 * DATA_DIR/token-activity/<uid>.json, outside the synced document, so no sync merge touches it and
 * no token can read it (only the session route GET /api/tokens/activity does). Always on: it is not
 * the sharing log (TRAINERS) nor the admin audit log (AUDIT_LOG). Kept for keepDays (90) and never
 * more than maxEntries (500) lines; a token refused over and over folds into one line with a count,
 * so a looping assistant cannot push the real writes out. Removed with the account. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite } from './durable.js';

const DAY = 86400000;
const FOLD_MS = 10 * 60000;
export const ACTIVITY_MAX = 500;
export const ACTIVITY_DAYS = 90;
export const ACTIVITY_KEYS_MAX = 20;
export const ACTIVITY_EVENTS = ['create', 'revoke', 'write', 'refused'];

const safe = uid => String(uid).replace(/[^a-zA-Z0-9_-]/g, '');
const TOOL_RE = /^[a-z_]{1,40}$/;
/** The X-OpenGym-Tool label: a plain tool name, or nothing. */
export const toolName = v => (typeof v === 'string' && TOOL_RE.test(v) ? v : undefined);

const str = (v, n) => String(v).slice(0, n);
const keyList = keys => (Array.isArray(keys) ? keys.filter(k => typeof k === 'string').map(k => str(k, 60)) : []);

export function createTokenActivity({ dir, maxEntries = ACTIVITY_MAX, keepDays = ACTIVITY_DAYS, now = Date.now } = {}) {
  const file = uid => path.join(dir, safe(uid) + '.json');
  const cache = new Map();
  const cut = (t = now()) => (keepDays > 0 ? t - keepDays * DAY : -Infinity);

  function read(uid) {
    const k = safe(uid);
    if (cache.has(k)) return cache.get(k);
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file(uid), 'utf8')); } catch { doc = null; }
    if (!doc || !Array.isArray(doc.log)) doc = { v: 1, log: [] };
    cache.set(k, doc);
    return doc;
  }
  function write(uid, doc, t) {
    const c = cut(t);
    doc.log = doc.log.filter(e => e.ts >= c).slice(-maxEntries);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    atomicWrite(file(uid), JSON.stringify(doc), 0o600);
    cache.set(safe(uid), doc);
  }

  return {
    /** One event. `token` is the stored row (id, name, connector); `scopes` only for create. */
    record(uid, { ev, token, tool, categories, keys, counts, scopes, code, key } = {}) {
      if (!safe(uid) || !ACTIVITY_EVENTS.includes(ev)) return null;
      const doc = read(uid);
      const t = now();
      const label = toolName(tool);
      const assistant = token?.connector?.assistant;
      if (ev === 'refused') {
        // The same refusal from the same token within ten minutes is counted on its line.
        const last = doc.log.findLast(e => e.tokenId === token?.id);
        if (last && last.ev === 'refused' && last.code === code && last.key === (key == null ? undefined : str(key, 60))
          && last.tool === label && t - last.ts <= FOLD_MS) {
          last.n = (last.n || 1) + 1;
          last.ts = t;
          write(uid, doc, t);
          return last;
        }
      }
      const all = keyList(keys);
      const held = scopes && typeof scopes === 'object'
        ? Object.fromEntries(Object.entries(scopes).filter(([, lv]) => lv === 'view' || lv === 'apply')) : null;
      const entry = {
        id: 'a_' + crypto.randomBytes(6).toString('base64url'), ts: t, ev,
        tokenId: token?.id ? str(token.id, 40) : null, tokenName: str(token?.name || '', 60),
        ...(assistant ? { assistant: str(assistant, 20) } : {}),
        ...(label ? { tool: label } : {}),
        ...(Array.isArray(categories) && categories.length ? { categories: categories.map(c => str(c, 20)) } : {}),
        ...(all.length ? { keys: all.slice(0, ACTIVITY_KEYS_MAX) } : {}),
        ...(all.length > ACTIVITY_KEYS_MAX ? { more: all.length - ACTIVITY_KEYS_MAX } : {}),
        ...(counts && typeof counts === 'object' && Object.keys(counts).length ? { counts } : {}),
        ...(held ? { scopes: held } : {}),
        ...(code ? { code: str(code, 30) } : {}),
        ...(key != null ? { key: str(key, 60) } : {}),
        ...(ev === 'refused' ? { n: 1 } : {}),
      };
      doc.log.push(entry);
      write(uid, doc, t);
      return entry;
    },
    /** Newest first; `id` keeps one token's lines, `before` (a ts) pages, `limit` up to 200. */
    list(uid, { id, limit = 50, before = Infinity } = {}) {
      const n = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 50));
      const c = cut();
      const all = read(uid).log.filter(e => e.ts >= c && e.ts < before && (!id || e.tokenId === id));
      const rows = all.slice(-n).reverse();
      return { entries: rows, nextBefore: all.length > n ? rows[rows.length - 1].ts : null };
    },
    /** Account deleted: its token log goes with it. */
    remove(uid) {
      cache.delete(safe(uid));
      try { fs.unlinkSync(file(uid)); } catch { /* never had one */ }
    },
  };
}

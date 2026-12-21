/* A member's sharing log: who connected, what was agreed, who looked at what and who changed what.
 * One file per member, DATA_DIR/share/<uid>.json, outside the state document so a sync merge never
 * touches it. Entries are only ever appended; the one exception is a look, which is folded into
 * that day's line per person and category ("Marco looked at your workouts on 5 Nov", design 6.3),
 * so a dashboard that polls does not write a thousand lines. Only the member reads it. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite } from './durable.js';

const DAY = 86400000;
const safe = uid => String(uid).replace(/[^a-zA-Z0-9_-]/g, '');

const INBOX_DAYS = 365;

/* How long a sharing log is kept: a year unless the operator says otherwise (SHARE_LOG_DAYS).
 * A value that is not a whole number of days is refused and the default stands — a mistyped
 * setting must not turn "keep a year" into "keep everything", which is what a broken number
 * used to do. 0 is a deliberate choice and keeps the log for good; only the line cap bounds it
 * then. */
export const SHARE_LOG_DAYS_DEFAULT = 365;
export function shareLogDays(raw, warn = m => console.warn(m)) {
  if (raw == null || String(raw).trim() === '') return SHARE_LOG_DAYS_DEFAULT;
  const text = String(raw).trim();
  const days = Number(text);
  if (!Number.isInteger(days) || days < 0) {
    warn(`SHARE_LOG_DAYS="${text}" is not a whole number of days; keeping ${SHARE_LOG_DAYS_DEFAULT} days instead`);
    return SHARE_LOG_DAYS_DEFAULT;
  }
  return days;
}

export function createShareLog({ dir, maxEntries = 5000, keepDays = 365, undoDays = 30, now = Date.now, warn = m => console.warn(m) } = {}) {
  const file = uid => path.join(dir, safe(uid) + '.json');
  const cache = new Map();

  function read(uid) {
    if (cache.has(uid)) return cache.get(uid);
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file(uid), 'utf8')); } catch { doc = null; }
    if (!doc || !Array.isArray(doc.log)) doc = { v: 1, log: [] };
    if (!Array.isArray(doc.inbox)) doc.inbox = [];
    if (!Array.isArray(doc.undo)) doc.undo = [];
    cache.set(uid, doc);
    return doc;
  }
  /* Retention: older than keepDays goes, and the file never grows past maxEntries lines.
   * The inbox: an answered or expired item goes after INBOX_DAYS, an open one stays until it is
   * answered or its offer runs out. Undo material lives UNDO_DAYS (design 4.3: 30 days).
   * The same rule runs on every write and on every read, so a log nobody writes to any more
   * does not keep what it promised to drop. Says whether it took anything away. */
  function prune(doc) {
    const cut = keepDays > 0 ? now() - keepDays * DAY : -Infinity;
    const t = now();
    const before = doc.log.length + doc.inbox.length + doc.undo.length;
    doc.log = doc.log.filter(e => e.at >= cut).slice(-maxEntries);
    doc.inbox = doc.inbox.filter(i => (i.status === 'open' ? !(i.expires && i.expires < t - INBOX_DAYS * DAY) : (i.answeredAt || i.at) >= t - INBOX_DAYS * DAY)).slice(-500);
    doc.undo = doc.undo.filter(u => u.at >= t - undoDays * DAY).slice(-300);
    return doc.log.length + doc.inbox.length + doc.undo.length !== before;
  }
  function write(uid, doc) {
    prune(doc);
    ensureDir();
    atomicWrite(file(uid), JSON.stringify(doc), 0o600);
    cache.set(uid, doc);
  }
  /* A read: what is past its age is gone from the file as well as from the answer. The copy is
   * pruned first and written after, so a write that fails leaves the file as it was and the
   * next read tries again.
   *
   * A write that fails must not fail the read: the records that were asked for are readable
   * and are returned, and only the saving away of what is past its age is lost. The failure
   * is said out loud, because a log that cannot be pruned is a log that grows. */
  function pruned(uid) {
    const doc = read(uid);
    const copy = { ...doc, log: doc.log.slice(), inbox: doc.inbox.slice(), undo: doc.undo.slice() };
    if (!prune(copy)) return doc;
    try { write(uid, copy); }
    catch (e) { warn('the sharing log of ' + uid + ' could not be pruned: ' + (e && e.message ? e.message : e)); }
    return copy;
  }
  const actorOf = a => (a ? { kind: a.kind, id: a.id, name: String(a.name || '').slice(0, 60) } : null);

  /* The directory the logs live in. The server creates it 0700, so only the person running the
   * server reads what is in it. A directory that is already there keeps the mode it has — the
   * operator may have set it that way for a backup of their own — but a broader one is said out
   * loud, because the promise of 0700 holds for the directory the server creates. */
  let warnedDir = null;
  function ensureDir() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // The mode is a POSIX thing. Windows has no 0700, and the bits it reports are its own, so
    // saying anything about them there would be noise about a promise that platform does not
    // make.
    if (process.platform === 'win32') return;
    try {
      const mode = fs.statSync(dir).mode & 0o777;
      if ((mode & 0o077) !== 0 && warnedDir !== dir) {
        warnedDir = dir;
        warn(`the sharing log directory ${dir} is ${mode.toString(8).padStart(4, '0')}; the server creates it 0700, so one it did not create keeps the mode it has`);
      }
    } catch { /* the directory is there; there is no mode to read */ }
  }

  return {
    /** Appends one event. `ev` is a short code ('grant.create', 'grant.end', 'data.admin-view', …);
     *  `peer` is the other side of a grant event (the trainer, the gym), kept apart from `msg` so
     *  a deleted trainer's name can be taken out again. */
    append(uid, { ev, actor, peer, cat, grantId, msg }) {
      const doc = read(uid);
      const entry = { id: 'l_' + crypto.randomBytes(6).toString('base64url'), at: now(), ev,
        ...(actor ? { actor: actorOf(actor) } : {}), ...(peer ? { peer: actorOf(peer) } : {}), ...(cat ? { cat } : {}), ...(grantId ? { grantId } : {}),
        ...(msg ? { msg: String(msg).slice(0, 200) } : {}) };
      doc.log.push(entry);
      write(uid, doc);
      return entry;
    },
    /** A look at one category: counted into today's line for that person and category. */
    noteAccess(uid, actor, cat) {
      const doc = read(uid);
      const day = new Date(now()).toISOString().slice(0, 10);
      const hit = doc.log.findLast?.(e => e.ev === 'access' && e.day === day && e.cat === cat && e.actor?.id === actor.id && e.actor?.kind === actor.kind);
      if (hit) { hit.n = (hit.n || 1) + 1; hit.last = now(); }
      else doc.log.push({ id: 'l_' + crypto.randomBytes(6).toString('base64url'), at: now(), ev: 'access', day, cat, actor: actorOf(actor), n: 1 });
      write(uid, doc);
    },
    /** Newest first, paged by `before` (an `at`). What is past its age is gone from the file
     *  too, not only hidden from the reader. */
    list(uid, { limit = 100, before = Infinity } = {}) {
      const all = pruned(uid).log.filter(e => e.at < before);
      const rows = all.slice(-limit).reverse();
      return { log: rows, nextBefore: all.length > limit ? rows[rows.length - 1].at : null };
    },
    all: uid => pruned(uid).log.slice(),

    /* The member's inbox (a trainer's suggestions and comments, notices about their connections)
     * and the Undo material of every change a trainer made. Same file, so export and delete
     * carry them without a second place to forget. */
    inbox: uid => pruned(uid).inbox.slice(),
    addInbox(uid, item) {
      const doc = read(uid);
      const row = { id: 'i_' + crypto.randomBytes(8).toString('base64url'), at: now(), status: 'open', seen: false, ...item };
      doc.inbox.push(row);
      write(uid, doc);
      return row;
    },
    /** Changes the items `match` picks (a function); returns them. */
    updateInbox(uid, match, patch) {
      const doc = read(uid);
      const hit = doc.inbox.filter(match);
      for (const i of hit) Object.assign(i, typeof patch === 'function' ? patch(i) : patch);
      if (hit.length) write(uid, doc);
      return hit;
    },
    undos: uid => pruned(uid).undo.slice(),
    addUndo(uid, rec) {
      const doc = read(uid);
      const row = { id: 'u_' + crypto.randomBytes(8).toString('base64url'), at: now(), ...rec };
      doc.undo.push(row);
      write(uid, doc);
      return row;
    },
    markUndone(uid, id) {
      const doc = read(uid);
      const u = doc.undo.find(x => x.id === id);
      if (u) { u.undoneAt = now(); write(uid, doc); }
      return u || null;
    },
    /** Account deleted: the member's own log goes with them. A file that will not go is not
     *  swallowed: the account's delete has to hear about it, or it would report a clean delete
     *  while the record is still on disk. */
    remove(uid) {
      cache.delete(uid);
      try { fs.unlinkSync(file(uid)); return true; }
      catch (e) { if (e.code === 'ENOENT') return true; throw e; }
    },
    /** A trainer or lead deleted their account: their name leaves the affected logs (design 10.4.4).
     *  A failed role update cannot supply member IDs, so null means scan the stored logs. */
    anonymize(memberIds, actorId) {
      const redactDoc = doc => {
        let changed = false;
        for (const e of [...doc.log, ...doc.inbox, ...doc.undo]) {
          for (const k of ['actor', 'peer', 'from', 'by']) {
            if (e[k]?.id === actorId && e[k].kind !== 'self') { e[k] = { kind: e[k].kind, id: null, name: '' }; changed = true; }
          }
        }
        return changed;
      };
      const mergeRows = (diskRows, cachedRows) => {
        const out = diskRows.slice();
        const byId = new Map();
        const seenNoId = new Set();
        for (let i = 0; i < out.length; i++) {
          if (out[i]?.id) byId.set(out[i].id, i);
          else seenNoId.add(JSON.stringify(out[i]));
        }
        for (const row of cachedRows) {
          if (row?.id && byId.has(row.id)) out[byId.get(row.id)] = row;
          else if (!row?.id) {
            const key = JSON.stringify(row);
            if (!seenNoId.has(key)) { seenNoId.add(key); out.push(row); }
          } else out.push(row);
        }
        return out;
      };
      const failures = [];
      if (memberIds === null) {
        const ids = new Set(cache.keys());
        try {
          for (const name of fs.readdirSync(dir)) {
            if (/^[a-zA-Z0-9_-]+\.json$/.test(name)) ids.add(name.slice(0, -5));
          }
        } catch (e) {
          if (e.code !== 'ENOENT') failures.push(e);
        }
        memberIds = [...ids];
      }
      for (const uid of new Set(memberIds)) {
        if (uid === actorId) continue;
        // Always redact any cached copy in memory first so a subsequent write after a failed
        // save cannot re-introduce the deleted actor's name.
        const cached = cache.get(uid);
        const cachedChanged = cached ? redactDoc(cached) : false;
        try {
          let raw = null;
          try { raw = fs.readFileSync(file(uid), 'utf8'); }
          catch (e) { if (e.code !== 'ENOENT') throw e; }
          if (raw === null) {
            if (cached && cachedChanged) write(uid, cached);
            continue;
          }
          const doc = JSON.parse(raw);
          if (!Array.isArray(doc?.log)) throw new Error('invalid sharing log');
          doc.inbox = Array.isArray(doc.inbox) ? doc.inbox : [];
          doc.undo = Array.isArray(doc.undo) ? doc.undo : [];
          const diskChanged = redactDoc(doc);
          if (diskChanged || cachedChanged) {
            const target = cached
              ? { ...doc, log: mergeRows(doc.log, cached.log), inbox: mergeRows(doc.inbox, cached.inbox), undo: mergeRows(doc.undo, cached.undo) }
              : doc;
            write(uid, target);
          }
        } catch (e) { failures.push(e); }
      }
      if (failures.length) throw new AggregateError(failures, `could not anonymize ${failures.length} sharing log(s): ${failures[0].message}`);
    }
  };
}

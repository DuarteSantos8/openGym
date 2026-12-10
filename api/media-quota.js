/* Server-only provenance: a hard link is free only while the same inode is charged to
 * another existing profile. Flatten the source at adoption, never depend on a chain. */
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './durable.js';

const HASH_RE = /^[0-9a-f]{64}$/;
const UID_RE = /^[a-zA-Z0-9_-]+$/;

function statBlob(p) {
  try {
    const st = fs.lstatSync(p, { bigint: true });
    return st.isFile() && st.size > 0n ? st : null;
  } catch { return null; }
}
const sameBlob = (a, b) => !!(a && b && a.dev === b.dev && a.ino === b.ino && a.size === b.size);

export function createSharedQuota({ dir, enabled, extensions, isOwner, fileFor, log }) {
  const allowedExt = new Set(extensions);
  const meta = uid => path.join(dir, uid, '.shared-media.json');
  const blob = (uid, hash, ext) => path.join(dir, uid, hash + '.' + ext);

  // Missing or invalid metadata gives no exemption. Read fresh to avoid stale decisions
  // after a restart, restored backup, source deletion or another profile's adoption.
  function read(uid) {
    const out = new Map();
    try {
      const doc = JSON.parse(fs.readFileSync(meta(uid), 'utf8'));
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return out;
      for (const [hash, m] of Object.entries(doc)) {
        if (!HASH_RE.test(hash) || !m || typeof m.sourceUserId !== 'string' ||
            !UID_RE.test(m.sourceUserId) || !allowedExt.has(m.sourceExt) || m.sourceUserId === uid) continue;
        out.set(hash, { sourceUserId: m.sourceUserId, sourceExt: m.sourceExt });
      }
    } catch { /* no trusted provenance */ }
    return out;
  }

  function write(uid, marks) {
    const p = meta(uid);
    try { atomicWrite(p, JSON.stringify(Object.fromEntries(marks)), 0o600); }
    catch (err) {
      try { fs.unlinkSync(p + '.tmp'); } catch { /* none */ }
      throw err;
    }
  }

  function set(uid, hash, mark) {
    const marks = read(uid);
    if (mark) marks.set(hash, mark);
    else if (!marks.delete(hash)) return;
    write(uid, marks);
  }

  // A root must itself be chargeable. Compare device as well as inode, and reject
  // a replaced file even if its name (hash) is unchanged.
  function validRoot(uid, hash, st, mark, marksOf) {
    if (mark.sourceUserId === uid || !isOwner(mark.sourceUserId) || marksOf(mark.sourceUserId).has(hash)) return false;
    const f = fileFor(mark.sourceUserId, hash);
    // The file must be in the owner's quota index too, not just left on disk.
    return !!(st && f && f.ext === mark.sourceExt && st.size === BigInt(f.size) &&
      sameBlob(st, statBlob(blob(mark.sourceUserId, hash, f.ext))));
  }

  function sourceFor(uid, hash, src, sourceUid) {
    if (!enabled || typeof sourceUid !== 'string' || !UID_RE.test(sourceUid) ||
        sourceUid === uid || !isOwner(sourceUid)) return null;
    const f = fileFor(sourceUid, hash);
    const st = statBlob(src);
    if (!f || !allowedExt.has(f.ext) || !st || st.size !== BigInt(f.size) ||
        !sameBlob(st, statBlob(blob(sourceUid, hash, f.ext)))) return null;
    const mark = read(sourceUid).get(hash);
    if (!mark) return { sourceUserId: sourceUid, sourceExt: f.ext };
    if (validRoot(sourceUid, hash, st, mark, read)) return mark.sourceUserId === uid ? null : mark;
    // Stale provenance: do not create new exemptions until the source's quota is rechecked.
    return null;
  }

  function chargedBytes(e) {
    if (!enabled) return e.bytes;
    const marks = read(e.id);
    if (!marks.size) return e.bytes;
    const cache = new Map([[e.id, marks]]);
    const marksOf = uid => {
      if (!cache.has(uid)) cache.set(uid, read(uid));
      return cache.get(uid);
    };
    let bytes = e.bytes, changed = false;
    for (const [hash, mark] of marks) {
      const f = e.hashes.get(hash);
      const st = f && statBlob(blob(e.id, hash, f.ext));
      if (st && st.size === BigInt(f.size) && validRoot(e.id, hash, st, mark, marksOf)) bytes -= f.size;
      else { marks.delete(hash); changed = true; }
    }
    // Losing the exemption never deletes the recipient's media, even when over quota.
    if (changed) {
      try { write(e.id, marks); }
      catch (err) { log.error('media: could not update shared provenance for', e.id, err.message); }
    }
    return bytes;
  }

  return { sourceFor, chargedBytes, set };
}

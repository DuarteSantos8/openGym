// Writes that survive a power cut or a host reset, not only a killed process.
//
// Every file the API keeps is written to a temporary name and renamed over the real one, so a
// crash never leaves half a file. But without an fsync the rename and the bytes sit in the page
// cache: the 200 (and the revision it names) went out first, and a reset in the next seconds
// brought the previous file back — or, on filesystems without ext4's rename heuristic, an empty
// one. The device that had been told "saved" then took the older copy and deleted the workout
// locally too (QA 2026-10-06, on a host known to hard-reset). So the bytes are flushed before the
// rename, and the directory after it. A few milliseconds per write.
import fs from 'node:fs';
import path from 'node:path';

// Windows can report EPERM while a just-written file is briefly held open.
// Retry only the atomic rename, never unlink the prior revision. These writes
// are synchronous, so limit the added wait to 30 ms even for a permanent denial.
export function replaceTempFile(tmp, file) {
  for (let delay = 2; ; delay *= 2) {
    try { return fs.renameSync(tmp, file); }
    catch (error) {
      if (process.platform !== 'win32' || error.code !== 'EPERM' || delay > 16) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
    }
  }
}

/** fsync of a directory, so a rename inside it is on disk. Best effort: some filesystems refuse. */
export function syncDir(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); }
  catch { /* a filesystem that cannot fsync a directory */ }
  finally { if (fd != null) try { fs.closeSync(fd); } catch { /* closed */ } }
}

/** fsync of a file that is already written (an upload streamed to disk). */
export function syncFile(file) {
  const fd = fs.openSync(file, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

/** `content` at `file`, durably: temporary file, fsync, rename, fsync of the directory. */
export function atomicWrite(file, content, mode) {
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  if (mode != null) { try { fs.chmodSync(tmp, mode); } catch { /* a host filesystem that refuses chmod */ } }
  replaceTempFile(tmp, file);
  syncDir(path.dirname(file));
}

/**
 * An account a lookup could use: an object carrying a non-empty string id. Anything else -- null,
 * an array, an entry with no id, a number id -- is a member no search could have found the account
 * in, so a list holding one cannot say who is absent.
 */
function isAccount(x) {
  return !!x && typeof x === 'object' && !Array.isArray(x) && typeof x.id === 'string' && x.id.length > 0;
}

/**
 * Whether an account is really gone, for the outbox finishing a deletion it had to refuse.
 * Memory is not proof: the server takes the record out of `db.users` first and saves it last, so
 * while that save is failing the file still holds the profile, and the next start would expect to
 * deliver what a reap decided on memory alone had already thrown away. Only an inventory of the
 * shape loadDb keeps — an object with a `users` array of accounts, each with a usable id — can
 * show that: a primary that is missing, unreadable, or parses to anything else (null, {}, a wrong
 * `users`, a `users` holding a member with no usable id) proves nothing, because db.json.bak is
 * what a restart falls back to and it may still hold the profile. Kept here, and called with the
 * caller's own `db` and `dbFile`, so the server's own line numbers stay where its hand-kept
 * references point.
 */
export function durableAccountGone(uid, db, dbFile) {
  if (!db || !Array.isArray(db.users) || !db.users.every(isAccount)) return false;
  if (db.users.some(x => x.id === uid)) return false;
  let onDisk;
  try { onDisk = JSON.parse(fs.readFileSync(dbFile, 'utf8')); }
  catch (e) {
    console.error('accountGone: db.json could not be read', e.code || e.message);
    return false;
  }
  if (!onDisk || typeof onDisk !== 'object' || Array.isArray(onDisk) || !Array.isArray(onDisk.users)) return false;
  if (!onDisk.users.every(isAccount)) return false;
  return !onDisk.users.some(x => x.id === uid);
}

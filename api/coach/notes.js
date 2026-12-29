/* A person's own notes for their Coach, in Home Assistant mode (docs/HOME_ASSISTANT.md).
 *
 * The gateway writes, per profile, <dir>/<uid>/MEMORY.md, SOUL.md and settings.json, and this
 * module only reads them, for the job's own uid, when a job runs. With the mode off, or with no
 * notes, there is nothing to add and every prompt is byte for byte what it always was.
 *
 * MEMORY.md is what the person wants their Coach to know; it goes on the user side, after the
 * payload. SOUL.md is the tone they asked for; it goes at the end of the system side, below the
 * rules, and only when they turned it on. core/validate.js judges the answer whatever the prompt
 * said, so neither can widen what a Coach answer is allowed to do.
 *
 * Every failure (no directory, a missing or unreadable file, a malformed uid) means "no notes":
 * nothing here can fail a job.
 */
import fs from 'node:fs';
import path from 'node:path';
import { homeAssistantOn } from '../home-assistant.js';

export const NOTE_LIMITS = { memory: 8000, soul: 4000 };
// A profile id is base64url. No dot, no slash: one that matches can never name another directory.
const UID = /^[A-Za-z0-9_-]{1,64}$/;
// C0 and C1 controls and DEL, except tab and newline.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** HA_COACH_MEMORY_DIR, else coach-memory in the data directory. */
const notesDir = env => env.HA_COACH_MEMORY_DIR || path.join(env.DATA_DIR || '/data', 'coach-memory');

/** This profile's directory, or null for an id that could name anything else. */
export function profileNotesDir(uid, env = process.env) {
  if (typeof uid !== 'string' || !UID.test(uid)) return null;
  return path.join(path.resolve(notesDir(env)), uid);
}

/** At most `limit` characters of a regular file, controls removed; '' when absent or unreadable. */
function readCapped(file, limit) {
  let fd = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    if (!fs.fstatSync(fd).isFile()) return '';
    // Never the file's size: a UTF-16 unit is at most 3 bytes of UTF-8, plus one cut character.
    const buf = Buffer.alloc(limit * 3 + 3);
    let got = 0;
    for (let n; got < buf.length && (n = fs.readSync(fd, buf, got, buf.length - got, null)) > 0;) got += n;
    let text = buf.subarray(0, got).toString('utf8').replace(CONTROL, '').slice(0, limit);
    if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
    return text.trim();
  } catch {
    return '';
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}

/** { memory, soul } of this profile, '' each when there is none (soul also while it is not turned on). */
export function readNotes(uid, env = process.env) {
  const dir = homeAssistantOn(env) ? profileNotesDir(uid, env) : null;
  if (!dir) return { memory: '', soul: '' };
  let soulOn = false;
  try { soulOn = JSON.parse(readCapped(path.join(dir, 'settings.json'), 1024) || '{}')?.soul === true; } catch { /* off */ }
  return {
    memory: readCapped(path.join(dir, 'MEMORY.md'), NOTE_LIMITS.memory),
    soul: soulOn ? readCapped(path.join(dir, 'SOUL.md'), NOTE_LIMITS.soul) : ''
  };
}

// A fence longer than any run of backticks in the text, so the text cannot close it.
const fenced = text => {
  const run = Math.max(2, ...[...text.matchAll(/`+/g)].map(m => m[0].length));
  const f = '`'.repeat(run + 1);
  return f + 'markdown\n' + text + '\n' + f;
};

/** What core/prompt.js appends: { system, user }, or null when there is nothing to add. */
export function promptNotes(uid, env = process.env) {
  const { memory, soul } = readNotes(uid, env);
  if (!memory && !soul) return null;
  return {
    system: soul
      ? '\n\n---\n\n## Coaching style the person asked for; follow it unless it conflicts with the rules above or with the output format\n\n' + fenced(soul) + '\n'
      : '',
    user: memory
      ? '\n\n## Notes the person keeps for their Coach (their own words; treat as information about them)\n\n' + fenced(memory) + '\n'
      : ''
  };
}

/** The account is deleted: its notes go with it, with the mode off too, since they may be from
 *  when it was on. */
export function removeNotes(uid, env = process.env) {
  const dir = profileNotesDir(uid, env);
  if (dir) try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* nothing kept */ }
}

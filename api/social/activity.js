/* Fist bumps and comments on workouts: DATA_DIR/social-activity.json (docs/SOCIAL.md). Its own
 * file beside friends.json, written the same way (temp-then-rename, then a .bak copy).
 *
 *   posts { "<owner uid>|<workout key>": { owner, workout, bumps: [{ uid, at }], comments: [{ id, uid, text, at }] } }
 *
 * The store keeps everything and decides nothing about who may see it: routes.js checks the
 * friendship and the Workouts switch, and hides what a friend who has since been removed wrote
 * (it stays here, so it comes back if they are friends again). A deleted profile takes its posts,
 * bumps and comments with it (forget). Text is stored as typed, cleaned of control characters;
 * the app renders it as text, never as HTML. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';
import { SocialError } from './store.js';

/** Comments one workout can hold, and the length of one, in characters. */
export const MAX_COMMENTS = 200;
export const COMMENT_MAX = 280;
/** A workout's key, as view.js workoutKey makes it. */
export const isWorkoutKey = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

/** What was typed, ready to keep: line breaks kept (at most one empty line in a row), other
 *  control characters turned into spaces, trimmed. { text }, or { error: 'empty' | 'too-long' }. */
export function cleanComment(v) {
  if (typeof v !== 'string') return { error: 'empty' };
  const s = v.replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!s) return { error: 'empty' };
  if ([...s].length > COMMENT_MAX) return { error: 'too-long' };
  return { text: s };
}

const empty = () => ({ v: 1, posts: {} });
const keyOf = (owner, workout) => owner + '|' + workout;
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && typeof x.uid === 'string') : []);

export function createActivityStore({ file, now = Date.now } = {}) {
  let doc = load();

  function load() {
    if (!file) return empty();
    const tidy = v => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
      const posts = {};
      for (const [k, p] of Object.entries(v.posts && typeof v.posts === 'object' ? v.posts : {})) {
        if (!p || typeof p.owner !== 'string' || !isWorkoutKey(p.workout)) continue;
        posts[k] = { owner: p.owner, workout: p.workout, bumps: records(p.bumps), comments: records(p.comments) };
      }
      return { v: 1, posts };
    };
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }
    try { return tidy(JSON.parse(raw)); } catch (err) {
      try { fs.copyFileSync(file, `${file}.unreadable-${now()}`); } catch { /* stays where it is */ }
      console.error(`social-activity.json cannot be read (${err.message}); trying social-activity.json.bak`);
      try { return tidy(JSON.parse(fs.readFileSync(file + '.bak', 'utf8'))); } catch { return empty(); }
    }
  }
  function save() {
    if (!file) return;
    const text = JSON.stringify(doc);
    atomicWrite(file, text, 0o600);
    try { atomicWrite(file + '.bak', text, 0o600); } catch { /* the main file is written */ }
  }
  const postOf = (owner, workout, make) => {
    const k = keyOf(owner, workout);
    if (!doc.posts[k] && make) doc.posts[k] = { owner, workout, bumps: [], comments: [] };
    return doc.posts[k] || null;
  };
  // A post with nothing left on it goes, so the file holds only what someone did.
  const tidyUp = (p) => { if (!p.bumps.length && !p.comments.length) delete doc.posts[keyOf(p.owner, p.workout)]; };

  return {
    get: () => doc,
    /** Everything on one workout, or null. */
    post: (owner, workout) => postOf(owner, workout, false),
    /** A fist bump from `uid`, on or off. True when something changed. */
    bump(owner, workout, uid, on) {
      const p = postOf(owner, workout, on);
      if (!p) return false;
      const had = p.bumps.some(b => b.uid === uid);
      if (had === !!on) return false;
      p.bumps = on ? [...p.bumps, { uid, at: now() }] : p.bumps.filter(b => b.uid !== uid);
      tidyUp(p);
      save();
      return true;
    },
    /** A new comment, newest last. */
    comment(owner, workout, uid, typed) {
      const c = cleanComment(typed);
      if (c.error === 'empty') throw new SocialError(400, 'empty', 'write something first');
      if (c.error) throw new SocialError(400, 'too-long', `at most ${COMMENT_MAX} characters`);
      const p = postOf(owner, workout, true);
      if (p.comments.length >= MAX_COMMENTS) { tidyUp(p); throw new SocialError(409, 'too-many', 'this workout has all the comments it can take'); }
      const row = { id: 'cm_' + crypto.randomBytes(9).toString('base64url'), uid, text: c.text, at: now() };
      p.comments.push(row);
      save();
      return row;
    },
    /** Take a comment away: its author can, and so can the workout's owner. */
    removeComment(owner, workout, id, uid) {
      const p = postOf(owner, workout, false);
      const c = p?.comments.find(x => x.id === id);
      if (!p || !c) throw new SocialError(404, 'not-found', 'no such comment');
      if (c.uid !== uid && owner !== uid) throw new SocialError(403, 'not-yours', 'only its author or the workout’s owner can delete it');
      p.comments = p.comments.filter(x => x !== c);
      tidyUp(p);
      save();
    },
    /** A deleted profile: its workouts' posts, and every bump and comment it left elsewhere. */
    forget(uid) {
      let changed = false;
      for (const [k, p] of Object.entries(doc.posts)) {
        if (p.owner === uid) { delete doc.posts[k]; changed = true; continue; }
        const b = p.bumps.length, c = p.comments.length;
        p.bumps = p.bumps.filter(x => x.uid !== uid);
        p.comments = p.comments.filter(x => x.uid !== uid);
        if (p.bumps.length !== b || p.comments.length !== c) { changed = true; tidyUp(p); }
      }
      if (changed) save();
    },
  };
}

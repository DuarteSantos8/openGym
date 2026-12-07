/* Friends on this server: DATA_DIR/friends.json (docs/SOCIAL.md). Its own file, apart from db.json
 * and org.json, so the social module stays out of the way of upstream storage changes.
 *
 *   codes[]   { uid, code, created }       one friend code per profile, FR-XXXXX-XXXXX
 *   links[]   { id, from, to, status: 'pending'|'active', created, since?, share: { [uid]: Share } }
 *
 * A link is a request from `from` to `to` until `to` accepts it. Either side can end it, and
 * then it is gone. Share is what that side lets the other see (the trainers' consent model, cut
 * down to three categories): ranks and workouts on by default, body weight off. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export const SHARE_KEYS = ['ranks', 'workouts', 'bodyweight'];
export const SHARE_DEFAULTS = { ranks: true, workouts: true, bodyweight: false };
/** Friends a profile can have, and requests it can have open, at once. */
export const MAX_FRIENDS = 200;
export const MAX_PENDING = 50;

export class SocialError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export function makeFriendCode(rand = crypto.randomBytes) {
  const b = rand(10);
  let s = '';
  for (let i = 0; i < 10; i++) s += CODE_ALPHABET[b[i] & 31];
  return `FR-${s.slice(0, 5)}-${s.slice(5)}`;
}
/** What was typed, the way it was printed: case, spaces, dashes and the FR prefix do not matter. */
export const normalizeFriendCode = v => {
  const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^FR(?=[A-Z0-9]{10}$)/, '');
  return s.length === 10 ? `FR-${s.slice(0, 5)}-${s.slice(5)}` : null;
};
export const cleanShare = v => Object.fromEntries(SHARE_KEYS.map(k => [k, v && typeof v[k] === 'boolean' ? v[k] : SHARE_DEFAULTS[k]]));

const empty = () => ({ v: 1, codes: [], links: [] });

export function createSocialStore({ file, now = Date.now, rand = crypto.randomBytes } = {}) {
  let doc = load();

  function load() {
    if (!file) return empty();
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }
    try {
      const v = JSON.parse(raw);
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
      return { v: 1, codes: Array.isArray(v.codes) ? v.codes : [], links: Array.isArray(v.links) ? v.links : [] };
    } catch (err) {
      try { fs.copyFileSync(file, `${file}.unreadable-${now()}`); } catch { /* stays where it is */ }
      console.error(`friends.json cannot be read (${err.message}); trying friends.json.bak`);
      try { const v = JSON.parse(fs.readFileSync(file + '.bak', 'utf8')); return { v: 1, codes: v.codes || [], links: v.links || [] }; } catch { return empty(); }
    }
  }
  function save() {
    if (!file) return;
    const text = JSON.stringify(doc);
    atomicWrite(file, text, 0o600);
    try { atomicWrite(file + '.bak', text, 0o600); } catch { /* the main file is written */ }
  }
  const linkId = () => 'fl_' + crypto.randomBytes(9).toString('base64url');
  const other = (l, uid) => (l.from === uid ? l.to : l.from);
  const mine = uid => doc.links.filter(l => l.from === uid || l.to === uid);
  const find = (uid, id) => {
    const l = doc.links.find(x => x.id === id && (x.from === uid || x.to === uid));
    if (!l) throw new SocialError(404, 'not-found', 'no such friend or request');
    return l;
  };

  return {
    get: () => doc,
    /** This profile's friend code, made on first ask. */
    codeOf(uid) {
      let c = doc.codes.find(x => x.uid === uid);
      if (!c) {
        let code;
        do { code = makeFriendCode(rand); } while (doc.codes.some(x => x.code === code));
        c = { uid, code, created: now() };
        doc.codes.push(c);
        save();
      }
      return c.code;
    },
    /** A new code; the old one stops working. Friends you have stay. */
    rotate(uid) {
      doc.codes = doc.codes.filter(x => x.uid !== uid);
      save();
      return this.codeOf(uid);
    },
    ownerOf(code) {
      const n = normalizeFriendCode(code);
      return n ? doc.codes.find(x => x.code === n)?.uid || null : null;
    },
    linksOf: uid => mine(uid).map(l => ({ ...l, other: other(l, uid) })),
    /** The active link between two profiles, or null. */
    between(a, b) {
      return doc.links.find(l => l.status === 'active' && ((l.from === a && l.to === b) || (l.from === b && l.to === a))) || null;
    },
    /** Ask `code`'s owner to be friends. If they had already asked you, you are friends now. */
    request(uid, code, exists = () => true) {
      const to = this.ownerOf(code);
      if (!to || !exists(to)) throw new SocialError(404, 'unknown-code', 'nobody on this server has that code');
      if (to === uid) throw new SocialError(400, 'own-code', 'that is your own code');
      const have = doc.links.find(l => (l.from === uid && l.to === to) || (l.from === to && l.to === uid));
      if (have?.status === 'active') throw new SocialError(409, 'already-friends', 'you are friends already');
      if (have && have.from === uid) throw new SocialError(409, 'already-asked', 'you asked already');
      if (have) return this.accept(uid, have.id);
      if (mine(uid).filter(l => l.status === 'active').length >= MAX_FRIENDS) throw new SocialError(409, 'too-many', 'that is a lot of friends');
      if (mine(uid).filter(l => l.status === 'pending' && l.from === uid).length >= MAX_PENDING) throw new SocialError(409, 'too-many', 'too many open requests');
      const l = { id: linkId(), from: uid, to, status: 'pending', created: now(), share: { [uid]: cleanShare() } };
      doc.links.push(l);
      save();
      return l;
    },
    accept(uid, id) {
      const l = find(uid, id);
      if (l.status !== 'pending' || l.to !== uid) throw new SocialError(409, 'not-pending', 'nothing to accept');
      l.status = 'active';
      l.since = now();
      l.share = { ...l.share, [uid]: cleanShare(l.share?.[uid]) };
      save();
      return l;
    },
    /** Turn down a request to you, or take back your own. */
    decline(uid, id) {
      const l = find(uid, id);
      if (l.status !== 'pending') throw new SocialError(409, 'not-pending', 'nothing to decline');
      doc.links = doc.links.filter(x => x !== l);
      save();
    },
    remove(uid, id) {
      const l = find(uid, id);
      doc.links = doc.links.filter(x => x !== l);
      save();
    },
    setShare(uid, id, share) {
      const l = find(uid, id);
      l.share = { ...l.share, [uid]: cleanShare({ ...cleanShare(l.share?.[uid]), ...share }) };
      save();
      return l.share[uid];
    },
    /** What `uid` lets the other side of `l` see. */
    shareOf: (l, uid) => cleanShare(l?.share?.[uid]),
    /** A deleted profile: its code and every link it had go. */
    forget(uid) {
      const before = doc.codes.length + doc.links.length;
      doc.codes = doc.codes.filter(x => x.uid !== uid);
      doc.links = doc.links.filter(l => l.from !== uid && l.to !== uid);
      if (doc.codes.length + doc.links.length !== before) save();
    },
  };
}

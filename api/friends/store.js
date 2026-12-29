/* Friendships, invite codes, opt-in preferences and block lists: DATA_DIR/friends.json (docs/FRIENDS.md).
 *
 * One small document held in memory and written through on every change (temp-then-rename, plus
 * friends.json.bak like org.json). permissions.js reads this in-memory copy on every request, so a
 * scope change, remove, block or opt-out counts from the very next request.
 *
 *   prefs[uid]     { enabled, discoverable, defaults, updated }
 *   codes[]        { id, hash, ownerId, uses, maxUses, expires, created, revokedAt }
 *   friendships[]  { id, a, b, requester, status: 'pending'|'active'|'ended',
 *                    scopes: { [uid]: { metrics, plans, workouts, bodyweight } },
 *                    consentIds: { [uid]: consentId }, created, updated, endedAt?, endedBy? }
 *   blocks[]       { by, target, at }
 *   consents[]     consent.js records (kind: 'friend') */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';
import { consentRecord } from '../consent.js';
import { cleanFriendScopes, FRIEND_DEFAULTS } from './scopes.js';

const DAY = 86400000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no 0/O/1/I
const empty = () => ({ v: 1, prefs: {}, codes: [], friendships: [], blocks: [], consents: [] });
const id = prefix => prefix + crypto.randomBytes(9).toString('base64url');
const hashCode = norm => crypto.createHash('sha256').update('friend-code:' + norm).digest('hex');

export class FriendError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** `FR-ABCDE-FGHJK`, 50 random bits. Only its SHA-256 hash is stored. */
export function makeFriendCode(rand = crypto.randomBytes) {
  const b = rand(10);
  let s = '';
  for (let i = 0; i < 10; i++) s += CODE_ALPHABET[b[i] & 31];
  return `FR-${s.slice(0, 5)}-${s.slice(5)}`;
}

/** Normalize a typed or scanned friend code (accepts raw code, FR-XXXXX-XXXXX, or a URL with ?code=). */
export function normalizeFriendCode(v) {
  let raw = String(v || '').trim();
  if (!raw) return null;
  if (/[?#]/.test(raw) || /^https?:\/\//i.test(raw)) {
    const m = /[?&#]code=([^&#]+)/i.exec(raw);
    if (m) {
      try { raw = decodeURIComponent(m[1]); } catch { raw = m[1]; }
    }
  }
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^FR(?=[A-Z0-9]{10}$)/, '');
  return s.length === 10 ? s : null;
}

const pairKey = (u1, u2) => (u1 < u2 ? [u1, u2] : [u2, u1]);

export function createFriendsStore({ file, now = Date.now } = {}) {
  let data = load();

  function load() {
    if (!file) return empty();
    const parse = t => {
      const v = JSON.parse(t);
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
      return v;
    };
    const fill = v => {
      if (!v.prefs || typeof v.prefs !== 'object' || Array.isArray(v.prefs)) v.prefs = {};
      for (const k of ['codes', 'friendships', 'blocks', 'consents']) {
        if (!Array.isArray(v[k])) v[k] = [];
      }
      v.v = 1;
      return v;
    };
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }
    try { return fill(parse(raw)); }
    catch (err) {
      try { fs.copyFileSync(file, `${file}.unreadable-${now()}`); } catch { /* stays where it is */ }
      console.error(`friends.json cannot be read (${err.message}); trying friends.json.bak`);
      try { return fill(parse(fs.readFileSync(file + '.bak', 'utf8'))); }
      catch { return empty(); }
    }
  }

  function save() {
    if (!file) return;
    const text = JSON.stringify(data);
    atomicWrite(file, text, 0o600);
    try { atomicWrite(file + '.bak', text, 0o600); }
    catch (e) { console.error('friends.json.bak could not be written', e.message); }
  }

  function mutate(fn) {
    const before = JSON.stringify(data);
    try {
      const out = fn(data);
      save();
      return out;
    } catch (e) {
      data = JSON.parse(before);
      throw e;
    }
  }

  const getPrefs = uid => {
    const p = data.prefs[uid];
    if (!p) return { enabled: false, discoverable: false, defaults: { ...FRIEND_DEFAULTS }, updated: 0 };
    return {
      enabled: !!p.enabled,
      discoverable: !!p.enabled && !!p.discoverable,
      defaults: cleanFriendScopes(p.defaults, FRIEND_DEFAULTS),
      updated: p.updated || 0,
    };
  };

  const peerOf = (f, uid) => (f.a === uid ? f.b : f.a);
  const involves = (f, uid) => f.a === uid || f.b === uid;
  const isBlocked = (u1, u2) =>
    data.blocks.some(b => (b.by === u1 && b.target === u2) || (b.by === u2 && b.target === u1));

  function endFriendship(d, f, by) {
    if (f.status === 'ended') return;
    f.status = 'ended';
    f.endedAt = now();
    f.endedBy = by;
    f.updated = now();
    for (const c of d.consents) {
      if (c.subjectId === f.id && !c.revokedAt) c.revokedAt = now();
    }
  }

  function revokeUserCodes(d, uid) {
    const t = now();
    for (const c of d.codes) {
      if (c.ownerId === uid && !c.revokedAt) c.revokedAt = t;
    }
  }

  function findLiveBetween(u1, u2) {
    const [a, b] = pairKey(u1, u2);
    return data.friendships.find(f => f.a === a && f.b === b && f.status !== 'ended') || null;
  }

  function activeBetween(u1, u2) {
    if (!u1 || !u2 || u1 === u2) return null;
    if (isBlocked(u1, u2)) return null;
    if (!getPrefs(u1).enabled || !getPrefs(u2).enabled) return null;
    const f = findLiveBetween(u1, u2);
    return f && f.status === 'active' ? f : null;
  }

  return {
    get: () => data,
    getPrefs,
    isBlocked,
    activeBetween,

    /** Update user's Friends preferences. Turning enabled off ends all active/pending friendships and live codes. */
    setPrefs(uid, patch = {}) {
      return mutate(d => {
        const cur = getPrefs(uid);
        const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled;
        const discoverable = enabled
          ? (typeof patch.discoverable === 'boolean' ? patch.discoverable : cur.discoverable)
          : false;
        const defaults = patch.defaults !== undefined
          ? cleanFriendScopes(patch.defaults, cur.defaults)
          : cur.defaults;
        const next = { enabled, discoverable, defaults, updated: now() };
        d.prefs[uid] = next;
        let ended = 0;
        if (!enabled) {
          for (const f of d.friendships) {
            if (involves(f, uid) && f.status !== 'ended') {
              endFriendship(d, f, 'opt-out');
              ended++;
            }
          }
          revokeUserCodes(d, uid);
        }
        return { ...next, ended };
      });
    },

    /** Create an invite code (FR-XXXXX-XXXXX). Only its hash is stored. */
    createCode({ ownerId, maxUses = 1, days = 7 }) {
      return mutate(d => {
        if (!getPrefs(ownerId).enabled) {
          throw new FriendError(400, 'friends-disabled', 'turn on Friends first');
        }
        const code = makeFriendCode();
        const row = {
          id: id('fk_'),
          hash: hashCode(normalizeFriendCode(code)),
          ownerId,
          uses: 0,
          maxUses: Math.max(1, Math.min(20, Math.floor(Number(maxUses)) || 1)),
          expires: now() + Math.max(1, Math.min(30, Number(days) || 7)) * DAY,
          created: now(),
          revokedAt: null,
        };
        d.codes.push(row);
        d.codes = d.codes.filter(c => c === row || Math.max(c.expires, c.revokedAt || 0) > now() - 30 * DAY);
        return { code, row };
      });
    },

    findCode(typed) {
      const norm = normalizeFriendCode(typed);
      if (!norm) return null;
      const h = hashCode(norm);
      const c = data.codes.find(x => x.hash === h);
      if (!c || c.revokedAt || c.expires <= now() || c.uses >= c.maxUses) return null;
      return c;
    },

    codesOf(ownerId) {
      const t = now();
      return data.codes
        .filter(c => c.ownerId === ownerId && !c.revokedAt && c.expires > t && c.uses < c.maxUses)
        .map(c => ({ id: c.id, uses: c.uses, maxUses: c.maxUses, expires: c.expires, created: c.created }));
    },

    revokeCode(ownerId, codeId) {
      return mutate(d => {
        const c = d.codes.find(x => x.id === codeId && x.ownerId === ownerId);
        if (!c) throw new FriendError(404, 'no-code', 'no such code');
        c.revokedAt = c.revokedAt || now();
        return c;
      });
    },

    /** Create a pending friend request from `fromId` to `toId`. */
    request({ fromId, toId, scopes, viaCode = null, lang = 'en' }) {
      return mutate(d => {
        if (!fromId || !toId || fromId === toId) {
          throw new FriendError(400, 'self', 'you cannot add yourself');
        }
        if (!getPrefs(fromId).enabled) {
          throw new FriendError(400, 'friends-disabled', 'turn on Friends first');
        }
        if (!getPrefs(toId).enabled) {
          throw new FriendError(404, 'not-found', 'no such user');
        }
        if (isBlocked(fromId, toId)) {
          throw new FriendError(404, 'not-found', 'no such user');
        }
        const existing = findLiveBetween(fromId, toId);
        if (existing) {
          throw new FriendError(
            409,
            existing.status === 'active' ? 'already-friends' : 'already-pending',
            existing.status === 'active' ? 'already friends' : 'request already pending'
          );
        }
        if (viaCode) {
          const c = d.codes.find(x => x.id === viaCode.id);
          if (!c || c.revokedAt || c.expires <= now() || c.uses >= c.maxUses) {
            throw new FriendError(404, 'code-invalid', 'that code is wrong, used up or expired');
          }
          c.uses++;
        }
        const [a, b] = pairKey(fromId, toId);
        const fId = id('fr_');
        const cleaned = cleanFriendScopes(scopes, getPrefs(fromId).defaults);
        const cRec = consentRecord({
          kind: 'friend',
          memberId: fromId,
          subjectId: fId,
          scopes: cleaned,
          lang,
          now: now(),
        });
        d.consents.push(cRec);
        const row = {
          id: fId,
          a,
          b,
          requester: fromId,
          status: 'pending',
          scopes: { [fromId]: cleaned },
          consentIds: { [fromId]: cRec.id },
          created: now(),
          updated: now(),
        };
        d.friendships.push(row);
        return row;
      });
    },

    /** Accept or decline an incoming request, or cancel an outgoing request. */
    answer({ uid, friendshipId, accept, scopes, lang = 'en' }) {
      return mutate(d => {
        const f = d.friendships.find(x => x.id === friendshipId && involves(x, uid));
        if (!f || f.status !== 'pending') {
          throw new FriendError(404, 'no-request', 'no such request');
        }
        if (accept) {
          if (f.requester === uid) {
            throw new FriendError(400, 'cannot-accept-own', 'wait for them to accept');
          }
          const peer = peerOf(f, uid);
          if (!getPrefs(uid).enabled) {
            throw new FriendError(400, 'friends-disabled', 'turn on Friends first');
          }
          if (!getPrefs(peer).enabled || isBlocked(uid, peer)) {
            endFriendship(d, f, 'unavailable');
            throw new FriendError(404, 'not-found', 'no such request');
          }
          const cleaned = cleanFriendScopes(scopes, getPrefs(uid).defaults);
          const cRec = consentRecord({
            kind: 'friend',
            memberId: uid,
            subjectId: f.id,
            scopes: cleaned,
            lang,
            now: now(),
          });
          d.consents.push(cRec);
          f.scopes[uid] = cleaned;
          f.consentIds[uid] = cRec.id;
          f.status = 'active';
          f.updated = now();
          return f;
        }
        endFriendship(d, f, f.requester === uid ? 'cancelled' : 'declined');
        return f;
      });
    },

    /** Update what `uid` shares with the peer in an active (or outgoing pending) friendship. */
    updateScopes(uid, friendshipId, scopes, lang = 'en') {
      return mutate(d => {
        const f = d.friendships.find(x => x.id === friendshipId && involves(x, uid) && x.status !== 'ended');
        if (!f) throw new FriendError(404, 'no-friendship', 'no such friend');
        if (f.status === 'pending' && f.requester !== uid) {
          throw new FriendError(404, 'no-friendship', 'no such friend');
        }
        const cleaned = cleanFriendScopes(scopes, f.scopes[uid] || getPrefs(uid).defaults);
        const prevConsentId = f.consentIds?.[uid];
        if (prevConsentId) {
          const old = d.consents.find(c => c.id === prevConsentId);
          if (old && !old.revokedAt) old.revokedAt = now();
        }
        const cRec = consentRecord({
          kind: 'friend',
          memberId: uid,
          subjectId: f.id,
          scopes: cleaned,
          lang,
          now: now(),
        });
        d.consents.push(cRec);
        f.scopes[uid] = cleaned;
        f.consentIds[uid] = cRec.id;
        f.updated = now();
        return f;
      });
    },

    /** Remove a friend or end a pending request in both directions immediately. */
    remove(uid, friendshipId) {
      return mutate(d => {
        const f = d.friendships.find(x => x.id === friendshipId && involves(x, uid) && x.status !== 'ended');
        if (!f) throw new FriendError(404, 'no-friendship', 'no such friend');
        endFriendship(d, f, 'removed');
        return f;
      });
    },

    /** Block a user: ends any active/pending friendship immediately and prevents future requests. */
    block(by, target) {
      return mutate(d => {
        if (!by || !target || by === target) throw new FriendError(400, 'self', 'you cannot block yourself');
        let ended = null;
        for (const f of d.friendships) {
          if (involves(f, by) && involves(f, target) && f.status !== 'ended') {
            endFriendship(d, f, 'blocked');
            ended = f;
          }
        }
        if (!d.blocks.some(b => b.by === by && b.target === target)) {
          d.blocks.push({ by, target, at: now() });
        }
        return { by, target, endedId: ended?.id || null };
      });
    },

    /** Unblock a user. Never restores a previous friendship. */
    unblock(by, target) {
      return mutate(d => {
        const before = d.blocks.length;
        d.blocks = d.blocks.filter(b => !(b.by === by && b.target === target));
        return { removed: d.blocks.length < before };
      });
    },

    blocksOf: uid => data.blocks.filter(b => b.by === uid).map(b => ({ userId: b.target, at: b.at })),

    /** The scopes `ownerId` grants to `viewerId`, or null when they are not active friends. */
    grantScopes(viewerId, ownerId) {
      const f = activeBetween(viewerId, ownerId);
      if (!f) return null;
      return { id: f.id, scopes: cleanFriendScopes(f.scopes?.[ownerId]) };
    },

    /** All active, incoming, outgoing friendships and blocks for `uid`. */
    listFor(uid) {
      const active = [], incoming = [], outgoing = [];
      for (const f of data.friendships) {
        if (!involves(f, uid) || f.status === 'ended') continue;
        const peerId = peerOf(f, uid);
        if (isBlocked(uid, peerId)) continue;
        if (f.status === 'active') {
          if (!getPrefs(peerId).enabled || !getPrefs(uid).enabled) continue;
          active.push({
            id: f.id,
            peerId,
            myScopes: cleanFriendScopes(f.scopes?.[uid]),
            theirScopes: cleanFriendScopes(f.scopes?.[peerId]),
            created: f.created,
            updated: f.updated,
          });
        } else if (f.status === 'pending') {
          if (f.requester === uid) {
            outgoing.push({
              id: f.id,
              peerId,
              myScopes: cleanFriendScopes(f.scopes?.[uid]),
              created: f.created,
            });
          } else {
            incoming.push({
              id: f.id,
              peerId,
              theirScopes: cleanFriendScopes(f.scopes?.[peerId]),
              created: f.created,
            });
          }
        }
      }
      return { active, incoming, outgoing, blocks: data.blocks.filter(b => b.by === uid) };
    },

    /** Remove every reference to a deleted user. Returns the IDs of former peers (for shareLog.anonymize). */
    removeUser(uid) {
      return mutate(d => {
        const peers = new Set();
        for (const f of d.friendships) {
          if (involves(f, uid)) peers.add(peerOf(f, uid));
        }
        delete d.prefs[uid];
        d.codes = d.codes.filter(c => c.ownerId !== uid);
        d.friendships = d.friendships.filter(f => !involves(f, uid));
        d.blocks = d.blocks.filter(b => b.by !== uid && b.target !== uid);
        d.consents = d.consents.filter(c => c.memberId !== uid);
        return [...peers];
      });
    },
  };
}

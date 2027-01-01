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
import { cleanFriendScopes, FRIEND_DEFAULTS, friendSharesNothing } from './scopes.js';
import { CHALLENGE_METRICS } from './challenges.js';

const DAY = 86400000;
const DECLINE_COOLDOWN_MS = DAY;
const PRUNE_RETENTION_MS = 30 * DAY;
const MAX_REVOKED_CONSENTS_PER_USER = 200;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no 0/O/1/I
const KUDOS_KINDS = new Set(['fire', 'clap', 'muscle', 'trophy']);
const MAX_BLOCKS_PER_USER = 500;
const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};
const cleanText = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, n) : '');
const empty = () => ({ v: 1, prefs: {}, codes: [], friendships: [], blocks: [], consents: [], kudos: [], challenges: [] });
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
  if (typeof v !== 'string') return null;
  let raw = v.trim();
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
      for (const k of ['codes', 'friendships', 'blocks', 'consents', 'kudos', 'challenges']) {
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
      try {
        const corrupt = `${file}.unreadable-${now()}`;
        fs.copyFileSync(file, corrupt);
        fs.chmodSync(corrupt, 0o600);
      } catch { /* stays where it is */ }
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

  function prune(d) {
    const t = now();
    const cutoff = t - PRUNE_RETENTION_MS;

    // Prune ended friendships older than retention, and keep only the latest ended row per pair
    // (preserving any active 24h decline cooldown) so request/cancel loops cannot grow forever.
    const endedByPair = new Map();
    const liveFriendships = [];
    for (const f of d.friendships) {
      if (f.status !== 'ended') { liveFriendships.push(f); continue; }
      const ts = f.endedAt || f.updated || 0;
      if (ts < cutoff) continue;
      const key = `${f.a}|${f.b}`;
      const list = endedByPair.get(key) || [];
      list.push(f);
      endedByPair.set(key, list);
    }
    const keptEnded = [];
    for (const list of endedByPair.values()) {
      list.sort((x, y) => (y.endedAt || y.updated || 0) - (x.endedAt || x.updated || 0));
      const latest = list[0];
      keptEnded.push(latest);
      // Also retain the newest decline inside cooldown for each direction if distinct from latest.
      for (const f of list.slice(1)) {
        if (f.endedBy === 'declined' && (t - (f.endedAt || 0)) < DECLINE_COOLDOWN_MS && !keptEnded.some(k => k.a === f.a && k.b === f.b && k.requester === f.requester && k.endedBy === 'declined')) {
          keptEnded.push(f);
        }
      }
    }
    d.friendships = [...liveFriendships, ...keptEnded];

    // Prune revoked consents older than retention, and cap revoked consents per user.
    const activeConsents = [];
    const revokedByUser = new Map();
    for (const c of d.consents) {
      if (!c.revokedAt) { activeConsents.push(c); continue; }
      if (c.revokedAt < cutoff) continue;
      const list = revokedByUser.get(c.memberId) || [];
      list.push(c);
      revokedByUser.set(c.memberId, list);
    }
    const keptRevoked = [];
    for (const list of revokedByUser.values()) {
      if (list.length > MAX_REVOKED_CONSENTS_PER_USER) {
        list.sort((x, y) => (y.revokedAt || 0) - (x.revokedAt || 0));
        keptRevoked.push(...list.slice(0, MAX_REVOKED_CONSENTS_PER_USER));
      } else {
        keptRevoked.push(...list);
      }
    }
    d.consents = [...activeConsents, ...keptRevoked];

    // Prune declined/ended challenges older than retention.
    d.challenges = d.challenges.filter(ch => {
      if (ch.status !== 'declined' && ch.status !== 'ended') return true;
      return (ch.updated || 0) >= cutoff;
    });
  }

  function mutate(fn) {
    const before = JSON.stringify(data);
    try {
      const out = fn(data);
      prune(data);
      save();
      return out;
    } catch (e) {
      data = JSON.parse(before);
      throw e;
    }
  }

  const getPrefs = uid => {
    const p = data.prefs[uid];
    if (!p) return { enabled: false, discoverable: false, notifications: true, defaults: { ...FRIEND_DEFAULTS }, updated: 0 };
    return {
      enabled: !!p.enabled,
      discoverable: !!p.enabled && !!p.discoverable,
      notifications: p.notifications !== false,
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

  function endPairExtras(d, u1, u2) {
    const t = now();
    d.kudos = d.kudos.filter(k => !((k.fromId === u1 && k.toId === u2) || (k.fromId === u2 && k.toId === u1)));
    for (const ch of d.challenges) {
      if (((ch.fromId === u1 && ch.toId === u2) || (ch.fromId === u2 && ch.toId === u1)) && (ch.status === 'pending' || ch.status === 'active')) {
        ch.status = 'ended';
        ch.updated = t;
      }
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
        const notifications = typeof patch.notifications === 'boolean' ? patch.notifications : cur.notifications;
        const defaults = patch.defaults !== undefined
          ? cleanFriendScopes(patch.defaults, cur.defaults)
          : cur.defaults;
        const next = { enabled, discoverable, notifications, defaults, updated: now() };
        d.prefs[uid] = next;
        let ended = 0;
        if (!enabled) {
          for (const f of d.friendships) {
            if (involves(f, uid) && f.status !== 'ended') {
              endFriendship(d, f, 'opt-out');
              ended++;
            }
          }
          for (const ch of d.challenges) {
            if ((ch.fromId === uid || ch.toId === uid) && (ch.status === 'pending' || ch.status === 'active')) {
              ch.status = 'ended';
              ch.updated = now();
            }
          }
          d.kudos = d.kudos.filter(k => k.fromId !== uid && k.toId !== uid);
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
        if (!viaCode) {
          const [pa, pb] = pairKey(fromId, toId);
          const cooled = d.friendships.some(f =>
            f.status === 'ended' &&
            f.a === pa && f.b === pb &&
            f.requester === fromId &&
            f.endedBy === 'declined' &&
            (now() - (f.endedAt || 0)) < DECLINE_COOLDOWN_MS
          );
          if (cooled) {
            throw new FriendError(429, 'declined-cooldown', 'request was declined recently, try again later');
          }
        }
        const cleaned = cleanFriendScopes(scopes, getPrefs(fromId).defaults);
        if (friendSharesNothing(cleaned)) {
          throw new FriendError(400, 'nothing-shared', 'share at least one category');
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
      const res = mutate(d => {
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
            return { err: new FriendError(404, 'not-found', 'no such request') };
          }
          const cleaned = cleanFriendScopes(scopes, getPrefs(uid).defaults);
          if (friendSharesNothing(cleaned)) {
            throw new FriendError(400, 'nothing-shared', 'share at least one category');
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
          f.status = 'active';
          f.updated = now();
          return f;
        }
        endFriendship(d, f, f.requester === uid ? 'cancelled' : 'declined');
        return f;
      });
      if (res?.err) throw res.err;
      return res;
    },

    /** Update what `uid` shares with the peer in an active friendship. */
    updateScopes(uid, friendshipId, scopes, lang = 'en') {
      return mutate(d => {
        const f = d.friendships.find(x => x.id === friendshipId && involves(x, uid) && x.status === 'active');
        if (!f) throw new FriendError(404, 'no-friendship', 'no such friend');
        const cleaned = cleanFriendScopes(scopes, f.scopes[uid] || getPrefs(uid).defaults);
        if (friendSharesNothing(cleaned)) {
          throw new FriendError(400, 'nothing-shared', 'share at least one category');
        }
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
        // End any pending/active challenges between this pair whose required category was revoked,
        // so hidden challenges cannot keep counting against the per-user quota.
        const peerId = peerOf(f, uid);
        for (const ch of d.challenges) {
          if (ch.status !== 'pending' && ch.status !== 'active') continue;
          const samePair = (ch.fromId === uid && ch.toId === peerId) || (ch.fromId === peerId && ch.toId === uid);
          if (!samePair) continue;
          const needCat = ch.metric === 'sessions' ? 'metrics' : 'workouts';
          if (cleaned[needCat] !== 'view') {
            if (ch.status === 'pending') ch.dismissedBy = [ch.fromId, ch.toId];
            ch.status = 'ended';
            ch.updated = now();
          }
        }
        return f;
      });
    },

    /** Remove a friend or end a pending request in both directions immediately. */
    remove(uid, friendshipId) {
      return mutate(d => {
        const f = d.friendships.find(x => x.id === friendshipId && involves(x, uid) && x.status !== 'ended');
        if (!f) throw new FriendError(404, 'no-friendship', 'no such friend');
        endFriendship(d, f, 'removed');
        endPairExtras(d, f.a, f.b);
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
          const mine = d.blocks.filter(b => b.by === by).length;
          if (mine >= MAX_BLOCKS_PER_USER) {
            throw new FriendError(409, 'too-many-blocks', 'block list is full');
          }
          d.blocks.push({ by, target, at: now() });
        }
        endPairExtras(d, by, target);
        return { by, target, endedId: ended?.id || null, endedStatus: ended?.status || null };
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

    /** Toggle or switch a kudos reaction on a friend's workout. */
    toggleKudos({ fromId, toId, workoutId, kind }) {
      return mutate(d => {
        if (!KUDOS_KINDS.has(kind)) throw new FriendError(400, 'bad-kind', 'unknown reaction');
        const wid = typeof workoutId === 'string' ? workoutId.trim().slice(0, 128) : '';
        if (!wid) throw new FriendError(400, 'missing', 'missing workout id');
        const cutoff = now() - 365 * DAY;
        d.kudos = d.kudos.filter(k => (k.at || 0) >= cutoff);
        const idx = d.kudos.findIndex(k => k.fromId === fromId && k.toId === toId && k.workoutId === wid);
        if (idx >= 0) {
          if (d.kudos[idx].kind === kind) {
            d.kudos.splice(idx, 1);
            return { active: false, created: false };
          }
          d.kudos[idx].kind = kind;
          d.kudos[idx].at = now();
          return { active: true, created: false, row: d.kudos[idx] };
        }
        const row = { id: id('kd_'), fromId, toId, workoutId: wid, kind, at: now() };
        d.kudos.push(row);
        return { active: true, created: true, row };
      });
    },

    kudosForOwner(ownerId, viewerId, workoutIds = null, { allowFrom = null } = {}) {
      const want = workoutIds ? new Set(workoutIds.map(String)) : null;
      const out = Object.create(null);
      for (const k of data.kudos) {
        if (k.toId !== ownerId) continue;
        if (want && !want.has(k.workoutId)) continue;
        if (k.fromId !== viewerId) {
          if (isBlocked(viewerId, k.fromId)) continue;
          if (allowFrom && !allowFrom(k.fromId)) continue;
        }
        if (!out[k.workoutId]) out[k.workoutId] = [];
        const mine = k.fromId === viewerId;
        out[k.workoutId].push({
          id: k.id,
          ...(mine ? { fromId: k.fromId } : {}),
          kind: k.kind,
          mine,
          at: k.at,
        });
      }
      return out;
    },

    /** Create a 1:1 challenge between two active friends. */
    createChallenge({ fromId, toId, metric, exId = null, title = '', startDate, endDate, today = null, isPeerUsable = null }) {
      return mutate(d => {
        const isExpired = ch => !!(today && isISO(today) && ch.endDate < today);
        if (!activeBetween(fromId, toId)) throw new FriendError(404, 'not-found', 'no such friend');
        if (!CHALLENGE_METRICS.includes(metric)) throw new FriendError(400, 'bad-metric', 'invalid challenge metric');
        const cleanExId = metric === 'e1rm' && typeof exId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(exId.trim())
          ? exId.trim()
          : null;
        if (metric === 'e1rm' && !cleanExId) throw new FriendError(400, 'missing-ex', 'exercise required for e1rm challenge');
        if (!isISO(startDate) || !isISO(endDate) || startDate > endDate) {
          throw new FriendError(400, 'bad-dates', 'invalid challenge dates');
        }
        if (today && isISO(today) && endDate < today) {
          throw new FriendError(400, 'bad-dates', 'challenge cannot end in the past');
        }
        const spanDays = Math.round((Date.parse(endDate + 'T12:00:00Z') - Date.parse(startDate + 'T12:00:00Z')) / DAY);
        if (spanDays > 90) throw new FriendError(400, 'bad-dates', 'challenge cannot exceed 90 days');
        const hasChallengeScopes = ch => {
          const f = activeBetween(ch.fromId, ch.toId);
          if (!f) return false;
          const needCat = ch.metric === 'sessions' ? 'metrics' : 'workouts';
          return cleanFriendScopes(f.scopes?.[ch.fromId])[needCat] === 'view' &&
            cleanFriendScopes(f.scopes?.[ch.toId])[needCat] === 'view';
        };
        const live = d.challenges.filter(ch =>
          (ch.status === 'pending' || ch.status === 'active') &&
          !isExpired(ch) &&
          hasChallengeScopes(ch) &&
          (!isPeerUsable || (isPeerUsable(ch.fromId) && isPeerUsable(ch.toId)))
        );
        const fromCount = live.filter(ch => ch.fromId === fromId || ch.toId === fromId).length;
        const toCount = live.filter(ch => ch.fromId === toId || ch.toId === toId).length;
        if (fromCount >= 10 || toCount >= 10) {
          throw new FriendError(409, 'too-many-challenges', 'too many active challenges');
        }
        const dup = live.some(ch =>
          ((ch.fromId === fromId && ch.toId === toId) || (ch.fromId === toId && ch.toId === fromId)) &&
          ch.metric === metric && ch.exId === cleanExId && ch.startDate === startDate && ch.endDate === endDate
        );
        if (dup) throw new FriendError(409, 'duplicate-challenge', 'challenge already exists');
        const t = now();
        const row = {
          id: id('ch_'),
          fromId,
          toId,
          metric,
          exId: cleanExId,
          title: cleanText(title, 80),
          startDate,
          endDate,
          status: 'pending',
          created: t,
          updated: t,
        };
        d.challenges.push(row);
        return row;
      });
    },

    answerChallenge({ uid, id: chId, accept, today = null }) {
      const res = mutate(d => {
        const ch = d.challenges.find(c => c.id === chId && c.toId === uid && c.status === 'pending');
        if (!ch) throw new FriendError(404, 'no-challenge', 'no such challenge');
        if (accept && !activeBetween(ch.fromId, ch.toId)) {
          ch.status = 'ended';
          ch.updated = now();
          return { err: new FriendError(404, 'not-found', 'no such friend') };
        }
        if (accept && today && isISO(today) && ch.endDate < today) {
          ch.status = 'ended';
          ch.updated = now();
          return { err: new FriendError(400, 'challenge-expired', 'that challenge has already ended') };
        }
        ch.status = accept ? 'active' : 'declined';
        ch.updated = now();
        return ch;
      });
      if (res?.err) throw res.err;
      return res;
    },

    cancelChallenge({ uid, id: chId, today = null }) {
      return mutate(d => {
        const ch = d.challenges.find(c => c.id === chId && (c.fromId === uid || c.toId === uid) && (c.status === 'pending' || c.status === 'active' || c.status === 'ended'));
        if (!ch) throw new FriendError(404, 'no-challenge', 'no such challenge');
        const expired = !!(today && isISO(today) && ch.endDate < today);
        if (ch.status === 'pending') {
          ch.status = 'ended';
          ch.dismissedBy = [ch.fromId, ch.toId];
          ch.updated = now();
          return ch;
        }
        if (ch.status === 'active' && expired) {
          const dismissed = Array.isArray(ch.dismissedBy) ? ch.dismissedBy : [];
          if (!dismissed.includes(uid)) ch.dismissedBy = [...dismissed, uid];
          if (ch.dismissedBy.includes(ch.fromId) && ch.dismissedBy.includes(ch.toId)) {
            ch.status = 'ended';
            ch.updated = now();
          }
          return ch;
        }
        if (ch.status === 'ended') {
          const dismissed = Array.isArray(ch.dismissedBy) ? ch.dismissedBy : [];
          if (!dismissed.includes(uid)) ch.dismissedBy = [...dismissed, uid];
          return ch;
        }
        ch.status = 'ended';
        ch.updated = now();
        return ch;
      });
    },

    challengesFor(uid) {
      const cut = now() - 30 * DAY;
      return data.challenges.filter(ch => {
        if (ch.fromId !== uid && ch.toId !== uid) return false;
        if (Array.isArray(ch.dismissedBy) && ch.dismissedBy.includes(uid)) return false;
        const peerId = ch.fromId === uid ? ch.toId : ch.fromId;
        if (isBlocked(uid, peerId)) return false;
        if (ch.status === 'pending' || ch.status === 'active') return !!activeBetween(uid, peerId);
        return ch.status === 'ended' && (ch.updated || 0) >= cut;
      });
    },

    /** Everything friends.json keeps about `uid` (Art. 15/20 export). Never includes code hashes. */
    memberRecord(uid) {
      return {
        prefs: getPrefs(uid),
        friendships: data.friendships
          .filter(f => involves(f, uid))
          .map(f => ({
            id: f.id,
            peerId: peerOf(f, uid),
            requester: f.requester,
            status: f.status,
            myScopes: f.scopes?.[uid] ? cleanFriendScopes(f.scopes[uid]) : null,
            created: f.created,
            updated: f.updated,
            ...(f.endedAt ? { endedAt: f.endedAt } : {}),
            ...(f.endedBy ? { endedBy: f.endedBy } : {}),
          })),
        blocks: data.blocks.filter(b => b.by === uid).map(b => ({ userId: b.target, at: b.at })),
        codes: data.codes
          .filter(c => c.ownerId === uid)
          .map(c => ({ id: c.id, uses: c.uses, maxUses: c.maxUses, expires: c.expires, created: c.created, revokedAt: c.revokedAt || null })),
        consents: data.consents.filter(c => c.memberId === uid),
        kudos: data.kudos
          .filter(k => k.fromId === uid || k.toId === uid)
          .map(k => ({ id: k.id, fromId: k.fromId, toId: k.toId, workoutId: k.workoutId, kind: k.kind, at: k.at })),
        challenges: data.challenges
          .filter(ch => ch.fromId === uid || ch.toId === uid)
          .map(ch => ({ ...ch })),
      };
    },

    /** Remove every reference to a deleted user. Returns the IDs of former peers (for shareLog.anonymize). */
    removeUser(uid) {
      const hasAny = Object.prototype.hasOwnProperty.call(data.prefs, uid)
        || data.codes.some(c => c.ownerId === uid)
        || data.friendships.some(f => involves(f, uid))
        || data.blocks.some(b => b.by === uid || b.target === uid)
        || data.consents.some(c => c.memberId === uid)
        || data.kudos.some(k => k.fromId === uid || k.toId === uid)
        || data.challenges.some(ch => ch.fromId === uid || ch.toId === uid);
      if (!hasAny) return [];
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
        d.kudos = d.kudos.filter(k => k.fromId !== uid && k.toId !== uid);
        d.challenges = d.challenges.filter(ch => ch.fromId !== uid && ch.toId !== uid);
        return [...peers];
      });
    },
  };
}

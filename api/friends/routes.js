/* /api/friends/*: opt-in friendships on the same server (docs/FRIENDS.md).
 * Reuses openGym's existing projections (api/trainers/projections.js), permissions (permissions.js),
 * consent texts (consent.js), budgets (budgets.js), codeGuard and sharing log (share-log.js).
 * With FRIENDS off every route answers 404 { code: 'friends-off' }. */
import { FriendError, normalizeFriendCode } from './store.js';
import { FRIEND_CATEGORIES, FRIEND_DEFAULTS, cleanFriendScopes } from './scopes.js';
import { currentConsent, consentCurrent } from '../consent.js';
import { summarize, project, customNames, parseWorkoutCursor } from '../trainers/projections.js';
import { compareFriends } from './compare.js';
import { scoreChallenge, CHALLENGE_METRICS } from './challenges.js';

const DAY = 86400000;
const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};
const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, n) : '');
const idOf = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null);

export function friendRoutes({
  json,
  readBody,
  readSession,
  allUsers,
  userById,
  addressOf,
  friends,
  perms,
  log,
  budgets,
  codeGuard,
  on,
  origin,
  state,
  notify = null,
}) {
  const guard = (budget, fn) => async (req, res) => {
    if (!on()) return json(res, 404, { error: 'friends are off on this server', code: 'friends-off' });
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const wait = budgets.take(budget, user.id);
    if (wait) {
      return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
    }
    try {
      await fn(req, res, user);
    } catch (e) {
      if (!(e instanceof FriendError)) throw e;
      json(res, e.status, { error: e.message, code: e.code, ...(e.extra || {}) });
    }
  };

  const readAuthedBody = async (req, res, user) => {
    const body = await readBody(req);
    if (!on()) {
      json(res, 404, { error: 'friends are off on this server', code: 'friends-off' });
      return null;
    }
    if (readSession(req) !== user) {
      json(res, 401, { error: 'not signed in' });
      return null;
    }
    return body;
  };

  const nameOf = uid => userById(uid)?.name || '';
  const person = uid => ({ id: uid, name: nameOf(uid) });
  const selfActor = u => ({ kind: 'self', id: u.id, name: u.name });
  const friendActor = u => ({ kind: 'friend', id: u.id, name: u.name });
  const usable = u => !!u && !u.disabled;
  const query = req => new URL(req.url, 'http://x').searchParams;

  const todayOf = req => {
    const q = query(req).get('today');
    const server = new Date().toISOString().slice(0, 10);
    return isISO(q) && Math.abs(Date.parse(q) - Date.parse(server)) <= 1.5 * DAY ? q : server;
  };

  const consentOk = (res, given) => {
    if (consentCurrent('friend', given)) return true;
    json(res, 409, {
      error: 'the consent text changed, please read it again',
      code: 'consent-outdated',
      consent: currentConsent('friend'),
    });
    return false;
  };

  const codePaused = (req, user) =>
    Math.max(codeGuard.addr.retryAfter(addressOf(req)), codeGuard.acct.retryAfter(user.id));
  const codeFailed = (req, user) => {
    codeGuard.addr.fail(addressOf(req));
    codeGuard.acct.fail(user.id);
  };

  const lookupCode = (req, res, user, typed) => {
    const wait = codePaused(req, user);
    if (wait) {
      json(res, 429, { error: 'too many wrong codes, try again later', code: 'code-paused', retryAfter: wait }, { 'Retry-After': String(wait) });
      return null;
    }
    const c = normalizeFriendCode(typed) ? friends.findCode(typed) : null;
    const owner = c && userById(c.ownerId);
    if (!c || !usable(owner) || !friends.getPrefs(owner.id).enabled || friends.isBlocked(user.id, owner.id)) {
      codeFailed(req, user);
      json(res, 404, { error: 'that code is wrong, used up or expired', code: 'code-invalid' });
      return null;
    }
    if (owner.id === user.id) {
      json(res, 400, { error: 'that is your own code', code: 'self' });
      return null;
    }
    codeGuard.acct.clear(user.id);
    return { code: c, owner };
  };

  const friendLevels = (actor, peerId) => {
    const levels = {};
    let any = false;
    for (const c of FRIEND_CATEGORIES) {
      const r = perms.can(actor, 'friend:view', { memberId: peerId }, c);
      levels[c] = r.ok ? 'view' : 'off';
      if (r.ok) any = true;
    }
    return { levels, any };
  };

  const prNames = (S, sum) => {
    const ids = sum.flags?.find(f => f.kind === 'pr')?.ex || [];
    return ids.length ? customNames(S, ids) : [];
  };

  const routes = {
    'GET /api/friends/settings': guard('friends.read', async (req, res, user) => {
      const p = friends.getPrefs(user.id);
      json(res, 200, { ...p, defaults: p.defaults, serverDefaults: FRIEND_DEFAULTS, consent: currentConsent('friend') });
    }),

    'POST /api/friends/settings': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const patch = {};
      if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
      if (typeof body.discoverable === 'boolean') patch.discoverable = body.discoverable;
      if (typeof body.notifications === 'boolean') patch.notifications = body.notifications;
      if (body.defaults && typeof body.defaults === 'object') patch.defaults = body.defaults;
      const out = friends.setPrefs(user.id, patch);
      if (patch.enabled === false) {
        log?.append?.(user.id, { ev: 'friends.opt-out', actor: selfActor(user) });
      }
      json(res, 200, { ...out, consent: currentConsent('friend') });
    }),

    'GET /api/friends': guard('friends.read', async (req, res, user) => {
      const prefs = friends.getPrefs(user.id);
      const today = todayOf(req);
      if (!prefs.enabled) {
        return json(res, 200, {
          ...prefs,
          consent: currentConsent('friend'),
          friends: [],
          incoming: [],
          outgoing: [],
          blocks: [],
          codes: [],
          today,
        });
      }
      const list = friends.listFor(user.id);
      const active = list.active
        .filter(item => usable(userById(item.peerId)))
        .map(item => {
          const { levels } = friendLevels(user, item.peerId);
          const S = state.read(item.peerId) || {};
          const summary = summarize(S, levels, { today });
          return {
            id: item.id,
            friend: person(item.peerId),
            since: item.created,
            myScopes: item.myScopes,
            theirScopes: item.theirScopes,
            summary,
            customEx: prNames(S, summary),
          };
        });
      const incoming = list.incoming
        .filter(item => usable(userById(item.peerId)))
        .map(item => ({ id: item.id, friend: person(item.peerId), created: item.created }));
      const outgoing = list.outgoing
        .filter(item => usable(userById(item.peerId)))
        .map(item => ({ id: item.id, friend: person(item.peerId), myScopes: item.myScopes, created: item.created }));
      const blocks = list.blocks
        .filter(b => usable(userById(b.target)))
        .map(b => ({ user: person(b.target), at: b.at }));
      json(res, 200, {
        ...prefs,
        consent: currentConsent('friend'),
        friends: active,
        incoming,
        outgoing,
        blocks,
        codes: friends.codesOf(user.id),
        today,
      });
    }),

    'GET /api/friends/discover': guard('friends.read', async (req, res, user) => {
      if (!friends.getPrefs(user.id).enabled) {
        throw new FriendError(400, 'friends-disabled', 'turn on Friends first');
      }
      const q = text(query(req).get('q') || '', 60).toLowerCase();
      const list = friends.listFor(user.id);
      const exclude = new Set([
        user.id,
        ...list.active.map(x => x.peerId),
        ...list.incoming.map(x => x.peerId),
        ...list.outgoing.map(x => x.peerId),
      ]);
      const users = allUsers()
        .filter(u => usable(u) && !exclude.has(u.id))
        .filter(u => {
          const p = friends.getPrefs(u.id);
          return p.enabled && p.discoverable && !friends.isBlocked(user.id, u.id);
        })
        .filter(u => !q || String(u.name || '').toLowerCase().includes(q))
        .slice(0, 50)
        .map(u => ({ id: u.id, name: u.name }));
      json(res, 200, { users });
    }),

    'POST /api/friends/codes': guard('friends.code', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const { code, row } = friends.createCode({
        ownerId: user.id,
        maxUses: body.maxUses,
        days: body.days,
      });
      const base = String(origin || '').replace(/\/+$/, '');
      const link = `${base}/#/friends?code=${encodeURIComponent(code)}`;
      json(res, 200, { id: row.id, code, link, maxUses: row.maxUses, expires: row.expires });
    }),

    'DELETE /api/friends/codes': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const cid = idOf(body.id) || idOf(query(req).get('id'));
      if (!cid) return json(res, 400, { error: 'missing code id', code: 'missing' });
      friends.revokeCode(user.id, cid);
      json(res, 200, { ok: true });
    }),

    'POST /api/friends/code/lookup': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const found = lookupCode(req, res, user, body.code);
      if (!found) return;
      const myPrefs = friends.getPrefs(user.id);
      json(res, 200, {
        user: person(found.owner.id),
        expires: found.code.expires,
        defaults: myPrefs.enabled ? myPrefs.defaults : FRIEND_DEFAULTS,
        consent: currentConsent('friend'),
      });
    }),

    'POST /api/friends/request': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      if (!consentOk(res, body.consent)) return;
      if (!friends.getPrefs(user.id).enabled) {
        return json(res, 400, { error: 'turn on Friends first', code: 'friends-disabled' });
      }
      let toId = null;
      let viaCode = null;
      if (typeof body.code === 'string' && body.code.trim()) {
        const found = lookupCode(req, res, user, body.code);
        if (!found) return;
        toId = found.owner.id;
        viaCode = found.code;
      } else {
        const candidateId = idOf(body.userId);
        if (!candidateId) return json(res, 400, { error: 'missing code or user id', code: 'missing' });
        const target = userById(candidateId);
        if (!target || !usable(target)) {
          return json(res, 404, { error: 'no such user', code: 'not-found' });
        }
        const tPrefs = friends.getPrefs(target.id);
        if (!tPrefs.enabled || !tPrefs.discoverable || friends.isBlocked(user.id, target.id)) {
          return json(res, 404, { error: 'no such user', code: 'not-found' });
        }
        toId = target.id;
      }
      const scopes = cleanFriendScopes(body.scopes, friends.getPrefs(user.id).defaults);
      const row = friends.request({ fromId: user.id, toId, scopes, viaCode, lang: body.lang });
      log?.append?.(user.id, { ev: 'friend.request', actor: selfActor(user), grantId: row.id, peer: friendActor(userById(toId)) });
      notify?.push?.(toId, 'request', [user.name]);
      json(res, 200, { ok: true, id: row.id, status: row.status });
    }),

    'POST /api/friends/request/answer': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const fid = idOf(body.id);
      if (!fid) return json(res, 400, { error: 'missing request id', code: 'missing' });
      const accept = body.accept === true;
      if (accept && !consentOk(res, body.consent)) return;
      if (accept) {
        const pending = friends.get().friendships.find(x => x.id === fid && (x.a === user.id || x.b === user.id) && x.status === 'pending');
        if (pending) {
          const peerId = pending.a === user.id ? pending.b : pending.a;
          if (!usable(userById(peerId))) {
            return json(res, 404, { error: 'no such request', code: 'not-found' });
          }
        }
      }
      const scopes = accept ? cleanFriendScopes(body.scopes, friends.getPrefs(user.id).defaults) : undefined;
      const row = friends.answer({ uid: user.id, friendshipId: fid, accept, scopes, lang: body.lang });
      const peerId = row.a === user.id ? row.b : row.a;
      if (accept) {
        const peer = userById(peerId);
        log?.append?.(user.id, { ev: 'friend.accept', actor: selfActor(user), grantId: row.id, peer: friendActor(peer) });
        log?.append?.(peerId, { ev: 'friend.accept', actor: friendActor(user), grantId: row.id, peer: selfActor(peer) });
        notify?.push?.(peerId, 'accepted', [user.name]);
      }
      json(res, 200, { ok: true, id: row.id, status: row.status });
    }),

    'POST /api/friends/scopes': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const fid = idOf(body.id);
      if (!fid) return json(res, 400, { error: 'missing friendship id', code: 'missing' });
      if (!consentOk(res, body.consent)) return;
      const row = friends.updateScopes(user.id, fid, body.scopes, body.lang);
      log?.append?.(user.id, { ev: 'friend.scopes', actor: selfActor(user), grantId: row.id });
      json(res, 200, { ok: true, id: row.id, scopes: row.scopes[user.id] });
    }),

    'POST /api/friends/remove': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const fid = idOf(body.id);
      if (!fid) return json(res, 400, { error: 'missing friendship id', code: 'missing' });
      const row = friends.remove(user.id, fid);
      const peerId = row.a === user.id ? row.b : row.a;
      log?.append?.(user.id, { ev: 'friend.remove', actor: selfActor(user), grantId: row.id, peer: { kind: 'friend', ...person(peerId) } });
      json(res, 200, { ok: true });
    }),

    'POST /api/friends/block': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const targetId = idOf(body.userId);
      if (!targetId) return json(res, 400, { error: 'missing user id', code: 'missing' });
      if (!friends.getPrefs(user.id).enabled) {
        return json(res, 400, { error: 'turn on Friends first', code: 'friends-disabled' });
      }
      if (targetId === user.id) return json(res, 400, { error: 'you cannot block yourself', code: 'self' });
      const alreadyBlocked = friends.blocksOf(user.id).some(b => b.userId === targetId);
      const hasLive = friends.get().friendships.some(f =>
        f.status !== 'ended' && ((f.a === user.id && f.b === targetId) || (f.a === targetId && f.b === user.id))
      );
      const target = userById(targetId);
      const tPrefs = target ? friends.getPrefs(targetId) : null;
      const discoverableTarget = usable(target) && tPrefs?.enabled && tPrefs?.discoverable && !friends.isBlocked(user.id, targetId);
      if (!alreadyBlocked && !hasLive && !discoverableTarget) {
        return json(res, 404, { error: 'no such user', code: 'not-found' });
      }
      const out = friends.block(user.id, targetId);
      if (out.endedId) {
        log?.append?.(user.id, { ev: 'friend.block', actor: selfActor(user), grantId: out.endedId, peer: { kind: 'friend', ...person(targetId) } });
      }
      json(res, 200, { ok: true });
    }),

    'POST /api/friends/unblock': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const targetId = idOf(body.userId);
      if (!targetId) return json(res, 400, { error: 'missing user id', code: 'missing' });
      friends.unblock(user.id, targetId);
      json(res, 200, { ok: true });
    }),

    'GET /api/friends/profile': guard('friends.read', async (req, res, user) => {
      const q = query(req);
      const peerId = idOf(q.get('id'));
      if (!peerId) return json(res, 400, { error: 'missing friend id', code: 'missing' });
      const f = friends.activeBetween(user.id, peerId);
      const peer = userById(peerId);
      if (!f || !usable(peer)) {
        return json(res, 404, { error: 'no such friend', code: 'not-found' });
      }
      const { levels } = friendLevels(user, peerId);
      const today = todayOf(req);
      const rawBefore = q.get('before');
      const before = parseWorkoutCursor(rawBefore) ? rawBefore.trim() : null;
      const limit = Math.max(1, Math.min(50, Math.floor(Number(q.get('limit')) || 20)));
      const S = state.read(peerId) || {};
      const detail = project(S, levels, { today, before, limit });
      const sharedCats = FRIEND_CATEGORIES.filter(c => levels[c] === 'view');
      for (const c of sharedCats) {
        try { log?.noteAccess?.(peerId, friendActor(user), c); } catch { /* logging must not break reads */ }
      }
      const workoutIds = (detail.workouts?.list || []).map(w => String(w.id));
      const kudos = levels.workouts === 'view'
        ? friends.kudosForOwner(peerId, user.id, workoutIds, { allowFrom: id => usable(userById(id)) })
        : {};
      json(res, 200, {
        ...detail,
        kudos,
        friendshipId: f.id,
        friend: person(peerId),
        levels,
        myScopes: cleanFriendScopes(f.scopes?.[user.id]),
        today,
      });
    }),

    'POST /api/friends/kudos': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const friendId = idOf(body.friendId);
      if (!friendId) return json(res, 400, { error: 'missing friend id', code: 'missing' });
      if (friendId === user.id || !friends.activeBetween(user.id, friendId)) {
        return json(res, 404, { error: 'no such friend', code: 'not-found' });
      }
      const check = perms.can(user, 'friend:view', { memberId: friendId }, 'workouts');
      if (!check.ok) return json(res, check.status, { error: 'not allowed', code: check.reason });
      const wid = typeof body.workoutId === 'string' ? body.workoutId.trim().slice(0, 128) : '';
      if (!wid) return json(res, 400, { error: 'missing workout id', code: 'missing' });
      const peerState = state.read(friendId) || {};
      const hasWorkout = Array.isArray(peerState.workouts) && peerState.workouts.some(w => {
        if (!w || typeof w !== 'object') return false;
        const wKey = String(w.id ?? `${w.d}|${w.start}`).slice(0, 128);
        return wKey === wid;
      });
      if (!hasWorkout) return json(res, 404, { error: 'no such workout', code: 'not-found' });
      const out = friends.toggleKudos({ fromId: user.id, toId: friendId, workoutId: wid, kind: body.kind });
      if (out.created) notify?.push?.(friendId, 'kudos', [user.name]);
      const kudos = friends.kudosForOwner(friendId, user.id, [wid], { allowFrom: id => usable(userById(id)) });
      json(res, 200, { ok: true, active: out.active, workoutId: wid, reactions: kudos[wid] || [] });
    }),

    'GET /api/friends/compare': guard('friends.read', async (req, res, user) => {
      const q = query(req);
      const peerId = idOf(q.get('id'));
      if (!peerId) return json(res, 400, { error: 'missing friend id', code: 'missing' });
      const f = friends.activeBetween(user.id, peerId);
      const peer = userById(peerId);
      if (!f || !usable(peer)) return json(res, 404, { error: 'no such friend', code: 'not-found' });
      const { levels } = friendLevels(user, peerId);
      const today = todayOf(req);
      for (const c of ['metrics', 'workouts'].filter(k => levels[k] === 'view')) {
        try { log?.noteAccess?.(peerId, friendActor(user), c); } catch { /* logging must not break reads */ }
      }
      const cmp = compareFriends(state.read(user.id) || {}, state.read(peerId) || {}, levels, { today });
      json(res, 200, { ...cmp, friend: person(peerId), levels });
    }),

    'GET /api/friends/challenges': guard('friends.read', async (req, res, user) => {
      const today = todayOf(req);
      const myState = state.read(user.id) || {};
      const myUnit = myState.unit === 'lb' ? 'lb' : 'kg';
      const logged = new Set();
      const rows = friends.challengesFor(user.id)
        .filter(ch => {
          const peerId = ch.fromId === user.id ? ch.toId : ch.fromId;
          const peer = userById(peerId);
          if (!usable(peer)) return false;
          const needCat = ch.metric === 'sessions' ? 'metrics' : 'workouts';
          const canSeePeer = perms.can(user, 'friend:view', { memberId: peerId }, needCat).ok;
          const peerCanSeeMe = perms.can(peer, 'friend:view', { memberId: user.id }, needCat).ok;
          return canSeePeer && peerCanSeeMe;
        })
        .map(ch => {
          const peerId = ch.fromId === user.id ? ch.toId : ch.fromId;
          const needCat = ch.metric === 'sessions' ? 'metrics' : 'workouts';
          const logKey = `${peerId}:${needCat}`;
          if (!logged.has(logKey)) {
            logged.add(logKey);
            try { log?.noteAccess?.(peerId, friendActor(user), needCat); } catch { /* logging must not break reads */ }
          }
          const fromState = ch.fromId === user.id ? myState : (state.read(ch.fromId) || {});
          const toState = ch.toId === user.id ? myState : (state.read(ch.toId) || {});
          const score = scoreChallenge(ch, fromState, toState, { unit: myUnit, today });
          const exIds = ch.exId ? [ch.exId] : [];
          const customEx = [...customNames(fromState, exIds), ...customNames(toState, exIds)]
            .filter((c, i, arr) => arr.findIndex(x => String(x.id) === String(c.id)) === i);
          return {
            ...ch,
            peer: person(peerId),
            isSender: ch.fromId === user.id,
            myScore: ch.fromId === user.id ? score.scoreFrom : score.scoreTo,
            peerScore: ch.fromId === user.id ? score.scoreTo : score.scoreFrom,
            unit: score.unit,
            finished: score.finished,
            leader: score.leader ? (score.leader === user.id ? 'me' : 'peer') : null,
            customEx,
          };
        })
        .sort((a, b) => (b.updated || 0) - (a.updated || 0));
      json(res, 200, { challenges: rows, today, unit: myUnit });
    }),

    'POST /api/friends/challenges': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const friendId = idOf(body.friendId);
      if (!friendId) return json(res, 400, { error: 'missing friend id', code: 'missing' });
      const peer = userById(friendId);
      if (!usable(peer) || !friends.activeBetween(user.id, friendId)) {
        return json(res, 404, { error: 'no such friend', code: 'not-found' });
      }
      if (!CHALLENGE_METRICS.includes(body.metric)) {
        return json(res, 400, { error: 'invalid challenge metric', code: 'bad-metric' });
      }
      const needCat = body.metric === 'sessions' ? 'metrics' : 'workouts';
      if (!perms.can(user, 'friend:view', { memberId: friendId }, needCat).ok || !perms.can(peer, 'friend:view', { memberId: user.id }, needCat).ok) {
        return json(res, 403, { error: 'both friends must share this category', code: 'scope-required' });
      }
      const row = friends.createChallenge({
        fromId: user.id,
        toId: friendId,
        metric: body.metric,
        exId: idOf(body.exId),
        title: text(body.title, 80),
        startDate: body.startDate,
        endDate: body.endDate,
        today: todayOf(req),
        isPeerUsable: id => usable(userById(id)),
      });
      notify?.push?.(friendId, 'challenge', [user.name]);
      json(res, 200, { ok: true, challenge: row });
    }),

    'POST /api/friends/challenges/answer': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const cid = idOf(body.id);
      if (!cid) return json(res, 400, { error: 'missing challenge id', code: 'missing' });
      const accept = body.accept === true;
      const today = todayOf(req);
      if (accept) {
        const ch = friends.get().challenges.find(c => c.id === cid && c.toId === user.id && c.status === 'pending');
        if (ch) {
          const peer = userById(ch.fromId);
          const needCat = ch.metric === 'sessions' ? 'metrics' : 'workouts';
          if (!usable(peer) || !friends.activeBetween(user.id, ch.fromId)) {
            friends.cancelChallenge({ uid: user.id, id: cid, today });
            return json(res, 404, { error: 'no such friend', code: 'not-found' });
          }
          if (!perms.can(user, 'friend:view', { memberId: ch.fromId }, needCat).ok || !perms.can(peer, 'friend:view', { memberId: user.id }, needCat).ok) {
            return json(res, 403, { error: 'both friends must share this category', code: 'scope-required' });
          }
        }
      }
      const row = friends.answerChallenge({ uid: user.id, id: cid, accept, today });
      if (accept) notify?.push?.(row.fromId, 'challengeAccepted', [user.name]);
      json(res, 200, { ok: true, challenge: row });
    }),

    'POST /api/friends/challenges/cancel': guard('friends.write', async (req, res, user) => {
      const body = await readAuthedBody(req, res, user);
      if (!body) return;
      const cid = idOf(body.id);
      if (!cid) return json(res, 400, { error: 'missing challenge id', code: 'missing' });
      const row = friends.cancelChallenge({ uid: user.id, id: cid, today: todayOf(req) });
      json(res, 200, { ok: true, challenge: row });
    }),

    'GET /api/friends/preview': guard('friends.read', async (req, res, user) => {
      const q = query(req);
      const fid = idOf(q.get('id'));
      if (!fid) return json(res, 400, { error: 'missing friendship id', code: 'missing' });
      const list = friends.listFor(user.id);
      const item = list.active.find(x => x.id === fid);
      if (!item) return json(res, 404, { error: 'no such friend', code: 'not-found' });
      const today = todayOf(req);
      const S = state.read(user.id) || {};
      const detail = project(S, item.myScopes, { today });
      const workoutIds = (detail.workouts?.list || []).map(w => String(w.id));
      const kudos = item.myScopes.workouts === 'view'
        ? friends.kudosForOwner(user.id, item.peerId, workoutIds, { allowFrom: id => usable(userById(id)) })
        : {};
      json(res, 200, {
        ...detail,
        kudos,
        friendshipId: item.id,
        friend: person(item.peerId),
        member: person(user.id),
        levels: item.myScopes,
        today,
      });
    }),
  };

  return { routes };
}

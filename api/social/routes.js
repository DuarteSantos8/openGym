/* /api/social: friends on this server and strength ranks (docs/SOCIAL.md). SOCIAL=on, off by
 * default: with it off every route answers 404 { code: 'social-off' }, so the app can tell "off
 * here" from "old server". Handed the session helpers by server.js like trainers/routes.js. Every
 * route needs a session and spends an account budget (budgets.js).
 *
 * Ids travel in the body or the query, never the path, like /api/sharing. */
import { SocialError, SHARE_KEYS } from './store.js';
import { ranksOf, FRESH_BW_DAYS } from './rank.js';
import { friendView, ranksFor, recentWorkouts, visibleWorkoutKeys, ownWorkoutKeys } from './view.js';
import { isWorkoutKey, cleanComment, COMMENT_MAX } from './activity.js';
import { effortOf, weekOf, STREAK_GAP } from './effort.js';

const idOf = v => (typeof v === 'string' && /^fl_[A-Za-z0-9_-]{12}$/.test(v) ? v : null);

export function socialRoutes({ json, readBody, readSession, userById, store, activity, budgets, readState, on, today = () => new Date().toISOString().slice(0, 10), now = Date.now, audit }) {
  const guard = (budget, fn) => async (req, res) => {
    if (!on()) return json(res, 404, { error: 'social is off on this server', code: 'social-off' });
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    if (user.guest) return json(res, 403, { error: 'guests have no friends list', code: 'guest' });
    const wait = budgets.take(budget, user.id);
    if (wait) return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
    try { await fn(req, res, user); }
    catch (e) {
      if (!(e instanceof SocialError)) throw e;
      json(res, e.status, { error: e.message, code: e.code });
    }
  };
  const live = uid => { const u = userById(uid); return u && !u.disabled ? u : null; };
  const nameOf = uid => live(uid)?.name || '';
  const bodyOf = async req => { const b = await readBody(req); return b && typeof b === 'object' ? b : {}; };

  // The friends page: your code, your friends, requests both ways.
  const overview = uid => {
    const friends = [], incoming = [], outgoing = [];
    for (const l of store.linksOf(uid)) {
      if (!live(l.other)) continue;
      const row = { id: l.id, name: nameOf(l.other), created: l.created };
      if (l.status === 'active') friends.push({ ...row, since: l.since, youShare: store.shareOf(l, uid), theyShare: store.shareOf(l, l.other) });
      else if (l.to === uid) incoming.push(row);
      else outgoing.push(row);
    }
    friends.sort((a, b) => a.name.localeCompare(b.name));
    return { code: store.codeOf(uid), friends, incoming, outgoing, shareKeys: SHARE_KEYS };
  };
  const linkFor = (uid, id) => {
    const l = id && store.linksOf(uid).find(x => x.id === id && x.status === 'active' && live(x.other));
    if (!l) throw new SocialError(404, 'not-found', 'no such friend');
    return l;
  };

  /* Bumps and comments (activity.js). A workout is named by `owner` ('me', or the friendship id
   * fl_...) and `workout` (the key view.js gives it), and allowed only while you may see it: your
   * own, or one of a friend's last ten sessions while they share workouts with you. */
  const notFound = () => new SocialError(404, 'not-found', 'no such workout');
  const postFor = (user, owner, workout) => {
    if (!isWorkoutKey(workout)) throw new SocialError(400, 'bad-workout', 'owner and workout required');
    if (owner === 'me') {
      if (!ownWorkoutKeys(readState(user.id) || {}).has(workout)) throw notFound();
      return { uid: user.id, workout };
    }
    const id = idOf(owner);
    const l = id && store.linksOf(user.id).find(x => x.id === id && x.status === 'active' && live(x.other));
    if (!l || !store.shareOf(l, l.other).workouts) throw notFound();
    if (!visibleWorkoutKeys(readState(l.other) || {}).has(workout)) throw notFound();
    return { uid: l.other, workout };
  };
  // Whose bumps and comments count on `owner`'s workouts: theirs, and their friends' right now. A
  // friend removed later is hidden, not deleted, and is back if you are friends again.
  const countsOn = owner => {
    const friends = new Set(store.linksOf(owner).filter(l => l.status === 'active' && live(l.other)).map(l => l.other));
    return uid => uid === owner || friends.has(uid);
  };
  const shown = (p, owner) => {
    const ok = countsOn(owner);
    return { bumps: (p?.bumps || []).filter(b => ok(b.uid)), comments: (p?.comments || []).filter(c => ok(c.uid)) };
  };
  const commentRow = (c, viewer, owner) => ({
    id: c.id, by: nameOf(c.uid), text: c.text, at: c.at,
    ...(c.uid === viewer ? { mine: true } : {}), ...(c.uid === viewer || owner === viewer ? { canDelete: true } : {}),
  });
  // The card in the feed: counts, your bump, the last comment.
  const summaryOf = (owner, workout, viewer) => {
    const { bumps, comments } = shown(activity.post(owner, workout), owner);
    const last = comments[comments.length - 1];
    return { bumps: bumps.length, bumped: bumps.some(b => b.uid === viewer), comments: comments.length, last: last ? commentRow(last, viewer, owner) : null };
  };
  // The comments sheet: everything on the workout.
  const threadOf = (owner, workout, viewer) => {
    const { bumps, comments } = shown(activity.post(owner, workout), owner);
    return {
      bumps: bumps.length, bumped: bumps.some(b => b.uid === viewer), bumpers: bumps.map(b => (b.uid === viewer ? { me: true } : { name: nameOf(b.uid) })),
      comments: comments.map(c => commentRow(c, viewer, owner)), mine: owner === viewer,
    };
  };

  return {
    'GET /api/social': guard('social.read', async (req, res, user) => json(res, 200, overview(user.id))),

    'POST /api/social/code': guard('social.write', async (req, res, user) => {
      store.rotate(user.id);
      audit?.(req, 'social.code', { user });
      json(res, 200, overview(user.id));
    }),

    // Ask someone by their code. Accepts at once when they had already asked you.
    'POST /api/social/request': guard('social.write', async (req, res, user) => {
      const b = await bodyOf(req);
      if (typeof b.code !== 'string') return json(res, 400, { error: 'code required', code: 'bad-code' });
      const l = store.request(user.id, b.code, uid => !!live(uid));
      json(res, 200, { status: l.status, ...overview(user.id) });
    }),

    'POST /api/social/accept': guard('social.write', async (req, res, user) => {
      const id = idOf((await bodyOf(req)).id);
      if (!id) return json(res, 400, { error: 'id required' });
      store.accept(user.id, id);
      json(res, 200, overview(user.id));
    }),

    // Turn down a request to you, or take back your own.
    'POST /api/social/decline': guard('social.write', async (req, res, user) => {
      const id = idOf((await bodyOf(req)).id);
      if (!id) return json(res, 400, { error: 'id required' });
      store.decline(user.id, id);
      json(res, 200, overview(user.id));
    }),

    'POST /api/social/remove': guard('social.write', async (req, res, user) => {
      const id = idOf((await bodyOf(req)).id);
      if (!id) return json(res, 400, { error: 'id required' });
      store.remove(user.id, id);
      json(res, 200, overview(user.id));
    }),

    // What you let one friend see: { id, share: { ranks, workouts, bodyweight } }, any subset.
    'POST /api/social/share': guard('social.write', async (req, res, user) => {
      const b = await bodyOf(req);
      const id = idOf(b.id);
      if (!id || !b.share || typeof b.share !== 'object') return json(res, 400, { error: 'id and share required' });
      const pick = Object.fromEntries(SHARE_KEYS.filter(k => typeof b.share[k] === 'boolean').map(k => [k, b.share[k]]));
      store.setShare(user.id, id, pick);
      json(res, 200, overview(user.id));
    }),

    // Your own ranks, with every number behind them.
    'GET /api/social/ranks': guard('social.read', async (req, res, user) => {
      json(res, 200, ranksOf(readState(user.id) || {}, { now: now() }));
    }),

    // One friend: what they let you see, and nothing else.
    'GET /api/social/friend': guard('social.read', async (req, res, user) => {
      const id = idOf(new URL(req.url, 'http://x').searchParams.get('id'));
      const l = linkFor(user.id, id);
      const share = store.shareOf(l, l.other);
      json(res, 200, {
        id: l.id, name: nameOf(l.other), since: l.since, theyShare: share, youShare: store.shareOf(l, user.id),
        ...friendView(readState(l.other), share, { now: now(), today: today(), weekStart: weekOf(today(), readState(user.id) || {}) }),
      });
    }),

    // Friends' recent sessions and your own, newest first: only from friends who share workouts
    // with you, the last 30 days, at most 10 a person and 50 in all. Each with its bumps and comments.
    'GET /api/social/feed': guard('social.read', async (req, res, user) => {
      const since = new Date(now() - 30 * 86400000).toISOString().slice(0, 10);
      const items = [];
      const add = (S, uid, base) => {
        const unit = S.unit === 'lb' ? 'lb' : 'kg';
        for (const w of recentWorkouts(S, 10)) if (w.d >= since) items.push({ uid, item: { ...base, unit, ...w } });
      };
      const mineS = readState(user.id) || {};
      add(mineS, user.id, { owner: 'me', mine: true, by: user.name || '' });
      for (const l of store.linksOf(user.id)) {
        if (l.status !== 'active' || !live(l.other) || !store.shareOf(l, l.other).workouts) continue;
        add(readState(l.other) || {}, l.other, { owner: l.id, friend: l.id, by: nameOf(l.other) });
      }
      items.sort((a, b) => (a.item.d < b.item.d ? 1 : a.item.d > b.item.d ? -1 : 0));
      const out = items.slice(0, 50).map(({ uid, item }) => ({ ...item, social: summaryOf(uid, item.workout, user.id) }));
      // Your own streak and week, for the card on top.
      json(res, 200, { me: effortOf(mineS, today()), items: out });
    }),

    // Bump a workout, or take the bump back: { owner, workout, on }. Not your own.
    'POST /api/social/react': guard('social.write', async (req, res, user) => {
      const b = await bodyOf(req);
      if (typeof b.on !== 'boolean') return json(res, 400, { error: 'on required', code: 'bad-on' });
      const p = postFor(user, b.owner, b.workout);
      if (p.uid === user.id) return json(res, 400, { error: 'that is your own workout', code: 'own-workout' });
      activity.bump(p.uid, p.workout, user.id, b.on);
      json(res, 200, summaryOf(p.uid, p.workout, user.id));
    }),

    // Everything on one workout: who bumped it and every comment, oldest first.
    'GET /api/social/comments': guard('social.read', async (req, res, user) => {
      const q = new URL(req.url, 'http://x').searchParams;
      const p = postFor(user, q.get('owner'), q.get('workout'));
      json(res, 200, threadOf(p.uid, p.workout, user.id));
    }),

    // A comment: { owner, workout, text }, plain text up to 280 characters. Also spends social.comment.
    'POST /api/social/comment': guard('social.write', async (req, res, user) => {
      const b = await bodyOf(req);
      const p = postFor(user, b.owner, b.workout);
      // Checked before the budget, so a slip of the thumb costs nothing.
      const c = cleanComment(b.text);
      if (c.error) return json(res, 400, c.error === 'empty' ? { error: 'write something first', code: 'empty' } : { error: `at most ${COMMENT_MAX} characters`, code: 'too-long' });
      const wait = budgets.take('social.comment', user.id);
      if (wait) return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
      activity.comment(p.uid, p.workout, user.id, b.text);
      json(res, 200, threadOf(p.uid, p.workout, user.id));
    }),

    // Delete a comment: { owner, workout, id }. Your own, or any on your workout.
    'POST /api/social/comment/delete': guard('social.write', async (req, res, user) => {
      const b = await bodyOf(req);
      const p = postFor(user, b.owner, b.workout);
      if (typeof b.id !== 'string' || !/^cm_[A-Za-z0-9_-]{12}$/.test(b.id)) return json(res, 400, { error: 'id required' });
      // A comment hidden from you (its author is no longer the owner's friend) is not there for you.
      if (!shown(activity.post(p.uid, p.workout), p.uid).comments.some(c => c.id === b.id)) throw new SocialError(404, 'not-found', 'no such comment');
      activity.removeComment(p.uid, p.workout, b.id, user.id);
      json(res, 200, threadOf(p.uid, p.workout, user.id));
    }),

    // You and every friend who shares ranks or workouts with you. The app sorts it by the board
    // picked: strength boards hold the ranked rows, the points board those with workouts.
    'GET /api/social/leaderboard': guard('social.read', async (req, res, user) => {
      const t = now(), day = today();
      // Points are for the same seven days for everyone: the week of whoever is looking.
      const weekStart = weekOf(day, readState(user.id) || {});
      const effortRow = S => {
        const e = effortOf(S, day, weekStart);
        return { week: e.sessions, points: e.points, streak: { days: e.streak.days, best: e.streak.best, until: e.streak.until } };
      };
      const ranksRow = S => {
        const R = ranksOf(S, { now: t });
        const v = ranksFor(R, { numbers: false });
        return {
          ranked: true, overall: v.overall, cardio: v.cardio,
          lifts: Object.fromEntries(v.lifts.map(l => [l.lift, l.score])),
          // Names of their own exercises, which the other phones' catalogues do not know.
          names: Object.fromEntries(v.lifts.filter(l => l.name).map(l => [l.lift, l.name])),
          // Runs, rows and rides, which read no weigh-in.
          paces: v.lifts.filter(l => l.mode === 'pace').map(l => l.lift),
          muscles: Object.fromEntries(v.muscles.map(m => [m.muscle, m.score])),
          // Strength boards read against a recent weigh-in; older ones are marked, not dropped.
          fresh: R.bwDays != null && R.bwDays <= FRESH_BW_DAYS,
        };
      };
      // Ranks with ranks shared; sessions, the day streak and points this week with workouts shared.
      const row = (uid, name, me, share) => {
        const S = readState(uid) || {};
        return { ...(me ? { me: true } : {}), name, ...(share.ranks ? ranksRow(S) : { ranked: false }), ...(share.workouts ? effortRow(S) : {}) };
      };
      const rows = [{ id: 'me', ...row(user.id, user.name || '', true, { ranks: true, workouts: true }) }];
      for (const l of store.linksOf(user.id)) {
        if (l.status !== 'active' || !live(l.other)) continue;
        const share = store.shareOf(l, l.other);
        if (!share.ranks && !share.workouts) continue;
        rows.push({ id: l.id, ...row(l.other, nameOf(l.other), false, share) });
      }
      json(res, 200, { rows, freshDays: FRESH_BW_DAYS, weekStart, gap: STREAK_GAP });
    }),
  };
}

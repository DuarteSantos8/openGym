/* /api/leaderboard/challenges (docs/LEADERBOARD.md): make, join, leave and end challenges. Only for
 * people on the board (routes.js `joined`); standings only ever list members still on it.
 *
 *   GET  /api/leaderboard/challenges          every challenge with its status and standings
 *   POST /api/leaderboard/challenges          make one (the maker joins it)
 *   POST /api/leaderboard/challenges/join     { id, join }
 *   POST /api/leaderboard/challenges/delete   { id }: the maker or an admin */
import { parseChallenge, standings, statusOf, ChallengeError } from './challenges.js';
import { MAX_ACTIVE_CHALLENGES } from './store.js';

export function challengeRoutes({ json, readBody, joined, store, members, rowsOver, isAdmin, todayFrom, query, audit }) {
  const view = (c, user, today) => {
    const status = statusOf(c, today);
    // Upcoming: nothing to count yet. Live: up to today. Done: the whole run.
    const table = status === 'upcoming' ? [] : standings(c, rowsOver(c.start, status === 'done' ? c.end : today));
    const onBoard = new Set(members().map(u => u.id));
    return {
      id: c.id, title: c.title, metric: c.metric, ex: c.ex, start: c.start, end: c.end, status,
      by: c.by, mine: c.by === user.id, joined: (c.members || []).includes(user.id),
      canDelete: c.by === user.id || !!isAdmin(user),
      members: (c.members || []).filter(uid => onBoard.has(uid)).length,
      standings: table,
      ...(status === 'done' ? { winners: table.filter(r => r.rank === 1).map(r => r.id) } : {}),
    };
  };

  return {
    'GET /api/leaderboard/challenges': joined('leaderboard.read', async (req, res, user) => {
      const today = todayFrom(query(req).get('today'));
      const order = { live: 0, upcoming: 1, done: 2 };
      const list = store.challenges().map(c => view(c, user, today))
        .sort((a, b) => order[a.status] - order[b.status] || (a.status === 'done' ? (a.end < b.end ? 1 : -1) : a.end < b.end ? -1 : 1));
      json(res, 200, { challenges: list }, { 'Cache-Control': 'no-store' });
    }),

    'POST /api/leaderboard/challenges': joined('leaderboard.challenge', async (req, res, user) => {
      const body = await readBody(req);
      const today = todayFrom(body?.today);
      let c;
      try { c = parseChallenge(body, today); }
      catch (e) { if (e instanceof ChallengeError) return json(res, 400, { error: e.message, code: e.code }); throw e; }
      if (store.activeCount(today) >= MAX_ACTIVE_CHALLENGES) return json(res, 409, { error: 'too many challenges running', code: 'too-many' });
      const made = store.addChallenge({ ...c, by: user.id, members: [user.id] });
      audit(req, 'leaderboard.challenge', { user, msg: made.title });
      json(res, 200, { challenge: view(made, user, today) });
    }),

    'POST /api/leaderboard/challenges/join': joined('leaderboard.write', async (req, res, user) => {
      const body = await readBody(req);
      if (typeof body?.join !== 'boolean') return json(res, 400, { error: 'join must be true or false' });
      const today = todayFrom(body?.today);
      const c = typeof body.id === 'string' ? store.challenge(body.id) : null;
      if (!c) return json(res, 404, { error: 'no such challenge' });
      if (statusOf(c, today) === 'done') return json(res, 409, { error: 'that challenge is over', code: 'over' });
      const next = store.updateChallenge(c.id, x => {
        const set = new Set(x.members || []);
        if (body.join) set.add(user.id); else set.delete(user.id);
        return { ...x, members: [...set] };
      });
      json(res, 200, { challenge: view(next, user, today) });
    }),

    'POST /api/leaderboard/challenges/delete': joined('leaderboard.write', async (req, res, user) => {
      const body = await readBody(req);
      const c = typeof body?.id === 'string' ? store.challenge(body.id) : null;
      if (!c) return json(res, 404, { error: 'no such challenge' });
      if (c.by !== user.id && !isAdmin(user)) return json(res, 403, { error: 'only who made it, or an admin, can end it' });
      store.removeChallenge(c.id);
      audit(req, 'leaderboard.challenge-delete', { user, msg: c.title });
      json(res, 200, { deleted: true });
    }),
  };
}

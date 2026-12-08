/* /api/leaderboard: friends on the same server, side by side (docs/LEADERBOARD.md). Off unless
 * LEADERBOARD=on, and then only profiles that joined appear, and only a profile that joined can
 * see the board: nobody is ranked without saying yes, and nobody watches without taking part.
 * With the switch off every route answers 404 { code: 'leaderboard-off' }, so the app can tell
 * "off here" from "old server". Handed its helpers by server.js like trainers/routes.js. */
import { PERIODS, boardRow, periodRange } from './metrics.js';

const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const DAY = 86400000;

/** The viewer's today, from the app (its own zone), trusted only within a day of the server's. */
export function todayFrom(q, now = Date.now()) {
  const server = new Date(now).toISOString().slice(0, 10);
  if (!isISO(q)) return server;
  const t = Date.parse(q + 'T12:00:00Z');
  return Number.isFinite(t) && Math.abs(t - Date.parse(server + 'T12:00:00Z')) <= DAY ? q : server;
}

export function leaderboardRoutes({ json, readBody, readSession, users, readState, saveDb, audit, budgets, on }) {
  const guard = (budget, fn) => async (req, res) => {
    if (!on()) return json(res, 404, { error: 'the leaderboard is off on this server', code: 'leaderboard-off' });
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const wait = budgets.take(budget, user.id);
    if (wait) return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
    await fn(req, res, user);
  };
  const members = () => users().filter(u => u.leaderboard === true && !u.disabled);

  return {
    'GET /api/leaderboard': guard('leaderboard.read', async (req, res, user) => {
      const q = new URL(req.url, 'http://x').searchParams;
      const period = PERIODS.includes(q.get('period')) ? q.get('period') : 'month';
      const today = todayFrom(q.get('today'));
      const people = members();
      if (user.leaderboard !== true) return json(res, 200, { joined: false, people: people.length });
      const rows = people.map(u => {
        let S = null;
        try { S = readState(u.id); } catch (e) { console.error('leaderboard state', u.id, e.message); }
        return { id: u.id, name: String(u.name || '').slice(0, 40), me: u.id === user.id, ...boardRow(S, { period, today }) };
      });
      json(res, 200, { joined: true, period, ...periodRange(period, today), rows }, { 'Cache-Control': 'no-store' });
    }),

    'POST /api/leaderboard/join': guard('leaderboard.write', async (req, res, user) => {
      const body = await readBody(req);
      if (typeof body?.join !== 'boolean') return json(res, 400, { error: 'join must be true or false' });
      const u = users().find(x => x.id === user.id);
      if (!u) return json(res, 401, { error: 'not signed in' });
      u.leaderboard = body.join;
      saveDb();
      audit(req, body.join ? 'leaderboard.join' : 'leaderboard.leave', { user: u });
      json(res, 200, { joined: u.leaderboard });
    }),
  };
}

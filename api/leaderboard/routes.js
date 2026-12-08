/* /api/leaderboard: friends on the same server, side by side (docs/LEADERBOARD.md). Off unless
 * LEADERBOARD=on, and then only profiles that joined appear, and only a profile that joined can
 * see the board: nobody is ranked without saying yes, and nobody watches without taking part.
 * With the switch off every route answers 404 { code: 'leaderboard-off' }, so the app can tell
 * "off here" from "old server". Handed its helpers by server.js like trainers/routes.js.
 *
 * Each profile's choices live on its db.json user, all off until said yes to:
 *   leaderboard        on the board at all
 *   leaderboardWeight  the body weight change shows (the change only, never the weight)
 *   leaderboardRatio   the big-three-to-body-weight ratio shows (others could work out the weight)
 *   leaderboardHide    exercise ids kept off the board
 *   leaderboardPush    { passed, weekly, kudos }: notifications, each on until switched off
 * Leaving clears them all but the notification switches. */
import { PERIODS, boardRow, periodRange, windowRow } from './metrics.js';
import { KINDS, bucketsFor, personSeries, firstDay } from './series.js';
import { kudosKey } from './store.js';
import { PUSH_KINDS, tick, pushFor, wantsPush, weekKeyOf } from './notify.js';
import { challengeRoutes } from './challenge-routes.js';
import { addDays } from '../trainers/projections.js';

const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const idOk = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const DAY = 86400000;
const MAX_HIDDEN = 200;

/** The viewer's today, from the app (its own zone), trusted only within a day of the server's. */
export function todayFrom(q, now = Date.now()) {
  const server = new Date(now).toISOString().slice(0, 10);
  if (!isISO(q)) return server;
  const t = Date.parse(q + 'T12:00:00Z');
  return Number.isFinite(t) && Math.abs(t - Date.parse(server + 'T12:00:00Z')) <= DAY ? q : server;
}

/** A profile's leaderboard choices, as the routes read them. */
export const prefsOf = u => ({
  weight: u?.leaderboardWeight === true,
  ratio: u?.leaderboardRatio === true,
  hide: new Set(Array.isArray(u?.leaderboardHide) ? u.leaderboardHide.filter(idOk) : []),
  push: Object.fromEntries(PUSH_KINDS.map(k => [k, wantsPush(u, k)])),
});

export function leaderboardRoutes({ json, readBody, readSession, users, readState, saveDb, audit, budgets, on, isAdmin, store, sendPush }) {
  const guard = (budget, fn) => async (req, res) => {
    if (!on()) return json(res, 404, { error: 'the leaderboard is off on this server', code: 'leaderboard-off' });
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const wait = budgets.take(budget, user.id);
    if (wait) return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
    if (req.method !== 'POST') return fn(req, res, user, null);
    const body = await readBody(req);
    // A body can take its time: who is asking, and what they may do, is read again after it,
    // so someone taken off the board (or out of admin) meanwhile is not let through.
    const now = readSession(req);
    if (!now || now.id !== user.id) return json(res, 401, { error: 'not signed in' });
    if (!on()) return json(res, 404, { error: 'the leaderboard is off on this server', code: 'leaderboard-off' });
    await fn(req, res, now, body);
  };
  // The routes below are for people on the board; joining is the one way on.
  const joined = (budget, fn) => guard(budget, async (req, res, user, body) => {
    if (user.leaderboard !== true) return json(res, 403, { error: 'join the leaderboard first', code: 'not-joined' });
    await fn(req, res, user, body);
  });
  const members = () => users().filter(u => u.leaderboard === true && !u.disabled);
  const stateOf = uid => {
    try { return readState(uid); } catch (e) { console.error('leaderboard state', uid, e.message); return null; }
  };
  const nameOf = u => String(u?.name || '').slice(0, 40);
  const rowOpts = u => { const p = prefsOf(u); return { weight: p.weight, ratio: p.ratio, hide: p.hide }; };
  const query = req => new URL(req.url, 'http://x').searchParams;
  /** Each member's row over [from, to]: Map uid → { name, row }. */
  const rowsOver = (from, to, keepLift = null) => new Map(members().map(u => [u.id, { name: nameOf(u), row: windowRow(stateOf(u.id), { from, to, keepLift, ...rowOpts(u) }) }]));
  const self = uid => users().find(x => x.id === uid) || null;
  const pushTo = (uid, payload) => Promise.resolve(sendPush(uid, payload)).catch(e => console.error('leaderboard push', e.message));

  const routes = {
    'GET /api/leaderboard': guard('leaderboard.read', async (req, res, user) => {
      const q = query(req);
      const period = PERIODS.includes(q.get('period')) ? q.get('period') : 'month';
      const today = todayFrom(q.get('today'));
      const people = members();
      if (user.leaderboard !== true) return json(res, 200, { joined: false, people: people.length });
      const rows = people.map(u => {
        const row = boardRow(stateOf(u.id), { period, today, ...rowOpts(u) });
        // Each record carries its claps: how many, and whether one of them is mine.
        const prList = row.prList.map(p => { const k = store.kudosFor(kudosKey(u.id, p.d, p.id)); return { ...p, kudos: k.length, mine: k.includes(user.id) }; });
        return { id: u.id, name: nameOf(u), me: u.id === user.id, ...row, prList };
      });
      const p = prefsOf(user);
      json(res, 200, {
        joined: true, weight: p.weight, ratio: p.ratio, hide: [...p.hide], push: p.push, admin: !!isAdmin(user),
        period, ...periodRange(period, today), rows,
      }, { 'Cache-Control': 'no-store' });
    }),

    'POST /api/leaderboard/join': guard('leaderboard.write', async (req, res, user, body) => {
      if (typeof body?.join !== 'boolean') return json(res, 400, { error: 'join must be true or false' });
      if (body.weight !== undefined && typeof body.weight !== 'boolean') return json(res, 400, { error: 'weight must be true or false' });
      const u = self(user.id);
      if (!u) return json(res, 401, { error: 'not signed in' });
      const was = u.leaderboard === true;
      u.leaderboard = body.join;
      // Leaving takes every yes with it, so joining again asks afresh.
      u.leaderboardWeight = body.join && (body.weight ?? u.leaderboardWeight === true);
      if (!body.join) { u.leaderboardRatio = false; delete u.leaderboardHide; }
      saveDb();
      if (was !== body.join) audit(req, body.join ? 'leaderboard.join' : 'leaderboard.leave', { user: u });
      json(res, 200, { joined: u.leaderboard, weight: u.leaderboardWeight });
    }),

    // What I share and which notifications I get: any of the fields, the rest stay as they are.
    'POST /api/leaderboard/settings': joined('leaderboard.write', async (req, res, user, body) => {
      const u = self(user.id);
      if (!u) return json(res, 401, { error: 'not signed in' });
      for (const k of ['weight', 'ratio']) if (body?.[k] !== undefined && typeof body[k] !== 'boolean') return json(res, 400, { error: `${k} must be true or false` });
      if (body?.hide !== undefined && (!Array.isArray(body.hide) || body.hide.length > MAX_HIDDEN || !body.hide.every(idOk))) return json(res, 400, { error: 'hide must be a list of exercise ids' });
      if (body?.push !== undefined && (!body.push || typeof body.push !== 'object' || Object.entries(body.push).some(([k, v]) => !PUSH_KINDS.includes(k) || typeof v !== 'boolean'))) return json(res, 400, { error: 'push takes passed, weekly and kudos as true or false' });
      if (body.weight !== undefined) u.leaderboardWeight = body.weight;
      if (body.ratio !== undefined) u.leaderboardRatio = body.ratio;
      if (body.hide !== undefined) u.leaderboardHide = [...new Set(body.hide)];
      if (body.push !== undefined) u.leaderboardPush = { ...(u.leaderboardPush || {}), ...body.push };
      saveDb();
      const p = prefsOf(u);
      json(res, 200, { weight: p.weight, ratio: p.ratio, hide: [...p.hide], push: p.push });
    }),

    // One line per person over the period: running workouts, volume, one lift's best, body weight.
    'GET /api/leaderboard/series': joined('leaderboard.read', async (req, res) => {
      const q = query(req);
      const period = PERIODS.includes(q.get('period')) ? q.get('period') : 'month';
      const kind = KINDS.includes(q.get('kind')) ? q.get('kind') : 'workouts';
      const ex = kind === 'lift' && idOk(q.get('ex')) ? q.get('ex') : null;
      if (kind === 'lift' && !ex) return json(res, 400, { error: 'a lift chart needs an exercise' });
      const today = todayFrom(q.get('today'));
      const people = members().filter(u => kind !== 'weight' || prefsOf(u).weight);
      const states = new Map(people.map(u => [u.id, stateOf(u.id)]));
      const first = [...states.values()].map(firstDay).filter(Boolean).sort()[0] || today;
      const buckets = bucketsFor(period, today, first);
      const series = people.map(u => ({ id: u.id, name: nameOf(u), points: personSeries(states.get(u.id), kind, buckets, { today, from: periodRange(period, today).from, ex, hide: prefsOf(u).hide }) }))
        .filter(s => s.points.length);
      json(res, 200, { period, kind, ex, buckets, series }, { 'Cache-Control': 'no-store' });
    }),

    // A clap on someone's record (or taking it back). The record has to be on the board.
    'POST /api/leaderboard/kudos': joined('leaderboard.kudos', async (req, res, user, body) => {
      const { to, d, id } = body || {};
      if (!idOk(to) || !isISO(d) || !idOk(id) || typeof body.on !== 'boolean') return json(res, 400, { error: 'to, d, id and on are needed' });
      if (to === user.id) return json(res, 400, { error: 'no kudos for yourself', code: 'self' });
      const target = members().find(u => u.id === to);
      if (!target || prefsOf(target).hide.has(id)) return json(res, 404, { error: 'no such record on the board' });
      const S = stateOf(to);
      const has = (Array.isArray(S?.workouts) ? S.workouts : []).some(w => w?.d === d && Array.isArray(w.prs) && w.prs.map(String).includes(id));
      if (!has) return json(res, 404, { error: 'no such record on the board' });
      const key = kudosKey(to, d, id);
      const had = store.kudosFor(key).includes(user.id);
      const list = store.setKudos(key, user.id, body.on);
      if (body.on && !had && wantsPush(target, 'kudos')) pushTo(to, pushFor('kudos', { name: nameOf(user) }));
      json(res, 200, { kudos: list.length, mine: list.includes(user.id) });
    }),

    // An admin takes someone off the board (they can join again).
    'POST /api/leaderboard/remove': guard('leaderboard.write', async (req, res, user, body) => {
      if (!isAdmin(user)) { audit(req, 'admin.denied', { ok: false, user }); return json(res, 403, { error: 'forbidden' }); }
      const target = idOk(body?.id) ? self(body.id) : null;
      if (!target) return json(res, 404, { error: 'no such profile' });
      target.leaderboard = false;
      target.leaderboardWeight = false;
      target.leaderboardRatio = false;
      delete target.leaderboardHide;
      saveDb();
      audit(req, 'admin.leaderboard-remove', { user, target });
      json(res, 200, { removed: true });
    }),

    ...challengeRoutes({ json, joined, store, members, rowsOver, isAdmin, todayFrom, query, audit }),
  };

  /** The notification tick: who passed whom this week, and Monday's summary. */
  function notifyTick({ today, hour }) {
    if (!on()) return;
    const people = members();
    if (!people.length) return;
    const week = weekKeyOf(today);
    const rowsFor = (from, to) => people.map(u => ({ id: u.id, workouts: windowRow(stateOf(u.id), { from, to }).workouts }));
    const { state, pushes } = tick(store.notifyState(), {
      members: people.map(u => ({ id: u.id, name: nameOf(u), leaderboardPush: u.leaderboardPush })),
      thisWeek: rowsFor(week, today), lastWeek: rowsFor(addDays(week, -7), addDays(week, -1)), today, hour,
    });
    // Written only when something moved: the tick runs every few minutes all day.
    if (JSON.stringify(state) !== JSON.stringify(store.notifyState())) store.setNotifyState(state);
    for (const p of pushes) pushTo(p.to, pushFor(p.kind, p.args));
  }

  return { routes, notifyTick };
}

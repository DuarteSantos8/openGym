/* The leaderboard's charts (series.js), notifications (notify.js), challenges (challenges.js), the
   store (store.js) and the newer numbers in metrics.js (hidden lifts, strength ratio). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bucketsFor, personSeries, firstDay } from '../leaderboard/series.js';
import { weekRanks, passedPairs, tick, weekKeyOf, pushFor } from '../leaderboard/notify.js';
import { parseChallenge, standings, statusOf, scoreOf, ChallengeError } from '../leaderboard/challenges.js';
import { createLeaderboardStore, kudosKey } from '../leaderboard/store.js';
import { windowRow, strengthRatio } from '../leaderboard/metrics.js';

const TODAY = '2026-12-08'; // a Tuesday
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra });
const workout = (d, entries = [], extra = {}) => ({ id: 'w' + d + Math.random(), d, entries, ...extra });

/* ---------- series ---------- */
test('bucketsFor: days for 1W and 1M, Mondays for 1Y, months for All', () => {
  assert.equal(bucketsFor('week', TODAY).length, 7);
  assert.equal(bucketsFor('week', TODAY)[0], '2026-12-02');
  assert.equal(bucketsFor('month', TODAY).length, 30);
  const year = bucketsFor('year', TODAY);
  assert.equal(new Date(year[0] + 'T12:00:00Z').getUTCDay(), 1);
  assert.ok(year.at(-1) <= TODAY);
  assert.deepEqual(bucketsFor('all', TODAY, '2026-10-15'), ['2026-10-01', '2026-11-01', '2026-12-01']);
  assert.deepEqual(bucketsFor('all', TODAY, null), ['2026-12-01']);
});

test('personSeries: running workouts and volume, best lift so far, weight change', () => {
  const S = {
    unit: 'kg',
    workouts: [
      workout('2026-11-20', [{ id: 'b', sets: [set(100, 1)] }]),
      workout('2026-12-03', [{ id: 'b', sets: [set(90, 1)] }]),
      workout('2026-12-05', [{ id: 'b', sets: [set(110, 1)] }]),
      workout('2026-12-07', [{ id: 'b', sets: [set(105, 1)] }]),
    ],
    bodyweight: [{ d: '2026-11-30', w: 80 }, { d: '2026-12-04', w: 79.5 }, { d: '2026-12-07', w: 79 }],
  };
  const b = bucketsFor('week', TODAY);
  assert.deepEqual(personSeries(S, 'workouts', b, { today: TODAY }).map(p => p.y), [0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual(personSeries(S, 'volume', b, { today: TODAY }).map(p => p.y), [0, 90, 90, 200, 200, 305, 305]);
  // The best before the period starts the line: 100, then 110 from the 5th.
  assert.deepEqual(personSeries(S, 'lift', b, { today: TODAY, ex: 'b' }).map(p => p.y), [100, 100, 100, 110, 110, 110, 110]);
  assert.deepEqual(personSeries(S, 'lift', b, { today: TODAY, ex: 'b', hide: new Set(['b']) }), []);
  assert.deepEqual(personSeries(S, 'weight', b, { today: TODAY }), [{ d: '2026-12-02', y: 0 }, { d: '2026-12-04', y: -0.5 }, { d: '2026-12-07', y: -1 }]);
  assert.deepEqual(personSeries({}, 'weight', b, { today: TODAY }), []);
  assert.equal(firstDay(S), '2026-11-20');
  assert.equal(firstDay({}), null);
});

test('personSeries converts a pound profile to kg', () => {
  const S = { unit: 'lb', workouts: [workout('2026-12-07', [{ id: 'b', sets: [set(100, 1)] }])] };
  assert.equal(personSeries(S, 'volume', bucketsFor('week', TODAY), { today: TODAY }).at(-1).y, 45);
});

/* ---------- metrics: hidden lifts and the strength ratio ---------- */
test('windowRow keeps hidden lifts out of lifts, records and progress, not out of totals', () => {
  const S = { workouts: [
    workout('2026-11-01', [{ id: 'a', sets: [set(100, 1)] }, { id: 'h', sets: [set(50, 1)] }]),
    workout('2026-12-05', [{ id: 'a', sets: [set(110, 1)] }, { id: 'h', sets: [set(100, 1)] }], { prs: ['a', 'h'] }),
  ] };
  const row = windowRow(S, { from: '2026-12-01', to: TODAY, hide: new Set(['h']) });
  assert.deepEqual(row.lifts.map(l => l.id), ['a']);
  assert.deepEqual(row.prList.map(p => p.id), ['a']);
  assert.equal(row.progress, 10);
  assert.equal(row.prs, 1);
  assert.equal(row.volumeKg, 210);
});

test('strengthRatio needs all three lifts and a weigh-in', () => {
  const big = [workout('2026-12-01', [{ id: '0043', sets: [set(150, 1)] }, { id: '0025', sets: [set(100, 1)] }, { id: '0032', sets: [set(200, 1)] }])];
  assert.equal(strengthRatio({ bodyweight: [{ d: '2026-11-01', w: 90 }] }, big, TODAY), 5);
  assert.equal(strengthRatio({}, big, TODAY), null);
  assert.equal(strengthRatio({ bodyweight: [{ d: '2026-11-01', w: 90 }] }, big.map(w => ({ ...w, entries: w.entries.slice(0, 2) })), TODAY), null);
  const row = windowRow({ bodyweight: [{ d: '2026-11-01', w: 90 }], workouts: big }, { from: null, to: TODAY, ratio: true });
  assert.equal(row.ratio, 5);
  assert.equal('ratio' in windowRow({ workouts: big }, { from: null, to: TODAY }), false);
});

/* ---------- notifications ---------- */
test('weekRanks ranks by workouts, ties share, nobody at zero', () => {
  assert.deepEqual(weekRanks([{ id: 'a', workouts: 3 }, { id: 'b', workouts: 3 }, { id: 'c', workouts: 1 }, { id: 'd', workouts: 0 }]), { a: 1, b: 1, c: 3 });
});

test('passedPairs: only someone who moved strictly above', () => {
  assert.deepEqual(passedPairs({ a: 2, b: 1 }, { a: 1, b: 2 }), [['a', 'b']]);
  assert.deepEqual(passedPairs({ a: 1, b: 1 }, { a: 1, b: 2 }), [['a', 'b']]);
  assert.deepEqual(passedPairs({ a: 1, b: 2 }, { a: 1, b: 2 }), []);
  assert.deepEqual(passedPairs({ b: 1 }, { a: 1, b: 2 }), [['a', 'b']]);
  assert.deepEqual(passedPairs({}, { a: 1, b: 2 }), []);
});

test('tick: one passed push per pair per week, and Monday\'s summary once', () => {
  const members = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bo', leaderboardPush: { weekly: false } }];
  let r = tick(null, { members, thisWeek: [{ id: 'a', workouts: 1 }, { id: 'b', workouts: 2 }], lastWeek: [], today: TODAY, hour: 10 });
  assert.deepEqual(r.pushes, []);
  r = tick(r.state, { members, thisWeek: [{ id: 'a', workouts: 3 }, { id: 'b', workouts: 2 }], lastWeek: [], today: TODAY, hour: 10 });
  assert.deepEqual(r.pushes, [{ to: 'b', kind: 'passed', args: { name: 'Ana' } }]);
  r = tick(r.state, { members, thisWeek: [{ id: 'a', workouts: 2 }, { id: 'b', workouts: 3 }], lastWeek: [], today: TODAY, hour: 10 });
  r = tick(r.state, { members, thisWeek: [{ id: 'a', workouts: 4 }, { id: 'b', workouts: 3 }], lastWeek: [], today: TODAY, hour: 10 });
  assert.deepEqual(r.pushes, [], 'Bo heard it once this week');

  const monday = '2026-12-14';
  const last = [{ id: 'a', workouts: 4 }, { id: 'b', workouts: 3 }];
  assert.deepEqual(tick(r.state, { members, thisWeek: [], lastWeek: last, today: monday, hour: 8 }).pushes, []);
  r = tick(r.state, { members, thisWeek: [], lastWeek: last, today: monday, hour: 9 });
  assert.deepEqual(r.pushes, [{ to: 'a', kind: 'weekly', args: { rank: 1, of: 2, workouts: 4 } }]);
  assert.deepEqual(tick(r.state, { members, thisWeek: [], lastWeek: last, today: monday, hour: 12 }).pushes, []);
  assert.equal(weekKeyOf(TODAY), '2026-12-07');
  assert.match(pushFor('weekly', { rank: 1, of: 2, workouts: 1 }).body, /#1 of 2, with 1 workout\./);
});

/* ---------- challenges ---------- */
test('parseChallenge checks every field', () => {
  const ok = { title: '  December  ', metric: 'workouts', start: '2026-12-01', end: '2026-12-31' };
  assert.deepEqual(parseChallenge(ok, TODAY), { title: 'December', metric: 'workouts', ex: null, start: '2026-12-01', end: '2026-12-31' });
  const bad = [
    [{ ...ok, title: '' }, 'title'], [{ ...ok, metric: 'x' }, 'metric'], [{ ...ok, metric: 'lift' }, 'ex'],
    [{ ...ok, end: '2026-11-30' }, 'dates'], [{ ...ok, start: '2026-12-01', end: '2026-12-07' }, 'dates'],
    [{ ...ok, start: '2026-10-01' }, 'dates'], [{ ...ok, end: '2028-01-01' }, 'dates'], [{ ...ok, start: 'nope' }, 'dates'],
  ];
  for (const [b, code] of bad) assert.throws(() => parseChallenge(b, TODAY), e => e instanceof ChallengeError && e.code === code, code);
  assert.equal(parseChallenge({ ...ok, metric: 'lift', ex: '0025' }, TODAY).ex, '0025');
});

test('standings rank members still on the board; a lift scores its gain', () => {
  const c = { metric: 'workouts', members: ['a', 'b', 'gone', 'c'], start: '2026-12-01', end: '2026-12-31' };
  const rows = new Map([['a', { name: 'Ana', row: { workouts: 3 } }], ['b', { name: 'Bo', row: { workouts: 5 } }], ['c', { name: 'Cy', row: { workouts: 3 } }]]);
  assert.deepEqual(standings(c, rows).map(r => [r.id, r.rank]), [['b', 1], ['a', 2], ['c', 2]]);
  assert.equal(scoreOf({ metric: 'lift', ex: 'x' }, { lifts: [{ id: 'x', pct: 4 }] }), 4);
  assert.equal(scoreOf({ metric: 'lift', ex: 'y' }, { lifts: [] }), null);
  assert.equal(statusOf(c, '2026-11-30'), 'upcoming');
  assert.equal(statusOf(c, TODAY), 'live');
  assert.equal(statusOf(c, '2027-01-01'), 'done');
});

/* ---------- the store ---------- */
test('store: kudos and challenges survive a reload, old ones are dropped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-store-'));
  const file = path.join(dir, 'leaderboard.json');
  const now = () => Date.parse(TODAY + 'T12:00:00Z');
  let s = createLeaderboardStore({ file, now });
  assert.deepEqual(s.setKudos(kudosKey('a', TODAY, 'b'), 'u1', true), ['u1']);
  assert.deepEqual(s.setKudos(kudosKey('a', TODAY, 'b'), 'u2', true), ['u1', 'u2']);
  s.setKudos(kudosKey('a', '2024-01-01', 'b'), 'u1', true);
  const c = s.addChallenge({ title: 'T', metric: 'workouts', start: TODAY, end: '2026-12-31', by: 'u1', members: ['u1'] });
  assert.match(c.id, /^ch_/);
  s = createLeaderboardStore({ file, now });
  assert.deepEqual(s.kudosFor(kudosKey('a', TODAY, 'b')), ['u1', 'u2']);
  assert.deepEqual(s.kudosFor(kudosKey('a', '2024-01-01', 'b')), []);
  assert.equal(s.challenge(c.id).title, 'T');
  assert.equal(s.activeCount(TODAY), 1);
  assert.equal(s.removeChallenge(c.id), true);
  assert.equal(s.removeChallenge(c.id), false);
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
  // A file that cannot be read is left alone, never replaced with an empty store.
  fs.writeFileSync(file, '{broken');
  const broken = createLeaderboardStore({ file, now });
  assert.throws(() => broken.challenges());
  assert.throws(() => broken.setKudos(kudosKey('a', TODAY, 'b'), 'u1', true));
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  fs.writeFileSync(file, '[]');
  assert.throws(() => createLeaderboardStore({ file, now }).challenges(), /not an object/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: the last clap taken back is an empty list; an update after pruning returns its own challenge', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-store2-'));
  const file = path.join(dir, 'leaderboard.json');
  let t = Date.parse(TODAY + 'T12:00:00Z');
  const s = createLeaderboardStore({ file, now: () => t });
  s.setKudos(kudosKey('a', TODAY, 'b'), 'u1', true);
  assert.deepEqual(s.setKudos(kudosKey('a', TODAY, 'b'), 'u1', false), []);
  const old = s.addChallenge({ title: 'Old', metric: 'workouts', start: TODAY, end: TODAY, by: 'u1', members: ['u1'] });
  const later = s.addChallenge({ title: 'Later', metric: 'workouts', start: TODAY, end: '2027-12-31', by: 'u1', members: ['u1'] });
  t += 400 * 86400000; // the first one is now past the year kept, and goes on the next write
  const next = s.updateChallenge(later.id, c => ({ ...c, members: [...c.members, 'u2'] }));
  assert.equal(next.id, later.id);
  assert.deepEqual(next.members, ['u1', 'u2']);
  assert.equal(s.challenge(old.id), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a failed write leaves the saved state in memory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-store3-'));
  const file = path.join(dir, 'sub', 'leaderboard.json'); // no such folder: every write fails
  const s = createLeaderboardStore({ file, now: () => Date.parse(TODAY + 'T12:00:00Z') });
  assert.throws(() => s.setNotifyState({ week: TODAY, ranks: { a: 1 }, passed: [], weekly: {} }));
  assert.equal(s.notifyState().week, null);
  assert.throws(() => s.setKudos(kudosKey('a', TODAY, 'b'), 'u1', true));
  assert.deepEqual(s.kudosFor(kudosKey('a', TODAY, 'b')), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('parseChallenge: a day that does not exist is refused', () => {
  assert.throws(() => parseChallenge({ title: 'X', metric: 'workouts', start: '2027-02-30', end: '2027-03-01' }, '2027-02-20'), e => e.code === 'dates');
});

test('e1RM: assisted entries are left out; a set per side counts each side on its own', () => {
  const S = { workouts: [
    workout('2026-12-01', [{ id: 'own', target: { assisted: true }, sets: [set(50, 5)] }]),
    workout('2026-12-07', [{ id: 'own', target: { assisted: true }, sets: [set(70, 5)] }]),
    workout('2026-12-07', [{ id: 'uni', sets: [{ w: 100, r: 10, done: false, sides: { L: { w: 100, r: 5, done: true }, R: { w: 90, r: 5, done: false } } }] }]),
  ] };
  const row = windowRow(S, { from: '2026-12-05', to: TODAY });
  assert.equal(row.lifts.find(l => l.id === 'own'), undefined);
  assert.equal(row.lifts.find(l => l.id === 'uni').now, 116.7);
});

test('windowRow keepLift: a challenge lift stays in past the twelve most trained', () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ id: 'x' + i, sets: [set(50, 5)] }));
  const S = { workouts: [workout('2026-12-01', [...many, { id: 'bench', sets: [set(100, 1)] }]), workout('2026-12-02', many)] };
  assert.equal(windowRow(S, { from: '2026-11-01', to: TODAY }).lifts.some(l => l.id === 'bench'), false);
  assert.equal(windowRow(S, { from: '2026-11-01', to: TODAY, keepLift: 'bench' }).lifts.some(l => l.id === 'bench'), true);
});

test('personSeries: the 1Y line starts on the period day, not the Monday before it', () => {
  const buckets = bucketsFor('year', TODAY);
  const from = '2025-12-09';
  assert.ok(buckets[0] < from);
  const S = { workouts: [workout(buckets[0]), workout(from)] };
  assert.equal(personSeries(S, 'workouts', buckets, { today: TODAY }).at(-1).y, 2);
  assert.equal(personSeries(S, 'workouts', buckets, { today: TODAY, from }).at(-1).y, 1);
});

test('routes: someone taken off the board while their body was on its way is refused', async () => {
  const { leaderboardRoutes } = await import('../leaderboard/routes.js');
  const me = { id: 'u1', name: 'A', leaderboard: true };
  const db = [me];
  const out = [];
  let release;
  const { routes } = leaderboardRoutes({
    json: (res, code, body) => out.push({ code, body }),
    readBody: () => new Promise(r => { release = () => r({ id: 'ch_x', join: true }); }),
    readSession: () => ({ ...db.find(u => u.id === 'u1') }),
    users: () => db, readState: () => ({}), saveDb() {}, audit() {}, budgets: { take: () => 0 }, on: () => true,
    isAdmin: () => false, sendPush() {},
    store: { challenge: () => { throw new Error('must not be reached'); } },
  });
  const done = routes['POST /api/leaderboard/challenges/join']({ method: 'POST', url: '/api/leaderboard/challenges/join' }, {});
  me.leaderboard = false;
  release();
  await done;
  assert.deepEqual(out, [{ code: 403, body: { error: 'join the leaderboard first', code: 'not-joined' } }]);
});

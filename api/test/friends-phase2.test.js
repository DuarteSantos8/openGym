import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFriends, convertLoad, safeWorkoutVolume, bestEntryE1rm, KG_TO_LB } from '../friends/compare.js';
import { scoreChallenge } from '../friends/challenges.js';
import { friendPushPayload, createFriendNotify } from '../friends/notify.js';

const TODAY = '2026-12-29';

test('convertLoad converts accurately between kg and lb', () => {
  assert.equal(convertLoad(100, 'kg', 'kg'), 100);
  assert.ok(Math.abs(convertLoad(100, 'kg', 'lb') - 100 * KG_TO_LB) < 0.001);
  assert.ok(Math.abs(convertLoad(220.46226, 'lb', 'kg') - 100) < 0.01);
});

test('compareFriends enforces scopes, converts units and extracts common lifts', () => {
  const me = {
    unit: 'kg',
    workouts: [
      {
        id: 'w1', d: '2026-12-20', prs: ['0025'],
        entries: [
          { id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 60, r: 5, done: true, phase: 'warmup' }] },
          { id: 'only_me', sets: [{ w: 50, r: 10, done: true }] },
        ],
      },
      { id: 'w2', d: '2026-12-28', entries: [{ id: '0025', sets: [{ w: 105, r: 5, done: true }] }] },
    ],
  };
  const peer = {
    unit: 'lb',
    workouts: [
      {
        id: 'pw1', d: '2026-12-22', prs: ['0025', 'other'],
        entries: [
          { id: '0025', sets: [{ w: 220.46, r: 5, done: true }] }, // ~100 kg
          { id: 'only_peer', sets: [{ w: 100, r: 5, done: true }] },
        ],
      },
    ],
  };

  // Metrics only: no volume, no PRs, no common lifts
  const mOnly = compareFriends(me, peer, { metrics: 'view', workouts: 'off' }, { today: TODAY });
  assert.equal(mOnly.summary.me.sessions30d, 2);
  assert.equal(mOnly.summary.friend.sessions30d, 1);
  assert.equal(mOnly.summary.me.volume30d, undefined);
  assert.equal(mOnly.commonLifts.length, 0);

  // Metrics + workouts: full comparison in caller's unit (kg)
  const full = compareFriends(me, peer, { metrics: 'view', workouts: 'view' }, { today: TODAY });
  assert.equal(full.unit, 'kg');
  assert.equal(full.summary.me.prs30d, 1);
  assert.equal(full.summary.friend.prs30d, 2);
  assert.equal(full.commonLifts.length, 1);
  assert.equal(full.commonLifts[0].id, '0025');
  assert.equal(full.commonLifts[0].me.series.length, 2);
  assert.ok(Math.abs(full.commonLifts[0].friend.best - 100 * (1 + 5 / 30)) < 0.2);
});

test('scoreChallenge scores sessions, volume and e1rm and handles finished winners', () => {
  const sA = {
    unit: 'kg',
    workouts: [
      { id: 'a1', d: '2026-12-05', entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] },
      { id: 'a2', d: '2026-12-10', entries: [{ id: '0025', sets: [{ w: 110, r: 3, done: true }] }] },
    ],
  };
  const sB = {
    unit: 'kg',
    workouts: [
      { id: 'b1', d: '2026-12-06', entries: [{ id: '0025', sets: [{ w: 90, r: 10, done: true }] }] },
    ],
  };

  const sess = scoreChallenge({ fromId: 'a', toId: 'b', metric: 'sessions', startDate: '2026-12-01', endDate: '2026-12-31' }, sA, sB, { today: TODAY });
  assert.deepEqual({ from: sess.scoreFrom, to: sess.scoreTo, leader: sess.leader, finished: sess.finished }, { from: 2, to: 1, leader: 'a', finished: false });

  const vol = scoreChallenge({ fromId: 'a', toId: 'b', metric: 'volume', startDate: '2026-12-01', endDate: '2026-12-15' }, sA, sB, { today: TODAY });
  assert.equal(vol.scoreFrom, 830);
  assert.equal(vol.scoreTo, 900);
  assert.equal(vol.leader, 'b');
  assert.equal(vol.finished, true);

  const e1 = scoreChallenge({ fromId: 'a', toId: 'b', metric: 'e1rm', exId: '0025', startDate: '2026-12-01', endDate: '2026-12-31' }, sA, sB, { today: TODAY });
  assert.equal(e1.scoreFrom, 121);
  assert.equal(e1.scoreTo, 120);
  assert.equal(e1.leader, 'a');
});

test('friendPushPayload formats localized messages with fallback', () => {
  const en = friendPushPayload('en', 'kudos', ['Alice']);
  assert.equal(en.title, 'New kudos');
  assert.ok(en.body.includes('Alice'));
  const de = friendPushPayload('de-AT', 'challenge', ['Max']);
  assert.equal(de.title, 'Neue Challenge');
  assert.ok(de.body.includes('Max'));
  const fb = friendPushPayload('xx', 'accepted', ['Sam']);
  assert.equal(fb.title, 'Friend request accepted');
});

test('compareFriends does not leak metrics when metrics is off and workouts is view, and clamps negatives', () => {
  const sMe = {
    unit: 'kg',
    workouts: [{ id: 'w1', d: TODAY, entries: [{ id: '0025', sets: [{ w: -50, r: 10, done: true }, { w: 100, r: 5, done: true }] }] }],
  };
  const sPeer = {
    unit: 'kg',
    workouts: [{ id: 'p1', d: TODAY, prs: ['0025'], entries: [{ id: '0025', sets: [{ w: 80, r: 5, done: true }] }] }],
    dayNotes: { [TODAY]: { tag: 'sick' } },
  };
  const cmp = compareFriends(sMe, sPeer, { metrics: 'off', workouts: 'view' }, { today: TODAY });
  assert.equal(cmp.summary.friend.streak, undefined);
  assert.equal(cmp.summary.friend.sessions30d, undefined);
  assert.equal(cmp.summary.friend.sessionsWeek, undefined);
  assert.equal(cmp.summary.friend.volume30d, 400);
  assert.equal(cmp.summary.me.volume30d, 500);
});

test('createFriendNotify respects opt-out and swallows sync/async send errors', async () => {
  let called = 0;
  const n1 = createFriendNotify({
    sendPush: () => { called++; throw new Error('sync boom'); },
    langOf: () => 'de',
    prefsOf: uid => ({ notifications: uid !== 'u_off' }),
  });
  n1.push('u_off', 'kudos', ['Alice']);
  assert.equal(called, 0);
  n1.push('u_on', 'kudos', ['Alice']);
  assert.equal(called, 1);

  const n2 = createFriendNotify({
    sendPush: () => Promise.reject(new Error('async boom')),
    langOf: () => 'en',
    prefsOf: () => ({ notifications: true }),
  });
  n2.push('u_on', 'request', ['Bob']);
  await new Promise(r => setImmediate(r));
});

test('safeWorkoutVolume includes drop-sets and dumbbell volumeFactor; bestEntryE1rm enforces app rules', () => {
  const workout = {
    id: 'w_adv', d: TODAY,
    entries: [
      {
        id: '0025', // barbell bench -> 1x volume
        sets: [
          { w: 100, r: 5, done: true, type: 'dropset', drops: [{ w: 80, r: 5 }, { w: 60, r: 8 }] },
        ],
      },
      {
        id: '0289', // dumbbell bench press -> 2x when dbLoad: 'each'
        target: { dbLoad: 'each' },
        sets: [{ w: 20, r: 10, done: true }],
      },
      {
        id: '0289', // one-arm per-side -> 1x even with dbLoad: 'each'
        target: { dbLoad: 'each', side: true },
        sets: [{ sides: { L: { w: 15, r: 8, done: true, type: 'dropset', drops: [{ w: 10, r: 6 }] }, R: { w: 15, r: 8, done: false } } }],
      },
    ],
  };
  // 100*5 + 80*5 + 60*8 = 1380; 20*10*2 = 400; (15*8 + 10*6)*1 = 180 -> 1960
  assert.equal(safeWorkoutVolume(workout), 1960);

  // Assisted exercise returns 0 e1RM
  assert.equal(bestEntryE1rm({ id: '0017', sets: [{ w: 30, r: 8, done: true }] }), 0);
  // Reps > 12 (REP_CAP) are ignored
  assert.equal(bestEntryE1rm({ id: '0025', sets: [{ w: 60, r: 20, done: true }] }), 0);
  // Rest-pause uses activation set reps (16 - (4+2+2) = 8), not total 16
  const rp = bestEntryE1rm({ id: '0025', sets: [{ w: 60, r: 16, done: true, type: 'restpause', clusters: [{ r: 4 }, { r: 2 }, { r: 2 }] }] });
  assert.ok(Math.abs(rp - 60 * (1 + 8 / 30)) < 0.01);
  // Cluster set uses biggest mini-set (3), not total 9
  const cl = bestEntryE1rm({ id: '0025', sets: [{ w: 100, r: 9, done: true, type: 'restpause', cluster: true, clusters: [{ r: 3 }, { r: 3 }, { r: 3 }] }] });
  assert.ok(Math.abs(cl - 100 * (1 + 3 / 30)) < 0.01);
  // Dumbbell 'each' (20 kg) normalized to 'total' equals 'total' (40 kg)
  const dbEach = bestEntryE1rm({ id: '0289', target: { dbLoad: 'each' }, sets: [{ w: 20, r: 5, done: true }] }, null, 'total');
  const dbTotal = bestEntryE1rm({ id: '0289', target: { dbLoad: 'total' }, sets: [{ w: 40, r: 5, done: true }] }, null, 'total');
  assert.ok(Math.abs(dbEach - dbTotal) < 0.001);
});

test('scoreChallenge determines leader from unrounded canonical scores regardless of viewer unit', () => {
  const sA = { unit: 'kg', workouts: [{ id: 'a1', d: '2026-12-10', entries: [{ id: '0025', sets: [{ w: 100, r: 1, done: true }] }] }] };
  const sB = { unit: 'kg', workouts: [{ id: 'b1', d: '2026-12-10', entries: [{ id: '0025', sets: [{ w: 100.2, r: 1, done: true }] }] }] };
  const ch = { fromId: 'a', toId: 'b', metric: 'volume', startDate: '2026-12-01', endDate: '2026-12-31' };
  const inKg = scoreChallenge(ch, sA, sB, { unit: 'kg', today: TODAY });
  const inLb = scoreChallenge(ch, sA, sB, { unit: 'lb', today: TODAY });
  assert.equal(inKg.scoreFrom, 100);
  assert.equal(inKg.scoreTo, 100);
  assert.equal(inKg.leader, 'b');
  assert.equal(inLb.leader, 'b');
});

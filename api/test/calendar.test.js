// The calendar feed's text (integrations/calendar.js): what a day holds, the RFC 5545 details a
// calendar app is strict about, and the finished workouts when asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, dayRoutines, icsText, fold } from '../integrations/calendar.js';

const NOW = Date.parse('2026-11-04T10:00:00Z');   // a Wednesday
const S = {
  routines: [
    { id: 'a', name: 'Push, heavy', emoji: '💪', ex: [{ id: '0025' }] },
    { id: 'b', name: 'Core', ex: [] },
    { id: 'c', name: 'Legs', ex: [] },
  ],
  week: { 3: ['a', 'b'], 5: ['c'] },
  dayPlan: { '2026-11-06': 'rest', '2026-11-07': 'a' },
  workouts: [{ id: 'w1', d: '2026-11-02', name: 'Monday thing', start: Date.parse('2026-11-02T17:00:00Z'), end: Date.parse('2026-11-02T18:05:00Z'), entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: false }] }] }],
};
const events = ics => ics.split('BEGIN:VEVENT').slice(1).map(e => Object.fromEntries(e.split('\r\n').filter(l => l.includes(':')).map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)])));

test('a day holds a combined weekday, an override, or nothing on a rest override', () => {
  assert.deepEqual(dayRoutines(S, '2026-11-04', '2026-11-04'), ['a', 'b']);
  assert.deepEqual(dayRoutines(S, '2026-11-06', '2026-11-04'), []);
  assert.deepEqual(dayRoutines(S, '2026-11-07', '2026-11-04'), ['a']);
  assert.deepEqual(dayRoutines(S, '2026-11-05', '2026-11-04'), []);
});

test('a past day pinned to a session done in an earlier week is not that session any more, as on the phone', () => {
  // a trained 10-28; pinned for Tuesday 11-03 (the next week); the feed is built on 11-04.
  const Q = { ...S, week: {}, dayPlan: { '2026-11-03': 'a' }, queue: { ids: ['a', 'b'], startsOn: '2026-10-26', since: 1 },
    workouts: [{ id: 'wa', d: '2026-10-28', start: 2, routineIds: ['a'], name: 'Push, heavy' }] };
  assert.ok(!dayRoutines(Q, '2026-11-03', '2026-11-04').includes('a'));
  assert.deepEqual(dayRoutines(Q, '2026-11-03', '2026-11-03'), ['a']);
});

test('the feed: all-day plan events with stable ids, escaped, folded', () => {
  const ics = buildIcs(S, { uid: 'u1', now: NOW, tz: 'UTC', name: 'Duarte' });
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2.0\r\n/);
  assert.match(ics, /X-WR-CALNAME:openGym · Duarte\r\n/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, 'folded: ' + line);
  const ev = events(ics);
  const wed = ev.filter(e => e['DTSTART;VALUE=DATE'] === '20261104');
  assert.deepEqual(wed.map(e => e.SUMMARY), ['💪 Push\\, heavy', 'Core']);
  assert.equal(wed[0]['DTEND;VALUE=DATE'], '20261105');
  assert.equal(wed[0].UID, 'plan-2026-11-04-a-u1@opengym');
  assert.ok(!ev.some(e => e['DTSTART;VALUE=DATE'] === '20261106'), 'rest override');
  assert.ok(ev.some(e => e['DTSTART;VALUE=DATE'] === '20261107' && e.SUMMARY.endsWith('Push\\, heavy')));
  assert.ok(!ics.includes('✓'), 'no workouts unless asked');
  // eight weeks of Wednesdays and Fridays, a week back
  assert.ok(ev.some(e => e['DTSTART;VALUE=DATE'] === '20261230'));
  assert.ok(!ev.some(e => e['DTSTART;VALUE=DATE'] === '20270107'));
});

test('with done: the finished workouts as timed events, and their day without its plan', () => {
  const ev = events(buildIcs({ ...S, week: { ...S.week, 1: ['c'] } }, { uid: 'u1', now: NOW, tz: 'UTC', done: true }));
  const w = ev.find(e => e.UID === 'done-w1-u1@opengym');
  assert.equal(w.DTSTART, '20261102T170000Z');
  assert.equal(w.DTEND, '20261102T180500Z');
  assert.equal(w.SUMMARY, '✓ Monday thing');
  assert.match(w.DESCRIPTION, /^1 set\\n/);
  assert.ok(!ev.some(e => e['DTSTART;VALUE=DATE'] === '20261102'), 'the plan of a day with its workout is left out');
});

test('a coach week: today has its next session, later days only what has a day', () => {
  const Q = { ...S, week: { 4: ['c'] }, dayPlan: {}, queue: { ids: ['a', 'b'], startsOn: '2026-11-01', since: 1 }, workouts: [] };
  assert.deepEqual(dayRoutines(Q, '2026-11-04', '2026-11-04'), ['a']);
  assert.deepEqual(dayRoutines(Q, '2026-11-05', '2026-11-04'), ['c']);
  assert.deepEqual(dayRoutines(Q, '2026-11-09', '2026-11-04'), []);
});

// #1913: Upper A, rest, Lower A, rest, with the fixed week from before the loop still in the document.
test('a rotation: the old weekday plan of its routines is on no day, running or resting', () => {
  const R = { ...S, week: { 1: ['b'], 3: ['a', 'b'], 5: ['c'] }, dayPlan: {}, workouts: [], scheduleMode: 'rotation',
    rotation: { id: 'x', sequence: ['a', 'rest', 'b', 'rest'], label: '', at: 0 },
    queue: { ids: ['a'], startsOn: '2026-11-04', since: 1, rotationId: 'x' } };
  const planned = doc => events(buildIcs(doc, { uid: 'u1', now: NOW, tz: 'UTC' }))
    .filter(e => e['DTSTART;VALUE=DATE'] >= '20261104').map(e => [e['DTSTART;VALUE=DATE'], e.SUMMARY]);
  const running = planned(R);
  assert.deepEqual(running[0], ['20261104', '💪 Push\\, heavy'], 'the next session, today');
  assert.ok(running.length > 1 && running.slice(1).every(([, name]) => name === 'Legs'), 'then only the Fridays outside the loop');
  // the day off between two segments: nothing today, and no weekday plan in its place
  const resting = planned({ ...R, rotation: { ...R.rotation, at: 2 }, queue: { ...R.queue, ids: ['b'], startsOn: '2026-11-05' } });
  assert.ok(!resting.some(([day]) => day === '20261104'));
  assert.ok(resting.length > 1 && resting.every(([, name]) => name === 'Legs'));
  // a session given a day still shows there
  assert.deepEqual(dayRoutines({ ...R, dayPlan: { '2026-11-10': 'b' } }, '2026-11-10', '2026-11-04'), ['b']);
});

// #2008: a calendar app showed the loop's next session on each of the last seven days as well.
test('a rotation or coach week: the next session is today, never on the days gone by', () => {
  const Q = { ...S, week: { 1: ['c'] }, dayPlan: {}, workouts: [], queue: { ids: ['a', 'b'], startsOn: '2026-10-20', since: 1 } };
  assert.deepEqual(dayRoutines(Q, '2026-11-04', '2026-11-04'), ['a']);
  for (const d of ['2026-10-29', '2026-11-01', '2026-11-03']) assert.deepEqual(dayRoutines(Q, d, '2026-11-04'), [], d);
  assert.deepEqual(dayRoutines(Q, '2026-11-02', '2026-11-04'), ['c'], 'a weekday routine outside the queue keeps its day');
  const days = events(buildIcs(Q, { uid: 'u1', now: NOW, tz: 'UTC' })).filter(e => /Push|Core/.test(e.SUMMARY)).map(e => e['DTSTART;VALUE=DATE']);
  assert.deepEqual(days, ['20261104']);
  // pins on past days: one still to do keeps its day, one done since does not turn into the next session
  const P = { ...Q, week: {}, dayPlan: { '2026-11-01': 'b', '2026-11-03': 'a' }, workouts: [{ id: 'w', d: '2026-11-03', start: 5, routineIds: ['a'], name: 'Push, heavy' }] };
  assert.deepEqual(dayRoutines(P, '2026-11-01', '2026-11-04'), ['b']);
  assert.deepEqual(dayRoutines(P, '2026-11-03', '2026-11-04'), []);
  assert.deepEqual(dayRoutines(P, '2026-11-04', '2026-11-04'), ['b']);
  // pinned for Friday, but trained on Tuesday already: Friday is free again, not the next session's
  assert.deepEqual(dayRoutines({ ...P, dayPlan: { '2026-11-06': 'a' } }, '2026-11-06', '2026-11-04'), []);
  // a combined pick of a past day keeps what is left of it
  assert.deepEqual(dayRoutines({ ...P, dayPlan: { '2026-11-03': 'c' }, dayPlanIds: { '2026-11-03': ['c', 'b'] } }, '2026-11-03', '2026-11-04'), ['c', 'b']);
});

// The app's own day plan (effectiveRoutineIds) hides a queued routine's weekday on the queue's day alone.
test('a coach week: a weekday that holds a queued routine shows it, but on the day the queue speaks for', () => {
  const Q = { ...S, week: { 1: ['c', 'a'], 3: ['b', 'c'] }, dayPlan: {}, workouts: [], queue: { ids: ['a', 'b'], startsOn: '2026-10-20', since: 1 } };
  assert.deepEqual(dayRoutines(Q, '2026-11-02', '2026-11-04'), ['c', 'a'], 'a Monday gone by');
  assert.deepEqual(dayRoutines(Q, '2026-11-09', '2026-11-04'), ['c', 'a'], 'a Monday to come');
  assert.deepEqual(dayRoutines(Q, '2026-11-03', '2026-11-04'), [], 'a day with no weekday plan stays empty');
  assert.deepEqual(dayRoutines(Q, '2026-11-04', '2026-11-04'), ['a'], 'today is the next session');
  // a coach week that starts next Monday: that day is the queue's, the Monday after is the weekday's
  const waiting = { ...Q, queue: { ...Q.queue, startsOn: '2026-11-09' } };
  assert.deepEqual(dayRoutines(waiting, '2026-11-09', '2026-11-04'), ['c']);
  assert.deepEqual(dayRoutines(waiting, '2026-11-16', '2026-11-04'), ['c', 'a']);
  // a queue with no startsOn begins on the day of its apply time, as the app reads it
  const undated = { ...Q, reminder: { tz: 'UTC' }, queue: { ids: Q.queue.ids, since: Date.parse('2026-11-09T08:00:00Z') } };
  assert.deepEqual(dayRoutines(undated, '2026-11-09', '2026-11-04'), ['c']);
  assert.deepEqual(dayRoutines(undated, '2026-11-16', '2026-11-04'), ['c', 'a']);
});

test('text and folding by the rules', () => {
  assert.equal(icsText('a,b;c\\d\ne\u0007'), 'a\\,b\\;c\\\\d\\ne');
  const long = 'DESCRIPTION:' + 'ü'.repeat(60);
  const f = fold(long).split('\r\n');
  assert.ok(f.length > 1 && f.slice(1).every(l => l.startsWith(' ')));
  assert.ok(f.every(l => Buffer.byteLength(l) <= 75));
  assert.equal(f.map((l, i) => (i ? l.slice(1) : l)).join(''), long);
});

test('an exercise is named by the person\'s own one with its id, the first of them, then by the catalogue', () => {
  const own = {
    customEx: [{ id: 7, n: 'My press' }, { id: '7', n: 'A later one' }, { id: 'c2', name: 'Old style' }, { id: '0025' }, { id: '0025', n: 'Too late' }, { id: '9', n: 'Nine', name: 'Other' }, null],
    routines: [{ id: 'a', name: 'Push', ex: [{ id: '7' }, { id: 'c2' }, { id: '0025' }, { id: 'nobody' }, { id: 9 }] }],
    week: { 3: ['a'] },
  };
  const ev = events(buildIcs(own, { uid: 'u1', now: NOW, tz: 'UTC' }));
  const plain = events(buildIcs({ ...own, customEx: [] }, { uid: 'u1', now: NOW, tz: 'UTC' }));
  const catalogue = plain[0].DESCRIPTION.split('\\n')[2];
  assert.notEqual(catalogue, '0025', 'the catalogue has a name for 0025');
  assert.equal(ev[0].DESCRIPTION, ['My press', 'Old style', catalogue, 'nobody', 'Nine'].join('\\n'));
});

test('a date whose exercises were edited on their own names those, every other date the routine\'s', () => {
  const own = {
    customEx: [{ id: 'p', n: 'Press' }, { id: 'q', n: 'Row' }],
    routines: [{ id: 'a', name: 'Push', ex: [{ id: 'p' }] }], week: { 3: ['a'] },
  };
  const at = dayEdits => events(buildIcs({ ...own, dayEdits }, { uid: 'u1', now: NOW, tz: 'UTC' })).filter(e => e.UID.startsWith('plan-')).map(e => e.DESCRIPTION);
  const plain = at(undefined);
  assert.ok(plain.length > 1 && plain.every(d => d === 'Press'));
  const days = events(buildIcs(own, { uid: 'u1', now: NOW, tz: 'UTC' })).map(e => e.UID.slice(5, 15));
  const edited = at({ [days[1]]: { a: { ex: [{ id: 'q' }, null, { id: 'p' }], at: 1 } } });
  assert.equal(edited[1], 'Row\\nPress');
  assert.ok(edited.every((d, i) => i === 1 || d === 'Press'));
  // taken out to nothing, and copies nobody can read
  assert.equal(at({ [days[1]]: { a: { ex: [], at: 1 } } })[1], undefined);
  for (const bad of [[], 'x', { [days[1]]: 1 }, { [days[1]]: { a: { ex: 'x' } } }]) assert.deepEqual(at(bad), plain);
});

// A calendar app fetches the feed on its own, every hour, and anyone with the address can fetch it
// as often as the token's limit lets them; it is built in the one thread that answers every
// request. A list walked inside a walk of another (the person's own exercises once per exercise
// named, a routine's exercises once per time a weekday names it) made a crafted profile's feed take
// seconds to minutes, and a routine's icon of any length went into every one of its events. These
// are under the 5 MB limit; each took seconds or more before.
test('the feed: long lists of exercises, workouts and namings of a routine are each read once', () => {
  const within = S => {
    // computing time, not the clock: a busy machine must not fail this
    const t = process.cpuUsage();
    buildIcs(S, { uid: 'u1', now: NOW, tz: 'UTC', done: true });
    const { user, system } = process.cpuUsage(t);
    return (user + system) / 1000;
  };
  const N = 10000;
  const customEx = Array.from({ length: N }, (_, i) => ({ id: 'c' + i, n: 'Mine ' + i }));
  const at = i => NOW - (i % 80) * 86400000;
  // as many workouts as exercises of their own, every entry one of them
  assert.ok(within({ customEx, workouts: Array.from({ length: N }, (_, i) => ({ id: 'w' + i, end: at(i), entries: [0, 1, 2, 3].map(j => ({ id: 'c' + ((i * 4 + j) % N) })) })) }) < 1000);
  // few enough workouts to all be listed, each naming the last of the person's own forty times
  assert.ok(within({ customEx, workouts: Array.from({ length: 400 }, (_, i) => ({ id: 'w' + i, end: at(i), entries: Array(40).fill({ id: 'c' + (N - 1) }) })) }) < 1000);
  // one workout with tens of thousands of entries
  assert.ok(within({ customEx, workouts: [{ id: 'w', end: at(1), entries: Array.from({ length: 4 * N }, (_, i) => ({ id: 'c' + (i % N) })) }] }) < 1000);
  // every weekday naming one long routine thousands of times
  const long = { id: 'r', name: 'R', ex: Array.from({ length: 2 * N }, (_, i) => ({ id: 'x' + i })) };
  const daily = (r, times) => ({ routines: [r], week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, Array(times).fill('r')])) });
  assert.ok(within(daily(long, 2000)) < 1000);
  // a routine of hundreds of thousands of exercises, named often enough to fill the feed
  assert.ok(within(daily({ id: 'r', name: 'R', ex: Array.from({ length: 50 * N }, (_, i) => ({ id: 'x' + i })) }, 60)) < 1000);
  // an icon of a megabyte on a routine named as often
  const icon = buildIcs(daily({ id: 'r', name: 'R', emoji: ';'.repeat(1 << 20) }, 60), { uid: 'u1', now: NOW, tz: 'UTC' });
  assert.ok(icon.length < 200000, 'the icon is cut like every other text');
});

test('modern routine glyph keys render as Unicode emojis while omitted icons stay empty', () => {
  const G = {
    routines: [
      { id: 'a', name: 'Push', emoji: 'figureStrength', ex: [] },
      { id: 'b', name: 'Run', emoji: 'figureRun', ex: [] },
      { id: 'c', name: 'Old', emoji: 'trophy', ex: [] },
      { id: 'd', name: 'Plain', ex: [] },
    ],
    week: { 3: ['a', 'b', 'c', 'd'] },
  };
  const wed = events(buildIcs(G, { uid: 'u1', now: NOW, tz: 'UTC' }))
    .filter(e => e['DTSTART;VALUE=DATE'] === '20261104');
  assert.deepEqual(wed.map(e => e.SUMMARY), ['🏋️ Push', '🏃 Run', '🏋️ Old', 'Plain']);
});

test('a weekday plan is not in the feed before the date it counts from (weekFrom)', () => {
  // Loaded on Wednesday 11-04: this week's Monday has no plan, next week's does.
  const P = { routines: [{ id: 'a', name: 'A', ex: [] }], week: { 1: ['a'], 3: ['a'] }, weekFrom: { 1: '2026-11-04', 3: '2026-11-04' }, workouts: [] };
  assert.deepEqual(dayRoutines(P, '2026-11-02', '2026-11-04'), []);
  assert.deepEqual(dayRoutines(P, '2026-11-04', '2026-11-04'), ['a']);
  assert.deepEqual(dayRoutines(P, '2026-11-09', '2026-11-04'), ['a']);
  assert.deepEqual(dayRoutines({ ...P, weekFrom: undefined }, '2026-11-02', '2026-11-04'), ['a']);
});

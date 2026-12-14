/* The plan generator's draft for a Coach intake (api/coach/core/coach-draft.js), design:
   docs/superpowers/specs/2026-12-08-plan-generator-coach-design.md §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { draftForCoach, placeDays } from '../coach/core/coach-draft.js';
import { sessionMinutes } from '../domain/session-minutes.js';
import { validatePlan } from '../domain/validate.js';
import { benchAllows, benchKind, isDumbbellLift } from '../domain/library.js';

const base = { goal: 'muscle', experience: 'regular', daysPerWeek: 3, preferredDays: [], sessionMin: 60, equipment: ['barbell', 'dumbbell', 'cable', 'leverage machine'], limitations: '', likes: '', dislikes: '', notes: '' };
const ids = d => d.plan.routines.flatMap(r => r.ex.map(e => e.id));
const overNote = (min, over) => `These sessions run over their ${min} minutes: ${over.map(([id, m]) => `${id} about ${m}`).join(', ')}. Trim them to fit: fewer sets, or supersets.`;
const exercises = d => d.plan.routines.flatMap(r => r.ex);

test('maps the intake', () => {
  const d = draftForCoach({}, { ...base, experience: 'returning', daysPerWeek: 4, sessionMin: 50, equipment: ['barbell', 'dumbbell', 'cable'] });
  assert.deepEqual(d.covers, { days: 4, minutes: 45 });
  assert.equal(d.gaps.some(g => g.startsWith('They asked for')), false);
  // Returning maps to `some`, a beginner, whose muscle dose is 3 x 10. The engine may add sets to an
  // exercise to reach a muscle's floor, so the reps carry the dose; a regular lifter's is 3 x 10 too,
  // so the strength goal tells them apart (4 x 6 for a regular lifter, 3 x 8 for a beginner).
  for (const e of exercises(d)) if (e.mode === 'reps') assert.equal(e.reps, 10);
  const reps = p => exercises(draftForCoach({}, { ...base, goal: 'strength', ...p })).filter(e => e.mode === 'reps').map(e => e.reps);
  assert.ok(reps({ experience: 'returning' }).every(r => r === 8));
  assert.ok(reps({ experience: 'regular' }).every(r => r === 6));
});

test('no draft where nothing is near', () => {
  for (const change of [{ goal: 'endurance' }, { goal: 'Strength' }, { experience: 'beginner' }, { daysPerWeek: 1 }, { daysPerWeek: undefined }, { sessionMin: 15 }]) {
    assert.equal(draftForCoach({}, { ...base, ...change }), null, JSON.stringify(change));
  }
  assert.equal(draftForCoach({}, null), null);
});

test('day gap names its cause', () => {
  const d = draftForCoach({}, { ...base, experience: 'new', daysPerWeek: 5 });
  assert.equal(d.covers.days, 3);
  assert.equal(d.gaps[0], 'They asked for 5 days; the draft has 3 (openGym holds a new lifter to 3 days). Add 2 days.');
  assert.equal(draftForCoach({}, { ...base, daysPerWeek: 7 }).gaps[0], 'They asked for 7 days; the draft has 5 (openGym plans at most 5 days). Add 2 days.');
  assert.equal(draftForCoach({}, { ...base, experience: 'returning', daysPerWeek: 6 }).gaps[0], 'They asked for 6 days; the draft has 4 (openGym holds a returning lifter to 4 days). Add 2 days.');
});

test('minute gap', () => {
  assert.ok(draftForCoach({}, { ...base, sessionMin: 90 }).gaps.includes('The draft is built for 60 minutes a session; they have 90. Use the extra time where it helps most, or leave it.'));
  assert.equal(draftForCoach({}, { ...base, sessionMin: 45 }).gaps.some(g => g.startsWith('The draft is built for')), false);
});

test('caution', () => {
  const gentle = 'A gentler plan because they listed limitations; their limitations text still applies.';
  const d = draftForCoach({}, { ...base, limitations: 'sore knee' });
  assert.ok(exercises(d).every(e => e.sets <= 2));
  assert.ok(d.gaps.includes(gentle));
  assert.equal(draftForCoach({}, { ...base, limitations: '   ' }).gaps.includes(gentle), false);
});

test('no dumbbells, even with no list', () => {
  const d = draftForCoach({ dumbbells: { none: { on: true } } }, { ...base, equipment: [] });
  assert.ok(d);
  assert.deepEqual(ids(d).filter(isDumbbellLift), []);
});

test('bench kind is honoured', () => {
  for (const bench of ['none', 'flat']) {
    const d = draftForCoach({ bench }, base);
    assert.deepEqual(ids(d).filter(id => !benchAllows(bench, id)), [], bench);
  }
  assert.ok(ids(draftForCoach({}, base)).includes('0025'), 'the barbell bench press, with the bench assumed');
});

test('short muscles carry no target range', () => {
  const d = draftForCoach({}, { ...base, daysPerWeek: 2, sessionMin: 20 });
  assert.ok(d.short.length > 0);
  for (const s of d.short) assert.deepEqual(Object.keys(s).sort(), ['muscle', 'weekly_sets']);
  assert.ok(d.gaps.some(g => g.startsWith('With this time and equipment, these get fewer weekly sets than their target: ')));
});

test('placeDays', () => {
  assert.deepEqual(placeDays([1, 3, 5], []), [1, 3, 5]);
  const spread = placeDays([1, 3, 5], [2, 4, 6, 0]);
  assert.equal(new Set(spread).size, 3);
  assert.ok(spread.every(d => [0, 2, 4, 6].includes(d)));
  assert.deepEqual(spread, [...spread].sort((a, b) => a - b));
  assert.deepEqual(placeDays([1, 3, 5], [6, 6]), [1, 3, 6]);
  assert.deepEqual(placeDays([1, 4], [9, -1, 2.5]), [1, 4]);
});

test('placeDays keeps sessions apart', () => {
  // Free on weekdays: the engine's Mon/Wed/Fri stand.
  assert.deepEqual(placeDays([1, 3, 5], [1, 2, 3, 4, 5]), [1, 3, 5]);
  assert.deepEqual(placeDays([1, 3, 5], [0, 1, 2, 3, 4, 5, 6]), [1, 3, 5]);
  // Four days to choose three from: never three in a row.
  const four = placeDays([1, 3, 5], [1, 2, 3, 4]);
  assert.equal(four.length, 3);
  assert.ok(four.every(d => [1, 2, 3, 4].includes(d)));
  assert.notDeepEqual(four, [1, 2, 3]);
  assert.notDeepEqual(four, [2, 3, 4]);
  // Every choice from Mon-Sun keeps two days between sessions where the week allows it.
  assert.ok(gapOf(placeDays([0, 2, 4], [0, 1, 2, 3, 4, 5, 6].filter(d => d !== 4))) >= 2);
  // Two preferred days for three sessions: the third is the engine day farthest from them.
  assert.deepEqual(placeDays([1, 3, 5], [1, 2]), [1, 2, 5]);
});
const gapOf = days => Math.min(...days.map((d, i) => ((days[(i + 1) % days.length] - d + 7) % 7) || 7));

test('the draft leaves names and summaries to the Coach', () => {
  const d = draftForCoach({}, base);
  for (const key of ['name', 'summary', 'basedOn']) assert.equal(key in d.plan, false, key);
});

test('week follows the placed days', () => {
  const d = draftForCoach({}, { ...base, preferredDays: [1, 2, 4, 6] });
  const training = Object.entries(d.plan.week).filter(([, v]) => v !== 'rest').map(([k]) => Number(k));
  assert.equal(training.length, 3);
  assert.ok(training.every(day => [1, 2, 4, 6].includes(day)));
});

test('the draft fits the time with the rest the person will take', () => {
  // A Coach plan carries no rest, so a workout rests by the person's own timer (S.restSec, 90 s
  // unset). The draft is fitted with that rest, not the goal's, or "they have spare time" is false.
  const lines = r => r.ex.map(e => (e.mode === 'time' ? [e.id, e.sets, e.sec, 'time'] : [e.id, e.sets, e.reps]));
  for (const goal of ['fatloss', 'general', 'muscle', 'strength'])
    for (const [S, rest] of [[{}, 90], [{ restSec: 60 }, 60], [{ restSec: 120 }, 120], [{ restSec: 0 }, 90], [{ restSec: 'x' }, 90]]) {
      const d = draftForCoach(S, { ...base, goal, sessionMin: 50 });
      for (const r of d.plan.routines) assert.ok(sessionMinutes(lines(r), rest, rest, 0) <= d.covers.minutes + 2, JSON.stringify({ goal, S, r: r.id, min: sessionMinutes(lines(r), rest, rest, 0) }));
    }
});

test('the rest into the next exercise and long timers count too', () => {
  // Settings has a rest before the next exercise (S.nextRestSec: absent is like the work sets, 0 no
  // timer, as supersetFlow.js transitionRestFor reads it) that replaces an exercise's last rest, and the timer goes to 15 minutes. A draft either fits
  // with them, or says it runs over.
  const lines = r => r.ex.map(e => (e.mode === 'time' ? [e.id, e.sets, e.sec, 'time'] : [e.id, e.sets, e.reps]));
  for (const goal of ['strength', 'muscle', 'fatloss'])
    for (const sessionMin of [30, 45, 60])
      for (const [S, rest, next] of [[{ restSec: 60, nextRestSec: 180 }, 60, 180], [{ restSec: 90, nextRestSec: 0 }, 90, 0], [{ restSec: 300, nextRestSec: 0 }, 300, 0], [{ restSec: 840 }, 840, 840], [{ restSec: 60, nextRestSec: 900 }, 60, 900], [{ restSec: 900, nextRestSec: 60 }, 900, 60]]) {
        const d = draftForCoach(S, { ...base, goal, sessionMin });
        const over = d.plan.routines.map(r => [r.id, sessionMinutes(lines(r), rest, next, 0)]).filter(([, m]) => m > sessionMin + 2);
        const label = JSON.stringify({ goal, sessionMin, S, over, gaps: d.gaps });
        if (over.length) assert.ok(d.gaps.includes(overNote(sessionMin, over)), label);
        else {
          assert.ok(d.plan.routines.every(r => sessionMinutes(lines(r), rest, next, 0) <= d.covers.minutes + 2), label);
          assert.equal(d.gaps.some(g => g.startsWith('These sessions run over')), false, label);
        }
      }
});

test('no timer into the next exercise is no rest there', () => {
  // S.nextRestSec 0 is "No timer" (transitionRestFor gives 0): the person moves straight on. Unset
  // is "like the work sets". With long work rests and time that binds, the two give other drafts,
  // and the 0 one fits by the estimate with no transition rest at all.
  const lines = r => r.ex.map(e => (e.mode === 'time' ? [e.id, e.sets, e.sec, 'time'] : [e.id, e.sets, e.reps]));
  let differs = 0;
  for (const goal of ['strength', 'muscle'])
    for (const sessionMin of [30, 45, 60]) {
      const profile = { ...base, goal, sessionMin };
      const off = draftForCoach({ restSec: 300, nextRestSec: 0 }, profile);
      if (JSON.stringify(off) !== JSON.stringify(draftForCoach({ restSec: 300 }, profile))) differs++;
      if (!off.gaps.some(g => g.startsWith('These sessions run over'))) for (const r of off.plan.routines) assert.ok(sessionMinutes(lines(r), 300, 0, 0) <= off.covers.minutes + 2);
    }
  assert.ok(differs >= 3, String(differs));
});

test('no rest is counted after the last set', () => {
  // A workout starts no timer after its final set, so a long timer must not make a session that
  // fits read as over (five 60-minute muscle days, 15-minute rests, 1 minute into the next).
  const d = draftForCoach({ restSec: 900, nextRestSec: 60 }, { ...base, daysPerWeek: 5 });
  assert.equal(d.gaps.some(g => g.startsWith('These sessions run over')), false, JSON.stringify(d.gaps));
});

test('a draft that cannot fit the time says so', () => {
  // The engine keeps a floor of exercises and sets, so a long rest timer and little time can run
  // over. The Coach must hear it, and must not be told there is time to spare.
  const d = draftForCoach({ restSec: 240 }, { ...base, sessionMin: 20 });
  assert.ok(d.gaps.includes('These sessions run over their 20 minutes: r1 about 32, r2 about 32, r3 about 32. Trim them to fit: fewer sets, or supersets.'), JSON.stringify(d.gaps));
  // Only the sessions that run over are named: a five-day week can mix both.
  const mixed = draftForCoach({ restSec: 180 }, { ...base, daysPerWeek: 5, sessionMin: 20 });
  const note = mixed.gaps.find(g => g.startsWith('These sessions run over'));
  const lines = r => r.ex.map(e => (e.mode === 'time' ? [e.id, e.sets, e.sec, 'time'] : [e.id, e.sets, e.reps]));
  const fits = mixed.plan.routines.filter(r => sessionMinutes(lines(r), 180, 180, 0) <= 22).map(r => r.id);
  assert.ok(note && fits.length, JSON.stringify(mixed.gaps));
  for (const id of fits) assert.equal(note.includes(id + ' about'), false, note);
  const spare = draftForCoach({ restSec: 240 }, { ...base, sessionMin: 25 });
  assert.equal(spare.gaps.some(g => g.startsWith('The draft is built for')), false, JSON.stringify(spare.gaps));
  // Within the engine's two minutes of grace, nothing is said.
  assert.equal(draftForCoach({}, { ...base, sessionMin: 20 }).gaps.some(g => g.startsWith('These sessions run over')), false);
});

test('a gym that lists its machines still keeps to the equipment answer', () => {
  // The machine list says which machines the gym has; the Coach's equipment answer can be narrower
  // ("today, dumbbells only"). The validator holds a draft to both, so the draft must too.
  const S = { equipFilterOn: true, activeEquipId: 'g', equipProfiles: [{ id: 'g', equipment: ['barbell', 'dumbbell', 'cable', 'leverage machine'], machines: ['calf-raise', 'leg-press', 'leg-extension', 'leg-curl', 'chest-press', 'lat-pulldown'] }] };
  for (const goal of ['strength', 'muscle', 'general', 'fatloss'])
    for (const equipment of [['dumbbell'], ['barbell'], ['dumbbell', 'cable'], ['body weight']])
      for (const daysPerWeek of [2, 3, 5]) {
        const d = draftForCoach(S, { ...base, goal, daysPerWeek, equipment });
        const label = JSON.stringify({ goal, equipment, daysPerWeek });
        if (!d) continue;
        const { errors = [] } = validatePlan(d.plan, { customIds: [], equipment, offered: new Set(), noDumbbells: false, machines: S.equipProfiles[0].machines, daysPerWeek: d.covers.days });
        assert.deepEqual(errors, [], label);
      }
  // The case from review: dumbbells only, a calf-raise machine on the list.
  const d = draftForCoach(S, { ...base, equipment: ['dumbbell'] });
  assert.ok(d);
  assert.equal(ids(d).includes('0605'), false);
});

test('the grid: a draft passes the Coach validator, or there is none', () => {
  const kits = [[], ['body weight'], ['barbell', 'dumbbell', 'cable', 'leverage machine']];
  const states = [{}, { dumbbells: { none: { on: true } } }, { bench: 'flat' }];
  let drafts = 0;
  for (const goal of ['strength', 'muscle', 'general', 'fatloss', 'endurance'])
    for (const experience of ['new', 'returning', 'regular'])
      for (let daysPerWeek = 1; daysPerWeek <= 7; daysPerWeek++)
        for (const sessionMin of [10, 20, 40, 90])
          for (const equipment of kits)
            for (const limitations of ['', 'back'])
              for (const S of states) {
                const profile = { ...base, goal, experience, daysPerWeek, sessionMin, equipment, limitations };
                const d = draftForCoach(S, profile);
                const none = goal === 'endurance' || daysPerWeek < 2 || sessionMin < 20;
                const label = JSON.stringify({ goal, experience, daysPerWeek, sessionMin, equipment, limitations, S });
                if (none) { assert.equal(d, null, label); continue; }
                assert.ok(d, label);
                drafts++;
                const noDumbbells = S.dumbbells?.none?.on === true;
                // An empty `offered` makes the validator run the equipment, dumbbell and machine checks
                // that the payload's pinned ids would otherwise skip.
                const { errors = [] } = validatePlan(d.plan, { customIds: [], equipment: noDumbbells ? equipment.filter(e => e !== 'dumbbell') : equipment, offered: new Set(), noDumbbells, machines: null, daysPerWeek: d.covers.days });
                assert.deepEqual(errors, [], label);
                assert.deepEqual(ids(d).filter(id => !benchAllows(benchKind(S), id)), [], label);
              }
  assert.ok(drafts > 500);
});

test('the draft honours the active gym accessory list, including dip bars', () => {
  const home = (equipment, accV = 4) => ({
    equipFilterOn: true, activeEquipId: 'h',
    equipProfiles: [{ id: 'h', equipment, accV }],
  });
  const profile = { ...base, equipment: ['body weight'] };
  const bare = draftForCoach(home(['body weight']), profile);
  const equipped = draftForCoach(home(['body weight', 'dip bars']), profile);
  assert.ok(bare && equipped);
  assert.equal(ids(bare).includes('0251'), false, 'no dip bars');
  assert.ok(ids(equipped).includes('0251'), 'chest dips are available with dip bars');
  assert.equal(ids(equipped).includes('3304'), false, 'no pull-up bar');
  const migrated = draftForCoach(home(['body weight', 'pull-up bar'], 3), profile);
  assert.ok(migrated && ids(migrated).includes('0251'), 'legacy gym inherits dip bars');
});

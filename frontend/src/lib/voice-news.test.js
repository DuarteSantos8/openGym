import { describe, it, expect } from 'vitest';
import { rankFacts, noteSaid, oneCounter, pickCloser, CLOSER_ROTATION } from './voice-news.js';

const kinds = (fs) => fs.map((f) => f.kind);

describe('voice-news', () => {
  it('ranks by rarity', () => {
    const out = rankFacts([{ kind: 'weekCount' }, { kind: 'milestone' }, { kind: 'trend4w' }], [], { max: 2 });
    expect(kinds(out)).toEqual(['milestone', 'trend4w']);
  });

  it('a kind said in the last 3 workouts drops', () => {
    const said = noteSaid([], ['milestone'], 1);
    expect(rankFacts([{ kind: 'milestone' }, { kind: 'records' }], said, { max: 1 })[0].kind).toBe('records');
  });

  it('freshness wears off after 3 workouts', () => {
    let said = noteSaid([], ['milestone'], 1);
    for (const at of [2, 3, 4]) said = noteSaid(said, ['weekCount'], at);
    expect(rankFacts([{ kind: 'records' }, { kind: 'milestone' }], said, { max: 1 })[0].kind).toBe('milestone');
  });

  it('start and finish of one workout share an at, so they count as one workout', () => {
    let said = noteSaid([], ['milestone'], 1);
    said = noteSaid(said, ['weekCount'], 2);
    said = noteSaid(said, ['streak'], 2);
    said = noteSaid(said, ['weekLeft'], 3);
    expect(rankFacts([{ kind: 'records' }, { kind: 'milestone' }], said, { max: 1 })[0].kind).toBe('records');
  });

  it('a kind said in the last 3 workouts in a row is left out, and comes back after one without it', () => {
    let said = [];
    for (const at of [1, 2, 3]) said = noteSaid(said, ['streak'], at);
    expect(kinds(rankFacts([{ kind: 'streak' }, { kind: 'dayPart' }], said, { max: 2 }))).toEqual(['dayPart']);
    said = noteSaid(said, ['records'], 4);
    expect(kinds(rankFacts([{ kind: 'streak' }], said, { max: 2 }))).toEqual(['streak']);
  });

  it('a kind said at this workout start is not said again at its finish', () => {
    const said = noteSaid([], ['weekCount', 'dayPart'], 5);
    expect(kinds(rankFacts([{ kind: 'weekCount' }, { kind: 'streak' }, { kind: 'dayPart' }], said, { max: 2, at: 5 }))).toEqual(['dayPart', 'streak']);
    expect(kinds(rankFacts([{ kind: 'weekCount' }], said, { max: 2, at: 6 }))).toEqual(['weekCount']);
  });

  it('at the finish, this workout\'s own start does not count as a past workout', () => {
    let said = [];
    for (const at of [1, 2, 3]) said = noteSaid(said, ['streak'], at);
    said = noteSaid(said, ['dayPart'], 4); // this workout's start
    expect(kinds(rankFacts([{ kind: 'streak' }], said, { max: 2, at: 4 }))).toEqual([]);
  });

  it('records and milestone are never cooled', () => {
    let said = [];
    for (const at of [1, 2, 3]) said = noteSaid(said, ['records', 'milestone'], at);
    expect(kinds(rankFacts([{ kind: 'records' }, { kind: 'milestone' }], said, { max: 2 }))).toEqual(['milestone', 'records']);
  });

  it('under 3 workouts in the said list nothing is cooled', () => {
    let said = [];
    for (const at of [1, 2]) said = noteSaid(said, ['streak'], at);
    expect(kinds(rankFacts([{ kind: 'streak' }], said, { max: 1 }))).toEqual(['streak']);
  });

  it('a cooled kind\'s slot goes to the next-ranked fact', () => {
    let said = [];
    for (const at of [1, 2, 3]) said = noteSaid(said, ['streak'], at);
    expect(kinds(rankFacts([{ kind: 'streak' }, { kind: 'todayVsUsual' }, { kind: 'weekCount' }], said, { max: 2 }))).toEqual(['todayVsUsual', 'weekCount']);
  });

  it('dayPart stays first and free', () => {
    const out = rankFacts([{ kind: 'weekCount' }, { kind: 'dayPart' }], [], { max: 1 });
    expect(kinds(out)).toEqual(['dayPart', 'weekCount']);
  });

  it('unknown kinds sort last and ties keep input order', () => {
    const out = rankFacts([{ kind: 'zzz' }, { kind: 'weekCount' }, { kind: 'yyy' }], [], { max: 3 });
    expect(kinds(out)).toEqual(['weekCount', 'zzz', 'yyy']);
  });

  it('said list is capped at 30, newest first, and the input is not changed', () => {
    let said = [];
    const first = said;
    for (let at = 1; at <= 40; at++) said = noteSaid(said, ['streak'], at);
    expect(said).toHaveLength(30);
    expect(said[0].at).toBe(40);
    expect(first).toEqual([]);
  });

  it('the week against last week covers the plain week count', () => {
    expect(kinds(rankFacts([{ kind: 'weekCount' }, { kind: 'weekVsSamePoint' }], [], { max: 3, at: 1 }))).toEqual(['weekVsSamePoint']);
    const said = noteSaid([], ['weekVsSamePoint'], 1);
    expect(rankFacts([{ kind: 'weekCount' }], said, { max: 3, at: 1 })).toEqual([]);
    expect(kinds(rankFacts([{ kind: 'weekCount' }], said, { max: 3, at: 2 }))).toEqual(['weekCount']);
    // Cut by max, the week comparison covers nothing: the count is said.
    expect(kinds(rankFacts([{ kind: 'weekTotal' }, { kind: 'weekVsSamePoint' }], [], { max: 3, at: 1 }))).toEqual(['weekVsSamePoint']); // one subject: the higher-ranked is said
    const stale = noteSaid([], ['weekVsSamePoint'], 0);
    expect(kinds(rankFacts([{ kind: 'weekTotal' }, { kind: 'weekVsSamePoint' }], stale, { max: 3, at: 1 }))).toEqual(['weekTotal']); // a stale count ranks lower: the total wins
    expect(kinds(rankFacts([{ kind: 'records' }, { kind: 'weekVsSamePoint' }, { kind: 'weekCount' }], [], { max: 1, at: 3 }))).toEqual(['records']);
    expect(kinds(rankFacts([{ kind: 'weekVsSamePoint' }, { kind: 'weekCount' }, { kind: 'streak' }], [], { max: 2, at: 3 }))).toEqual(['weekVsSamePoint', 'streak']);
  });

  it('a workout where nothing was said moves the cool-down on: a fact is never silenced for good', () => {
    let said = [];
    const heard = [];
    for (let i = 1; i <= 8; i++) {
      const picked = rankFacts([{ kind: 'weekLeft', vals: { left: 2 } }], said, { max: 3, at: i * 1000 });
      heard.push(picked.length);
      said = noteSaid(said, picked.map((f) => f.kind), i * 1000);
    }
    expect(heard).toEqual([1, 1, 1, 0, 1, 1, 1, 0]);
  });

  it('the plan lines are never ranked, cooled or counted: planToday leads, week done then planNext close', () => {
    let said = [];
    for (const at of [1, 2, 3]) said = noteSaid(said, ['planToday', 'planNext', 'weekLeft'], at);
    const facts = [{ kind: 'dayPart' }, { kind: 'planToday' }, { kind: 'planNext' }, { kind: 'streak' }, { kind: 'weekLeft', vals: { left: 0 } }, { kind: 'records' }];
    expect(kinds(rankFacts(facts, said, { max: 1 }))).toEqual(['dayPart', 'planToday', 'records', 'weekLeft', 'planNext']);
  });

  it('a weekLeft that still has some to go is ranked as before', () => {
    expect(kinds(rankFacts([{ kind: 'weekLeft', vals: { left: 2 } }, { kind: 'records' }], [], { max: 1 }))).toEqual(['records']);
  });

  it('planToday covers weekCount, at the start and at the finish', () => {
    expect(kinds(rankFacts([{ kind: 'weekCount' }, { kind: 'planToday' }], [], { max: 2 }))).toEqual(['planToday']);
    const said = noteSaid([], ['planToday'], 7);
    expect(kinds(rankFacts([{ kind: 'weekCount' }], said, { max: 2, at: 7 }))).toEqual([]);
    expect(kinds(rankFacts([{ kind: 'weekCount' }], said, { max: 2, at: 8 }))).toEqual(['weekCount']);
  });

  describe('the trend waits until its number moves (R43)', () => {
    const DAY = 86400000;
    const trend = (id, n) => ({ kind: 'trend4w', vals: { id, name: id, kg: n, n } });
    const said = (id, n, at) => noteSaid([], [trend(id, n)], at);
    const pick = (facts, list, at) => kinds(rankFacts(facts, list, { max: 1, at }));

    it('two rising lifts and room for one: the first in workout order is kept', () => {
      expect(rankFacts([trend('x1', 5), trend('x2', 9)], [], { max: 1, at: 1000 * DAY }).map(f => f.vals.id)).toEqual(['x1']);
    });

    it('said at workout 1 with number 3: not at workout 2 three days later with 3, said at workout 3 with 5', () => {
      const w1 = 1000 * DAY;
      const list = said('x1', 3, w1);
      expect(pick([trend('x1', 3)], list, w1 + 3 * DAY)).toEqual([]);
      expect(pick([trend('x1', 5)], list, w1 + 6 * DAY)).toEqual(['trend4w']);
    });

    it('the same number is said again after 14 days', () => {
      const w1 = 1000 * DAY;
      const list = said('x1', 3, w1);
      expect(pick([trend('x1', 3)], list, w1 + 14 * DAY)).toEqual([]);
      expect(pick([trend('x1', 3)], list, w1 + 15 * DAY)).toEqual(['trend4w']);
    });

    it('is per lift: another lift is still said, and the kind cool-down does not apply', () => {
      let list = [];
      for (const d of [0, 1, 2]) list = noteSaid(list, [trend('x1', 3 + d)], (1000 + d) * DAY);
      expect(pick([trend('x1', 6)], list, 1003 * DAY)).toEqual(['trend4w']); // number moved, kind said in all 3 recent
      expect(pick([trend('x2', 3)], said('x1', 3, 1000 * DAY), 1001 * DAY)).toEqual(['trend4w']);
    });

    it('an old row with no lift still reads, and says nothing about a lift', () => {
      expect(pick([trend('x1', 3)], noteSaid([], ['trend4w'], 1000 * DAY), 1001 * DAY)).toEqual(['trend4w']);
    });

    it('a trend row keeps its lift and number; a milestone its rung', () => {
      const row = noteSaid([], [trend('x1', 3), { kind: 'milestone', vals: { what: 'sets', n: 1000 } }, 'streak'], 5);
      expect(row).toEqual([{ kind: 'trend4w', id: 'x1', n: 3, at: 5 }, { kind: 'milestone', what: 'sets', n: 1000, at: 5 }, { kind: 'streak', at: 5 }]);
    });
  });

  it('milestones are matched by what and n: a workout-number one does not block a sets one the same day', () => {
    const list = noteSaid([], [{ kind: 'milestone', vals: { what: 'workouts', n: 100 } }], 9);
    const sets = { kind: 'milestone', vals: { what: 'sets', n: 1000 } };
    const wk100 = { kind: 'milestone', vals: { what: 'workouts', n: 100 } };
    expect(rankFacts([sets, wk100], list, { max: 3, at: 9 })).toEqual([sets]);
  });

  it('the 14 days are counted by calendar day, not by the hour', () => {
    const at1 = new Date(2026, 10, 2, 7, 5).getTime();
    const list = noteSaid([], [{ kind: 'trend4w', vals: { id: 'x1', n: 3 } }], at1);
    const f = { kind: 'trend4w', vals: { id: 'x1', name: 'x1', kg: 3, n: 3 } };
    expect(kinds(rankFacts([f], list, { max: 1, at: new Date(2026, 10, 16, 18, 5).getTime() }))).toEqual([]); // same weekday, 2 weeks on, later in the day
    expect(kinds(rankFacts([f], list, { max: 1, at: new Date(2026, 10, 17, 6, 0).getTime() }))).toEqual(['trend4w']);
  });

  it('R63: with the start\'s count said, the finish gives last week only', () => {
    const wv = { kind: 'weekVsSamePoint', vals: { n: 3, before: 2 } };
    const said = noteSaid([], ['planToday'], 5);
    expect(rankFacts([wv], said, { max: 1, at: 5 })[0].vals).toEqual({ n: 3, before: 2, beforeOnly: true });
    expect(rankFacts([wv], noteSaid([], ['dayPart'], 5), { max: 1, at: 5 })[0].vals).toEqual({ n: 3, before: 2 });
  });
  // R98: a finish reads at most one counter.
  it('R98: of streak, weekCount, weekLeft and weekVsSamePoint only the best ranked is kept; week done and the rest stay', () => {
    const facts = [{ kind: 'streak', vals: { weeks: 5 } }, { kind: 'weekLeft', vals: { left: 2 } }, { kind: 'weekCount', vals: { n: 2 } }, { kind: 'records', vals: { n: 1 } }, { kind: 'weekLeft', vals: { left: 0 } }, { kind: 'planNext', vals: {} }];
    expect(kinds(oneCounter(facts, [], { at: 1 }))).toEqual(['streak', 'records', 'weekLeft', 'planNext']);
    expect(oneCounter(facts, [], { at: 1 }).find((f) => f.kind === 'weekLeft').vals.left).toBe(0);
    // a counter cooled by the ranker is no candidate: the next one is kept
    let said = [];
    for (const at of [1, 2, 3]) said = noteSaid(said, ['streak'], at);
    expect(kinds(oneCounter(facts.slice(0, 2), said, { at: 9 }))).toEqual(['weekLeft']);
  });

  it('R98: a counter the ranker rewrites (last week only, R63) is still the one kept', () => {
    const facts = [{ kind: 'weekVsSamePoint', vals: { n: 3, before: 2 } }, { kind: 'weekLeft', vals: { left: 1 } }];
    const out = oneCounter(facts, noteSaid([], ['planToday'], 5), { at: 5 });
    expect(kinds(out)).toEqual(['weekVsSamePoint']);
  });

  it('R117: weekTotal is a counter too: only one of weekTotal and weekCount is kept', () => {
    const out = oneCounter([{ kind: 'weekTotal', vals: {} }, { kind: 'weekCount', vals: { n: 2 } }, { kind: 'records' }], [], { at: 1 });
    expect(kinds(out).filter((k) => k === 'weekTotal' || k === 'weekCount')).toHaveLength(1);
    expect(kinds(out)).toContain('records');
  });

  // R98: the plain closer rotates, never one of the last two workouts' closers.
  it('R98: the closer rotates over three lines and is never one of the last two', () => {
    let said = [];
    const picked = [];
    for (let at = 1; at <= 12; at++) {
      const c = pickCloser(said, at);
      expect(CLOSER_ROTATION).toContain(c);
      if (at > 2) expect([picked[at - 2], picked[at - 3]]).not.toContain(c);
      picked.push(c);
      said = noteSaid(said, [{ kind: 'closer', vals: { n: c } }], at);
    }
    for (let i = 0; i + 5 <= picked.length; i++) for (const c of CLOSER_ROTATION) expect(picked.slice(i, i + 5).filter((x) => x === c).length).toBeLessThanOrEqual(2);
    expect(new Set(picked).size).toBe(3);
  });

  it('R98: the week-full closer used last counts as one of the last two, and this workout\'s own row is ignored', () => {
    const said = noteSaid(noteSaid([], [{ kind: 'closer', vals: { n: 'Good work.' } }], 1), [{ kind: 'closer', vals: { n: 'Well earned. Enjoy it.' } }], 2);
    expect(pickCloser(said, 3)).toBe('Well done today.');
    expect(pickCloser(noteSaid([], [{ kind: 'closer', vals: { n: 'Good work.' } }], 7), 7)).toBe('Good work.');
  });
});

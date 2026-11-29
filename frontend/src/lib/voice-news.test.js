import { describe, it, expect } from 'vitest';
import { rankFacts, noteSaid } from './voice-news.js';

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
    for (const at of [1, 2, 3]) said = noteSaid(said, ['trend4w'], at);
    expect(kinds(rankFacts([{ kind: 'trend4w' }, { kind: 'streak' }, { kind: 'weekCount' }], said, { max: 2 }))).toEqual(['streak', 'weekCount']);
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
});

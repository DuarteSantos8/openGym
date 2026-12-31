/* The session corpus both readSession parity suites read (issue #1571).
 *
 * The Coach grades a session twice: api/coach/core/payload.js `readSession` and
 * frontend/src/lib/progression.ts `readSession`. They are separate copies on purpose — the api
 * image has no build step in common with the app — and each side's own fixtures pin the cases
 * somebody thought of. This file is the cases nobody typed: a deterministic generator over the
 * shapes a session can be logged in, so a rule taught to one copy and not the other fails a test
 * instead of a review.
 *
 * Consumed by api/test/payload-parity.test.js (node:test) and
 * frontend/src/lib/coach-parity.test.js (vitest). No dependency: the PRNG below is twenty lines.
 *
 * What is compared: `ok` and `goal` — the two fields both readers expose with the same meaning.
 * `count` is deliberately left out. The payload reports every done set in the session (its own
 * comment: "extra sets are exactly how bodyweight work is meant to grow"), the app reports the
 * planned rows it graded, so on a session with an extra set or an unticked one the two numbers
 * differ by design. Same name, different quantity.
 *
 * What is not generated, and why: back-off sets (`backoffStep`), training-max rows
 * (`tm`/`rowWeights`) and per-side holds (`mode: 'time', side: true`) are rules the app has and
 * the payload copy does not. They diverge today — the payload calls the session a hit where the
 * app calls it a miss — and are pinned as `todo`s in each suite rather than as failing cases here.
 */

export const PARITY_FIELDS = ['ok', 'goal'];

// mulberry32. Deterministic, 32-bit, and small enough to keep this file dependency-free. The seed
// is the issue number, so a change to the corpus shows up as a diff in every generated name.
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Real catalogue ids, so `bp`/`eq` are whatever the dataset actually says: 0001 is a bodyweight
// sit-up, the other two are loaded slots (coach-parity.test.js pins the same three).
const IDS = ['0001', '0025', '0043'];
const row = (r, done = true, extra = {}) => ({ w: 0, r, done, ...extra });

export function sessionCases() {
  const rand = seeded(1571);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const chance = p => rand() < p;
  const cases = [];
  const add = (name, entry, fallback) => cases.push({ name, entry, fallback });

  // A logged row near its goal, ticked unless the generator says otherwise.
  const near = (goal, spread = 2) => row(Math.max(0, goal + int(-spread, spread)), !chance(0.15));

  for (const id of IDS) {
    // Flat: the ordinary "sets x reps" session, including one or two sets more or fewer than the
    // plan and an unticked row.
    for (let i = 0; i < 12; i++) {
      const sets = int(1, 5);
      const reps = int(1, 15);
      const logged = Array.from({ length: int(0, sets + 2) }, () => near(reps));
      add(`${id} flat ${sets}x${reps}, ${logged.length} logged`, { id, target: { sets, reps }, sets: logged });
    }

    // A rep range (double progression): the same `ok` rule, with `repsMin` beside it.
    for (let i = 0; i < 4; i++) {
      const reps = int(8, 15);
      const repsMin = int(4, reps - 1);
      const sets = int(2, 4);
      add(`${id} range ${repsMin}-${reps}`, { id, target: { sets, reps, repsMin }, sets: Array.from({ length: int(1, sets + 1) }, () => near(reps)) });
    }

    // Triple progression's per-set aims: each row is held to its own target.
    for (let i = 0; i < 4; i++) {
      const goals = Array.from({ length: int(1, 5) }, () => int(5, 15));
      const sets = goals.length;
      add(`${id} rowReps ${goals.join(',')}`, { id, target: { sets, reps: Math.max(...goals), rowReps: goals }, sets: goals.map(g => near(g, 1)) });
    }

    // Pyramids: one target per set, in order. Numeric targets only — "max" has no fixed goal and
    // is covered by the explicit cases below, where both readers agree on it.
    for (let i = 0; i < 6; i++) {
      const targets = Array.from({ length: int(1, 6) }, () => int(1, 20));
      add(`${id} pyramid ${targets.join('-')}`, {
        id, target: { sets: targets.length, reps: Math.max(...targets), pyramid: targets },
        sets: targets.map(t => near(t, 2)),
      });
    }

    // Timed holds.
    for (let i = 0; i < 4; i++) {
      const sec = int(10, 120);
      const sets = int(1, 4);
      add(`${id} time ${sets}x${sec}s`, {
        id, target: { mode: 'time', sets, sec },
        sets: Array.from({ length: int(1, sets + 1) }, () => ({ done: !chance(0.1), sec: Math.max(0, sec + int(-5, 5)) })),
      });
    }

    // Warm-up rows ride in the same array and are prep, not the session: they must not be graded
    // (and must not drag the set count) on either side.
    for (let i = 0; i < 4; i++) {
      const sets = int(1, 4);
      const reps = int(5, 12);
      const warm = i % 2 ? row(int(reps, reps + 6), true, { phase: 'warmup' }) : row(int(reps, reps + 6), true, { warmup: true });
      add(`${id} warmup + ${sets}x${reps}`, { id, target: { sets, reps }, sets: [warm, ...Array.from({ length: int(0, sets + 1) }, () => near(reps))] });
    }

    // A session with no target of its own (a Hevy or CSV import, anything logged before v1.2.2),
    // graded against the exercise's current plan — or against nothing at all.
    for (let i = 0; i < 3; i++) {
      const reps = int(5, 12);
      add(`${id} imported ${reps}`, { id, sets: Array.from({ length: int(0, 4) }, () => near(reps)) }, i === 2 ? null : { sets: int(1, 4), reps, mode: 'reps' });
    }
  }

  // The explicit edges the issue names, on one id each so the names stay readable.
  const edge = (name, entry, fallback) => add(`edge ${name}`, { id: '0001', ...entry }, fallback);
  edge('pyramid invalid entry', { target: { sets: 3, reps: 12, pyramid: [12, 'bad', 8] }, sets: [row(12), row(10), row(8)] });
  edge('pyramid numeric above 100', { target: { sets: 2, reps: 150, pyramid: [150, 120] }, sets: [row(150), row(120)] });
  edge('pyramid zero target', { target: { sets: 2, reps: 0, pyramid: [0, 10] }, sets: [row(1), row(10)] });
  edge('pyramid dropped target', { target: { sets: 3, reps: 12, pyramid: [12, null, 8] }, sets: [row(12), row(10), row(8)] });
  edge('pyramid all max', { target: { sets: 2, reps: 0, pyramid: ['max', 'max'] }, sets: [row(20, true, { max: true }), row(18, true, { max: true })] });
  edge('pyramid max row unticked', { target: { sets: 2, reps: 12, pyramid: [12, 'max'] }, sets: [row(12), row(0, false, { max: true })] });
  edge('pyramid mixed, max between numerics', { target: { sets: 3, reps: 12, pyramid: [12, 'max', 8] }, sets: [row(12), row(9, true, { max: true }), row(8)] });
  edge('no rows at all', { target: { sets: 3, reps: 10 }, sets: [] });
  edge('all rows unticked', { target: { sets: 3, reps: 10 }, sets: [row(10, false), row(10, false), row(10, false)] });
  edge('one set, one row', { target: { sets: 1, reps: 1 }, sets: [row(1)] });
  edge('zero goal, zero sets', { target: { sets: 0, reps: 0 }, sets: [row(0)] });
  edge('no target, no fallback', { sets: [row(10), row(10)] }, null);
  edge('time, no target', { sets: [{ done: true, sec: 30 }] }, { mode: 'time', sets: 1, sec: 30 });

  return cases;
}

/** Every field the two readers must agree on for `c`, or [] when they do. */
export function parityDiffs(payloadRead, appRead, c) {
  const a = payloadRead(c.entry, c.fallback);
  const f = appRead(c.entry, c.fallback);
  const diffs = [];
  for (const key of PARITY_FIELDS) {
    if ((a[key] ?? null) !== (f[key] ?? null)) {
      diffs.push(`${key}: payload ${JSON.stringify(a[key])} / app ${JSON.stringify(f[key])}`);
    }
  }
  return diffs;
}

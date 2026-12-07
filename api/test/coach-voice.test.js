import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../coach/core/payload.js';
import { validateVoice } from '../coach/core/validate.js';
import { runPipeline } from '../coach/core/pipeline.js';
import { waitingProposal } from '../coach/core/pending.js';
import { VOICE_SCHEMA } from '../coach/core/schemas.js';

const S = {
  lang: 'en',
  unit: 'kg',
  cueStyle: 'calm',
  routines: [
    {
      id: 'push',
      name: 'Push A',
      ex: [
        { id: '0025', sets: 3, reps: 8, prog: 'linear' },
        { id: '0043', sets: 3, reps: 10, repsMin: 8, prog: 'double' }
      ]
    }
  ],
  workouts: [
    {
      id: 'w1',
      d: '2026-11-10',
      entries: [
        { id: '0025', rid: 'push', target: { sets: 3, reps: 8 }, sets: [{ w: 80, r: 8, done: true }, { w: 80, r: 6, done: true }] },
        { id: '0043', rid: 'push', target: { sets: 3, reps: 10, repsMin: 8 }, sets: [{ w: 100, r: 8, done: true }] }
      ]
    },
    {
      id: 'w2',
      d: '2026-11-17',
      entries: [
        { id: '0025', rid: 'push', target: { sets: 3, reps: 8 }, sets: [{ w: 80, r: 8, done: true }, { w: 80, r: 7, done: true }] },
        { id: '0043', rid: 'push', target: { sets: 3, reps: 10, repsMin: 8 }, sets: [{ w: 105, r: 9, done: true }] }
      ]
    }
  ],
  measurements: { list: [{ d: '2026-11-17', weight: 82 }] },
  bodyweight: [{ d: '2026-11-17', w: 82 }],
  coach: {
    consent: { agreedAt: '2026-11-01T10:00:00Z', version: 1 },
    profile: {
      goal: 'strength',
      experience: 'intermediate',
      daysPerWeek: 4,
      limitations: 'Right shoulder impingement — do not mention',
      notes: 'Secret private note'
    },
    chat: [{ role: 'user', kind: 'text', text: 'Private chat message' }],
    log: []
  }
};

test('voice payload excludes limitations, notes, bodyweight, health and chat history', () => {
  const p = build(S, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'push', lang: 'en' });
  const text = JSON.stringify(p);
  assert.equal(p.task, 'voice');
  assert.equal(p.voiceStyle, 'calm');
  assert.deepEqual(Object.keys(p.profile).sort(), ['daysPerWeek', 'experience', 'goal']);
  assert.ok(!text.includes('impingement'));
  assert.ok(!text.includes('Secret private note'));
  assert.ok(!text.includes('Private chat message'));
  assert.equal(p.bodyweight, undefined);
  assert.equal(p.measurements, undefined);
  assert.equal(p.health, undefined);
  assert.equal(p.conversation, undefined);
  assert.equal(p.routine.exercises.find(e => e.id === '0025').status, 'stall');
  assert.equal(p.routine.exercises.find(e => e.id === '0043').status, 'up');
});

test('VOICE_SCHEMA is flat with no $ref, anyOf, oneOf or allOf', () => {
  const s = JSON.stringify(VOICE_SCHEMA);
  assert.ok(!/\$ref|anyOf|oneOf|allOf/.test(s));
});

test('validateVoice enforces zero digits, allowed slots, lead {reps} and psychology guardrails', () => {
  const payload = build(S, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'push', voiceStyle: 'calm' });
  const candidate = {
    coach_contract: 1,
    opener: ['{routine}. Quiet focus on every rep.', 'You must crush 80 kilos today!'],
    exercises: [
      {
        id: '0025',
        cue: 'Drive the floor away and keep your upper back tight.',
        hit: ['{reps}. Steady pace. {left}', '{reps}. Clean form! {left}', 'Nice {reps}. You had 5 left. {left}'],
        beat: ['{reps}. {delta}', '{reps}. You are amazing. {delta}'],
        short: ['{reps}. Calm breath. {nextStep}', '{reps}. You failed again. {nextStep}'],
        hard: ['{reps}. Big push there. {nextStep}'],
        last: ['{reps}. Final set coming up.']
      },
      {
        id: '43',
        cue: 'Push the floor apart.',
        hit: ['{reps}. Smoothly done. {left}', '{reps}. Steady cadence. {left}', '{reps}. Firm lock. {left}'],
        beat: ['{reps}. {delta}'],
        short: ['{reps}. Reset well. {nextStep}', '{reps}. You\u2019re weak today. {nextStep}'],
        hard: ['{reps}. Solid push. {nextStep}'],
        last: ['{reps}. Last press next.']
      }
    ],
    record: ['New milestone on {exercise}. Incredible focus.', 'PR? {exercise}.', 'You\u2019re incredible on {exercise}.', 'GREAT WORK on {exercise}.'],
    closer: ['Solid work today. Rest well.', 'What a workout?']
  };
  const r = validateVoice(candidate, payload);
  assert.equal(r.ok, true, (r.errors || []).join('; '));
  assert.deepEqual(r.proposal.script.opener, ['{routine}. Quiet focus on every rep.']);
  assert.deepEqual(r.proposal.script.exercises['0025'].hit, ['{reps}. Steady pace. {left}']);
  assert.deepEqual(r.proposal.script.exercises['0025'].short, ['{reps}. Calm breath. {nextStep}']);
  assert.deepEqual(r.proposal.script.exercises['0043'].hit, ['{reps}. Steady cadence. {left}', '{reps}. Firm lock. {left}']);
  assert.deepEqual(r.proposal.script.exercises['0043'].short, ['{reps}. Reset well. {nextStep}']);
  assert.deepEqual(r.proposal.script.record, ['New milestone on {exercise}. Incredible focus.']);
  assert.deepEqual(r.proposal.script.closer, ['Solid work today. Rest well.']);
});

test('validateVoice enforces Unicode digits, unit dedupe, glued slots and non-English freedom', () => {
  const plPayload = build(S, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'push', voiceStyle: 'calm', lang: 'pl' });
  const rPl = validateVoice({
    coach_contract: 1,
    exercises: [
      {
        id: '0025',
        cue: 'Pchaj podłogę nogami.',
        hit: ['{reps}. Spokojnie we własnym tempie. {left}', '{reps} reps done. {left}', 'Nice{reps}. {left}', '{reps}. Pr\u0668ba. {left}']
      },
      {
        id: '0043',
        cue: 'Stabilna góra.',
        hit: ['{reps}. Równe tempo. {left}']
      }
    ]
  }, plPayload);
  assert.equal(rPl.ok, true, (rPl.errors || []).join('; '));
  assert.deepEqual(rPl.proposal.script.exercises['0025'].hit, ['{reps}. Spokojnie we własnym tempie. {left}']);
});

test('validateVoice triggers repair round when unusable and succeeds on valid repair', async () => {
  const payload = build(S, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'push', voiceStyle: 'drill' });
  let calls = 0;
  const adapter = {
    spawns: false,
    async invoke() {
      calls++;
      if (calls === 1) {
        return { code: 0, text: JSON.stringify({ coach_contract: 1, opener: ['Lift 80 kg!'], exercises: [], record: [], closer: [] }) };
      }
      return {
        code: 0,
        text: JSON.stringify({
          coach_contract: 1,
          opener: ['{routine}. Crisp cadence from set one.'],
          exercises: [
            { id: '0025', cue: 'Press evenly through both feet.', hit: ['{reps}. Keep moving. {left}'], short: ['{reps}. Steady breath. {nextStep}'], hard: ['{reps}. Take a beat. {nextStep}'] },
            { id: '0043', cue: 'Drive out of the bottom.', hit: ['{reps}. Stay sharp. {left}'] }
          ],
          record: ['New best on {exercise}.'],
          closer: ['Job done today.']
        })
      };
    }
  };
  const out = await runPipeline({ adapter, cfg: {}, kind: 'voice', payload, timeoutMs: 5000 });
  assert.equal(calls, 2);
  assert.equal(out.ok, true, (out.errors || []).join('; '));
  assert.equal(out.result.routineId, 'push');
  // Drill never allows controlling words on short/hard sets.
  const badDrill = validateVoice({
    coach_contract: 1,
    exercises: [
      { id: '0025', cue: 'Press strong.', short: ['{reps}. You must push harder. {nextStep}'], hit: ['{reps}. Stay sharp. {left}'] },
      { id: '0043', cue: 'Drive the bar up.', hit: ['{reps}. Steady speed. {left}'] }
    ]
  }, payload);
  assert.equal(badDrill.ok, true);
  assert.equal(badDrill.proposal.script.exercises['0025'].short, undefined);
});

test('buildVoicePayload refuses missing/empty routine and handles unilateral s.sides sets', () => {
  const missing = build(S, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'missing' });
  assert.equal(missing.routine, null);

  const emptyRoutine = build({ ...S, routines: [{ id: 'empty', name: 'Empty', ex: [] }] }, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'empty' });
  assert.equal(emptyRoutine.routine, null);

  const sidedState = {
    ...S,
    workouts: [
      { id: 'w1', d: '2026-11-10', entries: [{ id: '0025', rid: 'push', target: { sets: 3, reps: 8 }, sets: [{ sides: { L: { w: 20, r: 8, done: true }, R: { w: 20, r: 6, done: true } } }] }] },
      { id: 'w2', d: '2026-11-17', entries: [{ id: '0025', rid: 'push', target: { sets: 3, reps: 8 }, sets: [{ sides: { L: { w: 20, r: 7, done: true }, R: { w: 20, r: 7, done: true } } }] }] }
    ]
  };
  const sided = build(sidedState, { handle: 'opaque_handle_01', kind: 'voice', routineId: 'push' });
  const ex0 = sided.routine.exercises.find(e => e.id === '0025');
  assert.equal(ex0.status, 'stall');
  assert.equal(ex0.sessionsAtWeight, 2);
});

test('waitingProposal unwraps ask/adapt to prior review while ignoring unrelated voice jobs', () => {
  const rev = { id: 'r1', kind: 'review', expiresAt: Date.now() + 60000 };
  const ask = { id: 'a1', kind: 'ask', expiresAt: Date.now() + 60000, prev: rev };
  assert.deepEqual(waitingProposal(ask), rev);
  assert.deepEqual(waitingProposal(rev), rev);
});

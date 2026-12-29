/* The Coach session store: one JSONL per session, codex RolloutLine shape. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempData } from './helpers.mjs';

tempData();
const sessions = await import('../coach/sessions.js');
const core = await import('../coach/core/session.js');
const { estimateTokens } = await import('../coach/core/context-window.js');

const uid = 'u1';

function message(text, role, extra = {}) {
  return {
    type: 'response_item',
    payload: {
      type: 'message', role,
      content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
      id: 'm' + Math.random().toString(36).slice(2, 8),
      at: Date.now(), kind: 'text', ...extra
    }
  };
}

test('session format: parse tolerates a half-written last line, keeps ordinals in order', () => {
  const text = [
    JSON.stringify({ timestamp: 't', ordinal: 0, type: 'session_meta', payload: { session_id: 's', kind: 'coach', created_at: 't' } }),
    JSON.stringify({ timestamp: 't', ordinal: 1, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] } }),
    '{"timestamp":"t","ordinal":2,"type":"response_ite'   // cut mid-write
  ].join('\n');
  const lines = core.parseSession(text);
  assert.equal(lines.length, 2);
  assert.equal(core.sessionMeta(lines).session_id, 's');
  assert.equal(core.modelEntries(lines)[0].text, 'hi');
});

test('getOrCreateCoach is a stable singleton; create writes session_meta first', () => {
  const id = sessions.getOrCreateCoach(uid);
  assert.match(id, /^ses_[0-9a-f]+$/);
  assert.equal(sessions.getOrCreateCoach(uid), id, 'second call returns the same session');
  const file = sessions.readSession(uid, id);
  assert.equal(file.lines[0].type, 'session_meta');
  assert.equal(file.meta.kind, 'coach');
  assert.equal(file.meta.v, 1);
  assert.equal(file.meta.session_id, id);
  assert.ok(file.meta.created_at);
});

test('append assigns monotonically increasing ordinals and timestamps', () => {
  const sid = sessions.getOrCreateCoach(uid);
  const r1 = sessions.append(uid, sid, [message('first', 'user')]);
  const r2 = sessions.append(uid, sid, [message('second', 'assistant'), message('third', 'user')]);
  assert.deepEqual(r1.map(x => x.ordinal), [1]);
  assert.deepEqual(r2.map(x => x.ordinal), [2, 3]);
  assert.ok(r2[1].ordinal > r1[0].ordinal);
  assert.ok(r1[0].timestamp);
});

test('modelHistory reads user/assistant text after the compacted boundary; uiHistory adds ui rows', () => {
  const sid = sessions.getOrCreateCoach(uid);
  sessions.append(uid, sid, [
    message('q1', 'user'), message('a1', 'assistant'),
    { type: 'ui_message', payload: { id: 'ui1', role: 'coach', kind: 'applied', text: 'Applied 2 changes', at: 1 } },
    { type: 'response_item', payload: { type: 'function_call', call_id: 'c1', name: 'list_workouts', arguments: '{}' } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: '{}' } }
  ]);
  const model = sessions.modelHistory(uid, sid).map(e => e.text);
  assert.deepEqual(model.slice(-2), ['q1', 'a1']);
  assert.ok(!model.includes('Applied 2 changes'));
  const ui = sessions.uiHistory(uid, sid);
  assert.ok(ui.some(e => e.kind === 'applied' && e.text === 'Applied 2 changes'));
});

test('compacted.up_to is inclusive: everything at or below it is skipped', () => {
  const sid = sessions.create(uid, { kind: 'coach' });
  const [a] = sessions.append(uid, sid, [message('old', 'user')]);
  const [b] = sessions.append(uid, sid, [message('mid', 'user')]);
  sessions.appendCompacted(uid, sid, b.ordinal, 'summary of earlier');
  sessions.append(uid, sid, [message('new', 'user')]);
  const model = sessions.modelHistory(uid, sid).map(e => e.text);
  assert.deepEqual(model, ['new'], 'old and the boundary item are both skipped');
  assert.equal(sessions.compactedOf(uid, sid).summary, 'summary of earlier');
  const ui = sessions.uiHistory(uid, sid);
  assert.ok(ui.some(e => e.kind === 'compacted'), 'UI gets a compacted marker, not the summary text');
  assert.ok(!ui.some(e => e.text.includes('summary of earlier')));
});

test('world_state: full baseline then top-level patch, reconstructed', () => {
  const sid = sessions.create(uid, { kind: 'coach' });
  const s0 = sessions.readSession(uid, sid);
  assert.equal(sessions.worldStateOf(s0.lines), null);
  sessions.append(uid, sid, [{ type: 'world_state', payload: { full: true, state: { a: 1, b: [1] } } }]);
  const s1 = sessions.readSession(uid, sid);
  assert.deepEqual(sessions.worldStateOf(s1.lines), { a: 1, b: [1] });
  assert.equal(sessions.worldStateDiff(sessions.worldStateOf(s1.lines), { a: 1, b: [1] }), null);
  assert.deepEqual(sessions.worldStateDiff(sessions.worldStateOf(s1.lines), { a: 2, b: [1] }), { patch: { a: 2 }, removed: [] });
  sessions.append(uid, sid, [{ type: 'world_state', payload: { full: false, patch: { a: 2 } } }]);
  assert.deepEqual(sessions.worldStateOf(sessions.readSession(uid, sid).lines), { a: 2, b: [1] });
  // A key the payload no longer has (an ask's `today` after the workout) is recorded as removed.
  const row = sessions.worldStateRow({ a: 2, b: [1] }, { a: 2 });
  assert.deepEqual(row, { full: false, removed: ['b'] });
  sessions.append(uid, sid, [{ type: 'world_state', payload: row }]);
  assert.deepEqual(sessions.worldStateOf(sessions.readSession(uid, sid).lines), { a: 2 });
});

test('importCoachChat maps the old chat once and is idempotent', () => {
  const u = 'import-u';
  const chat = [
    { id: 'a', at: 1, role: 'user', kind: 'text', text: 'hello' },
    { id: 'b', at: 2, role: 'coach', kind: 'text', text: 'hi there' },
    { id: 'c', at: 3, role: 'coach', kind: 'applied', text: 'Applied', ref: 9 }
  ];
  const sid = sessions.importCoachChat(u, chat);
  assert.ok(sid);
  const s = sessions.readSession(u, sid);
  assert.equal(s.meta.imported_from_chat, true);
  const model = sessions.modelHistory(u, sid);
  assert.deepEqual(model.map(e => [e.role, e.text]), [['user', 'hello'], ['coach', 'hi there']]);
  assert.ok(sessions.uiHistory(u, sid).some(e => e.kind === 'applied'));
  assert.equal(sessions.importCoachChat(u, chat), null, 'second run does nothing');
});

test('archive moves the file (with fresh mtime); cleanup enforces 50 + coach exemption + 20-day TTL', async () => {
  const u = 'clean-u';
  for (let i = 0; i < 51; i++) {
    const sid = sessions.create(u, { kind: 'other' });
    sessions.append(u, sid, [message('hi ' + i, 'user')]);
  }
  const coach = sessions.getOrCreateCoach(u);
  // Give the coach session the oldest timestamp so it would be the first victim without the exemption.
  const file = sessions.readSession(u, coach).path;
  const past = new Date(Date.now() - 400 * 86400000);
  fs.utimesSync(file, past, past);
  // The list sorts by the last line's timestamp, so write an old timestamp line instead.
  sessions.append(u, coach, [{ type: 'ui_message', payload: { id: 'old', role: 'coach', kind: 'text', text: 'old', at: 1 }, timestamp: new Date(Date.now() - 400 * 86400000).toISOString() }]);
  sessions.cleanup(u);
  const active = sessions.list(u);
  const archived = sessions.list(u, { archived: true });
  assert.ok(active.length <= 50, `active ${active.length}`);
  assert.ok(active.some(s => s.kind === 'coach'), 'coach is never archived');
  assert.ok(archived.length >= 1);
  // Backdate an archived file's mtime past the TTL; cleanup deletes it.
  const af = path.join(path.dirname(sessions.readSession(u, coach).path), 'archived', archived[0].id + '.jsonl');
  fs.utimesSync(af, past, past);
  sessions.cleanup(u);
  assert.ok(!sessions.list(u, { archived: true }).some(s => s.id === archived[0].id));
});

test('trimIfNeeded drops from the oldest compacted boundary, renumbers, keeps a full world_state baseline', () => {
  const u = 'trim-u';
  const sid = sessions.create(u, { kind: 'coach' });
  const pad = 'x'.repeat(20000);
  for (let i = 0; i < 300; i++) {
    sessions.append(u, sid, [message(`turn ${i} ` + pad, 'user'), message('a', 'assistant')]);
    if (i % 10 === 9) {
      const s = sessions.readSession(u, sid);
      const upTo = Math.max(...s.lines.map(l => l.ordinal || 0));
      sessions.appendCompacted(u, sid, upTo, 'summary ' + i);
    }
  }
  sessions.append(u, sid, [{ type: 'world_state', payload: { full: true, state: { a: 1 } } }]);
  const before = fs.statSync(sessions.readSession(u, sid).path).size;
  assert.ok(before > sessions.TRIM_BYTES, `file should be > 5MB, was ${before}`);
  const res = sessions.trimIfNeeded(u, sid);
  assert.ok(res, 'trim ran');
  const after = fs.statSync(sessions.readSession(u, sid).path).size;
  assert.ok(after < before / 2, `after ${after} << before ${before}`);
  const s = sessions.readSession(u, sid);
  assert.equal(s.lines[0].type, 'session_meta');
  assert.equal(s.lines[0].ordinal, 0);
  assert.equal(s.lines[1].type, 'compacted');
  assert.equal(s.lines[1].payload.up_to, 1);
  assert.equal(s.lines.at(-1).type === 'world_state' || s.lines.some(l => l.type === 'world_state' && l.payload.full), true);
  // Renumbered ordinals stay monotonic.
  const ords = s.lines.map(l => l.ordinal);
  assert.deepEqual(ords, ords.slice().sort((a, b) => a - b));
  const trash = fs.readdirSync(path.join(path.dirname(s.path), 'trash'));
  assert.ok(trash.length >= 1, 'dropped chunk kept out of archived/');
});

test('forget removes the whole uid folder and bumps the generation', () => {
  const u = 'forget-u';
  sessions.getOrCreateCoach(u);
  const g0 = sessions.generationOf(u);
  sessions.forget(u);
  assert.equal(sessions.list(u).length, 0);
  assert.ok(sessions.generationOf(u) > g0);
});

test('uiEntries: one compacted marker, at the boundary before the turns kept after it', () => {
  const u = 'ui-marker-u';
  const sid = sessions.create(u, { kind: 'coach' });
  sessions.append(u, sid, [message('a', 'user'), message('b', 'assistant')]);
  const s1 = sessions.readSession(u, sid);
  sessions.appendCompacted(u, sid, Math.max(...s1.lines.map(l => l.ordinal)), 'first summary');
  sessions.append(u, sid, [message('c', 'user'), message('d', 'assistant')]);
  const s2 = sessions.readSession(u, sid);
  sessions.appendCompacted(u, sid, Math.max(...s2.lines.map(l => l.ordinal)), 'second summary');
  sessions.append(u, sid, [message('e', 'user')]);
  const ui = sessions.uiHistory(u, sid);
  assert.equal(ui.filter(m => m.kind === 'compacted').length, 1, 'one marker, not one per record');
  assert.equal(ui[0].kind, 'compacted', 'the marker sits at the boundary, before what is kept');
  assert.deepEqual(ui.slice(1).map(m => m.text), ['e']);
});

test('append after a torn last line keeps the new row', () => {
  const u = 'torn-u';
  const sid = sessions.create(u, { kind: 'coach' });
  sessions.append(u, sid, [message('first', 'user')]);
  const file = sessions.readSession(u, sid).path;
  fs.appendFileSync(file, '{"timestamp":"t","ordinal":2,"type":"response_ite');   // crash mid-write, no newline
  sessions.append(u, sid, [message('second', 'user')]);
  assert.deepEqual(sessions.modelHistory(u, sid).map(m => m.text), ['first', 'second']);
});

test('list finds a session title after more rows are appended', () => {
  const u = 'title-u';
  const sid = sessions.create(u, { kind: 'coach' });
  sessions.appendTitle(u, sid, 'Leg day');
  sessions.append(u, sid, [message('hello', 'user'), message('hi', 'assistant')]);
  assert.equal(sessions.list(u).find(s => s.id === sid).title, 'Leg day');
});

test('importCoachChat does not re-import the old chat after the session is deleted', () => {
  const u = 'import-tomb-u';
  const chat = [{ id: 'a', at: 1, role: 'user', kind: 'text', text: 'hello' }];
  const sid = sessions.importCoachChat(u, chat);
  assert.ok(sid);
  sessions.remove(u, sid);
  assert.equal(sessions.importCoachChat(u, chat), null, 'deleted means deleted');
  assert.equal(sessions.list(u).length, 0);
});

test('trim cuts at the newest compaction boundary, keeping what the model could still see', () => {
  const u = 'trim-summary-u';
  const sid = sessions.create(u, { kind: 'coach' });
  const big = n => 'x'.repeat(n);
  for (let i = 0; i < 8; i++) sessions.append(u, sid, [message(`t${i} ` + big(600000), 'user')]);
  let s = sessions.readSession(u, sid);
  sessions.appendCompacted(u, sid, Math.max(...s.lines.map(l => l.ordinal)), 'S1');
  for (let i = 8; i < 12; i++) sessions.append(u, sid, [message(`t${i} ` + big(300000), 'user')]);
  s = sessions.readSession(u, sid);
  sessions.appendCompacted(u, sid, Math.max(...s.lines.map(l => l.ordinal)), 'S2');
  assert.ok(fs.statSync(s.path).size > sessions.TRIM_BYTES);
  const res = sessions.trimIfNeeded(u, sid);
  assert.ok(res, 'trim ran');
  const after = sessions.readSession(u, sid);
  assert.equal(after.lines[1].type, 'compacted');
  assert.equal(after.lines[1].payload.summary, 'S2', 'the newest summary still covers everything dropped');
  assert.deepEqual(sessions.modelHistory(u, sid), [], 'no turn that S2 already covered comes back');
  assert.deepEqual(sessions.uiHistory(u, sid).filter(m => m.kind !== 'compacted'), []);
});

test('trim leaves a session alone while a job holds its ordinals', () => {
  const u = 'trim-busy-u';
  const sid = sessions.create(u, { kind: 'coach' });
  for (let i = 0; i < 12; i++) sessions.append(u, sid, [message(`t${i} ` + 'x'.repeat(600000), 'user')]);
  const s = sessions.readSession(u, sid);
  sessions.appendCompacted(u, sid, Math.max(...s.lines.map(l => l.ordinal)), 'S');
  const before = fs.statSync(s.path).size;
  assert.ok(before > sessions.TRIM_BYTES);
  sessions.setBusyCheck(() => true);
  try {
    assert.equal(sessions.trimIfNeeded(u, sid), null);
    assert.equal(fs.statSync(s.path).size, before, 'file untouched while busy');
  } finally {
    sessions.setBusyCheck(null);
  }
  assert.ok(sessions.trimIfNeeded(u, sid), 'trims once the job is done');
});


test('trim advances the fallback cut after a one-shot session grows again, carrying the digest', () => {
  const u = 'trim-repeat-u';
  const sid = sessions.create(u, { kind: 'coach' });
  // A one-shot session: no compacted record is ever appended, only turns (with turn_context).
  for (let i = 0; i < 12; i++) {
    sessions.append(u, sid, [{ type: 'turn_context', payload: { turn_id: 't' + i, task: 'ask' } }, message(`turn ${i} ` + 'x'.repeat(600000), 'user')]);
  }
  let s = sessions.readSession(u, sid);
  assert.ok(fs.statSync(s.path).size > sessions.TRIM_BYTES);
  assert.ok(sessions.trimIfNeeded(u, sid), 'first fallback trim runs');
  s = sessions.readSession(u, sid);
  assert.equal(s.lines[1].type, 'compacted');
  assert.equal(s.lines[1].payload.digest, true);
  assert.match(s.lines[1].payload.summary, /Lifter: turn /, 'the digest keeps the dropped turns\' text');
  // It grows past the threshold again with no model summary: the fallback must still cut.
  for (let i = 12; i < 24; i++) {
    sessions.append(u, sid, [{ type: 'turn_context', payload: { turn_id: 't' + i, task: 'ask' } }, message(`turn ${i} ` + 'x'.repeat(600000), 'user')]);
  }
  assert.ok(fs.statSync(s.path).size > sessions.TRIM_BYTES);
  assert.ok(sessions.trimIfNeeded(u, sid), 'second fallback trim still runs');
  const after = sessions.readSession(u, sid);
  assert.ok(fs.statSync(after.path).size < sessions.TRIM_BYTES);
  assert.match(after.lines[1].payload.summary, /turn 16 /, 'the newer dropped turns join the carried digest');
});

test('DELETE removes the trash copies trim left behind', () => {
  const u = 'trash-delete-u';
  const sid = sessions.create(u, { kind: 'coach' });
  for (let i = 0; i < 12; i++) sessions.append(u, sid, [{ type: 'turn_context', payload: { turn_id: 't' + i, task: 'ask' } }, message(`turn ${i} ` + 'x'.repeat(600000), 'user')]);
  sessions.trimIfNeeded(u, sid);
  const dir = path.dirname(sessions.readSession(u, sid).path);
  assert.ok(fs.readdirSync(path.join(dir, 'trash')).length >= 1);
  sessions.remove(u, sid);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'trash')).filter(n => n.startsWith(sid)), []);
});


test("hasAnswerFor: an ask turn's assistant reply is found by its turn id", () => {
  const u = 'answer-for-u';
  const sid = sessions.create(u, { kind: 'coach' });
  assert.equal(sessions.hasAnswerFor(u, sid, 't1'), false);
  sessions.append(u, sid, [
    { type: 'response_item', payload: { id: 'u-t1', turn_id: 't1', type: 'message', role: 'user', content: [{ type: 'input_text', text: 'q' }], at: 1, kind: 'text' } }
  ]);
  assert.equal(sessions.hasAnswerFor(u, sid, 't1'), false, 'a user line is not the answer');
  sessions.append(u, sid, [
    { type: 'response_item', payload: { id: 'a-t1', turn_id: 't1', type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'answer' }], at: 2, kind: 'text' } }
  ]);
  assert.equal(sessions.hasAnswerFor(u, sid, 't1'), true);
  assert.equal(sessions.hasAnswerFor(u, sid, 't2'), false);
  assert.equal(sessions.hasAnswerFor(u, 'no-such-session', 't1'), false);
});


test('a carried digest at its ceiling is re-digested with the newly dropped turns, not frozen', () => {
  const u = 'trim-carry-u';
  const sid = sessions.create(u, { kind: 'coach' });
  // Fill the digest with long single-line turns so the carry reaches its ceiling, then add more.
  const write = (from, to, size) => {
    for (let i = from; i < to; i++) {
      sessions.append(u, sid, [{ type: 'turn_context', payload: { turn_id: 't' + i, task: 'ask' } }, message(`turn ${i} ` + 'x'.repeat(size), 'user')]);
    }
  };
  write(0, 6, 600000);
  sessions.trimIfNeeded(u, sid);
  const first = sessions.readSession(u, sid).lines[1].payload.summary;
  write(6, 12, 600000);
  sessions.trimIfNeeded(u, sid);
  const second = sessions.readSession(u, sid).lines[1].payload.summary;
  assert.ok(estimateTokens(second) <= 800 + 200, `digest stays bounded, got ${estimateTokens(second)}`);
  assert.notEqual(second, first, 'the newer dropped turns changed the carried digest');
  assert.match(second, /turn 8 /, 'the newest dropped turn is in the re-digested summary');
});

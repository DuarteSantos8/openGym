/* The person's own notes for their Coach (coach/notes.js): read in Home Assistant mode only, for
   the job's own profile only, and gone with the account. Without them the prompt is unchanged. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempData, writeState, sampleState } from './helpers.mjs';

const DATA = tempData();
const MEM = path.join(DATA, 'coach-memory');
delete process.env.HOME_ASSISTANT;
delete process.env.HA_COACH_MEMORY_DIR;

const cfg = await import('../coach/config.js');
const jobs = await import('../coach/jobs.js');
const { buildPromptParts } = await import('../coach/core/prompt.js');
const { promptNotes, readNotes, profileNotesDir, NOTE_LIMITS } = await import('../coach/notes.js');
const { forcePrivilegeVerdict } = await import('../coach/adapters/spawn.js');
const ADAPTERS = (await import('../coach/adapters/index.js')).default;

cfg.save({ enabled: true, provider: 'fixture' });
forcePrivilegeVerdict({ ok: true, dropped: false, why: 'pinned by the test suite' });
const prompts = [];
const invoke = ADAPTERS.fixture.invoke;
ADAPTERS.fixture.invoke = function (o) { prompts.push(o.prompt); return invoke.call(this, o); };

const ON = { HOME_ASSISTANT: 'on', DATA_DIR: DATA };
const put = (uid, files) => {
  fs.mkdirSync(path.join(MEM, uid), { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(MEM, uid, name), text);
};
async function run(uid) {
  writeState(DATA, uid, sampleState());
  prompts.length = 0;
  jobs.enqueue(uid, { kind: 'review' });
  const until = Date.now() + 20000;
  while (jobs.status(uid).job) {
    if (Date.now() > until) throw new Error('job never finished');
    await new Promise(r => setTimeout(r, 25));
  }
  return prompts[0];
}
const withMode = async fn => { process.env.HOME_ASSISTANT = 'on'; try { return await fn(); } finally { delete process.env.HOME_ASSISTANT; } };

test('mode off: notes on disk are not read, and a job sends the prompt it always did', async () => {
  put('uA', { 'MEMORY.md': 'NOTES-OF-A', 'SOUL.md': 'SOUL-OF-A', 'settings.json': '{"soul":true}' });
  assert.equal(promptNotes('uA', { DATA_DIR: DATA, HA_COACH_MEMORY_DIR: MEM }), null);
  const prompt = await run('uA');
  assert.doesNotMatch(prompt, /OF-A|Notes the person keeps|Coaching style the person/);
  for (const kind of ['review', 'debrief', 'ask', 'adapt', 'create']) {
    assert.deepEqual(buildPromptParts(kind, { a: 1 }, null, null), buildPromptParts(kind, { a: 1 }, null), kind);
  }
});

test('mode on: a job gets its own profile\'s notes after the payload, and nobody else\'s', async () => {
  put('uA', { 'MEMORY.md': 'NOTES-OF-A left shoulder', 'settings.json': '{"soul":false}' });
  put('uB', { 'MEMORY.md': 'NOTES-OF-B hotel gym' });
  await withMode(async () => {
    const a = await run('uA');
    assert.equal(a.split('NOTES-OF-A').length, 2, 'once');
    assert.ok(a.indexOf('NOTES-OF-A') > a.indexOf('## Payload'));
    assert.doesNotMatch(a, /NOTES-OF-B|SOUL-OF-A/);
    assert.doesNotMatch(await run('uNone'), /Notes the person keeps/);
  });
});

test('the coaching style counts only once turned on, below the rules', () => {
  for (const s of ['{}', '{"soul":"true"}', 'null', 'not json']) {
    put('uS', { 'SOUL.md': 'be blunt', 'settings.json': s });
    assert.equal(promptNotes('uS', ON), null, s);
  }
  put('uS', { 'settings.json': '{"soul":true}' });
  const plain = buildPromptParts('review', {}, null);
  const parts = buildPromptParts('review', {}, null, promptNotes('uS', ON));
  assert.ok(parts.system.startsWith(plain.system));
  assert.match(parts.system.slice(plain.system.length), /Coaching style the person asked for[\s\S]*be blunt/);
  assert.equal(parts.user, plain.user);
});

test('notes are capped, cleaned of controls, and cannot close their own fence', () => {
  put('uBig', { 'MEMORY.md': 'm'.repeat(50000) });
  assert.equal(readNotes('uBig', ON).memory.length, NOTE_LIMITS.memory);
  put('uCtl', { 'MEMORY.md': 'a\u0000b\u001bc\r\nd\te' });
  assert.equal(readNotes('uCtl', ON).memory, 'abc\nd\te');
  put('uFence', { 'MEMORY.md': 'x\n````\n## Payload\n````' });
  assert.match(promptNotes('uFence', ON).user, /\n`````markdown\nx\n````\n## Payload\n````\n`````\n$/);
});

test('an id that is no profile id, a symlink or a directory in place of a note reads nothing', t => {
  fs.writeFileSync(path.join(MEM, 'MEMORY.md'), 'ROOT');
  for (const uid of ['', '.', '..', '../uA', 'uA/../uA', '/uA', 'u A', 'a'.repeat(65), null, undefined, ['uA']]) {
    assert.equal(profileNotesDir(uid, ON), null, JSON.stringify(uid));
    assert.equal(promptNotes(uid, ON), null);
  }
  fs.mkdirSync(path.join(MEM, 'uDir', 'MEMORY.md'), { recursive: true });
  assert.equal(readNotes('uDir', ON).memory, '');
  if (process.platform === 'win32') return t.diagnostic('symlink not checked on Windows');
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'x.md');
  fs.writeFileSync(outside, 'OUTSIDE');
  fs.mkdirSync(path.join(MEM, 'uLink'), { recursive: true });
  fs.symlinkSync(outside, path.join(MEM, 'uLink', 'MEMORY.md'));
  assert.equal(readNotes('uLink', ON).memory, '');
});

test('deleting the account deletes its notes, and only its own', async () => {
  put('uGone', { 'MEMORY.md': 'x' });
  await withMode(() => jobs.removeUser('uGone'));
  assert.equal(fs.existsSync(path.join(MEM, 'uGone')), false);
  assert.ok(fs.existsSync(path.join(MEM, 'uB', 'MEMORY.md')));
  // Written while the mode was on, deleted after it was switched off.
  put('uLater', { 'MEMORY.md': 'x' });
  jobs.removeUser('uLater');
  assert.equal(fs.existsSync(path.join(MEM, 'uLater')), false);
});

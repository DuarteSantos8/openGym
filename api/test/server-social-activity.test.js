/* Fist bumps and comments on the feed (social/activity.js, social/routes.js) against the real
   server.js: who may see and write (the Workouts switch on and off, not friends, a pending
   request, a removed friend), the caps, who may delete, and a deleted profile taking its bumps
   and comments with it. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../password.js';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const PW = 'correct horse battery staple';
let pwHash;
before(async () => { pwHash = await hashPassword(PW); });
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const day = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const session = (id, d, name) => ({ id, d, name, entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] });
// Ben has twelve sessions: a friend sees the last ten, so b11 and b12 are out of sight.
const BEN = { unit: 'kg', _rev: 1, workouts: Array.from({ length: 12 }, (_, i) => session('b' + (i + 1), day(i), 'Day ' + (i + 1))) };
const ANA = { unit: 'kg', _rev: 1, workouts: [session('a1', day(0), 'Legs')] };

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-social-act-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const pw = { h: pwHash, set: new Date().toISOString() };
  const users = [['u_ana', 'Ana'], ['u_ben', 'Ben'], ['u_cat', 'Cat'], ['u_dan', 'Dan']]
    .map(([id, name]) => ({ id, name, pw, created: new Date().toISOString() }));
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_ben.json'), JSON.stringify(BEN));
  fs.writeFileSync(path.join(dataDir, 'state-u_ana.json'), JSON.stringify(ANA));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', SOCIAL: 'on', PASSWORD_LOGIN: '1' }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080', ...(who ? { Cookie: `gymsid=${mint(who)}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  // Two profiles become friends; the link id, as each of them sees it (the same id).
  h.befriend = async (a, b) => {
    const code = (await h.call(b, 'GET', '/api/social')).body.code;
    const id = (await h.call(a, 'POST', '/api/social/request', { code })).body.outgoing.find(() => true)?.id;
    await h.call(b, 'POST', '/api/social/accept', { id });
    return id;
  };
  h.react = (who, owner, workout, on = true) => h.call(who, 'POST', '/api/social/react', { owner, workout, on });
  h.comment = (who, owner, workout, text) => h.call(who, 'POST', '/api/social/comment', { owner, workout, text });
  h.thread = (who, owner, workout) => h.call(who, 'GET', `/api/social/comments?owner=${encodeURIComponent(owner)}&workout=${encodeURIComponent(workout)}`);
  h.activity = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'social-activity.json'), 'utf8'));
  return h;
}

test('off: the new routes answer social-off too', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-social-off-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: 'u_ana', name: 'Ana', created: new Date().toISOString() }], creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => log);
  for (const [m, p] of [['POST', '/api/social/react'], ['POST', '/api/social/comment'], ['POST', '/api/social/comment/delete'], ['GET', '/api/social/comments?owner=me&workout=a1']]) {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: { 'Content-Type': 'application/json', Cookie: `gymsid=${mint('u_ana')}` }, ...(m === 'POST' ? { body: '{}' } : {}) });
    assert.equal(r.status, 404, p);
    assert.equal((await r.json()).code, 'social-off', p);
  }
});

test('who may see and write: friends with Workouts on, and nobody else', async t => {
  const h = await start(t);
  // Not friends: Ana has no link to Ben, and a made-up id is nothing.
  assert.equal((await h.react('u_ana', 'fl_AAAAAAAAAAAA', 'b1')).status, 404);
  assert.equal((await h.thread('u_ana', 'fl_AAAAAAAAAAAA', 'b1')).status, 404);
  // Ben's own uid is never an owner: only 'me' and a friendship id are.
  assert.equal((await h.react('u_ana', 'u_ben', 'b1')).status, 404);

  // A pending request is not a friendship.
  const benCode = (await h.call('u_ben', 'GET', '/api/social')).body.code;
  const id = (await h.call('u_ana', 'POST', '/api/social/request', { code: benCode })).body.outgoing[0].id;
  assert.equal((await h.react('u_ana', id, 'b1')).status, 404);
  assert.equal((await h.comment('u_ana', id, 'b1', 'hi')).status, 404);
  await h.call('u_ben', 'POST', '/api/social/accept', { id });

  // Friends with Workouts on: a bump and a comment.
  let r = await h.react('u_ana', id, 'b1');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { bumps: 1, bumped: true, comments: 0, last: null });
  assert.equal((await h.react('u_ana', id, 'b1')).body.bumps, 1, 'one bump per person');
  r = await h.comment('u_ana', id, 'b1', '  Strong day!  ');
  assert.equal(r.status, 200);
  assert.equal(r.body.comments[0].text, 'Strong day!');
  assert.equal(r.body.comments[0].by, 'Ana');
  assert.equal(r.body.comments[0].mine, true);
  assert.deepEqual(r.body.bumpers, [{ me: true }]);
  // Only workouts a friend can see: the last ten, and ones that exist.
  assert.equal((await h.react('u_ana', id, 'b11')).status, 404);
  assert.equal((await h.react('u_ana', id, 'nope')).status, 404);
  assert.equal((await h.react('u_ana', id, '../x')).body.code, 'bad-workout');
  // Not your own: Ana cannot bump her own session, but she can see and comment on it.
  assert.equal((await h.react('u_ana', 'me', 'a1')).body.code, 'own-workout');
  assert.equal((await h.comment('u_ana', 'me', 'a1', 'felt heavy')).status, 200);

  // The feed: Ana's card for Ben's b1 carries the counts and the last comment; her own session is there too.
  let feed = (await h.call('u_ana', 'GET', '/api/social/feed')).body;
  const card = feed.items.find(i => i.workout === 'b1');
  assert.equal(card.owner, id);
  assert.deepEqual({ ...card.social, last: card.social.last.text }, { bumps: 1, bumped: true, comments: 1, last: 'Strong day!' });
  const own = feed.items.find(i => i.workout === 'a1');
  assert.equal(own.mine, true);
  assert.equal(own.owner, 'me');
  assert.equal(own.social.comments, 1);
  // Ben sees it on his own session, and may delete it.
  feed = (await h.call('u_ben', 'GET', '/api/social/feed')).body;
  const mine = feed.items.find(i => i.workout === 'b1');
  assert.equal(mine.owner, 'me');
  assert.deepEqual([mine.social.bumps, mine.social.bumped, mine.social.last.by, mine.social.last.canDelete], [1, false, 'Ana', true]);
  assert.deepEqual((await h.thread('u_ben', 'me', 'b1')).body.bumpers, [{ name: 'Ana' }]);

  // Ben turns Workouts off for Ana: from the next request she can neither read nor write.
  await h.call('u_ben', 'POST', '/api/social/share', { id, share: { workouts: false } });
  assert.equal((await h.thread('u_ana', id, 'b1')).status, 404);
  assert.equal((await h.react('u_ana', id, 'b1', false)).status, 404);
  assert.equal((await h.comment('u_ana', id, 'b1', 'still here?')).status, 404);
  assert.equal((await h.call('u_ana', 'GET', '/api/social/feed')).body.items.some(i => i.workout === 'b1'), false);
  // The owner still sees her bump and comment: she is still his friend.
  assert.equal((await h.thread('u_ben', 'me', 'b1')).body.comments.length, 1);
  await h.call('u_ben', 'POST', '/api/social/share', { id, share: { workouts: true } });
  assert.equal((await h.thread('u_ana', id, 'b1')).body.comments.length, 1, 'back on: back again');
});

test('a removed friend: hidden, not deleted, and back when you are friends again', async t => {
  const h = await start(t);
  const ab = await h.befriend('u_ana', 'u_ben');
  const cb = await h.befriend('u_cat', 'u_ben');
  await h.react('u_ana', ab, 'b1');
  await h.comment('u_ana', ab, 'b1', 'from Ana');
  await h.comment('u_cat', cb, 'b1', 'from Cat');
  // Cat sees Ana's comment (Ana is Ben's friend), not Ana's other doings.
  assert.deepEqual((await h.thread('u_cat', cb, 'b1')).body.comments.map(c => c.by), ['Ana', 'Cat']);
  assert.equal((await h.thread('u_cat', cb, 'b1')).body.comments[0].canDelete, undefined);

  await h.call('u_ben', 'POST', '/api/social/remove', { id: ab });
  let th = (await h.thread('u_ben', 'me', 'b1')).body;
  assert.deepEqual(th.comments.map(c => c.by), ['Cat']);
  assert.equal(th.bumps, 0);
  assert.deepEqual((await h.thread('u_cat', cb, 'b1')).body.comments.map(c => c.by), ['Cat']);
  assert.equal(h.activity().posts['u_ben|b1'].comments.length, 2, 'kept on disk');
  // A hidden comment cannot be deleted either: it is not there for you.
  const hidden = h.activity().posts['u_ben|b1'].comments[0].id;
  assert.equal((await h.call('u_ben', 'POST', '/api/social/comment/delete', { owner: 'me', workout: 'b1', id: hidden })).status, 404);

  await h.befriend('u_ana', 'u_ben');
  th = (await h.thread('u_ben', 'me', 'b1')).body;
  assert.deepEqual(th.comments.map(c => c.by), ['Ana', 'Cat']);
  assert.equal(th.bumps, 1);
});

test('delete: your own comment, or any on your workout', async t => {
  const h = await start(t);
  const ab = await h.befriend('u_ana', 'u_ben');
  const cb = await h.befriend('u_cat', 'u_ben');
  const ana = (await h.comment('u_ana', ab, 'b1', 'Ana here')).body.comments[0].id;
  const cat = (await h.comment('u_cat', cb, 'b1', 'Cat here')).body.comments[1].id;
  const del = (who, owner, cid) => h.call(who, 'POST', '/api/social/comment/delete', { owner, workout: 'b1', id: cid });
  assert.equal((await del('u_cat', cb, ana)).body.code, 'not-yours');
  assert.equal((await del('u_cat', cb, 'bad')).status, 400);
  assert.deepEqual((await del('u_ana', ab, ana)).body.comments.map(c => c.by), ['Cat']);
  assert.equal((await del('u_ana', ab, ana)).status, 404, 'gone');
  assert.deepEqual((await del('u_ben', 'me', cat)).body.comments, [], 'the owner deletes any');
  assert.equal(h.activity().posts['u_ben|b1'], undefined, 'an empty post leaves the file');
});

test('caps: 280 characters, nothing empty, 30 comments an hour', async t => {
  const h = await start(t);
  const ab = await h.befriend('u_ana', 'u_ben');
  assert.equal((await h.comment('u_ana', ab, 'b1', 'x'.repeat(281))).body.code, 'too-long');
  assert.equal((await h.comment('u_ana', ab, 'b1', '💪'.repeat(280))).status, 200, '280 characters, not 280 UTF-16 units');
  assert.equal((await h.comment('u_ana', ab, 'b1', ' \n\t ')).body.code, 'empty');
  assert.equal((await h.comment('u_ana', ab, 'b1', 42)).body.code, 'empty');
  // Written as text: no markup is taken out or turned into anything.
  assert.equal((await h.comment('u_ana', ab, 'b1', '<b>hi</b> & bye')).body.comments.at(-1).text, '<b>hi</b> & bye');
  for (let i = 2; i < 30; i++) assert.equal((await h.comment('u_ana', ab, 'b2', 'n' + i)).status, 200, 'comment ' + i);
  const over = await h.comment('u_ana', ab, 'b2', 'one too many');
  assert.equal(over.status, 429);
  assert.equal(over.body.code, 'rate-limited');
});

test('a deleted profile takes its bumps and comments, and those on its workouts, with it', async t => {
  const h = await start(t);
  const ab = await h.befriend('u_ana', 'u_ben');
  await h.react('u_ana', ab, 'b1');
  await h.comment('u_ana', ab, 'b1', 'from Ana');
  await h.comment('u_ben', 'me', 'b1', 'from Ben');
  await h.react('u_ben', ab, 'a1');
  await h.comment('u_ben', ab, 'a1', 'Ben on Ana');
  const r = await h.call('u_ana', 'POST', '/api/account/delete', { name: 'Ana', current: PW });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const posts = h.activity().posts;
  assert.equal(posts['u_ana|a1'], undefined);
  assert.deepEqual(posts['u_ben|b1'].bumps, []);
  assert.deepEqual(posts['u_ben|b1'].comments.map(c => c.text), ['from Ben']);
});

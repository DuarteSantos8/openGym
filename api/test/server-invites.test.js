/* Admin invites, end to end against the real server: who may list, make and revoke codes, what the
   list shows, that a code survives a restart, and that a code lets exactly one person in, through
   either sign-up route, even when two people race with it. openapi-routes.test.js only checks the
   routes are documented; this checks what they do. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { softPasskey, ORIGIN } from './soft-passkey.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mintSession = (uid, sv = 0) => {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const GOOD = 'synthetic-invite-pass-7319';
const user = (id, name, extra = {}) => ({ id, name, created: new Date().toISOString(), ...extra });
const OWNER = user('o1', 'Olga', { admin: true, owner: true });
const ADMIN = user('a1', 'Arne', { admin: true });
const ANA = user('u1', 'Ana');
let ipSeq = 10;
const nextIp = () => `198.51.100.${ipSeq++ % 250}`;

// `dataDir` reuses a folder from an earlier server, for the restart case; it is cleaned up once.
async function startServer(t, { env = {}, users = [OWNER, ADMIN, ANA], invites = [], dataDir } = {}) {
  const fresh = !dataDir;
  if (fresh) {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-inv-'));
    fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites }));
  }
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost',
      PASSWORD_LOGIN: '1', TRUST_PROXY: '1', INVITE_ONLY: '1', ADMIN_UIDS: '', AUDIT_LOG: '1', ...env
    }
  });
  const h = { api: '', log: '', dataDir, child };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); if (fresh) fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.stop = async () => { child.kill('SIGKILL'); if (child.exitCode === null) await new Promise(r => child.once('exit', r)); };
  // Every request looks like the app talking to its own backend unless a test says otherwise.
  h.raw = (method, p, { cookie, ip = nextIp(), headers = {}, payload } = {}) => fetch(`${h.api}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: payload
  });
  h.req = async (method, p, { body, ...o } = {}) => {
    const r = await h.raw(method, p, { ...o, payload: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = r.headers.getSetCookie().find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'));
    return { status: r.status, body: await r.json(), cookie: setCookie ? setCookie.split(';')[0] : null };
  };
  h.db = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  h.audit = () => { try { return fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  return h;
}
const as = uid => ({ cookie: mintSession(uid) });
const make = (h, uid = 'a1', body = { note: 'for Bea' }) => h.req('POST', '/api/admin/invites/new', { body, ...as(uid) });
const list = (h, uid = 'a1') => h.req('GET', '/api/admin/invites', as(uid));
const revoke = (h, code, uid = 'a1') => h.req('POST', '/api/admin/invites/revoke', { body: { code }, ...as(uid) });
// Both sign-up routes, the way the app calls them.
async function signUpPasskey(h, name, code, key = softPasskey()) {
  const opt = await h.req('POST', '/api/register/options', { body: { name, code } });
  if (opt.status !== 200) return opt;
  return h.req('POST', '/api/register/verify', { body: { cid: opt.body.cid, credential: key.attestation(opt.body.options.challenge) } });
}
const signUpPassword = (h, name, code) => h.req('POST', '/api/register/password', { body: { name, password: GOOD, code } });

test('only an admin may list, make or revoke invites', async t => {
  const h = await startServer(t);
  const routes = [['GET', '/api/admin/invites'], ['POST', '/api/admin/invites/new', {}], ['POST', '/api/admin/invites/revoke', { code: 'X' }]];
  for (const [method, p, body] of routes) {
    assert.equal((await h.req(method, p, { body })).status, 401, `anonymous ${p}`);
    assert.equal((await h.req(method, p, { body, cookie: 'gymsid=forged.sig' })).status, 401, `forged cookie ${p}`);
    assert.equal((await h.req(method, p, { body, ...as('u1') })).status, 403, `not an admin ${p}`);
  }
  assert.equal(h.audit().filter(e => e.ev === 'admin.denied' && e.uid === 'u1').length, 3);
  assert.equal(h.db().invites.length, 0, 'nothing made by the refused calls');
  assert.equal((await list(h, 'a1')).status, 200, 'an admin');
  assert.equal((await list(h, 'o1')).status, 200, 'the owner');
  // A session from before "sign out everywhere" is not an admin any more.
  assert.equal((await h.req('GET', '/api/admin/invites', { cookie: mintSession('a1', 5) })).status, 401);
});

test('making and revoking need a same-origin JSON request', async t => {
  const h = await startServer(t);
  const evil = { Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' };
  const forged = await h.req('POST', '/api/admin/invites/new', { body: {}, ...as('a1'), headers: evil });
  assert.equal(forged.status, 403);
  assert.equal(forged.body.code, 'origin-mismatch');
  const sibling = await h.req('POST', '/api/admin/invites/new', { body: {}, ...as('a1'), headers: { 'Sec-Fetch-Site': 'same-site' } });
  assert.equal(sibling.status, 403, 'a sibling subdomain is not the app');
  // A form post: the content types a page may send without a preflight are refused.
  const form = await h.raw('POST', '/api/admin/invites/new', { ...as('a1'), headers: { 'Content-Type': 'text/plain' }, payload: '{"note":"x"}' });
  assert.equal(form.status, 415);
  const notJson = await h.raw('POST', '/api/admin/invites/new', { ...as('a1'), payload: '{"note":' });
  assert.equal(notJson.status, 400);
  const arr = await h.raw('POST', '/api/admin/invites/revoke', { ...as('a1'), payload: '["X"]' });
  assert.equal(arr.status, 400);
  assert.equal(h.db().invites.length, 0);
  // Reading the list is a GET and needs no origin, but a session all the same (above).
  assert.equal((await h.req('GET', '/api/admin/invites', { ...as('a1'), headers: evil })).status, 200);
});

test('a new code is random, kept with who made it, listed as unused, and stays out of the process log', async t => {
  const h = await startServer(t);
  const made = await make(h, 'a1', { note: '  for Bea, who starts on Monday and has a very long name to cut  ' });
  assert.equal(made.status, 200);
  const inv = made.body.invite;
  assert.match(inv.code, /^[0-9A-F]{16}$/, '64 random bits');
  assert.equal(inv.createdBy, 'a1');
  assert.ok(inv.note.length <= 60);
  assert.ok(Date.parse(inv.created) > Date.now() - 60000);
  // Junk in the optional note is not an error and not stored as anything but text.
  for (const note of [{ toString: 1 }, ['x'], null, 42]) {
    const r = await make(h, 'a1', { note });
    assert.equal(r.status, 200);
    assert.equal(typeof r.body.invite.note, 'string');
  }
  assert.equal((await make(h, 'a1', undefined)).status, 200, 'no body at all');
  const codes = h.db().invites.map(i => i.code);
  assert.equal(new Set(codes).size, codes.length, 'all different');

  const l = await list(h);
  assert.equal(l.status, 200);
  assert.equal(l.body.invite_only, true);
  const row = l.body.invites.find(i => i.code === inv.code);
  assert.deepEqual(Object.keys(row).sort(), ['code', 'created', 'createdBy', 'note', 'usedByName'].sort());
  assert.equal(row.usedByName, null);
  // The list carries invite fields only: nothing of any account (no passwords, no e-mail).
  assert.doesNotMatch(JSON.stringify(l.body), /"pw"|"h":|"email"|"creds"/);
  assert.ok(h.audit().some(e => e.ev === 'admin.invite.create' && e.uid === 'a1'));
  assert.ok(!h.log.includes(inv.code), 'the server log never prints a code');
});

test('a code works exactly once: listed as used, then refused at both sign-up routes', async t => {
  const h = await startServer(t);
  const { code } = (await make(h)).body.invite;
  // Typed the way people type it.
  const bea = await signUpPasskey(h, 'Bea', ` ${code.toLowerCase()} `);
  assert.equal(bea.status, 200);
  assert.ok(bea.cookie, 'signed in');
  const beaId = bea.body.user.id;
  const stored = h.db().invites.find(i => i.code === code);
  assert.equal(stored.usedBy, beaId);
  assert.ok(stored.usedAt);
  assert.equal(h.db().users.find(u => u.id === beaId).invitedBy, code);

  const row = (await list(h)).body.invites.find(i => i.code === code);
  assert.equal(row.usedBy, beaId);
  assert.equal(row.usedByName, 'Bea');

  const again = await signUpPasskey(h, 'Cy', code);
  assert.equal(again.status, 403);
  assert.equal(again.body.code, 'invite');
  const pw = await signUpPassword(h, 'Cy', code);
  assert.equal(pw.status, 403);
  assert.equal(pw.body.code, 'invite');
  assert.equal(h.db().users.length, 4, 'nobody else got in');
  // A used code cannot be revoked: it would hide who came in with it.
  const late = await revoke(h, code);
  assert.equal(late.status, 400);
  assert.ok(h.db().invites.some(i => i.code === code));
});

test('a revoked code, an unknown code and no code are refused at sign-up', async t => {
  const h = await startServer(t);
  const { code } = (await make(h)).body.invite;
  const keep = (await make(h)).body.invite.code;
  // Options handed out before the revoke must not finish the sign-up after it.
  const early = await h.req('POST', '/api/register/options', { body: { name: 'Dee', code } });
  assert.equal(early.status, 200);

  // Pasted the way it signs someone up: any case, a space around it.
  const r = await revoke(h, ` ${code.toLowerCase()}\n`);
  assert.equal(r.status, 200);
  assert.ok(h.audit().some(e => e.ev === 'admin.invite.revoke' && e.uid === 'a1'));
  assert.ok(!(await list(h)).body.invites.some(i => i.code === code), 'gone from the list');
  assert.equal((await revoke(h, code)).status, 404, 'twice');
  assert.equal((await revoke(h, 'FFFFFFFFFFFFFFFF')).status, 404, 'unknown');
  assert.equal((await revoke(h, '')).status, 404, 'empty');
  assert.equal((await h.req('POST', '/api/admin/invites/revoke', { body: { code: { toString: 1 } }, ...as('a1') })).status, 404, 'not text');
  assert.equal((await h.req('POST', '/api/admin/invites/revoke', { body: {}, ...as('a1') })).status, 404, 'missing');

  const finish = await h.req('POST', '/api/register/verify', { body: { cid: early.body.cid, credential: softPasskey().attestation(early.body.options.challenge) } });
  assert.equal(finish.status, 403);
  assert.equal(finish.body.code, 'invite');
  for (const c of [code, 'FFFFFFFFFFFFFFFF', '', undefined]) {
    assert.equal((await signUpPasskey(h, 'Dee', c)).status, 403, `passkey with ${c}`);
    assert.equal((await signUpPassword(h, 'Dee', c)).status, 403, `password with ${c}`);
  }
  assert.equal(h.db().users.length, 3);
  // Revoking one code leaves the others alone.
  assert.equal((await signUpPassword(h, 'Dee', keep)).status, 200);
  // A refused code is never written down: a near miss in the log would help the next guess.
  assert.ok(!h.audit().some(e => (e.msg || '').includes('FFFFFFFFFFFFFFFF')));
});

test('two people racing with one code: one gets in, by either route', async t => {
  const h = await startServer(t);
  // Passkey against passkey: both hold options for the same code before either finishes.
  const one = (await make(h)).body.invite.code;
  const [o1, o2] = await Promise.all(['Eve', 'Fay'].map(name => h.req('POST', '/api/register/options', { body: { name, code: one } })));
  assert.equal(o1.status, 200);
  assert.equal(o2.status, 200);
  const done = await Promise.all([o1, o2].map(o => h.req('POST', '/api/register/verify', { body: { cid: o.body.cid, credential: softPasskey().attestation(o.body.options.challenge) } })));
  assert.deepEqual(done.map(d => d.status).sort(), [200, 403]);

  // Password against password: both pass the first check and wait for their hash.
  const two = (await make(h)).body.invite.code;
  const pw = await Promise.all(['Gus', 'Hal', 'Ivy'].map(name => signUpPassword(h, name, two)));
  assert.deepEqual(pw.map(d => d.status).sort(), [200, 403, 403]);

  // Passkey against password.
  const three = (await make(h)).body.invite.code;
  const opt = await h.req('POST', '/api/register/options', { body: { name: 'Jo', code: three } });
  const mixed = await Promise.all([
    h.req('POST', '/api/register/verify', { body: { cid: opt.body.cid, credential: softPasskey().attestation(opt.body.options.challenge) } }),
    signUpPassword(h, 'Kim', three)
  ]);
  assert.deepEqual(mixed.map(d => d.status).sort(), [200, 403]);

  const db = h.db();
  for (const code of [one, two, three]) {
    assert.equal(db.users.filter(u => u.invitedBy === code).length, 1, `${code} let one person in`);
    assert.ok(db.invites.find(i => i.code === code).usedBy);
  }
  assert.equal(db.users.length, 6);
});

test('codes, used and unused, survive a restart', async t => {
  const first = await startServer(t);
  const unused = (await make(first, 'a1', { note: 'later' })).body.invite.code;
  const used = (await make(first, 'o1')).body.invite.code;
  const gone = (await make(first)).body.invite.code;
  const lia = await signUpPassword(first, 'Lia', used);
  assert.equal(lia.status, 200);
  assert.equal((await revoke(first, gone)).status, 200);
  await first.stop();

  const h = await startServer(t, { dataDir: first.dataDir });
  t.after(() => fs.rmSync(first.dataDir, { recursive: true, force: true }));
  const rows = (await list(h)).body.invites;
  assert.deepEqual(rows.map(i => i.code).sort(), [unused, used].sort());
  assert.equal(rows.find(i => i.code === unused).note, 'later');
  assert.equal(rows.find(i => i.code === unused).usedByName, null);
  assert.equal(rows.find(i => i.code === used).usedByName, 'Lia');
  assert.equal(rows.find(i => i.code === used).createdBy, 'o1');
  assert.equal((await signUpPassword(h, 'Max', used)).status, 403, 'still used');
  assert.equal((await signUpPassword(h, 'Max', gone)).status, 403, 'still revoked');
  assert.equal((await signUpPasskey(h, 'Max', unused)).status, 200, 'still good');
  assert.equal((await signUpPasskey(h, 'Ned', unused)).status, 403, 'and still once');
});

test('on an open instance no code is asked for, and an admin may still make them', async t => {
  const h = await startServer(t, { env: { INVITE_ONLY: '' } });
  assert.equal((await list(h)).body.invite_only, false);
  assert.equal((await signUpPassword(h, 'Ola', '')).status, 200, 'no code needed');
  assert.equal((await signUpPasskey(h, 'Pia', 'NOT-A-CODE')).status, 200, 'a wrong code is ignored');
  const { code } = (await make(h)).body.invite;
  assert.equal((await list(h)).body.invites[0].code, code);
});

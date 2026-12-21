/* Sign in with an identity provider (#130): the real server.js in a child against a mock provider
   (mock-oidc.mjs) with its own key set. Every check gets a test that watches it refuse: a wrong
   or replayed state, a callback in another browser, a wrong nonce, an expired token, a wrong
   audience, a forged signature, an unverified e-mail, a group that is not allowed. And the good
   paths: auto-provisioning from the group, FIRST_USER_ADMIN, roles from the role map, the phone
   app's code and verifier, linking from Settings, unlinking, OIDC_ONLY, provider logout. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, softPasskey } from './helpers.mjs';
import { startMockOidc } from './mock-oidc.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'http://localhost:8080';
const b64u = b => Buffer.from(b).toString('base64url');
const s256 = v => crypto.createHash('sha256').update(v).digest('base64url');

async function setup(t, { env = {}, users = [], creds = [], mock: mockOpts = {} } = {}) {
  const mock = await startMockOidc(mockOpts);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-oidc-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  // `users` may be a function of the mock provider, for profiles that start out linked to it.
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: typeof users === 'function' ? users(mock) : users, creds, subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', AUDIT_LOG: '1', TRUST_PROXY: '1',
      INVITE_ONLY: '', ADMIN_UIDS: '', FIRST_USER_ADMIN: '', PASSWORD_LOGIN: '',
      OIDC_ISSUER: mock.issuer, OIDC_CLIENT_ID: mock.clientId, OIDC_CLIENT_SECRET: mock.clientSecret,
      OIDC_LABEL: 'VoidAuth', ...env
    }
  });
  const h = { log: '', dataDir, mock };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(async () => { child.kill('SIGKILL'); await mock.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.get = (p, { cookie, ip = '198.51.100.1' } = {}) => fetch(h.api + p, { redirect: 'manual', headers: { 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}) } });
  h.post = async (p, body, { cookie, ip = '198.51.100.1', headers = {} } = {}) => {
    const r = await fetch(h.api + p, {
      method: 'POST', body: JSON.stringify(body ?? {}),
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers }
    });
    return { status: r.status, body: await r.json(), cookie: sessionOf(r) };
  };
  h.db = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  h.audit = () => { try { return fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  return h;
}
const cookieNamed = (r, name) => r.headers.getSetCookie().find(c => c.startsWith(name + '=') && !c.startsWith(name + '=;'))?.split(';')[0] || null;
const sessionOf = r => cookieNamed(r, 'gymsid');

/* One provider round trip the way a browser makes it: start, the provider's authorize, back to
   our callback with the flow cookie. `edit(query)` may change what comes back to the callback. */
async function roundTrip(h, { query = '', cookie, ip, edit, flowCookie } = {}) {
  const start = await h.get('/api/oidc/start' + query, { cookie, ip });
  if (start.status !== 302) return { start, status: start.status, body: await start.json().catch(() => null) };
  const flow = cookieNamed(start, 'gymoidc');
  const auth = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  if (edit) edit(back.searchParams);
  const jar = [flowCookie === undefined ? flow : flowCookie, cookie].filter(Boolean).join('; ');
  const cb = await h.get('/api/oidc/callback?' + back.searchParams, { cookie: jar, ip });
  const loc = cb.headers.get('location') || '';
  return { start, cb, status: cb.status, location: loc, session: sessionOf(cb), state: back.searchParams.get('state'), flow };
}
const landed = r => new URL(r.location, 'http://x').searchParams;

test('ordinary logout ends only its incoming session and cannot expire a later browser login', async t => {
  const h = await setup(t);
  const first = await roundTrip(h);
  const second = await roundTrip(h);
  const me = cookie => h.get('/api/me', { cookie }).then(r => r.status);
  const logout = cookie => fetch(h.api + '/api/logout', { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN } });
  const response = await logout(first.session);
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers.getSetCookie(), [], 'a delayed response must leave the browser cookie alone');
  assert.equal(await me(first.session), 401);
  assert.equal(await me(second.session), 200);
  assert.deepEqual((await logout(first.session)).headers.getSetCookie(), [], 'a retry must also leave the new cookie alone');
  const token = first.session.slice(first.session.indexOf('=') + 1);
  assert.equal((await fetch(h.api + '/api/me', { headers: { Authorization: 'Bearer ' + token } })).status, 401);

  // The random generation makes even same-clock sign-ins distinct; normalization here
  // removes time, user and auth_time so the assertion cannot pass just because time advanced.
  const generation = cookie => cookie.split('.')[0].split(':')[5];
  assert.ok(generation(first.session));
  assert.notEqual(generation(first.session), generation(second.session));
  const uid = h.db().users[0].id;
  const legacyPayload = uid + ':' + (Date.now() + 3600000) + ':0';
  const legacy = 'gymsid=' + legacyPayload + '.' + crypto.createHmac('sha256', SECRET).update(legacyPayload).digest('base64url');
  assert.equal(await me(legacy), 200);
  assert.equal((await logout(legacy)).status, 200);
  assert.equal(await me(legacy), 401);
  assert.equal(await me(second.session), 200);
});

test('config: the provider button is public, and so is OIDC_ONLY', async t => {
  const h = await setup(t, { env: { OIDC_ONLY: '1' } });
  const cfg = await (await h.get('/api/config')).json();
  assert.deepEqual(cfg.oidc, { label: 'VoidAuth', only: true, webOrigin: ORIGIN, deleteProfile: true });
});

test('hosted deletion consumes a proof, removes the profile, and never opens a session', async t => {
  const h = await setup(t);
  const signedIn = await roundTrip(h);
  const profileId = h.db().users[0].id;
  const proof = await roundTrip(h, { query: '?mode=delete' });
  assert.match(proof.location, /server-delete=ready$/);
  assert.equal(proof.session, null);
  const cookie = cookieNamed(proof.cb, 'gymoidc-delete');
  assert.ok(cookie);

  const legacy = await h.post('/api/oidc/delete-profile', { subject: 'user-1' }, { cookie });
  assert.equal(legacy.status, 400);
  assert.equal(legacy.cookie, null);
  assert.equal(h.db().users.length, 1);

  const deletion = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie });
  assert.equal(deletion.status, 200);
  assert.equal(deletion.cookie, null);
  assert.deepEqual(deletion.body, { deleted: true, profileId });
  assert.equal(h.db().users.length, 0);
  assert.equal((await h.get('/api/me', { cookie: signedIn.session })).status, 401);
  assert.equal((await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie })).status, 403);

  const retry = await roundTrip(h, { query: '?mode=delete' });
  const absent = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie: cookieNamed(retry.cb, 'gymoidc-delete') });
  assert.deepEqual(absent, { status: 200, body: { deleted: false }, cookie: null });
});

test('hosted deletion names what could not be removed, and does not report a clean delete', async t => {
  const h = await setup(t);
  await roundTrip(h);
  const profileId = h.db().users[0].id;
  const proof = await roundTrip(h, { query: '?mode=delete' });
  const cookie = cookieNamed(proof.cb, 'gymoidc-delete');
  assert.ok(cookie);

  // The profile's history file is a directory, so it cannot be unlinked: a file that stayed
  // on the disk must not be reported as a clean removal.
  const history = path.join(h.dataDir, `state-${profileId}.json`);
  fs.mkdirSync(history, { recursive: true });

  const deletion = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie });
  assert.equal(deletion.status, 200);
  assert.equal(deletion.body.deleted, true, 'the account itself is gone');
  assert.equal(deletion.body.complete, false, 'but the delete is not reported as a clean one');
  assert.ok(Array.isArray(deletion.body.left), JSON.stringify(deletion.body));
  assert.ok(deletion.body.left.includes('their training history'), JSON.stringify(deletion.body.left));
  assert.equal(h.db().users.length, 0, 'the account is gone');
});

test('hosted deletion names what could not be removed instead of reporting a clean one', async t => {
  const h = await setup(t);
  await roundTrip(h);
  const profileId = h.db().users[0].id;
  // The profile's sharing log is a directory, so it cannot be unlinked.
  fs.mkdirSync(path.join(h.dataDir, 'share', `${profileId}.json`), { recursive: true });
  const proof = await roundTrip(h, { query: '?mode=delete' });
  assert.match(proof.location, /server-delete=ready$/);
  const deletion = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie: cookieNamed(proof.cb, 'gymoidc-delete') });
  assert.equal(deletion.status, 200);
  assert.equal(deletion.body.deleted, true);
  assert.equal(deletion.body.profileId, profileId);
  assert.equal(deletion.body.complete, false, 'the delete is not reported as a clean one');
  assert.ok(deletion.body.left.includes('their sharing log'), JSON.stringify(deletion.body.left));
  assert.equal(h.db().users.length, 0, 'the profile itself is gone');
  assert.ok(h.audit().find(r => r.ev === 'auth.account.delete.incomplete'), 'and the audit log says what stayed');
});

test('a wrong confirm does not consume the deletion proof', async t => {
  const h = await setup(t);
  await roundTrip(h);
  const proof = await roundTrip(h, { query: '?mode=delete' });
  const cookie = cookieNamed(proof.cb, 'gymoidc-delete');
  assert.ok(cookie);
  // The proof is peeked before the confirm string is looked at, so a typo costs nothing: 400,
  // no cookie cleared, and the same proof still deletes on the retry (review pass 3).
  const wrong = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'nope' }, { cookie });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.cookie, null, 'a wrong confirm clears nothing');
  const deletion = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie });
  assert.equal(deletion.status, 200);
  assert.equal(deletion.body.deleted, true);
  // No proof cookie at all is refused before the body is read for anything (R1's strict rule).
  assert.equal((await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' })).status, 403);
});

test('a disabled member can end their own browser session without regaining access on re-enable', async t => {
  const h = await setup(t, { env: { FIRST_USER_ADMIN: '1' } });
  h.mock.next = { sub: 'admin', name: 'Admin' };
  const admin = await roundTrip(h);
  h.mock.next = { sub: 'member', name: 'Member' };
  const member = await roundTrip(h);
  const other = await roundTrip(h);
  const id = h.db().users.find(u => u.oidc?.sub === 'member').id;
  const disable = disabled => h.post('/api/admin/user/disable', { id, disabled }, { cookie: admin.session });
  assert.equal((await disable(true)).status, 200);
  assert.equal((await h.get('/api/me', { cookie: member.session })).status, 401);
  assert.equal((await h.post('/api/logout', {}, { cookie: member.session })).status, 200);
  assert.equal((await h.get('/api/me', { cookie: other.session })).status, 401);
  assert.equal((await disable(false)).status, 200);
  assert.equal((await h.get('/api/me', { cookie: member.session })).status, 401);
  assert.equal((await h.get('/api/me', { cookie: other.session })).status, 200);
});

test('hosted deletion refuses a disabled profile and never creates a session for it', async t => {
  const h = await setup(t, { env: { FIRST_USER_ADMIN: '1' } });
  h.mock.next = { sub: 'admin', name: 'Admin' };
  const admin = await roundTrip(h);
  h.mock.next = { sub: 'member', name: 'Member' };
  await roundTrip(h);
  const memberId = h.db().users.find(user => user.oidc?.sub === 'member').id;
  const disabled = await h.post('/api/admin/user/disable', { id: memberId, disabled: true }, { cookie: admin.session });
  assert.equal(disabled.status, 200);

  const proof = await roundTrip(h, { query: '?mode=delete' });
  const deletion = await h.post('/api/oidc/delete-profile', { subject: 'member', confirm: 'delete' }, { cookie: cookieNamed(proof.cb, 'gymoidc-delete') });
  assert.equal(deletion.status, 403);
  assert.equal(deletion.body.code, 'disabled');
  assert.equal(deletion.cookie, null);
  assert.equal(h.db().users.length, 2);
});

test('hosted deletion requires auth_time in the ID token even when userinfo supplies an old value', async t => {
  const h = await setup(t, { mock: { userinfoGroups: true } });
  h.mock.tamper = { claims: { auth_time: undefined }, userinfo: { auth_time: Math.floor(Date.now() / 1000) - 3600 } };

  const proof = await roundTrip(h, { query: '?mode=delete' });
  assert.match(proof.location, /server-delete=failed$/);
  assert.equal(cookieNamed(proof.cb, 'gymoidc-delete'), null);
  assert.equal(proof.session, null);
});

test('hosted deletion leaves an unrelated session and the last admin intact', async t => {
  const h = await setup(t, { env: { FIRST_USER_ADMIN: '1' } });
  const admin = await roundTrip(h);
  h.mock.next = { sub: 'member', name: 'Member' };
  const member = await roundTrip(h);
  h.mock.next = { sub: 'user-1', name: 'Ana' };

  const proof = await roundTrip(h, { query: '?mode=delete', cookie: member.session });
  const conflict = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie: [member.session, cookieNamed(proof.cb, 'gymoidc-delete')].join('; ') });
  assert.equal(conflict.status, 409);
  assert.equal((await h.get('/api/me', { cookie: member.session })).status, 200);

  const retry = await roundTrip(h, { query: '?mode=delete', cookie: admin.session });
  const blocked = await h.post('/api/oidc/delete-profile', { subject: 'user-1', confirm: 'delete' }, { cookie: [admin.session, cookieNamed(retry.cb, 'gymoidc-delete')].join('; ') });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'last-admin');
  assert.equal((await h.get('/api/me', { cookie: admin.session })).status, 200);
  assert.equal(h.db().users.length, 2);
});

test('start: PKCE S256, a state and a nonce, and a short-lived flow cookie', async t => {
  const h = await setup(t);
  const r = await h.get('/api/oidc/start');
  assert.equal(r.status, 302);
  const u = new URL(r.headers.get('location'));
  assert.equal(u.origin + u.pathname, h.mock.issuer + '/authorize');
  const p = u.searchParams;
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('client_id'), 'opengym');
  assert.equal(p.get('redirect_uri'), ORIGIN + '/api/oidc/callback');
  assert.equal(p.get('code_challenge_method'), 'S256');
  assert.match(p.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(p.get('state').length >= 40 && p.get('nonce').length >= 40);
  assert.equal(p.get('scope'), 'openid profile email');
  const c = r.headers.getSetCookie().find(x => x.startsWith('gymoidc='));
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/); assert.match(c, /Max-Age=600/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
});

test('a first sign-in from the allowed group makes the profile, FIRST_USER_ADMIN makes it admin', async t => {
  const h = await setup(t, { env: { FIRST_USER_ADMIN: '1', OIDC_ALLOWED_GROUPS: 'opengym' } });
  const r = await roundTrip(h);
  assert.equal(r.status, 302);
  assert.equal(landed(r).get('oidc'), 'signed-in');
  assert.ok(r.session, 'a session cookie is set');
  assert.equal(cookieNamed(r.cb, 'gym_logout_owed'), 'gym_logout_owed=0', 'the verified callback supersedes earlier logout debt');
  const me = await (await h.get('/api/me', { cookie: r.session })).json();
  assert.equal(me.user.name, 'Ana');
  assert.equal(me.user.admin, true);
  assert.equal(me.user.owner, true);
  assert.equal(me.user.oidc, true);
  const u = h.db().users[0];
  assert.deepEqual([u.oidc.iss, u.oidc.sub, u.oidc.email], [h.mock.issuer, 'user-1', 'ana@example.com']);
  // The PKCE verifier went to the token endpoint with the client's credentials.
  assert.ok(h.mock.seen.token[0].form.code_verifier.length >= 43);
  assert.ok(h.mock.seen.token[0].auth.startsWith('Basic '));

  // The second person is a member, not an admin, and signing in again finds the same profile.
  h.mock.next = { sub: 'user-2', name: 'Bea', groups: ['opengym'] };
  const b = await roundTrip(h, { ip: '198.51.100.2' });
  const bm = await (await h.get('/api/me', { cookie: b.session })).json();
  assert.equal(bm.user.admin, false);
  h.mock.next = { sub: 'user-1', name: 'Ana renamed', groups: ['opengym'] };
  const again = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: again.session })).json()).user.id, u.id);
  assert.equal(h.db().users.length, 2);
  assert.ok(h.audit().some(e => e.ev === 'admin.first-user'));
});

test('not in the allowed group: no profile, and a linked profile that left the group loses its sessions', async t => {
  const h = await setup(t, { env: { OIDC_ALLOWED_GROUPS: 'opengym' } });
  h.mock.next = { sub: 'stranger', name: 'Eve', groups: ['other'] };
  const r = await roundTrip(h);
  assert.equal(landed(r).get('oidc-error'), 'group');
  assert.equal(r.session, null);
  assert.equal(h.db().users.length, 0);

  h.mock.next = { sub: 'user-1', name: 'Ana', groups: ['opengym'] };
  const ok = await roundTrip(h);
  assert.equal((await h.get('/api/me', { cookie: ok.session })).status, 200);
  h.mock.next = { sub: 'user-1', name: 'Ana', groups: [] };
  const out = await roundTrip(h);
  assert.equal(landed(out).get('oidc-error'), 'group');
  assert.equal((await h.get('/api/me', { cookie: ok.session })).status, 401, 'the old session ended');
  assert.ok(h.audit().some(e => e.ev === 'auth.oidc.denied' && e.msg === 'group'));
});

test('groups from userinfo count when the ID token has none (Authelia style)', async t => {
  const h = await setup(t, { env: { OIDC_ALLOWED_GROUPS: 'opengym' }, mock: { userinfoGroups: true } });
  const r = await roundTrip(h);
  assert.equal(landed(r).get('oidc'), 'signed-in');
});

test('the role map: admin and access from groups, a hand-made admin is never taken away', async t => {
  const h = await setup(t, { env: { OIDC_ROLE_MAP: 'access=opengym, admin=ops' } });
  h.mock.next = { sub: 'boss', name: 'Boss', groups: ['opengym', 'ops'] };
  const r = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: r.session })).json()).user.admin, true);
  h.mock.next = { sub: 'boss', name: 'Boss', groups: ['opengym'] };
  const r2 = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: r2.session })).json()).user.admin, false, 'the claim gave it, the claim took it');
  h.mock.next = { sub: 'x', groups: ['nope'] };
  assert.equal(landed(await roundTrip(h)).get('oidc-error'), 'group', 'an access rule gates sign-up');
});

test('state: unknown, replayed, or from another browser is refused', async t => {
  const h = await setup(t);
  const wrong = await roundTrip(h, { edit: q => q.set('state', 'not-the-state') });
  assert.equal(landed(wrong).get('oidc-error'), 'state');
  assert.equal(wrong.session, null);
  // Another browser: the provider's answer pasted into a browser without the flow cookie.
  const csrf = await roundTrip(h, { flowCookie: 'gymoidc=someone-elses' });
  assert.equal(landed(csrf).get('oidc-error'), 'state');
  // Replay: the same callback a second time.
  const ok = await roundTrip(h);
  assert.ok(ok.session);
  const replay = await h.get(new URL(ok.cb.url).pathname + new URL(ok.cb.url).search, { cookie: ok.flow });
  assert.equal(new URL(replay.headers.get('location'), 'http://x').searchParams.get('oidc-error'), 'state');
  assert.equal(h.db().users.length, 1);
});

for (const [name, tamper, want] of [
  ['a wrong nonce', { claims: { nonce: 'not-ours' } }, 'nonce'],
  ['an expired token', { claims: { exp: Math.floor(Date.now() / 1000) - 3600, iat: Math.floor(Date.now() / 1000) - 4000 } }, 'expired'],
  ['a wrong audience', { claims: { aud: 'someone-else' } }, 'audience'],
  ['another issuer', { claims: { iss: 'https://evil.example' } }, 'issuer'],
  ['a key not in the set', { rogue: true }, 'signature']
]) {
  test(`ID token: ${name} is refused`, async t => {
    const h = await setup(t);
    h.mock.tamper = tamper;
    const r = await roundTrip(h);
    assert.equal(landed(r).get('oidc-error'), 'token');
    assert.equal(r.session, null);
    assert.equal(h.db().users.length, 0);
    assert.ok(h.audit().some(e => e.ev === 'auth.oidc.fail' && e.msg === want), `audited as ${want}`);
  });
}

test('e-mail: never linked unverified, linked verified only with OIDC_EMAIL_LINKING', async t => {
  const existing = { id: 'u_ana', name: 'Ana', created: new Date().toISOString(), email: 'ana@example.com' };
  const h = await setup(t, { env: { OIDC_EMAIL_LINKING: '1' }, users: [existing] });
  h.mock.next = { sub: 'evil', name: 'Ana', email: 'ana@example.com', email_verified: false };
  const r = await roundTrip(h);
  assert.equal(landed(r).get('oidc-error'), 'link-needed');
  assert.equal(r.session, null);
  assert.equal(h.db().users.length, 1);
  assert.equal(h.db().users[0].oidc, undefined);
  h.mock.next = { sub: 'evil', name: 'Ana', email: 'ana@example.com', email_verified: 'true' };
  assert.equal(landed(await roundTrip(h)).get('oidc-error'), 'link-needed', 'a string is not a verification');
  h.mock.next = { sub: 'good', name: 'Ana', email: 'Ana@Example.com', email_verified: true };
  const ok = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: ok.session })).json()).user.id, 'u_ana');
  assert.equal(h.db().users[0].oidc.sub, 'good');
});

test('e-mail linking is off by default, even verified', async t => {
  const h = await setup(t, { users: [{ id: 'u_ana', name: 'Ana', created: new Date().toISOString(), email: 'ana@example.com' }] });
  const r = await roundTrip(h);
  assert.equal(landed(r).get('oidc-error'), 'link-needed');
});

test('INVITE_ONLY without groups turns strangers away; with groups the group is the invite', async t => {
  const h = await setup(t, { env: { INVITE_ONLY: '1' } });
  assert.equal(landed(await roundTrip(h)).get('oidc-error'), 'invite');
  const g = await setup(t, { env: { INVITE_ONLY: '1', OIDC_ALLOWED_GROUPS: 'opengym' } });
  assert.equal(landed(await roundTrip(g)).get('oidc'), 'signed-in');
});

test('the provider says no (the person cancelled): back to the app, nothing made', async t => {
  const h = await setup(t);
  const r = await roundTrip(h, { edit: q => { q.delete('code'); q.set('error', 'access_denied'); } });
  assert.equal(landed(r).get('oidc-error'), 'cancelled');
});

test('the phone app\'s sign-in is gone: its mode is refused and its redeem route is not there', async t => {
  const h = await setup(t);
  const start = await fetch(h.api + '/api/oidc/start?mode=app&return=opengym%3A%2F%2Foidc&challenge=' + 'a'.repeat(43) + '&astate=abcdefghijklmnop', { redirect: 'manual' });
  assert.equal(start.status, 400);
  assert.equal((await start.json()).error, 'unknown mode');
  const redeem = await h.post('/api/oidc/app/redeem', { code: 'x', verifier: 'y' });
  assert.equal(redeem.status, 404);
});

test('linking from Settings: needs the proof, a ticket for this session', async t => {
  const key = softPasskey(ORIGIN);
  const users = [{ id: 'u_bo', name: 'Bo', created: new Date().toISOString() }];
  const h = await setup(t, { users, creds: [key.row('u_bo')] });
  const opts = await h.post('/api/login/options', {});
  const login = await h.post('/api/login/verify', { cid: opts.body.cid, credential: key.assertion(opts.body.options.challenge) });
  const bo = login.cookie;
  assert.ok(bo);
  assert.equal((await h.post('/api/oidc/link', {}, { cookie: bo })).status, 403, 'no proof, no ticket');
  const step = await h.post('/api/login/options', {});
  const link = await h.post('/api/oidc/link', { cid: step.body.cid, credential: key.assertion(step.body.options.challenge) }, { cookie: bo });
  assert.equal(link.status, 200);
  assert.match(link.body.url, /^\/api\/oidc\/start\?mode=link&ticket=/);
  // The ticket is no good in a browser signed in as somebody else (or nobody).
  const stolen = await h.get(link.body.url);
  assert.equal(new URL(stolen.headers.get('location'), 'http://x').searchParams.get('oidc-error'), 'link-expired');

  const step2 = await h.post('/api/login/options', {});
  const link2 = await h.post('/api/oidc/link', { cid: step2.body.cid, credential: key.assertion(step2.body.options.challenge) }, { cookie: bo });
  h.mock.next = { sub: 'bo-at-idp', name: 'Bo' };
  const r = await roundTrip(h, { query: link2.body.url.slice('/api/oidc/start'.length), cookie: bo });
  assert.equal(landed(r).get('oidc'), 'linked');
  assert.match(r.location, /#\/settings\/account$/);
  assert.equal(h.db().users.find(u => u.id === 'u_bo').oidc.sub, 'bo-at-idp');
  // Signing in with the provider now finds Bo.
  const again = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: again.session })).json()).user.id, 'u_bo');

  // Unlink: Bo still has a passkey, so it may go, with the proof.
  const s3 = await h.post('/api/login/options', {});
  const un = await h.post('/api/oidc/unlink', { cid: s3.body.cid, credential: key.assertion(s3.body.options.challenge) }, { cookie: bo });
  assert.equal(un.status, 200);
  assert.equal(h.db().users.find(u => u.id === 'u_bo').oidc, undefined);
});

test('linking refuses an identity another profile already has', async t => {
  const key = softPasskey(ORIGIN);
  const h = await setup(t, { users: [{ id: 'u_bo', name: 'Bo', created: new Date().toISOString() }], creds: [key.row('u_bo')] });
  await roundTrip(h);   // Ana signs up with sub user-1
  const opts = await h.post('/api/login/options', {});
  const bo = (await h.post('/api/login/verify', { cid: opts.body.cid, credential: key.assertion(opts.body.options.challenge) })).cookie;
  const step = await h.post('/api/login/options', {});
  const link = await h.post('/api/oidc/link', { cid: step.body.cid, credential: key.assertion(step.body.options.challenge) }, { cookie: bo });
  const r = await roundTrip(h, { query: link.body.url.slice('/api/oidc/start'.length), cookie: bo });
  assert.equal(landed(r).get('oidc-error'), 'taken');
  assert.equal(h.db().users.find(u => u.id === 'u_bo').oidc, undefined);
});

test('unlink: the provider is never removed when it is the last way in', async t => {
  const h = await setup(t);
  const r = await roundTrip(h);
  const un = await h.post('/api/oidc/unlink', { provider: true }, { cookie: r.session });
  assert.equal(un.status, 409);
  assert.equal(un.body.code, 'last-way-in');
});

// Found in review of #88. Where the provider is the only way in for members, a passkey does not
// sign a member in (the test above), so it is not another way in: unlinking with one left a
// profile nothing could open. An admin's passkey does sign them in, so they may unlink.
test('OIDC_ONLY: a member keeps the provider link, since nothing else would sign them in; an admin may drop it', async t => {
  const member = softPasskey(ORIGIN), admin = softPasskey(ORIGIN);
  const created = new Date().toISOString();
  const h = await setup(t, {
    env: { OIDC_ONLY: '1' }, creds: [member.row('u_m'), admin.row('u_a')],
    users: mock => [
      { id: 'u_m', name: 'Mo', created, oidc: { iss: mock.issuer, sub: 'mo' } },
      { id: 'u_a', name: 'Al', created, admin: true, owner: true, oidc: { iss: mock.issuer, sub: 'al' } }]
  });
  h.mock.next = { sub: 'mo', name: 'Mo' };
  const mo = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: mo.session })).json()).user.id, 'u_m');
  const s1 = await h.post('/api/login/options', {});
  const refused = await h.post('/api/oidc/unlink', { cid: s1.body.cid, credential: member.assertion(s1.body.options.challenge) }, { cookie: mo.session });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'last-way-in');
  assert.equal(h.db().users.find(u => u.id === 'u_m').oidc.sub, 'mo');

  h.mock.next = { sub: 'al', name: 'Al' };
  const al = await roundTrip(h);
  const s2 = await h.post('/api/login/options', {});
  const done = await h.post('/api/oidc/unlink', { cid: s2.body.cid, credential: admin.assertion(s2.body.options.challenge) }, { cookie: al.session });
  assert.equal(done.status, 200);
  assert.equal(h.db().users.find(u => u.id === 'u_a').oidc, undefined);
});

// Found in review of #92. Unlinking takes away an admin role the provider's groups gave, but
// never the owner's (applyRoles). So an owner made admin that way keeps a passkey that works and
// may unlink; any other group-made admin would be a member again, with nothing to sign in with.
test('OIDC_ONLY with a role map: the owner may unlink, another group-made admin may not', async t => {
  const owner = softPasskey(ORIGIN), ops = softPasskey(ORIGIN);
  const created = new Date().toISOString();
  const h = await setup(t, {
    env: { OIDC_ONLY: '1', OIDC_ROLE_MAP: 'admin=ops' }, creds: [owner.row('u_o'), ops.row('u_g')],
    users: mock => [
      { id: 'u_o', name: 'Ow', created, admin: true, adminFrom: 'oidc', owner: true, oidc: { iss: mock.issuer, sub: 'ow' } },
      { id: 'u_g', name: 'Gi', created, admin: true, adminFrom: 'oidc', oidc: { iss: mock.issuer, sub: 'gi' } }]
  });
  h.mock.next = { sub: 'gi', name: 'Gi', groups: ['ops'] };
  const gi = await roundTrip(h);
  const s1 = await h.post('/api/login/options', {});
  const refused = await h.post('/api/oidc/unlink', { cid: s1.body.cid, credential: ops.assertion(s1.body.options.challenge) }, { cookie: gi.session });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'last-way-in');
  assert.equal(h.db().users.find(u => u.id === 'u_g').oidc.sub, 'gi');

  h.mock.next = { sub: 'ow', name: 'Ow', groups: ['ops'] };
  const ow = await roundTrip(h);
  const s2 = await h.post('/api/login/options', {});
  const done = await h.post('/api/oidc/unlink', { cid: s2.body.cid, credential: owner.assertion(s2.body.options.challenge) }, { cookie: ow.session });
  assert.equal(done.status, 200);
  const kept = h.db().users.find(u => u.id === 'u_o');
  assert.equal(kept.oidc, undefined);
  assert.equal(kept.admin, true, 'the owner stays admin without the link');
});

test('provider proof: fresh after a provider sign-in, refused on a session without one', async t => {
  const key = softPasskey(ORIGIN);
  const h = await setup(t, { users: [{ id: 'u_bo', name: 'Bo', created: new Date().toISOString() }], creds: [key.row('u_bo')] });
  const opts = await h.post('/api/login/options', {});
  const pk = (await h.post('/api/login/verify', { cid: opts.body.cid, credential: key.assertion(opts.body.options.challenge) })).cookie;
  const refused = await h.post('/api/account/device-link', { provider: true }, { cookie: pk });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'reauth-required');
  const viaIdp = (await roundTrip(h)).session;
  const ok = await h.post('/api/account/device-link', { provider: true }, { cookie: viaIdp });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.code);
});

test('reauth: only for a linked profile, and the provider has to sign in the same person', async t => {
  const h = await setup(t);
  const first = await roundTrip(h);
  const re = await roundTrip(h, { query: '?mode=reauth', cookie: first.session });
  assert.equal(landed(re).get('oidc'), 'confirmed');
  assert.equal(h.mock.seen.authorize.at(-1).prompt, 'login');
  h.mock.next = { sub: 'someone-else', name: 'Zed' };
  const other = await roundTrip(h, { query: '?mode=reauth', cookie: first.session });
  assert.equal(landed(other).get('oidc-error'), 'wrong-account');
});

test('OIDC_ONLY: no passkey sign-ups, no passkey sign-in for members, admins keep theirs', async t => {
  const member = softPasskey(ORIGIN), admin = softPasskey(ORIGIN);
  const users = [{ id: 'u_m', name: 'Mo', created: new Date().toISOString() }, { id: 'u_a', name: 'Al', created: new Date().toISOString(), admin: true, owner: true }];
  const h = await setup(t, { env: { OIDC_ONLY: '1' }, users, creds: [member.row('u_m'), admin.row('u_a')] });
  const reg = await h.post('/api/register/options', { name: 'New' });
  assert.equal(reg.status, 403);
  assert.equal(reg.body.code, 'oidc-only');
  const o1 = await h.post('/api/login/options', {});
  const m = await h.post('/api/login/verify', { cid: o1.body.cid, credential: member.assertion(o1.body.options.challenge) });
  assert.equal(m.status, 403);
  assert.equal(m.body.code, 'oidc-only');
  assert.equal(m.cookie, null);
  const o2 = await h.post('/api/login/options', {});
  const a = await h.post('/api/login/verify', { cid: o2.body.cid, credential: admin.assertion(o2.body.options.challenge) });
  assert.equal(a.status, 200);
  assert.ok(a.cookie);
});

test('logout: the provider logout address only with OIDC_LOGOUT, and admin status', async t => {
  const h = await setup(t, { env: { OIDC_LOGOUT: '1', FIRST_USER_ADMIN: '1' } });
  const r = await roundTrip(h);
  const st = await (await h.get('/api/admin/oidc', { cookie: r.session })).json();
  assert.equal(st.enabled, true);
  assert.equal(st.reachable, true);
  assert.equal(st.keys, 1);
  assert.equal(st.linked, 1);
  assert.equal(st.logout, true);
  assert.equal('clientSecret' in st, false, 'the secret never leaves');
  assert.equal(JSON.stringify(st).includes('s3cret'), false);
  const out = await h.post('/api/logout', {}, { cookie: r.session });
  const u = new URL(out.body.provider_logout);
  assert.equal(u.origin + u.pathname, h.mock.issuer + '/logout');
  assert.equal(u.searchParams.get('post_logout_redirect_uri'), ORIGIN + '/');
  const plain = await setup(t);
  const p = await roundTrip(plain);
  assert.equal((await plain.post('/api/logout', {}, { cookie: p.session })).body.provider_logout, undefined);
});

test('under BASE_PATH the callback, the landing and the logout return carry the prefix, without OIDC_REDIRECT_URI', async t => {
  const h = await setup(t, { env: { BASE_PATH: '/gym/', OIDC_LOGOUT: '1' } });
  const r = await roundTrip(h);
  // The provider sends the browser back to the one path nginx forwards to the api.
  const auth = new URL(r.start.headers.get('location'));
  assert.equal(auth.searchParams.get('redirect_uri'), ORIGIN + '/gym/api/oidc/callback');
  assert.equal(r.status, 302);
  assert.ok(r.location.startsWith(ORIGIN + '/gym/?oidc=signed-in'), r.location);
  // The passkey origin has no path: config still names ORIGIN alone.
  assert.equal((await (await h.get('/api/config')).json()).oidc.webOrigin, ORIGIN);
  const out = await h.post('/api/logout', {}, { cookie: r.session });
  assert.equal(new URL(out.body.provider_logout).searchParams.get('post_logout_redirect_uri'), ORIGIN + '/gym/');
});

test('the callback is rate-limited per address', async t => {
  const h = await setup(t);
  let last;
  for (let i = 0; i < 32; i++) last = await h.get('/api/oidc/callback?state=x&code=y', { ip: '203.0.113.9' });
  assert.equal(new URL(last.headers.get('location'), 'http://x').searchParams.get('oidc-error'), 'throttled');
  // Another address is not paused.
  const other = await h.get('/api/oidc/callback?state=x&code=y', { ip: '203.0.113.10' });
  assert.equal(new URL(other.headers.get('location'), 'http://x').searchParams.get('oidc-error'), 'state');
});

test('without OIDC_* nothing changes: every route is a 404 and /api/config has no oidc', async t => {
  const h = await setup(t, { env: { OIDC_ISSUER: '', OIDC_CLIENT_ID: '' } });
  assert.equal((await h.get('/api/oidc/start')).status, 404);
  assert.equal((await h.get('/api/oidc/callback')).status, 404);
  assert.equal('oidc' in await (await h.get('/api/config')).json(), false);
});

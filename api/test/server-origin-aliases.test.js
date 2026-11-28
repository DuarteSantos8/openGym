/* ORIGIN_ALIASES in the origin check (csrfOk), real server.js in a child.

   Moving an instance from one address to another (a preview host to the production domain) means
   setting ORIGIN to the new one. The passkey RP, the sign-in redirect and the address /api/config
   advertises all follow ORIGIN, as they must. But sessions already held on the old address are
   still in people's browsers, and a browser that sends no Sec-Fetch-Site (Safari before 16.4, the
   app's iOS target is 15.5, or a proxy that strips it) is judged by its Origin header alone: every
   sync from the old address became a 403 at the moment ORIGIN changed.

   An alias keeps those sessions writing, and nothing more: Sec-Fetch-Site still decides when it is
   there, the sign-in routes stay on ORIGIN only (an alias is not a second front door), the refusal
   still names ORIGIN, and a hostile origin is refused as before. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { startMockOidc } from './mock-oidc.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'https://gym.example.com';
const OLD = 'https://old-preview.example.app';

function mintSession(uid) {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}

async function startServer(t, extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-aliases-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'u_mover', name: 'Mover', created: new Date().toISOString() }], creds: [], subs: [], invites: []
  }));
  const env = { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'gym.example.com', ...extraEnv };
  if (extraEnv.ORIGIN_ALIASES === undefined) delete env.ORIGIN_ALIASES;
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env });
  const h = { api: '', log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  return h;
}

const session = { Cookie: `__Host-gymsid=${mintSession('u_mover')}`, 'Content-Type': 'application/json' };
const push = (h, headers) => fetch(`${h.api}/api/data`, {
  method: 'PUT', headers: { ...session, ...headers },
  body: JSON.stringify({ state: { unit: 'kg', workouts: [], routines: [] } })
});

test('without an alias, a sync from the old address with no Sec-Fetch-Site is refused (the cutover break)', async t => {
  const h = await startServer(t);
  const r = await push(h, { Origin: OLD });
  assert.equal(r.status, 403);
  assert.deepEqual(await r.json(), { error: 'cross-origin request refused', code: 'origin-mismatch', expected: ORIGIN });
});

test('with the old address as an alias, that same sync is accepted', async t => {
  const h = await startServer(t, { ORIGIN_ALIASES: OLD + '/' });
  const r = await push(h, { Origin: OLD });
  assert.equal(r.status, 200, await r.clone().text());
  // ORIGIN itself is unchanged, of course.
  assert.equal((await push(h, { Origin: ORIGIN })).status, 200);
  assert.match(h.log, /ORIGIN_ALIASES: also accepting writes from https:\/\/old-preview\.example\.app/);
});

test('Sec-Fetch-Site still decides when it is there: an alias does not turn cross-site into same-origin', async t => {
  const h = await startServer(t, { ORIGIN_ALIASES: OLD });
  assert.equal((await push(h, { Origin: OLD, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await push(h, { Origin: OLD, 'Sec-Fetch-Site': 'same-site' })).status, 403);
});

test('a hostile origin is still refused, and the refusal still names ORIGIN', async t => {
  const h = await startServer(t, { ORIGIN_ALIASES: OLD });
  for (const origin of ['https://evil.test', 'https://old-preview.example.app.evil.test', 'http://old-preview.example.app', 'null']) {
    const r = await push(h, { Origin: origin });
    assert.equal(r.status, 403, origin);
    assert.equal((await r.json()).expected, ORIGIN);
  }
});

test('the sign-in routes stay on ORIGIN only: an alias is not a second front door', async t => {
  const h = await startServer(t, { ORIGIN_ALIASES: OLD, PASSWORD_LOGIN: '1' });
  for (const route of ['/api/login/options', '/api/register/options', '/api/login/password', '/api/device-link/options']) {
    const r = await fetch(h.api + route, { method: 'POST', headers: { Origin: OLD, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403, route);
    assert.equal((await r.json()).code, 'origin-mismatch', route);
  }
});

test('an entry that is not an exact origin is ignored, named in the log, and accepts nothing', async t => {
  const h = await startServer(t, { ORIGIN_ALIASES: '*, https://*.example.app, http://plain.example.app, https://old-preview.example.app/app' });
  assert.equal((await push(h, { Origin: 'https://anything.example.app' })).status, 403);
  assert.equal((await push(h, { Origin: 'http://plain.example.app' })).status, 403);
  assert.equal((await push(h, { Origin: OLD })).status, 403, 'an entry with a path is not that origin');
  assert.match(h.log, /ORIGIN_ALIASES ignores "\*"/);
  assert.match(h.log, /ORIGIN_ALIASES ignores "http:\/\/plain\.example\.app"/);
});

// The domain switch itself is ORIGIN, and nothing else follows an alias: the address the app is
// told to sign in on, the provider's redirect_uri and the host the flow cookie is bound to.
test('sign-in follows ORIGIN only: /api/config webOrigin and the OIDC redirect_uri ignore the alias', async t => {
  const mock = await startMockOidc();
  t.after(() => mock.close());
  const h = await startServer(t, {
    ORIGIN_ALIASES: OLD, OIDC_ISSUER: mock.issuer, OIDC_CLIENT_ID: mock.clientId, OIDC_CLIENT_SECRET: mock.clientSecret,
    OIDC_ONLY: '1', OIDC_LABEL: 'Test', INVITE_ONLY: '', ADMIN_UIDS: ''
  });
  const config = await (await fetch(`${h.api}/api/config`)).json();
  assert.equal(config.oidc.webOrigin, ORIGIN);
  assert.equal(JSON.stringify(config).includes('old-preview'), false, 'the alias is not advertised');
  const start = await fetch(`${h.api}/api/oidc/start`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get('location'));
  assert.equal(to.searchParams.get('redirect_uri'), ORIGIN + '/api/oidc/callback');
  assert.match(start.headers.getSetCookie().join('\n'), /^__Host-gymoidc=[^;]+; Path=\/;.*Secure; SameSite=Lax/m);
});

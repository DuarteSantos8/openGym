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

/* Review finding 3: the check above names four routes by hand. The exclusion is only as complete
   as the two Sets in server.js, so this test enumerates the routes table instead — every
   state-changing route key in the sources — and fires each one at the alias origin with no
   session. The property is the one the startup log claims ("signed-in sessions only"): from an
   alias, no route may answer a write without a session. A newly added route that opens one fails
   here without anyone remembering to extend a list. */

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

test('from an alias, no route in the routes table answers a write without a session', async t => {
  const mock = await startMockOidc();
  t.after(() => mock.close());
  // Every feature on that can be on here, so a feature-gated route cannot hide behind a 404.
  const h = await startServer(t, {
    ORIGIN_ALIASES: OLD, PASSWORD_LOGIN: '1', TRAINERS: '1', INTEGRATIONS: 'webhook',
    MCP: 'on', LIBRARY: 'on',
    OIDC_ISSUER: mock.issuer, OIDC_CLIENT_ID: mock.clientId, OIDC_CLIENT_SECRET: mock.clientSecret
  });
  const modules = [
    'api/server.js', 'api/oidc/routes.js', 'api/coach/routes.js', 'api/integrations/routes.js',
    'api/library/routes.js', 'api/library/moderation.js', 'api/trainers/routes.js',
    'api/trainers/dashboard-routes.js'
  ];
  const keys = new Set();
  for (const file of modules) {
    const src = fs.readFileSync(path.join(API, '..', file), 'utf8');
    for (const m of src.matchAll(/['"]((?:POST|PUT|PATCH|DELETE) \/api\/[^'"]+?)['"]/g)) keys.add(m[1]);
  }
  assert.ok(keys.size >= 80, `only ${keys.size} route keys found — the extraction went stale`);
  // What the origin check refuses on an alias, and which routes answer to a credential in the
  // body whatever the origin, are both decided by Sets in server.js — read them there, so a
  // route added to or removed from a Set moves with the code. The full sign-in surface is
  // pinned below as well: dropping one out of a Set must fail here, not silently pass.
  const serverSrc = fs.readFileSync(path.join(API, 'server.js'), 'utf8');
  const setOf = name => {
    const body = serverSrc.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`))[1];
    return new Set([...body.matchAll(/'([^']+)'/g)].map(m => m[1]));
  };
  const denied = new Set([...setOf('PASSKEY_ROUTES'), ...setOf('SIGN_IN_ROUTES')]);
  const credentialInBody = setOf('CSRF_EXEMPT');
  for (const key of [
    'POST /api/register/options', 'POST /api/register/verify', 'POST /api/login/options',
    'POST /api/login/verify', 'POST /api/login/password', 'POST /api/register/password',
    'POST /api/login/password-reset', 'POST /api/device-link/options', 'POST /api/device-link/verify'
  ]) assert.ok(denied.has(key), `${key} must stay refused on an alias`);
  assert.ok(credentialInBody.has('POST /api/pair/redeem'));
  // Routes that answer 2xx here without a session, each with a reason it acts on nothing:
  // POST /api/logout clears a cookie nobody proved they hold, and POST /api/oauth/revoke answers
  // RFC-7009 style — revoking a token the caller does not present is a no-op, nothing is revoked.
  const harmlessNoOp = new Set(['POST /api/logout', 'POST /api/oauth/revoke']);
  const open = [];
  for (const key of [...keys].sort()) {
    const [method, template] = key.split(' ');
    // Path parameters get values their route patterns accept (server.js maps the library's
    // s_<base32> item ids and the 64-hex media hashes onto their template keys).
    const url = h.api + template
      .replace(/\{[^}]+\}/g, m => /hash/i.test(m) ? 'a'.repeat(64) : /shared\/\{id\}/.test(template) && m === '{id}' ? 's_' + 'a'.repeat(16) : 'probe')
      .replace(/:[^/]+/g, 'probe');
    const r = await fetch(url, {
      method, headers: { Origin: OLD, 'Content-Type': 'application/json' }, body: '{}',
      redirect: 'manual'
    });
    const body = await r.arrayBuffer();
    assert.ok(body.byteLength >= 0);
    if (denied.has(key)) {
      // Refused at the origin check itself, before any handler could look at the body.
      if (r.status !== 403) open.push(`${key} -> ${r.status} (wanted 403 at the origin check)`);
    } else if (harmlessNoOp.has(key)) {
      if (r.status !== 200) open.push(`${key} -> ${r.status} (the no-op changed)`);
    } else if (credentialInBody.has(key)) {
      // Unauthenticated by design — the code/verifier in the body is the credential. The rule
      // is only that a body-less probe never gets a write or a redirect.
      if (r.status >= 200 && r.status < 400) open.push(`${key} -> ${r.status}`);
    } else if (r.status !== 401 && r.status !== 403) {
      // Anything but 401/403 means a handler ran without a session: a 400 is body validation
      // before the session check, a 404 a route the enabled features should have registered.
      open.push(`${key} -> ${r.status}`);
    }
  }
  assert.deepEqual(open, [], 'these routes misbehaved from an alias with no session');
  // The account routes with a password or passkey proof ride on a session and are reached from an
  // alias only with one (401 here, never a write). Refusing aliases on them outright is the
  // stricter hardening the review listed under "also consider", not the property above.
  for (const key of ['POST /api/account/passkeys/options', 'DELETE /api/account/passkeys', 'POST /api/account/device-link']) {
    assert.ok(!denied.has(key));
    const [method, template] = key.split(' ');
    const r = await fetch(h.api + template, { method, headers: { Origin: OLD, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 401, `${key} is session-guarded from an alias`);
    await r.arrayBuffer();
  }
});

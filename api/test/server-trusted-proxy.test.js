/* Which address the sign-in throttle counts behind the hosted topology (limitAddress in
   server.js, client-address.js). Real server.js in a child, as in server-password.test.js.

   The hosted API runs on Render, whose edge is Cloudflare. Cloudflare sets CF-Connecting-IP to the
   address that connected to it and refuses a request that brings its own (error 1000); X-Forwarded-For
   and X-Real-IP are passed on with whatever the client put in them, Cloudflare and Render's balancer
   only append. So TRUST_PROXY=cloudflare believes CF-Connecting-IP and nothing else. A browser's
   request reaches Cloudflare through whatever rewrites sit in front; a static /api rewrite
   overwrites X-Forwarded-For with the visitor and its egress is what connects to Cloudflare. The hop that injects TRUST_PROXY_SECRET is a reviewed server-side
   proxy reading it from its runtime environment (never a committed value, never the static
   /api rewrite — docs/next/CLOUD-SERVER.md); only a request that carries the secret gets its
   first X-Forwarded-For entry believed.

   Every server here allows 60 password-route requests a minute per address (AUTH_BURST), so 61 from
   one bucket is a 429 and a fresh bucket is a 400 for the empty body. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://localhost:8080';
const SECRET = crypto.randomBytes(32).toString('hex');

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-proxy-'));
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [], creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', PASSWORD_LOGIN: '1',
      TRUST_PROXY: '', TRUST_PROXY_SECRET: '', INVITE_ONLY: '', ADMIN_UIDS: '', AUDIT_LOG: '1', ...env
    }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.hit = async (headers = {}) => (await fetch(`${api}/api/login/password`, {
    method: 'POST', body: '{}',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...headers }
  })).status;
  // 61 requests, each with the headers `make(i)` gives it; the status of the last one.
  h.burst = async make => { let s; for (let i = 0; i < 61; i++) s = await h.hit(make(i)); return s; };
  return h;
}

// What Cloudflare in front of Render hands the API for a client at `client` that sent `sent`
// (Cloudflare appends the connecting address, Render's balancer appends Cloudflare's).
const viaCloudflare = (client, sent = {}) => ({
  ...sent, 'CF-Connecting-IP': client,
  'X-Forwarded-For': [sent['X-Forwarded-For'], client, '104.23.160.178'].filter(Boolean).join(', ')
});

test('TRUST_PROXY=cloudflare: two clients behind Cloudflare get two buckets', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare' });
  assert.equal(await h.burst(() => viaCloudflare('203.0.113.10')), 429);
  assert.equal(await h.hit(viaCloudflare('203.0.113.11')), 400);
  // An IPv6 client is still counted by its /64.
  assert.equal(await h.burst(i => viaCloudflare(`2001:db8:1:2::${i + 1}`)), 429);
  assert.equal(await h.hit(viaCloudflare('2001:db8:1:3::1')), 400);
});

test('TRUST_PROXY=cloudflare: a forged X-Forwarded-For or X-Real-IP neither picks nor resets a bucket', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare' });
  const forged = i => ({ 'X-Forwarded-For': `198.51.100.${i}`, 'X-Real-IP': `192.0.2.${i}` });
  assert.equal(await h.burst(i => viaCloudflare('203.0.113.20', forged(i))), 429);
  // Naming an untouched address, or the next client's, changes nothing for this client.
  assert.equal(await h.hit(viaCloudflare('203.0.113.20', { 'X-Forwarded-For': '203.0.113.21', 'X-Real-IP': '203.0.113.21' })), 429);
  // And the address it named still has its own whole budget.
  assert.equal(await h.hit(viaCloudflare('203.0.113.21')), 400);
});

test('TRUST_PROXY=cloudflare: a caller on the private network (no Cloudflare) is its socket', async t => {
  // The MCP service calls http://ironvane-api:10000 directly: no CF-Connecting-IP, and whatever
  // forwarding headers it sends are its own claim.
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare' });
  assert.equal(await h.burst(i => ({ 'X-Forwarded-For': `198.51.100.${i}`, 'X-Real-IP': `192.0.2.${i}` })), 429);
});

test('an unknown TRUST_PROXY value trusts no header, and says so at start', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudfare' });
  assert.equal(await h.burst(i => ({ 'CF-Connecting-IP': `203.0.113.${i}`, 'X-Forwarded-For': `198.51.100.${i}` })), 429);
  assert.match(h.log, /TRUST_PROXY "cloudfare"/);
});

// What arrives at the API when a reviewed server-side proxy has injected the secret, overwritten
// X-Forwarded-For with the visitor and connected to Cloudflare itself from `egress`.
const viaSecretProxy = (visitor, egress, secret = SECRET) => ({
  'X-Proxy-Secret': secret, 'CF-Connecting-IP': egress, 'X-Real-IP': visitor,
  'X-Forwarded-For': `${visitor}, ${egress}, 104.23.160.178`
});

test('TRUST_PROXY_SECRET: visitors who share one proxy egress get one bucket each', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare', TRUST_PROXY_SECRET: SECRET });
  assert.equal(await h.burst(() => viaSecretProxy('203.0.113.30', '3.1.2.3')), 429);
  assert.equal(await h.hit(viaSecretProxy('203.0.113.31', '3.1.2.3')), 400);
  // The egress address itself was not charged for them: a direct client there is untouched.
  assert.equal(await h.hit(viaCloudflare('3.1.2.3')), 400);
});

test('TRUST_PROXY_SECRET: without the right secret a forwarded visitor is a claim, not an address', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare', TRUST_PROXY_SECRET: SECRET });
  // A direct client dressing up as the secret proxy, with no secret, a wrong one, or the right
  // length of wrong: still counted as itself.
  const wrong = SECRET.replace(/./, c => c === 'a' ? 'b' : 'a');
  for (const secret of ['', 'guess', wrong]) {
    assert.equal(await h.burst(i => viaSecretProxy(`198.51.100.${i}`, '203.0.113.40', secret)), 429, `secret ${JSON.stringify(secret.slice(0, 8))}`);
    assert.equal(await h.hit(viaCloudflare('203.0.113.41')), 400);
  }
});

test('a TRUST_PROXY_SECRET shorter than 32 characters is refused, and says so at start', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare', TRUST_PROXY_SECRET: 'short' });
  assert.equal(await h.burst(i => viaSecretProxy(`198.51.100.${i}`, '203.0.113.50', 'short')), 429);
  assert.match(h.log, /TRUST_PROXY_SECRET/);
});

// T1 review gaps: the secret path must work in ANY TRUST_PROXY mode, survive dashboard whitespace,
// reject duplicated secret headers, and count a non-IP first X-Forwarded-For entry as 'unknown'
// rather than letting it pick a bucket.

test('TRUST_PROXY unset but TRUST_PROXY_SECRET set: the secret path still recognises the proxy', async t => {
  // A trailing newline in a dashboard field must not silently disable the proxy (review N2).
  const h = await startServer(t, { TRUST_PROXY_SECRET: `\n  ${SECRET}\n` });
  assert.equal(await h.burst(() => viaSecretProxy('203.0.113.60', '3.1.2.3')), 429);
  assert.equal(await h.hit(viaSecretProxy('203.0.113.61', '3.1.2.3')), 400);
});

test('the legacy value =1 keeps its long-standing behaviour: CF-Connecting-IP decides', async t => {
  const h = await startServer(t, { TRUST_PROXY: '1' });
  assert.equal(await h.burst(() => ({ 'CF-Connecting-IP': '203.0.113.70' })), 429);
  assert.equal(await h.hit({ 'CF-Connecting-IP': '203.0.113.71' }), 400);
});

test('the secret path: IPv6 and non-IP first X-Forwarded-For entries', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare', TRUST_PROXY_SECRET: SECRET });
  // An IPv6 visitor is counted by /64, exactly as in the Cloudflare path.
  assert.equal(await h.burst(i => viaSecretProxy(`2001:db8:2:1::${i + 1}`, '3.1.2.3')), 429);
  assert.equal(await h.hit(viaSecretProxy('2001:db8:2:2::1', '3.1.2.3')), 400);
  // A non-IP first entry is one shared 'unknown' bucket, never an attacker-chosen name.
  assert.equal(await h.burst(i => viaSecretProxy('evil.example', '3.1.2.3')), 429);
  assert.equal(await h.hit(viaSecretProxy('other.example', '3.1.2.3')), 429);
});

test('a duplicated X-Proxy-Secret header cannot smuggle the secret through', async t => {
  const h = await startServer(t, { TRUST_PROXY: 'cloudflare', TRUST_PROXY_SECRET: SECRET });
  // Node joins duplicate headers with ', ': the digest then matches nothing and the request
  // falls back to the Cloudflare bucket (the shared egress), not the claimed visitor.
  assert.equal(await h.burst(i => ({ ...viaSecretProxy(`198.51.100.${i}`, '3.1.2.3'), 'X-Proxy-Secret': `${SECRET}, ${SECRET}` })), 429);
});

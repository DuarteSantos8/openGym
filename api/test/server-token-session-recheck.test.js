/* A token is a credential that outlives the session that made it. POST /api/tokens checks the
   session, then awaits the body; a sign-out of every session (POST /api/logout/all) in between
   must leave the request refused and no token made, as PUT /api/data already does for a slow
   upload. Driven over a raw socket so the body can be held open while the sign-out lands. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const UID = 'u_tr_1';
const mint = (sv = 0) => { const p = `${UID}:${Date.now() + 86400000}:${sv}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); };

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-trecheck-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: UID, name: 'One', created: new Date().toISOString() }], creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'https://gym.example', RP_ID: 'gym.example', ACTIVITY_UPLOADS: 'on' },
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  return h;
}

// A POST with the body split in two; `between` runs while the server waits for the rest.
function slowPost(h, path, body, cookie, between) {
  const cut = 10;
  return new Promise(resolve => {
    let got = '';
    const s = net.connect(h.port, '127.0.0.1', async () => {
      s.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: gymsid=${cookie}\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n`);
      s.write(body.slice(0, cut));
      await between();
      s.write(body.slice(cut));
    });
    s.on('data', d => { got += d; if (/\r\n\r\n[\s\S]*\}/.test(got)) { s.destroy(); resolve(got); } });
    s.on('error', () => resolve(got));
    s.on('close', () => resolve(got));
  });
}
const statusOf = raw => Number(/^HTTP\/1\.1 (\d{3})/.exec(raw)?.[1]);

const TOKEN = JSON.stringify({ name: 'Script', scopes: { workouts: 'view' } });
const CALENDAR = JSON.stringify({ done: false });
const INBOX = JSON.stringify({ renew: false });   // longer than the 10 bytes sent first
const after = sv => ({ Cookie: `gymsid=${mint(sv)}`, 'Sec-Fetch-Site': 'same-origin' });

for (const [path, body, made] of [['/api/tokens', TOKEN, /"token":"/], ['/api/calendar', CALENDAR, /"url":"/], ['/api/inbox/address', INBOX, /"on":true/]]) {
  test(`${path}: a sign-out of every session while the body is in flight refuses the credential`, async t => {
    const h = await start(t);
    const cookie = mint();
    const raw = await slowPost(h, path, body, cookie, async () => {
      const r = await fetch(`${h.api}/api/logout/all`, { method: 'POST', headers: after(0) });
      assert.equal(r.status, 200);
    });
    assert.equal(statusOf(raw), 401, raw);
    // The sessions are on version 1 now; a cookie for it sees nothing made.
    const tokens = await (await fetch(`${h.api}/api/tokens`, { headers: after(1) })).json();
    assert.deepEqual(tokens.tokens, []);
    const cal = await (await fetch(`${h.api}/api/calendar`, { headers: after(1) })).json();
    assert.equal(cal.url ?? null, null, JSON.stringify(cal));
    const inbox = await (await fetch(`${h.api}/api/inbox`, { headers: after(1) })).json();
    assert.equal(inbox.address?.on, false, JSON.stringify(inbox));
  });

  test(`${path}: control, the same split request with the session kept makes it`, async t => {
    const h = await start(t);
    const raw = await slowPost(h, path, body, mint(), async () => {});
    assert.equal(statusOf(raw), 200, raw);
    assert.match(raw, made);
  });
}

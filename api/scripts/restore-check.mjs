// Proves that a copy of the server's data directory opens, before anyone relies on it as a backup.
//
//   node api/scripts/restore-check.mjs --data <restored> --live <api dir now live> --next <api dir to release>
//
// It never opens <restored> itself. It works on a throwaway copy, in three stages:
//   1. the live version starts on it, and every profile's training reads back as the file has it
//   2. the next version does the same, and saves one test workout
//   3. the live version again, as after a rollback: everything is still there, the test workout too
//
// The servers run with local-only.mjs, so no reminder or webhook in the data is sent, and with an
// environment of their own. It prints counts and yes or no, never a name, an id or a workout.
// Exit 0 passed, 1 failed, 2 could not run. Both api dirs need `npm ci --omit=dev` first.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareManifests, dataManifest } from './data-manifest.mjs';

const GUARD = new URL('./local-only.mjs', import.meta.url).href;
const ORIGIN = 'http://localhost:8080';
const PROBE = 'restore-check-probe';
// What the server keeps for itself in a document. Everything else belongs to the person.
const OWN = new Set(['_rev', '_ts', '_wid', '_wids', '_prior', '_unstamped', 'active']);

const records = v => (Array.isArray(v) ? v : []);
const training = (doc, { probe = true } = {}) => Object.fromEntries(Object.entries(doc || {})
  .filter(([k]) => !OWN.has(k))
  .map(([k, v]) => [k, k === 'workouts' && !probe ? records(v).filter(w => w?.id !== PROBE) : v]));
const stateName = uid => 'state-' + String(uid).replace(/[^a-zA-Z0-9_-]/g, '') + '.json';
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// The same signed session the server makes for itself, valid for ten minutes. It is made from the
// copy's secret, which is the real one: it stays in this process and is never printed.
function session(secret, user) {
  const payload = [user.id, Date.now() + 600000, user.sv || 0, 'b'].join(':');
  return payload + '.' + crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

async function start(apiDir, data, adminDir) {
  const env = { PORT: '0', DATA_DIR: data, ORIGIN, RP_ID: 'localhost', ADMIN_SOCKET_DIR: adminDir, NODE_ENV: 'production' };
  for (const k of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[k]) env[k] = process.env[k];
  const child = spawn(process.execPath, ['--import', GUARD, 'server.js'], { cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const stop = async () => {
    if (child.exitCode == null && child.signalCode == null) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    await exited;
    clearTimeout(timer);
  };
  const until = Date.now() + 30000;
  for (;;) {
    const port = /gym-api on :(\d+)/.exec(log)?.[1];
    if (port) return { api: `http://127.0.0.1:${port}`, stop, blocked: () => (log.match(/local-only: refused/g) || []).length };
    // The log can hold ids, so it is not printed.
    if (child.exitCode != null || Date.now() > until) { await stop(); throw new Error('the server did not start on the copy'); }
    await new Promise(r => setTimeout(r, 50));
  }
}

async function call(server, method, route, token, body) {
  const res = await fetch(server.api + route, {
    method, signal: AbortSignal.timeout(20000),
    headers: { Origin: ORIGIN, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

export async function restoreCheck({ data, live, next, say = () => {} }) {
  const before = dataManifest(data);
  if (!before.dbReadable) throw new Error('db.json is missing or cannot be read in the restored copy');
  for (const dir of [live, next]) if (!fs.existsSync(path.join(dir, 'server.js'))) throw new Error('an api directory has no server.js');
  if (!fs.existsSync(path.join(data, 'secret'))) throw new Error('the copy has no `secret` file, so nobody could stay signed in');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-check-'));   // 0700
  const problems = [];
  const stages = [];
  try {
    const work = path.join(root, 'data');
    fs.cpSync(data, work, { recursive: true });
    const secret = fs.readFileSync(path.join(work, 'secret'), 'utf8').trim();
    const users = records(readJson(path.join(work, 'db.json')).users);
    const original = new Map(users.map(u => {
      const f = path.join(work, stateName(u.id));
      return [u.id, fs.existsSync(f) ? readJson(f) : null];
    }));
    // A training file nobody owns is data that a restore would quietly leave unreachable.
    const owned = new Set(users.map(u => stateName(u.id)));
    const orphans = before.files.filter(f => /^state-[^/]+\.json$/.test(f.path) && !owned.has(f.path)).length;
    if (orphans) problems.push(`${orphans} training file(s) belong to no user`);
    const prober = users.find(u => !u.disabled && original.get(u.id));

    const stage = async (name, apiDir, { write = false, probe = false } = {}) => {
      const bad = text => problems.push(`${name}: ${text}`);
      const server = await start(apiDir, work, path.join(root, 'admin'));
      const seen = { stage: name, users: users.length, opened: 0, neverSynced: 0, disabled: 0, workouts: 0 };
      try {
        const health = await call(server, 'GET', '/api/health');
        if (health.status !== 200 || health.body?.ok !== true || health.body?.writable !== true) bad('health is not ok and writable');
        if ((await call(server, 'GET', '/api/data')).status !== 401) bad('training answers without a session');
        for (const u of users) {
          if (u.disabled) { seen.disabled++; continue; }
          const got = await call(server, 'GET', '/api/data', session(secret, u));
          const want = original.get(u.id);
          if (got.status !== 200) { bad(`a profile answered ${got.status}`); continue; }
          if (!want) { if (got.body.state) bad('a profile without training now has some'); else seen.neverSynced++; continue; }
          if (!isDeepStrictEqual(training(got.body.state, { probe: false }), training(want))) { bad('a profile does not match its file'); continue; }
          if (probe && u === prober && !records(got.body.state.workouts).some(w => w?.id === PROBE)) bad('the workout saved by the next version is gone');
          seen.opened++;
          seen.workouts += records(want.workouts).length;
        }
        if (write && prober) {
          const token = session(secret, prober);
          const cur = (await call(server, 'GET', '/api/data', token)).body;
          const day = '2020-01-01';
          const state = { ...cur.state, workouts: [...records(cur.state.workouts), { id: PROBE, d: day, name: 'Restore check', start: Date.parse(day), end: Date.parse(day) + 60000, entries: [] }] };
          const put = await call(server, 'PUT', '/api/data', token, { state, baseRev: cur.rev, baseWid: cur.state._wid, stamped: true });
          if (put.status !== 200) bad(`saving a workout answered ${put.status}`);
        }
      } finally { await server.stop(); }
      seen.outgoingBlocked = server.blocked();
      const after = dataManifest(work);
      if (after.counts.users !== before.counts.users) bad('the number of users changed');
      const lost = compareManifests(before, after).missing.length;
      if (lost) bad(`${lost} file(s) disappeared`);
      stages.push(seen);
      say(seen);
    };

    await stage('1 live version', live);
    await stage('2 next version', next, { write: true });
    await stage('3 live version after a rollback', live, { probe: true });
    if (!prober) problems.push('no profile has training, so opening a workout was not tested');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  if (!compareManifests(before, dataManifest(data)).equal) problems.push('the restored copy itself was changed');
  return { pass: problems.length === 0, counts: before.counts, stages, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };
  const [data, live, next] = ['data', 'live', 'next'].map(arg);
  if (!data || !live || !next) {
    console.error(`usage: node ${path.basename(fileURLToPath(import.meta.url))} --data <restored> --live <api dir> --next <api dir>`);
    process.exit(2);
  }
  try {
    const r = await restoreCheck({ data: path.resolve(data), live: path.resolve(live), next: path.resolve(next) });
    console.log(JSON.stringify(r, null, 2));
    console.log(r.pass ? 'PASS' : 'FAIL');
    process.exitCode = r.pass ? 0 : 1;
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}

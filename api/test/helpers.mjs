/* Shared scaffolding for the api tests.
 *
 * Every module under coach/ resolves DATA_DIR at import time (the same way server.js does),
 * so a test that wants its own data directory has to set the variable before the first
 * import. Hence dynamic imports everywhere below, and one helper that does it in the right
 * order. node:test runs each file in its own process, so one directory per file is enough.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* Tests never call models.dev. The api loads its model-window catalog in the background from
 * any server it spawns, and a test has no business downloading 7 MB from the internet (or
 * waiting on the request when the network is down). A test that exercises the catalog sets
 * COACH_MODELS_URL to its own URL (or calls refreshModelsCatalog with an injected fetch). */
process.env.COACH_MODELS_URL = process.env.COACH_MODELS_URL || 'off';

/* The port a spawned server.js actually bound.
 *
 * Never pick one for it. Opening a listener on 0, reading the port, closing it and handing the
 * number to a child that binds it a process start later leaves a window the kernel re-issues
 * ephemeral ports inside -- 8 repeats in 400 open/close rounds on this box -- and a dozen test
 * files spawn servers at once, so two draw the same number, one child loses the bind and dies,
 * and the other file's server answers on it: a different data dir, a db.json without the test's
 * user, and a 401 where the answer belongs. It cost one unreproducible failure before anyone
 * looked.
 *
 * So the child picks its own port (PORT=0) and says which on its boot line. That line cannot be
 * printed before the socket is bound, which makes it the readiness signal as well -- no polling
 * /api/health, and no waiting on a server that died at boot either.
 *
 * `tail` supplies whatever the caller has collected of the child's output, for the message.
 */
export function boundPort(child, tail = () => '') {
  return new Promise((resolve, reject) => {
    let seen = '';
    const give = setTimeout(() => reject(new Error(`server never announced a port:\n${tail() || seen}`)), 20000);
    const look = d => {
      seen += d;
      const m = /gym-api on :(\d+)/.exec(seen);
      if (!m) return;
      clearTimeout(give);
      child.stdout.off('data', look);
      resolve(+m[1]);
    };
    child.stdout.on('data', look);
    child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${tail() || seen}`)); });
  });
}

/* What a Windows checkout cannot test, said once and by name (#1570).
 *
 * Windows has no POSIX file modes: stat() reports 0o666 for any writable file and chmod cannot make
 * a directory read-only, so a mode assertion there fails for the platform, not for the code, and
 * buries a real failure among twenty. The server still asks for the modes; the checks run on
 * Linux and macOS (CI), and on Windows they are reported as not checked instead of failing. */
const WIN = process.platform === 'win32';

/** Asserts a file exists with these permission bits; on Windows only that it exists, and says so. */
export function assertMode(t, file, want, msg) {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  assert.ok(st, msg || `${file} exists`);
  if (WIN) { t.diagnostic(`mode of ${path.basename(file)} not checked: Windows has no POSIX file modes`); return; }
  assert.equal(st.mode & 0o777, want, msg);
}

/** A skip reason when a 0500 directory would still be writable (root, or Windows), else false. */
export const cannotDenyWrites = WIN ? 'Windows: chmod cannot make a directory read-only'
  : typeof process.getuid === 'function' && process.getuid() === 0 ? 'running as root: a 0500 directory is still writable'
  : false;

/** A skip reason where the server starts no admin socket (Windows, see admin-socket.js), else false. */
export const noAdminSocket = WIN ? 'Windows: the admin socket is a Unix socket, and the server does not start it there' : false;

export function tempData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-test-'));
  fs.writeFileSync(path.join(dir, 'secret'), 'a'.repeat(64), { mode: 0o600 });
  process.env.DATA_DIR = dir;
  return dir;
}

export function writeState(dir, uid, S) {
  fs.writeFileSync(path.join(dir, 'state-' + uid + '.json'), JSON.stringify(S));
}

/* Fixture dates that follow the calendar.
 *
 * The Coach reads a window that ends today (MAX_WEEKS back from now), so a literal fixture date
 * walks out of it one day and every review test reads an empty log: ten tests failed on
 * 2026-10-12 for no other reason than the date. D() moves a fixture date by whole weeks, the
 * same number for every date in a run, so the newest fixture day (FIXTURE_ANCHOR) lands in the
 * last seven days before today (UTC, as the payload's own dates are). Weekdays and the gaps
 * between fixture dates stay exactly as written, and nothing lands in the future.
 * Write fixtures as D('2026-07-20'), and assertions about them the same way. */
export const FIXTURE_ANCHOR = '2026-07-20';
const DAY_MS = 86400000;
const shiftWeeks = (() => {
  const today = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const anchor = Date.parse(FIXTURE_ANCHOR + 'T00:00:00Z');
  return Math.floor((today - DAY_MS - anchor) / (7 * DAY_MS));
})();
export function D(iso) {
  const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  return new Date(t + shiftWeeks * 7 * DAY_MS).toISOString().slice(0, 10) + String(iso).slice(10);
}

/** A profile that has consented and has some history — the usual starting point. */
export function sampleState(over = {}) {
  return {
    unit: 'kg', lang: 'en', effort: 'rpe', targetW: 80,
    coach: { consent: { agreedAt: new Date().toISOString(), version: 1 }, profile: { goal: 'muscle', daysPerWeek: 3, equipment: ['dumbbell'] } },
    routines: [{
      id: 'r1', name: 'Full body A', emoji: '💪', prog: 'linear',
      ex: [
        { id: '0001', sets: 3, reps: 10, mode: 'reps', weight: 20, prog: 'linear' },
        { id: '0007', sets: 3, sec: 45, mode: 'time' }
      ]
    }],
    week: { 1: 'r1', 3: 'r1', 5: 'r1' },
    dayPlan: {},
    exWeights: { '0001': { w: 20 } },
    bodyweight: [{ d: D('2026-07-01'), w: 78 }, { d: D('2026-07-20'), w: 78.5 }],
    customEx: [],
    workouts: [{
      id: 'w1', d: D('2026-07-20'), name: 'Full body A', start: 1000, end: 1000 + 45 * 60000, vol: 600, prs: [],
      entries: [{
        id: '0001', target: { sets: 3, reps: 10, weight: 20 },
        sets: [{ w: 20, r: 10, done: true, rpe: 9.5 }, { w: 20, r: 9, done: true, rpe: 10 }, { w: 20, r: 8, done: true, rpe: 10 }]
      }]
    }],
    ...over
  };
}

/* A software authenticator: a P-256 key that makes attestations ("none") and assertions the way
   a browser's would, for tests that need a passkey ceremony or a passkey step-up (proveOwner).
   `row(userId)` is its db.creds entry. */
const b64u = b => Buffer.from(b).toString('base64url');
const sha = b => crypto.createHash('sha256').update(b).digest();
// Just enough CBOR for an attestation object: a map of text keys to text, bytes or an empty map.
const cborHead = (major, n) => n < 24 ? Buffer.from([(major << 5) | n])
  : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
const cborText = s => Buffer.concat([cborHead(3, Buffer.byteLength(s)), Buffer.from(s)]);
const cborBytes = b => Buffer.concat([cborHead(2, b.length), b]);

export function softPasskey(ORIGIN = 'http://localhost:8080') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), Buffer.from(jwk.x, 'base64url'),
    Buffer.from([0x22, 0x58, 0x20]), Buffer.from(jwk.y, 'base64url')
  ]);
  const raw = crypto.randomBytes(16);
  const id = b64u(raw);
  let counter = 0;
  return {
    id,
    row: (userId, extra = {}) => ({ id, userId, publicKey: cose.toString('base64url'), counter: 0, transports: ['internal'], ...extra }),
    // What navigator.credentials.create() hands back, serialised the way lib/api.js does.
    attestation(challenge, { origin = ORIGIN } = {}) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }));
      const len = Buffer.from([raw.length >> 8, raw.length & 255]);
      const authData = Buffer.concat([sha('localhost'), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, raw, cose]);
      const attestationObject = Buffer.concat([
        Buffer.from([0xa3]), cborText('fmt'), cborText('none'), cborText('attStmt'), Buffer.from([0xa0]),
        cborText('authData'), cborBytes(authData)
      ]);
      return {
        id, rawId: id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
        response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal', 'hybrid'] }
      };
    },
    assertion(challenge, { origin = ORIGIN } = {}) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const c = Buffer.alloc(4); c.writeUInt32BE(++counter);
      const authData = Buffer.concat([sha('localhost'), Buffer.from([0x05]), c]);
      const signature = crypto.sign('sha256', Buffer.concat([authData, sha(clientDataJSON)]), privateKey);
      return {
        id, rawId: id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
        response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: null }
      };
    }
  };
}


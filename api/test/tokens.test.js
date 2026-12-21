/* tokens.js on its own: making, finding (constant time, every rule that ends a token), what a
   scope reads and what it may write. The routes are in server-tokens.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createToken, findToken, listTokens, revokeTokens, touchToken, scopedState, mergeScoped, cleanTokenScopes,
  sameHash, ScopeError, TOKENS_MAX, readCategories, classify, categoriesOf, DISPLAY, TOKEN_CATEGORY_IDS,
} from '../tokens.js';
import { SETTINGS } from '../settings-schema.js';

const user = (over = {}) => ({ id: 'u1', name: 'Ana', sv: 0, ...over });
const ownerOf = users => uid => users.find(u => u.id === uid) || null;

test('a token is shown once and stored only as its SHA-256', () => {
  const db = {};
  const { token, row } = createToken(db, user(), { name: 'Claude', scopes: { workouts: 'view' } });
  assert.match(token, /^ogt_[A-Za-z0-9_-]{43}$/);
  assert.equal(db.apiTokens.length, 1);
  assert.ok(!JSON.stringify(db).includes(token.slice(4)), 'db.json never holds the token');
  assert.match(row.h, /^[0-9a-f]{64}$/);
  assert.equal(row.hint, token.slice(4, 10));
  assert.deepEqual(row.scopes, { workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' });
  const listed = listTokens(db, user());
  assert.equal(listed.length, 1);
  assert.equal(listed[0].h, undefined, 'the list carries no hash');
});

test('scopes are capped and a token that sees nothing is refused', () => {
  assert.deepEqual(cleanTokenScopes({ notes: 'apply', workouts: 'suggest', plans: 'apply', admin: 'apply' }),
    { workouts: 'off', plans: 'apply', bodyweight: 'off', measurements: 'off', notes: 'view', settings: 'off' });
  assert.deepEqual(cleanTokenScopes({ settings: 'apply' }).settings, 'apply');
  assert.throws(() => createToken({}, user(), { scopes: {} }), e => e instanceof ScopeError && e.code === 'nothing-granted');
  assert.throws(() => createToken({}, user(), { scopes: { workouts: 'view' }, days: 5 }), e => e.code === 'bad-days');
  const db = {};
  for (let i = 0; i < TOKENS_MAX; i++) createToken(db, user(), { scopes: { workouts: 'view' } });
  assert.throws(() => createToken(db, user(), { scopes: { workouts: 'view' } }), e => e.code === 'too-many');
});

// The upload address (inbox-routes.js, ADR 0017) is a token that sees nothing: it only drops
// files into its own profile's inbox. Its kind is the one exception to "nothing granted", and it
// grants nothing even if scopes are sent for it.
test('an upload address token holds no scope; no other token may hold none', () => {
  const db = {};
  const { row } = createToken(db, user(), { name: 'Upload', scopes: { workouts: 'apply' }, days: 0, kind: 'inbox' });
  assert.equal(row.kind, 'inbox');
  assert.deepEqual(row.scopes, { workouts: 'off', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' });
  assert.equal(listTokens(db, user())[0].kind, 'inbox');
  assert.deepEqual(scopedState({ workouts: [1], unit: 'kg' }, row.scopes), {});
  assert.throws(() => createToken({}, user(), { scopes: {}, kind: 'calendar' }), e => e.code === 'nothing-granted');
  assert.throws(() => createToken({}, user(), { scopes: {}, kind: 'other' }), e => e.code === 'nothing-granted');
});

test('findToken: right token only, and every way a token ends', () => {
  const users = [user(), user({ id: 'u2', name: 'Bo' })];
  const db = {};
  const a = createToken(db, users[0], { scopes: { workouts: 'view' }, days: 7 }, 1000);
  const b = createToken(db, users[1], { scopes: { plans: 'apply' } }, 1000);
  assert.equal(findToken(db, a.token, ownerOf(users), 2000).userId, 'u1');
  assert.equal(findToken(db, b.token, ownerOf(users), 2000).userId, 'u2');
  // One character off, a session-shaped value, junk.
  const off = a.token.slice(0, -1) + (a.token.endsWith('A') ? 'B' : 'A');
  for (const bad of [off, a.token + 'x', 'ogt_', '', null, 42, 'u1:9999:0.mac', a.token.slice(4)]) {
    assert.equal(findToken(db, bad, ownerOf(users), 2000), null, String(bad));
  }
  // Expired (7 days).
  assert.equal(findToken(db, a.token, ownerOf(users), 1000 + 7 * 86400000), null);
  // Signed out everywhere: the session version moved.
  assert.equal(findToken(db, a.token, ownerOf([user({ sv: 1 }), users[1]]), 2000), null);
  assert.equal(listTokens(db, user({ sv: 1 }), 2000).length, 0, 'an ended token is not listed either');
  // Disabled, or deleted.
  assert.equal(findToken(db, a.token, ownerOf([user({ disabled: true }), users[1]]), 2000), null);
  assert.equal(findToken(db, a.token, ownerOf([users[1]]), 2000), null);
  // Revoked: one, then the rest of a profile's, never another profile's.
  assert.equal(revokeTokens(db, 'u1', a.row.id).length, 1);
  assert.equal(findToken(db, a.token, ownerOf(users), 2000), null);
  assert.equal(revokeTokens(db, 'u1').length, 0);
  assert.equal(findToken(db, b.token, ownerOf(users), 2000).userId, 'u2', "u1's revoke left u2's token alone");
});

test('the compare is constant time: crypto.timingSafeEqual over digests, never ===', () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tokens.js'), 'utf8');
  assert.match(src, /timingSafeEqual/);
  const body = src.slice(src.indexOf('export function findToken'), src.indexOf('export function touchToken'));
  assert.ok(!/\.h\s*===|===\s*h\b/.test(body), 'findToken never compares hashes with ===');
  assert.ok(/for \(const r of db\.apiTokens/.test(body) && !/\.find\(/.test(body), 'every row is compared, no early exit');
  const h = crypto.createHash('sha256').update('x').digest('hex');
  assert.equal(sameHash(h, h), true);
  assert.equal(sameHash(h, h.slice(0, 62) + '00'), false);
  assert.equal(sameHash(h, 'zz'), false);
  assert.equal(sameHash(undefined, h), false);
});

test('touchToken saves at most once a minute', () => {
  const row = { used: null };
  assert.equal(touchToken(row, 1000), true);
  assert.equal(touchToken(row, 30000), false);
  assert.equal(touchToken(row, 70000), true);
});

const doc = () => ({
  _rev: 4, _wid: 'w4', unit: 'kg', weekStart: 1,
  workouts: [{ id: 'w1', d: '2026-11-01', entries: [] }], exWeights: { '0001': { w: 20 } },
  routines: [{ id: 'r1', name: 'A', ex: [] }], week: { 1: 'r1' }, queue: null,
  bodyweight: [{ d: '2026-11-01', w: 80 }], targetW: 78,
  measurements: [{ d: '2026-11-01', waist: 80 }], dayNotes: { '2026-11-02': { text: 'sick' } },
  customEx: [{ id: 'c1', n: 'Mine' }],
  // `coach`: a leftover from the removed AI Coach (its conversation). No token may ever read it.
  dayPhotos: { abc: {} }, avatar: { hash: 'x' }, coach: { chat: [] }, active: { started: 1 },
  deleted: { workouts: { w0: 1 } }, edited: { unit: 1 }, _unstamped: {}, integrationsSeen: 1,
});

test('scopedState: a category reads its keys, the display settings ride along, the never list never does', () => {
  const S = doc();
  const w = scopedState(S, { workouts: 'view' });
  assert.ok(w.workouts && w.exWeights && w.customEx && w.unit === 'kg' && w._rev === 4);
  for (const k of ['routines', 'week', 'bodyweight', 'targetW', 'measurements', 'dayNotes']) assert.equal(k in w, false, k);
  for (const k of ['dayPhotos', 'avatar', 'coach', 'active', 'deleted', 'edited', '_unstamped', 'integrationsSeen']) assert.equal(k in w, false, k);
  const p = scopedState(S, { plans: 'apply' });
  assert.ok(p.routines && p.week && p.customEx && !p.workouts);
  const all = scopedState(S, { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view' });
  for (const k of ['dayPhotos', 'avatar', 'coach', 'active']) assert.equal(k in all, false, k);
  assert.deepEqual(scopedState(S, {}), {}, 'a token that holds nothing reads nothing, settings included');
  assert.deepEqual(readCategories({ workouts: 'view', plans: 'apply', notes: 'off' }), ['workouts', 'plans']);
});

test('scopedState: the display settings ride along with any readable category, and only with one', () => {
  // What the data inventory says: the display settings (the units, the week start and the rest of
  // the profile's preferences a read needs) come with any category a token may read, so a client
  // that reads workouts knows the units they are in. The token's categories are about the
  // profile's data, not about these.
  const S = { ...doc(), unit: 'kg', weekStart: 1, lang: 'pt', equipProfiles: { 'olympic barbell': 20 } };
  for (const scopes of [{ workouts: 'view' }, { plans: 'view' }, { bodyweight: 'view' }, { measurements: 'apply' }, { notes: 'view' }]) {
    const seen = scopedState(S, scopes);
    assert.equal(seen.unit, 'kg', 'the units come along: ' + JSON.stringify(scopes));
    assert.equal(seen.weekStart, 1, 'and the week start: ' + JSON.stringify(scopes));
    // The language is not one of them: it is a setting, and a setting is the person's to
    // grant. A token that may read the workouts does not read the language (the token
    // settings test in server-token-settings.test.js says the same).
    assert.equal('lang' in seen, false, 'the language does not: ' + JSON.stringify(scopes));
  }
  // A token that may read no category reads nothing, the display settings included.
  assert.deepEqual(scopedState(S, { workouts: 'off' }), {}, 'a token that holds nothing reads nothing, settings included');
  assert.deepEqual(scopedState(S, {}), {});
  // And the display settings are never writable by a token.
  assert.throws(() => mergeScoped(S, { unit: 'lb' }, { workouts: 'view' }), e => e.code === 'scope');
  assert.throws(() => mergeScoped(S, { weekStart: 3 }, { plans: 'apply' }), e => e.code === 'scope');
});

test('scopedState: shoes and kit (gear, R13) go with the workout history, never with a plans-only token', () => {
  const S = { ...doc(), gear: { g1: { name: 'Pegasus', kind: 'shoes', _ts: 1 } } };
  assert.equal('gear' in scopedState(S, { plans: 'apply', bodyweight: 'view' }), false);
  assert.deepEqual(scopedState(S, { workouts: 'view' }).gear, S.gear);
  assert.throws(() => mergeScoped(S, { gear: {} }, { plans: 'apply' }), e => e.code === 'scope');
  assert.throws(() => mergeScoped(S, { gear: {} }, { workouts: 'view' }), e => e.code === 'scope');
  const { next, touched } = mergeScoped(S, { gear: { ...S.gear, g2: { name: 'Bike', kind: 'bike', _ts: 2 } } }, { workouts: 'apply' });
  assert.equal(next.gear.g2.name, 'Bike');
  assert.deepEqual(touched, ['workouts']);
});

test('scopedState: the activity level (N16) is a body fact like height', () => {
  const S = { ...doc(), activityLevel: 'moderate' };
  assert.equal('activityLevel' in scopedState(S, { plans: 'view' }), false);
  assert.equal(scopedState(S, { bodyweight: 'view' }).activityLevel, 'moderate');
  assert.equal(scopedState(S, { measurements: 'view' }).activityLevel, 'moderate');
});

test('scopedState: own sounds never, body facts only with body weight or measurements (v1.4.5)', () => {
  const S = { ...doc(), sounds: [{ id: 's1', name: 'mine', m: { hash: 'a'.repeat(64) } }], heightCm: 181, birthYear: 1990, sex: 'female' };
  const plans = scopedState(S, { plans: 'view' });
  for (const k of ['sounds', 'heightCm', 'birthYear', 'sex']) assert.equal(k in plans, false, k);
  const bw = scopedState(S, { bodyweight: 'view' });
  assert.equal(bw.heightCm, 181); assert.equal(bw.sex, 'female'); assert.equal('sounds' in bw, false);
  assert.equal(scopedState(S, { measurements: 'view' }).birthYear, 1990);
  assert.throws(() => mergeScoped(S, { sounds: [] }, { workouts: 'apply' }), e => e.code === 'scope');
});

test('mergeScoped: writes what it may, ignores what it read back unchanged, refuses the rest', () => {
  const S = doc();
  const scopes = { workouts: 'apply', plans: 'view' };
  const sent = scopedState(S, scopes);
  sent.workouts = [...sent.workouts, { id: 'w2', d: '2026-11-03', entries: [] }];
  const { next, touched } = mergeScoped(S, sent, scopes);
  assert.equal(next.workouts.length, 2);
  assert.deepEqual(touched, ['workouts']);
  assert.deepEqual(next.dayPhotos, S.dayPhotos, 'what the token never saw stays as stored');
  assert.deepEqual(next.coach, S.coach);
  assert.equal(S.workouts.length, 1, 'the stored copy is not touched');
  // A key it may only see, changed: refused.
  assert.throws(() => mergeScoped(S, { ...sent, routines: [] }, scopes), e => e.status === 403 && e.code === 'scope');
  // A setting: read only.
  assert.throws(() => mergeScoped(S, { unit: 'lb' }, scopes), e => e.code === 'scope');
  // A key it could never read, even sent "unchanged".
  assert.throws(() => mergeScoped(S, { dayPhotos: S.dayPhotos }, scopes), e => e.code === 'scope');
  assert.throws(() => mergeScoped(S, { bodyweight: S.bodyweight }, scopes), e => e.code === 'scope');
  // Bookkeeping is the server's.
  assert.deepEqual(mergeScoped(S, { _rev: 99, _wid: 'x' }, scopes).touched, []);
  // A view-only token writes nothing at all.
  assert.throws(() => mergeScoped(S, { workouts: [] }, { workouts: 'view' }), e => e.code === 'scope');
  // customEx with plans at apply but workouts only at view.
  const r = mergeScoped(S, { customEx: [] }, { plans: 'apply', workouts: 'view' });
  assert.deepEqual(r.touched, ['plans']);
  assert.throws(() => mergeScoped(S, [], scopes), e => e.code === 'bad-state');
  // Keys every object inherits name no category: refused like any other, never a crash.
  for (const k of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.throws(() => mergeScoped(S, JSON.parse(`{"${k}": {"polluted": 1}}`), scopes), e => e.code === 'scope', k);
  }
  assert.equal({}.polluted, undefined);
  // An own key named constructor is a setting: read with settings:view only (it used to ride along
  // with any view; settings are their own category now).
  assert.equal(Object.hasOwn(scopedState({ constructor: 1, workouts: [] }, scopes), 'constructor'), false);
  assert.equal(Object.hasOwn(scopedState({ constructor: 1, workouts: [] }, { settings: 'view' }), 'constructor'), true);
  // With settings:apply they are settings nobody may write: 400 bad-setting, still never a crash.
  for (const k of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.throws(() => mergeScoped(S, JSON.parse(`{"${k}": {"polluted": 1}}`), { settings: 'apply' }), e => e.status === 400 && e.code === 'bad-setting', k);
  }
  assert.equal({}.polluted, undefined);
});

test('at the limit an evictable token makes room (the least recently used), others never', async () => {
  const { createToken, TOKENS_MAX } = await import('../tokens.js');
  const db = { apiTokens: [] };
  const user = { id: 'u1', sv: 0 };
  for (let i = 0; i < TOKENS_MAX; i++) {
    const { row } = createToken(db, user, { name: 'n' + i, scopes: { workouts: 'view' } }, 1000 + i);
    if (i < 3) { row.connector = { assistant: 'claude' }; row.used = 5000 - i; }
  }
  assert.throws(() => createToken(db, user, { name: 'x', scopes: { workouts: 'view' } }, 9000), /at most/);
  createToken(db, user, { name: 'x', scopes: { workouts: 'view' }, evict: r => !!r.connector }, 9000);
  assert.equal(db.apiTokens.length, TOKENS_MAX);
  assert.ok(!db.apiTokens.some(r => r.name === 'n2'), 'the connector used longest ago went');
});

test('a connector access token past aexp is not found; rotateToken changes the value on the same row', async () => {
  const { createToken, findToken, rotateToken } = await import('../tokens.js');
  const db = { apiTokens: [] };
  const user = { id: 'u1', sv: 0 };
  const { token, row } = createToken(db, user, { name: 'c', scopes: { workouts: 'view' } }, 1000);
  row.aexp = 5000;
  assert.equal(findToken(db, token, () => user, 4000), row);
  assert.equal(findToken(db, token, () => user, 6000), null);
  row.aexp = null;
  const next = rotateToken(row);
  assert.equal(findToken(db, token, () => user, 6000), null);
  assert.equal(findToken(db, next, () => user, 6000), row);
});

/* ---------- the settings category (PLAN A): classification ---------- */

test('every key is classified: data by category, settings their own, the display few for any reader, never the private ones', () => {
  const want = {
    workouts: 'workouts', routines: 'plans', bodyweight: 'bodyweight', customEx: 'workouts+plans',
    // Reclassified (PLAN A): health readings are measurements; history bookkeeping reads with
    // workouts and is never written; reset and unit markers are bookkeeping. Membership codes and
    // the last card shown are personal data, never a token's (security review L1).
    vitals: 'measurements', replaceLineage: 'read-only:workouts', replaceConflicts: 'read-only:workouts',
    resetAt: 'book', resetIds: 'book', unitSet: 'book', routineOrder: 'book', _rev: 'book',
    gymCards: 'never', lastGymCardId: 'never', hints: 'setting', theme: 'setting', restSec: 'setting', lang: 'setting',
    unit: 'display', measureUnit: 'display', weekStart: 'display', plates: 'display', modules: 'display', reminder: 'display',
    // Never handed to any token.
    foodLog: 'never', nutritionEntries: 'never', hydrationEntries: 'never', importedActivities: 'never', providerLinks: 'never',
    waterGoalMl: 'never', foodTargetKcal: 'never', foodFavourites: 'never', dayPhotos: 'never', coach: 'never', active: 'never',
    sounds: 'never', integrations: 'never', deleted: 'never', edited: 'never',
  };
  for (const [k, c] of Object.entries(want)) assert.equal(classify(k), c, k);
  assert.deepEqual(categoriesOf('restSec'), ['settings']);
  assert.deepEqual(categoriesOf('unit'), ['settings']);
  assert.deepEqual(categoriesOf('replaceLineage'), []);
  assert.ok(TOKEN_CATEGORY_IDS.includes('settings'));
  // Every setting a token may write is classed as a setting, never data or never.
  for (const k of Object.keys(SETTINGS)) assert.ok(['setting', 'display'].includes(classify(k)), k);
  for (const k of DISPLAY) assert.equal(classify(k), 'display', k);
});

test('settings are read with settings:view; the display settings with any view; nothing with none', () => {
  const S = { ...doc(), theme: 'dark', restSec: 90, gymCards: [{ id: 'g' }], vitals: { rhr: [] }, replaceLineage: { a: 'b' }, resetAt: 5, foodLog: [{}], providerLinks: {} };
  const w = scopedState(S, { workouts: 'view' });
  assert.equal(w.unit, 'kg'); assert.equal(w.weekStart, 1);
  for (const k of ['theme', 'restSec', 'gymCards', 'vitals', 'foodLog', 'providerLinks']) assert.equal(k in w, false, k);
  assert.deepEqual(w.replaceLineage, { a: 'b' }, 'read with workouts');
  assert.equal(w.resetAt, 5, 'bookkeeping reads along');
  const st = scopedState(S, { settings: 'view' });
  assert.equal(st.theme, 'dark'); assert.equal(st.restSec, 90); assert.equal(st.unit, 'kg');
  for (const k of ['workouts', 'vitals', 'replaceLineage', 'foodLog', 'dayPhotos', 'coach', 'gymCards']) assert.equal(k in st, false, k);
  assert.ok(scopedState(S, { measurements: 'view' }).vitals, 'vitals are measurements');
  assert.equal('vitals' in scopedState(S, { bodyweight: 'view' }), false);
  const full = scopedState(S, Object.fromEntries(TOKEN_CATEGORY_IDS.map(id => [id, 'apply'])));
  for (const k of ['foodLog', 'providerLinks', 'dayPhotos', 'avatar', 'coach', 'active', 'deleted', 'edited', 'gymCards']) assert.equal(k in full, false, k);
});

test('the length unit for measurements is read with any category and changed only with settings:apply', () => {
  // Without it a kg profile that measures in inches reads as centimetres, and 32 (in) is stored as 32 cm.
  const S = { ...doc(), theme: 'dark', unit: 'kg', measureUnit: 'in', measurements: [{ d: '2026-11-01', waist: 81.3 }] };
  const read = scopedState(S, { measurements: 'view' });
  assert.equal(read.measureUnit, 'in');
  assert.equal('theme' in read, false, 'the other settings still need settings:view');
  assert.equal('measureUnit' in scopedState(S, {}), false, 'nothing without a grant');
  // Sent back as it was read it is no change; changed, it is the 403 of any setting.
  assert.deepEqual(mergeScoped(S, read, { measurements: 'apply' }).keys, []);
  for (const scopes of [{ measurements: 'apply' }, { measurements: 'apply', settings: 'view' }]) {
    for (const v of ['cm', null]) assert.throws(() => mergeScoped(S, { measureUnit: v }, scopes), e => e.status === 403 && e.code === 'scope');
  }
  const r = mergeScoped(S, { measureUnit: 'cm' }, { settings: 'apply' });
  assert.equal(r.next.measureUnit, 'cm');
  assert.deepEqual(r.touched, ['settings']);
  assert.throws(() => mergeScoped(S, { measureUnit: 'ft' }, { settings: 'apply' }), e => e.status === 400 && e.code === 'bad-setting' && e.key === 'measureUnit');
});

// Codex review on #287: Plans/Workouts without Settings kept bandEx but dropped bands; preview_session
// then could not climb bands (bandClimbReps / seedBands need S.bands) and predicted one rep more.
test('the resistance-band inventory is read with any category and never written through a token', () => {
  assert.equal(classify('bands'), 'display');
  assert.ok(DISPLAY.has('bands'));
  const bands = [{ id: 'r', name: 'Red', color: '#eb5757', kg: 10 }, { id: 'g', name: 'Green', color: '#27ae60', kg: 15 }];
  const S = { ...doc(), theme: 'dark', bandEx: { '0005': true }, bands };
  for (const scopes of [{ workouts: 'view' }, { plans: 'view' }, { workouts: 'view', plans: 'view' }]) {
    const read = scopedState(S, scopes);
    assert.deepEqual(read.bands, bands, JSON.stringify(scopes));
    assert.deepEqual(read.bandEx, { '0005': true });
    assert.equal('theme' in read, false, 'other settings still need settings:view');
  }
  assert.equal('bands' in scopedState(S, {}), false, 'nothing without a grant');
  // Inventory is edited in the app; a token with settings:apply still may not change it.
  assert.throws(() => mergeScoped(S, { bands: [] }, { settings: 'apply' }), e => e.status === 400 && e.code === 'bad-setting' && e.key === 'bands');
  assert.throws(() => mergeScoped(S, { bands: [] }, { workouts: 'apply', plans: 'apply' }), e => e.status === 403 && e.code === 'scope');
});

test('settings are written with settings:apply, checked against the schema first', () => {
  const S = { ...doc(), theme: 'dark', restSec: 90, gymCards: [] };
  const apply = { settings: 'apply' };
  const r = mergeScoped(S, { theme: 'light', restSec: 120 }, apply);
  assert.equal(r.next.theme, 'light'); assert.equal(r.next.restSec, 120);
  assert.deepEqual(r.touched, ['settings']);
  assert.deepEqual(r.keys, ['theme', 'restSec']);
  // A display setting is a setting like the others.
  assert.equal(mergeScoped(S, { weekStart: 0 }, apply).next.weekStart, 0);
  // Without settings:apply: refused as before.
  assert.throws(() => mergeScoped(S, { theme: 'light' }, { settings: 'view' }), e => e.status === 403 && e.code === 'scope');
  assert.throws(() => mergeScoped(S, { weekStart: 0 }, { workouts: 'apply' }), e => e.code === 'scope');
  // A value outside the range, a read-only setting, an unknown key: 400 bad-setting naming the key.
  for (const [k, v] of [['restSec', 5000], ['theme', 'pink'], ['unit', 'lb'], ['made_up', 1]]) {
    assert.throws(() => mergeScoped(S, { [k]: v }, apply), e => e.status === 400 && e.code === 'bad-setting' && e.key === k, k);
  }
  // Membership codes are no token's to see, so changing them is the 403 of any key it cannot see.
  assert.throws(() => mergeScoped(S, { gymCards: [{ id: 'x' }] }, apply), e => e.status === 403 && e.code === 'scope');
  // One bad key and nothing is merged (the whole write is refused).
  assert.throws(() => mergeScoped(S, { theme: 'light', restSec: -1 }, apply), e => e.key === 'restSec');
  assert.equal(S.theme, 'dark');
  // A setting sent back unchanged is not a write, even read-only ones.
  assert.deepEqual(mergeScoped(S, { unit: 'kg', theme: 'dark' }, apply).keys, []);
  // Read-only data and bookkeeping are never written, with any scope.
  const all = Object.fromEntries(TOKEN_CATEGORY_IDS.map(id => [id, 'apply']));
  assert.throws(() => mergeScoped({ ...S, replaceLineage: {} }, { replaceLineage: { a: 'b' } }, all), e => e.code === 'scope');
  assert.deepEqual(mergeScoped(S, { resetAt: 9, unitSet: 1 }, all).keys, [], 'bookkeeping is ignored');
  assert.throws(() => mergeScoped(S, { foodLog: [] }, all), e => e.code === 'scope');
  // vitals with measurements:apply, in the shape the app stores (lib/health-records.js: a day each);
  // any other shape is the 400 of its schema (measurements-schema.js validateVitals).
  assert.deepEqual(mergeScoped(S, { vitals: { '2026-11-01': { rhr: 55 } } }, { measurements: 'apply' }).touched, ['measurements']);
  assert.throws(() => mergeScoped(S, { vitals: { rhr: [] } }, { measurements: 'apply' }), e => e.status === 400 && e.code === 'bad-data' && e.key === 'vitals');
  // The checks across keys see the write as a whole: a field of your own leaves with its readings.
  const M = { customMeasurements: [{ id: 'm', name: 'Muscle', enabled: true, unit: 'kg' }], measurements: [{ d: '2026-11-01', other: [{ id: 'm', name: 'Muscle', value: 40, unit: 'kg' }] }] };
  assert.throws(() => mergeScoped(M, { customMeasurements: [] }, { measurements: 'apply' }), e => e.code === 'bad-data' && e.key === 'customMeasurements');
  assert.deepEqual(mergeScoped(M, { customMeasurements: [], measurements: [{ d: '2026-11-01', other: [] }] }, { measurements: 'apply' }).keys, ['customMeasurements', 'measurements']);
  assert.deepEqual(mergeScoped(M, { measurements: [{ d: '2026-11-01', other: [] }], customMeasurements: [] }, { measurements: 'apply' }).keys, ['measurements', 'customMeasurements']);
});

test('plan previews see the density timer without permission to edit settings', () => {
  const S = { ...doc(), restSec: 60, theme: 'dark' };
  for (const scopes of [{ plans: 'view' }, { plans: 'apply', workouts: 'view' }]) {
    const preview = scopedState(S, scopes);
    assert.equal(preview.restSec, 60);
    assert.equal('theme' in preview, false);
    assert.deepEqual(mergeScoped(S, { restSec: 60 }, scopes).keys, []);
    assert.throws(() => mergeScoped(S, { restSec: 75 }, scopes), e => e.status === 403 && e.code === 'scope');
  }
  assert.equal('restSec' in scopedState(S, { measurements: 'view' }), false);
  assert.equal('restSec' in scopedState(S, {}), false);
});

test('token vitals synchronize changed and cleared days while preserving unedited clocks', () => {
  const future = Date.now() + 60000;
  const first = '2026-11-01', removed = '2026-11-02', kept = '2026-11-03', added = '2026-11-04';
  const S = { vitals: {
    [first]: { rhr: 55, _ts: future }, [removed]: { steps: 400, _ts: future },
    [kept]: { sleepMin: 420, _ts: 100 },
  } };
  const sent = { vitals: { [first]: { rhr: 60 }, [kept]: { sleepMin: 420 }, [added]: { hrv: 20, _ts: 1 } } };
  const scopes = { measurements: 'apply' };
  const result = mergeScoped(S, sent, scopes);
  assert.deepEqual(result.keys, ['vitals']);
  assert.deepEqual(result.next.vitals[first], { rhr: 60, _ts: future + 1 });
  assert.deepEqual(result.next.vitals[removed], { _ts: future + 1 });
  assert.deepEqual(result.next.vitals[kept], S.vitals[kept]);
  assert.ok(result.next.vitals[added]._ts > 1);
  assert.deepEqual(mergeScoped(result.next, sent, scopes).keys, []);
  assert.deepEqual(S.vitals[first], { rhr: 55, _ts: future });
});

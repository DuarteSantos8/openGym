/* settings-schema.js: what a token at settings:apply may change, and how a value is checked
   before the server merges it. That the schema matches the app's own defaults and lists is
   frontend/src/store/settings-schema.test.js (it needs the store). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS, READ_ONLY_SETTINGS, validateSetting, isWritableSetting, settingsSchema, MODULE_IDS, absentValue } from '../settings-schema.js';

const ok = (k, v, prev) => assert.deepEqual(validateSetting(k, v, prev), { ok: true }, `${k} = ${JSON.stringify(v)}`);
const no = (k, v, prev) => { const r = validateSetting(k, v, prev); assert.equal(r.ok, false, `${k} = ${JSON.stringify(v)}`); assert.ok(r.reason); return r.reason; };

test('writable and read-only are apart, and every writable key has a label and a group', () => {
  for (const [k, s] of Object.entries(SETTINGS)) {
    assert.equal(Object.hasOwn(READ_ONLY_SETTINGS, k), false, k);
    assert.ok(s.label && s.group && s.type, k);
  }
  for (const k of ['unit', 'activeEquipId', 'equipProfiles', 'vitalsLocal', 'gymCards', 'plates', 'favEx']) {
    assert.equal(isWritableSetting(k), false, k);
    assert.match(no(k, null), /^read-only/);
  }
  // Never a setting: data keys, the removed Coach, anything inherited from Object.
  for (const k of ['workouts', 'routines', 'coach', 'dayPhotos', '__proto__', 'constructor', 'toString']) assert.equal(isWritableSetting(k), false, k);
  assert.match(no('made_up', 1), /read-only: Not a setting/);
});

test('numbers: whole and within range', () => {
  ok('restSec', 0); ok('restSec', 900); ok('restSec', 120);
  no('restSec', -1); no('restSec', 901); no('restSec', 90.5); no('restSec', '90'); no('restSec', null);
  ok('restPauseSec', 5); no('restPauseSec', 4); no('restPauseSec', 301);
  ok('weekStart', 0); ok('weekStart', 1); no('weekStart', 2); no('weekStart', '1');
  ok('wdec', 2); no('wdec', 3);
});

test('choices, booleans and the values that may be null', () => {
  ok('theme', 'system'); no('theme', 'pink');
  ok('lang', 'pt-BR'); ok('lang', 'de-CH'); no('lang', 'xx'); no('lang', 'EN');
  ok('accent', 'sky'); no('accent', 'custom'); no('accent', 'url(x)');
  ok('effort', null); ok('effort', 'rpe'); no('effort', 'hard');
  ok('speedUnit', null); ok('speedUnit', 'mph'); no('speedUnit', 'knots');
  ok('measureUnit', 'in'); no('theme', null);
  ok('sound', false); no('sound', 'yes'); no('sound', 0);
  ok('progDefault', 'double'); no('progDefault', 'time'); no('progDefault', 'magic');
  ok('workoutView', 'focus'); ok('gifSize', 'mini'); no('gifSize', 'small');
});

test('objects: only known fields, each checked; a stored field this version does not know may stay as it is', () => {
  const R = { on: true, time: '07:30', tz: 'Europe/Zurich', nudge: true, tone: 'drill' };
  ok('reminder', R);
  ok('reminder', { on: false });
  no('reminder', { ...R, time: '24:00' });
  no('reminder', { ...R, time: '7:30' });
  no('reminder', { ...R, tz: 'Not/AZone' });
  no('reminder', { ...R, tz: '../etc' });
  ok('reminder', { ...R, tz: null });
  no('reminder', { ...R, tone: 'rude' });
  no('reminder', { ...R, extra: 1 });
  ok('reminder', { ...R, extra: 1 }, { extra: 1 });
  no('reminder', { ...R, extra: 2 }, { extra: 1 });
  no('reminder', 'on');
  no('reminder', []);
});

test('flags: wc and modules by their own ids, never the Coach; per-language flags by language', () => {
  ok('wc', { steppers: false, swipeSets: true });
  no('wc', { steppers: 'no' });
  no('wc', { laser: true });
  ok('modules', { nutrition: true, seasonal: false });
  assert.equal(MODULE_IDS.includes('coach'), false);
  no('modules', { coach: true });
  // A module a newer app knows, or a leftover, is kept as stored but never switched.
  ok('modules', { coach: false, body: true }, { coach: false });
  no('modules', { coach: true, body: true }, { coach: false });
  ok('enParens', { de: false, it: true }); no('enParens', { klingon: true }); no('enOnly', { de: 1 });
  ok('shareHide', ['hr', 'logo']); no('shareHide', ['hr', 'hr']); no('shareHide', ['nope']); no('shareHide', 'hr');
});

test('settingsSchema is plain JSON with the writable keys, the read-only reasons and the rule for the rest', () => {
  const s = settingsSchema();
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.deepEqual(Object.keys(s.writable), Object.keys(SETTINGS));
  assert.equal(s.readOnly.unit, READ_ONLY_SETTINGS.unit);
  assert.ok(s.other);
  assert.deepEqual(absentValue('modules'), {});
  assert.equal(absentValue('restSec'), undefined, 'a DEF key has its default in DEF');
});

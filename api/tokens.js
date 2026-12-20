/* Scoped access tokens (docs/API_TOKENS.md): a key a person makes in Settings for one program
 * (an AI client over MCP, a planner, a script) that reaches only what they ticked, never more
 * than the profile itself may do, and nothing outside that profile.
 *
 *   createToken(db, user, { name, scopes, days })   → { token, row }  (the token is shown once)
 *   findToken(db, token, ownerOf)                   → row or null, compared in constant time
 *   scopedState(S, scopes)                          → the part of a document a token may read
 *   mergeScoped(cur, sent, scopes)                  → the stored document with the token's write in it,
 *                                                     or a ScopeError naming the first key it may not write
 *
 * A token is `ogt_` and 256 random bits. Only its SHA-256 is stored (`db.apiTokens[].h`), so a
 * copy of db.json holds nothing that works. Like a watch link it carries the account's session
 * version: "sign out everywhere", a new password, a disabled or deleted account end it with every
 * session. It never stands in for a session: readSession() does not know it, so no route but the
 * token routes in server.js answers to it, and none of those is an admin, trainer or account route.
 *
 * Scopes use the categories of trainer sharing (trainers/scopes.js), each `off`, `view` or `apply`
 * (no `suggest`: a program has nobody to ask). What a category covers in the document is
 * KEY_CATEGORY below. A key no category names is a setting, in the `settings` category: read with
 * settings:view, written with settings:apply and only when api/settings-schema.js knows the key
 * and the value passes its check (else a 400 `bad-setting`). The few settings the read tools need
 * to show anything at all (units, week start, the equipment that rounds a weight: DISPLAY) are
 * read by any token that reads anything. A few data keys are read with their category and never
 * written (READ_ONLY_DATA); the server's own bookkeeping (BOOK) is read along and never written;
 * the keys in NEVER are not handed to any token at all. */
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validateSetting, PRIVATE_SETTINGS } from './settings-schema.js';
import {
  validateMeasurements, validateCustomMeasurements, validateMeasurementEnabled, validateVitals,
  validateHeightCm, validateBirthYear, validateSex, validateActivityLevel,
} from './measurements-schema.js';

export const TOKEN_PREFIX = 'ogt_';
export const TOKEN_LEVELS = ['off', 'view', 'apply'];
// The categories a token can hold, each with the most it can reach. Photos, nutrition and the
// derived trainer numbers are not offered: a program has no use for them here. `settings` is the
// profile's preferences (api/settings-schema.js), not a trainer category.
export const TOKEN_CATEGORIES = [
  { id: 'workouts', max: 'apply' },
  { id: 'plans', max: 'apply' },
  { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' },
  { id: 'notes', max: 'view' },
  { id: 'settings', max: 'apply' },
];
export const TOKEN_CATEGORY_IDS = TOKEN_CATEGORIES.map(c => c.id);
export const TOKENS_MAX = 10;
export const TOKEN_DAYS = [7, 30, 90, 365, 0];   // 0: until revoked
export const DEFAULT_DAYS = 90;
const DAY = 86400000;
const rank = lv => Math.max(0, TOKEN_LEVELS.indexOf(lv));

// The document's keys by category. customEx (the profile's own exercises) belongs to both
// workouts and plans: a logged workout or a routine may need a new one.
export const KEY_CATEGORY = {
  workouts: ['workouts'], exWeights: ['workouts'], sessionTargets: ['plans'],
  customEx: ['workouts', 'plans'],
  routines: ['plans'], week: ['plans'], dayPlan: ['plans'], queue: ['plans'], rotation: ['plans'],
  scheduleMode: ['plans'], programmes: ['plans'], programme: ['plans'],
  bodyweight: ['bodyweight'], targetW: ['bodyweight'], rateGoal: ['bodyweight'],
  measurements: ['measurements'], customMeasurements: ['measurements'], measurementEnabled: ['measurements'],
  dayNotes: ['notes'], exNotes: ['notes'], gymNotes: ['notes'], journalFolders: ['notes'],
  recoverySessions: ['workouts'], activities: ['workouts'],
  // Shoes and kit (frontend lib/gear.js, R13): activities and workouts link to them by id, so they
  // go with the workout history.
  gear: ['workouts'],
  // Body facts the Tools page and the strength levels read (v1.4.5): personal, so not a setting
  // that rides along with a plans-only token.
  heightCm: ['bodyweight', 'measurements'], birthYear: ['bodyweight', 'measurements'], sex: ['bodyweight', 'measurements'],
  // The activity level behind the measurements screen's daily energy estimate (N16): a body fact too.
  activityLevel: ['bodyweight', 'measurements'],
  // Health readings (resting heart rate, sleep, steps; lib/vitals.js): measurements of the body.
  vitals: ['measurements'],
};
// Data keys a token reads with their category and never writes: the app keeps them consistent with
// other keys itself (which exercise replaced which in the history, and the conflicts it left).
export const READ_ONLY_DATA = { replaceLineage: ['workouts'], replaceConflicts: ['workouts'] };
// The settings any token that reads anything gets along, without settings:view: what the read tools
// need to show a weight, a week or a plan the way the app shows it (units, week start, the
// equipment that rounds a weight, the progression defaults, the add-ons that are on). Found by
// running every MCP read tool over a full profile and noting each key it read. A key a tool falls
// back without is a wrong number, not an error: without measureUnit a kg profile that measures in
// inches had 32 (in) stored as 32 cm.
export const DISPLAY = new Set([
  'unit', 'measureUnit', 'speedUnit', 'weekStart', 'reminder', 'progDefault', 'startFrom', 'lastFrom', 'warmupAuto',
  'plates', 'dumbbells', 'barWeights', 'barDefaults', 'dbLoad', 'loadKind', 'stackWeights', 'stacks', 'exUnit',
  // `bands` is the resistance-band inventory (lib/bands.js): preview_session and the session
  // builder need it with bandEx to climb bands and restart reps (bandClimbReps / seedBands).
  'exGym', 'bandEx', 'bands', 'deloadCycle', 'modules', 'exStatsOff', 'bwDaily', 'activityStreak', 'recoveryStreak',
  'streakExcuse', 'streakRule', 'bench', 'equipFilterOn', 'muscleTargets', 'exMerged', 'activityRecovery',
  'equipProfiles', 'activeEquipId', 'newExDefaults',
]);
// Never in a token's read, whatever it holds: pictures and videos (their own category, not
// offered), the live workout, linked services, and the server's notes. `coach` is what the AI
// Coach, since removed, kept in a profile (its conversation): a state an older version wrote may
// still carry it, and no token may read it. Your own sounds (`sounds`, v1.4.5) are recordings of
// yours like the photos.
// Nutrition (food log, water, their targets) is not offered to a token at all (docs/API_TOKENS.md,
// "Never exposed"), and neither are activities imported from a linked service or the links
// themselves: they came from a service the person connected, not from openGym.
// Membership codes and which card was shown last (PRIVATE_SETTINGS) are personal data, not
// preferences: settings:view does not reach them either.
const NEVER = new Set(['dayPhotos', 'exMedia', 'dayForm', 'avatar', 'sounds', 'active', 'coach', 'integrations', '_unstamped', '_prior', 'deleted', 'edited', 'undone',
  'foodLog', 'nutritionEntries', 'hydrationEntries', 'waterGoalMl', 'foodTargetKcal', 'importedActivities', 'providerLinks', ...PRIVATE_SETTINGS]);
const NEVER_RE = /photo|avatar|video|secret|token|password|integration|^food|^nutrition|^hydration/i;
// What the server and the sync keep themselves and the token reads along with the document, never
// writes: the revision (a write names the one it read), and the reset and unit-switch markers.
const BOOK = new Set(['_rev', '_wid', '_wids', '_ts', 'resetAt', 'resetIds', 'unitSet', 'routineOrder']);

export class ScopeError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const sha = v => crypto.createHash('sha256').update('opengym-token:' + v).digest('hex');
/** Two hex digests compared in constant time; false for anything malformed. */
export function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

const nameOf = v => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, 40) || 'API token';

/** A clean scope map: every token category present, each capped at what it can reach. */
export function cleanTokenScopes(input) {
  const out = {};
  for (const c of TOKEN_CATEGORIES) {
    const want = input && typeof input === 'object' && TOKEN_LEVELS.includes(input[c.id]) ? input[c.id] : 'off';
    out[c.id] = TOKEN_LEVELS[Math.min(rank(want), rank(c.max))];
  }
  return out;
}
export const grantsNothing = scopes => TOKEN_CATEGORY_IDS.every(id => rank(scopes?.[id]) === 0);
/** Whether `scopes` hold `category` at `level` or more. */
export const allows = (scopes, category, level) => TOKEN_CATEGORY_IDS.includes(category) && rank(scopes?.[category]) >= rank(level);

function prune(db, now) {
  db.apiTokens = (db.apiTokens || []).filter(r => r && typeof r.h === 'string' && !(r.exp && r.exp <= now));
}

/** A new token for `user`. Past TOKENS_MAX the profile is told no rather than losing one silently. */
// `kind: 'calendar'` (integrations/calendar.js): a token for one calendar feed address. It is
// listed with the others and revoked like them, but no token route takes it (tokenAuth), and the
// feed route takes nothing else.
// `kind: 'inbox'` (inbox-routes.js, ADR 0017): the upload address for activity files. It sees
// nothing (its scopes are all off, whatever was asked) and only the upload route takes it.
export const TOKEN_KINDS = ['calendar', 'inbox'];
// `evict(row)`: rows that may make room when the profile is at TOKENS_MAX, the least recently
// used first. The connector sign-in (oauth.js) passes its own earlier connections: Claude
// registers a new client on every fresh connection, so "remove and add the connector again" ten
// times would otherwise end at a consent screen that cannot say yes.
export function createToken(db, user, { name, scopes, days, kind, evict } = {}, now = Date.now()) {
  prune(db, now);
  const inbox = kind === 'inbox';
  const clean = cleanTokenScopes(inbox ? {} : scopes);
  if (grantsNothing(clean) && !inbox) throw new ScopeError(400, 'nothing-granted', 'a token needs at least one thing it may see');
  // Ended by an earlier session version: dead for good, so they make room.
  db.apiTokens = db.apiTokens.filter(r => r.userId !== user.id || r.sv === (user.sv || 0));
  const mine = () => db.apiTokens.filter(r => r.userId === user.id);
  if (mine().length >= TOKENS_MAX && typeof evict === 'function') {
    const old = mine().filter(evict).sort((a, b) => (a.used || a.created) - (b.used || b.created))[0];
    if (old) db.apiTokens = db.apiTokens.filter(r => r !== old);
  }
  if (mine().length >= TOKENS_MAX) {
    throw new ScopeError(409, 'too-many', `at most ${TOKENS_MAX} tokens per profile: revoke one first`);
  }
  const d = days == null ? DEFAULT_DAYS : Number(days);
  if (!TOKEN_DAYS.includes(d)) throw new ScopeError(400, 'bad-days', 'days must be one of ' + TOKEN_DAYS.join(', '));
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  const row = {
    id: 't_' + crypto.randomBytes(6).toString('hex'), userId: user.id, sv: user.sv || 0, h: sha(token),
    // The first characters after the prefix, so a list can tell two tokens apart. Six of 43
    // base64url characters say nothing useful about the other 37.
    hint: token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 6),
    name: nameOf(name), scopes: clean, created: now, exp: d ? now + d * DAY : null, used: null,
    ...(TOKEN_KINDS.includes(kind) ? { kind } : {}),
  };
  db.apiTokens.push(row);
  return { token, row };
}

/**
 * The live token row a presented value stands for, or null. `ownerOf(userId)` is the account,
 * or null when it may not sign in. Every stored row is compared, in constant time, so the
 * answer takes as long for a near miss as for a stranger's value.
 */
export function findToken(db, token, ownerOf, now = Date.now()) {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length !== TOKEN_PREFIX.length + 43) return null;
  const h = sha(token);
  let hit = null;
  for (const r of db.apiTokens || []) if (r && sameHash(r.h, h)) hit = r;
  // `aexp`: a connector's access token, which lives a day and is renewed with its refresh token
  // (oauth.js) while the connection itself runs until `exp`.
  if (!hit || (hit.exp && hit.exp <= now) || (hit.aexp && hit.aexp <= now)) return null;
  const owner = ownerOf(hit.userId);
  if (!owner || owner.disabled || (owner.sv || 0) !== hit.sv) return null;
  return hit;
}

/** A new value for an existing token row (the connector's refresh, oauth.js): the old value stops
 *  working at once, the row (its id, scopes, end and history) stays. Returns the new value. */
export function rotateToken(row) {
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  row.h = sha(token);
  row.hint = token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 6);
  return token;
}

/** Marks a token used; true when that is worth a save (at most once a minute). */
export function touchToken(row, now = Date.now()) {
  if (row.used && now - row.used < 60000) return false;
  row.used = now;
  return true;
}

/** A profile's tokens as Settings lists them: no hash. Expired ones, and those an earlier session
 *  version (sign out everywhere, a new password) ended, are not listed. */
export const listTokens = (db, user, now = Date.now()) => (db.apiTokens || [])
  .filter(r => r && r.userId === user.id && r.sv === (user.sv || 0) && !(r.exp && r.exp <= now))
  .map(r => ({ id: r.id, name: r.name, hint: r.hint, scopes: { ...r.scopes }, created: r.created, exp: r.exp || null, used: r.used || null, ...(r.kind ? { kind: r.kind } : {}),
    // Made by an assistant's connector sign-in: which assistant (claude, chatgpt, gemini, other).
    ...(r.connector ? { connector: { assistant: r.connector.assistant || 'other', client: r.connector.name || '' } } : {}) }));

/** One token gone (`id`), or all of a profile's (no `id`). Returns the rows that went. */
export function revokeTokens(db, userId, id = null) {
  const gone = [];
  db.apiTokens = (db.apiTokens || []).filter(r => {
    const hit = r && r.userId === userId && (id == null || r.id === id);
    if (hit) gone.push(r);
    return !hit;
  });
  return gone;
}

/* ---------- what a token sees and writes ---------- */

// What a key is: false (no token gets it), 'book', 'display' (a setting any reader gets),
// 'setting', { ro: [categories] } (read-only data) or [categories].
function keyClass(k) {
  if (NEVER.has(k) || NEVER_RE.test(k)) return false;
  if (BOOK.has(k)) return 'book';
  // Own keys only: `constructor` or `__proto__` sent in a document names no category: a setting
  // nobody may write.
  if (Object.hasOwn(KEY_CATEGORY, k)) return KEY_CATEGORY[k];
  if (Object.hasOwn(READ_ONLY_DATA, k)) return { ro: READ_ONLY_DATA[k] };
  return DISPLAY.has(k) ? 'display' : 'setting';
}
const readsAnything = scopes => TOKEN_CATEGORY_IDS.some(id => allows(scopes, id, 'view'));
const readable = (k, scopes) => {
  const c = keyClass(k);
  if (c === false) return false;
  if (c === 'book' || c === 'display') return readsAnything(scopes);
  // preview_session uses the global timer when a density lift has no override.
  if (k === 'restSec' && allows(scopes, 'plans', 'view')) return true;
  if (c === 'setting') return allows(scopes, 'settings', 'view');
  return (Array.isArray(c) ? c : c.ro).some(id => allows(scopes, id, 'view'));
};
const isSetting = c => c === 'display' || c === 'setting';
const writable = (k, scopes) => {
  const c = keyClass(k);
  if (isSetting(c)) return allows(scopes, 'settings', 'apply');
  return Array.isArray(c) && c.some(id => allows(scopes, id, 'apply'));
};

/** How a token sees key `k`, for tests and the docs: 'never', 'book', 'display', 'setting',
 *  'read-only:<categories>' or the categories joined by '+'. */
export function classify(k) {
  const c = keyClass(k);
  if (c === false) return 'never';
  if (typeof c === 'string') return c;
  return Array.isArray(c) ? c.join('+') : 'read-only:' + c.ro.join('+');
}

/** The categories a key belongs to (for the sharing log and the activity log), or []. */
export const categoriesOf = k => {
  const c = keyClass(k);
  if (Array.isArray(c)) return c;
  return isSetting(c) ? ['settings'] : [];
};

/** The part of document `S` a token with `scopes` may read. */
export function scopedState(S, scopes) {
  const out = {};
  if (!S || typeof S !== 'object' || Array.isArray(S)) return out;
  for (const [k, v] of Object.entries(S)) if (readable(k, scopes)) out[k] = v;
  return out;
}

/** The categories a token at `scopes` may read, as the sharing log names them. */
export const readCategories = scopes => TOKEN_CATEGORY_IDS.filter(id => allows(scopes, id, 'view'));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The data keys a token's write is checked against a schema for, beyond its scope:
// key → check(value, stored, after), `after(k)` being key k as this write leaves the document (the
// checks across keys: a field of your own and the readings logged in it, both ways, vitals and the
// switch that keeps them on the device). `after` reads only what was sent and what is stored, never
// another check's result, so the order of the keys in a write does not matter. Every key a
// measurements:apply token can write has one.
const DATA_CHECKS = {
  measurements: (v, p, after) => validateMeasurements(v, p, { customMeasurements: after('customMeasurements') }),
  customMeasurements: (v, p, after) => validateCustomMeasurements(v, p, { measurements: after('measurements') }),
  measurementEnabled: validateMeasurementEnabled,
  vitals: (v, p, after) => validateVitals(v, p, { vitalsLocal: after('vitalsLocal') }),
  heightCm: validateHeightCm, birthYear: validateBirthYear, sex: validateSex, activityLevel: validateActivityLevel,
};

// Devices merge vitals by each day's clock. A scoped replacement has no device clocks of its own.
// Keep unchanged days intact and represent a removed day with the same tombstone as the app.
function stampTokenVitals(previous, incoming) {
  const before = previous && typeof previous === 'object' ? previous : {};
  const days = new Set([...Object.keys(before), ...Object.keys(incoming)]);
  const now = Date.now();
  const entries = [];
  for (const day of days) {
    const old = before[day];
    const hasDay = Object.hasOwn(incoming, day);
    if (hasDay && isDeepStrictEqual(old, incoming[day])) {
      entries.push([day, old]);
      continue;
    }
    const { _ts: previousClock, ...previousData } = old || {};
    const { _ts: clientClock, ...data } = hasDay ? incoming[day] : {};
    if (Object.hasOwn(before, day) && isDeepStrictEqual(previousData, data)) {
      entries.push([day, old]);
    } else {
      entries.push([day, { ...data, _ts: Math.max(now, (Number(previousClock) || 0) + 1) }]);
    }
  }
  return Object.fromEntries(entries);
}

/**
 * The document after a token's write: a copy of `cur` with every key `sent` carries that the
 * token may write put in. A key it may only read has to come back as it is (a client sends the
 * document it was given), and is then ignored; a key it may not write and changed, or one it
 * could never have read, is refused (403 `scope`). A changed setting, with settings:apply, is
 * checked against api/settings-schema.js first: a key it does not let a token write, or a value
 * outside its range, is a 400 `bad-setting` naming the key, and nothing is merged. A changed key
 * of the measurements category (`measurements`, `customMeasurements`, `measurementEnabled`,
 * `vitals`, the body facts) is checked against api/measurements-schema.js the same way (a 400
 * `bad-data`), seeing the other keys as the whole write leaves them.
 * Bookkeeping keys are the server's and are ignored.
 * → { next, touched: [categories], keys: [the keys that changed] }
 */
export function mergeScoped(cur, sent, scopes) {
  if (!sent || typeof sent !== 'object' || Array.isArray(sent)) throw new ScopeError(400, 'bad-state', 'state must be an object');
  const base = cur && typeof cur === 'object' ? cur : {};
  const next = JSON.parse(JSON.stringify(base));
  const touched = new Set();
  const keys = [];
  // A key as this write leaves it: what was sent, else what is stored. A key sent that the token
  // may not change is refused below whatever a check made of it.
  const after = key => (Object.hasOwn(sent, key) && !BOOK.has(key) ? sent[key] : base[key]);
  for (const [k, v] of Object.entries(sent)) {
    if (BOOK.has(k)) continue;
    if (writable(k, scopes)) {
      if (!same(base[k], v)) {
        const c = keyClass(k);
        if (isSetting(c)) {
          const ok = validateSetting(k, v, base[k]);
          if (!ok.ok) { const e = new ScopeError(400, 'bad-setting', ok.reason); e.key = k.slice(0, 60); throw e; }
        }
        // Data keys with a schema of their own (measurements-schema.js): a malformed write is a 400
        // `bad-data` naming the key, and nothing is merged.
        const check = DATA_CHECKS[k];
        if (check) {
          const ok = check(v, base[k], after);
          if (!ok.ok) { const e = new ScopeError(400, 'bad-data', ok.reason); e.key = k; throw e; }
        }
        if (k === 'vitals') {
          const vitals = stampTokenVitals(base.vitals, v);
          if (isDeepStrictEqual(base.vitals, vitals)) continue;
          next.vitals = structuredClone(vitals);
        } else if (v === undefined) delete next[k]; else next[k] = JSON.parse(JSON.stringify(v));
        for (const cat of categoriesOf(k)) if (allows(scopes, cat, 'apply')) touched.add(cat);
        keys.push(k);
      }
      continue;
    }
    if (readable(k, scopes) && same(base[k], v)) continue;
    throw new ScopeError(403, 'scope', `this token may not change ${JSON.stringify(k).slice(0, 60)}`);
  }
  return { next, touched: [...touched], keys };
}

/* The settings a scoped token may change (docs/API_TOKENS.md, "Settings"): every key a token at
 * `settings: apply` can write, with its type and range, and the setting keys it can only read,
 * each with the reason.
 *
 *   SETTINGS[key]                    → { label, group, type, …constraints } for a writable setting
 *   READ_ONLY_SETTINGS[key]          → why a known setting is not writable through a token
 *   validateSetting(key, value, prev) → { ok: true } or { ok: false, reason }
 *   settingsSchema()                 → the whole schema as plain JSON (the MCP resource, the docs)
 *
 * The server checks every setting a token changes against this before the write is merged
 * (tokens.js mergeScoped): an unknown key or a value outside its range is a 400 `bad-setting`
 * naming the key, and nothing is saved. The MCP server imports the same file to check a patch
 * before it sends it, and the app may import it to show the same labels.
 *
 * Derived from the app's defaults (frontend/src/store/useStore.js DEF) and the Settings screens
 * that write each key. A key in DEF is checked against DEF's default by
 * frontend/src/store/settings-schema.test.js; a key the app writes but DEF does not carry names
 * what it reads as when absent (`absent`), and that is checked too. The lists of ids below
 * (languages, modules, accents, …) are copies of the app's, compared by the same test: the api
 * image cannot import the frontend.
 *
 * Plain ESM, no dependencies: it runs in the api, the MCP server and the browser alike. */

// frontend/src/lib/i18n-core.js LANGS
export const LANG_CODES = ['en', 'de', 'de-CH', 'es', 'fr', 'it', 'pt', 'pt-BR', 'pl', 'cs', 'lt', 'tr', 'ru', 'uk', 'zh', 'zh-TW',
  'ko', 'hi', 'bn', 'th', 'hu', 'sv', 'ar', 'id', 'vi', 'fa', 'da'];
// frontend/src/lib/modules.js MODULE_IDS. The removed AI Coach is not among them, and never comes back here.
export const MODULE_IDS = ['effort', 'plates', 'strength', 'videos', 'checkin', 'bodyfocus', 'body', 'nutrition', 'health',
  'motivation', 'integrations', 'community', 'seasonal', 'forge'];
// frontend/src/lib/format.js ACCENT_NAMES. 'custom' needs a colour of the user's own (accentCustom), which a token cannot set.
export const ACCENT_IDS = ['kinetic', 'ironvane', 'brand', 'lime', 'sky', 'orange', 'violet', 'pink', 'red', 'teal', 'gold'];
// frontend/src/lib/workout-controls.js WC_DEFAULT
export const WC_KEYS = ['steppers', 'setShortcuts', 'pairButtons', 'exerciseButtons', 'exerciseChips', 'muscleMap', 'swipeSets'];
// frontend/src/lib/share-card.js SHARE_ELEMENTS
export const SHARE_ELEMENTS = ['title', 'date', 'duration', 'volume', 'sets', 'prs', 'exercises', 'map', 'streak', 'hr', 'logo'];
// frontend/src/lib/progression.js POLICIES_FOR.reps
export const PROGRESSION_DEFAULTS = ['off', 'linear', 'greyskull', 'double', 'steady', 'triple', 'undulating', 'wave', 'density', 'ladder', 'sum', 'stages'];
// frontend/src/lib/nudge.js NUDGE_TONES
export const NUDGE_TONES = ['friendly', 'guilt', 'drill'];
// frontend/src/lib/structuralBalanceTemplates.js TEMPLATES
export const BALANCE_TEMPLATES = ['poliquin', 'thibaudeauPowerlifting', 'atg'];
// frontend/src/lib/duration.js REST_MAX, REST_PAUSE_MIN, REST_PAUSE_MAX
export const REST_MAX = 15 * 60;
export const REST_PAUSE_MIN = 5;
export const REST_PAUSE_MAX = 5 * 60;

export const SETTING_GROUPS = ['workout', 'alerts', 'reminders', 'plan', 'units', 'look', 'home', 'modules'];

/* The modules a token may not switch, each with why: their off/on decides what leaves the server or
 * who sees the data, not only what the screen shows. A token may send them back as stored (a client
 * that writes the whole modules map), never change, add or drop them. The rest only show or hide
 * parts of the app and stay the token's to switch with settings:apply. */
export const TOKEN_LOCKED_MODULES = {
  integrations: 'is switched in the app only: off pauses every webhook, Strava and calendar connection and on resumes them, and it carries the API tokens page.',
  nutrition: 'is switched in the app only: it lets the server look foods up at an outside food database.',
  community: 'is switched in the app only: it holds the screens where you share with people on your server and take shared things back.',
};
/* Settings that are personal data rather than preferences. No token reads them (api/tokens.js puts
 * them in NEVER) and the MCP server does not list them. */
export const PRIVATE_SETTINGS = ['gymCards', 'lastGymCardId'];

const bool = (label, group, extra = {}) => ({ label, group, type: 'boolean', ...extra });
const oneOf = (label, group, values, extra = {}) => ({ label, group, type: 'enum', values, ...extra });

/** Every setting a token may change. `nullable`: null is a value of its own (follow the other unit, never chose). */
export const SETTINGS = {
  // Workout
  restSec: { label: 'Rest timer (seconds, 0 turns it off)', group: 'workout', type: 'integer', min: 0, max: REST_MAX },
  restPauseSec: { label: 'Rest-pause rest (seconds)', group: 'workout', type: 'integer', min: REST_PAUSE_MIN, max: REST_PAUSE_MAX },
  warmupAuto: oneOf('Automatic warm-ups', 'workout', ['off', 'compounds', 'all']),
  effort: oneOf('Effort per set (none, RIR or RPE)', 'workout', ['none', 'rir', 'rpe'], { nullable: true }),
  logRef: oneOf('Shown under each exercise (last time or best set)', 'workout', ['last', 'best']),
  workoutView: oneOf('Workout layout', 'workout', ['cards', 'list', 'compact', 'focus']),
  collapseCompleted: bool('Collapse completed exercises (List and Compact)', 'workout'),
  skipCompleted: bool('Skip completed exercises (Cards and Focus)', 'workout', { absent: false }),
  autoNextExercise: bool('Next exercise when the rest ends', 'workout', { absent: false }),
  previewStart: bool('Preview before starting', 'workout', { absent: false }),
  setTrend: bool('Compare sets with last time', 'workout', { absent: true }),
  liveRecords: bool('Record trophies', 'workout', { absent: true }),
  recordSound: bool('Cheer on a record', 'workout', { absent: true }),
  recordHints: bool('How close to a record', 'workout', { absent: true }),
  weighIn: bool('Weigh in before workouts', 'workout'),
  dailyForm: bool('Daily check-in before a workout', 'workout', { absent: false }),
  keepAwake: bool('Keep screen awake during a workout', 'workout'),
  gifSize: oneOf('Exercise animations (full, small or hidden)', 'workout', ['full', 'mini', 'off']),
  timedSetOvertime: bool('Keep timing after the target of a timed set', 'workout'),
  wc: { label: 'Workout buttons and gestures', group: 'workout', type: 'flags', keys: WC_KEYS },
  // Alerts
  sound: bool('Play a sound', 'alerts'),
  soundOnSilent: bool('Play even on silent', 'alerts'),
  vibrateOnSilent: bool('Vibrate even on silent', 'alerts'),
  timerFlash: bool('Flash the screen when the rest ends', 'alerts'),
  // Reminders
  reminder: {
    label: 'Workout day reminder', group: 'reminders', type: 'object',
    fields: {
      on: { label: 'On', type: 'boolean' },
      time: { label: 'Time (HH:MM)', type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
      tz: { label: 'Time zone (IANA name)', type: 'timezone', nullable: true },
      nudge: { label: 'Nudge after a missed workout', type: 'boolean' },
      tone: { label: 'Nudge tone', type: 'enum', values: NUDGE_TONES },
    },
  },
  // Plan
  progDefault: oneOf('Default progression', 'plan', PROGRESSION_DEFAULTS),
  startFrom: oneOf('Planned sessions start from (your plan or your last session)', 'plan', ['plan', 'last']),
  lastFrom: oneOf('Last time means (this routine or any workout)', 'plan', ['routine', 'any']),
  weekStart: { label: 'Week starts on (1 Monday, 0 Sunday)', group: 'plan', type: 'enum', values: [1, 0] },
  equipFilterOn: bool('Filter exercises by the active gym\'s equipment', 'plan'),
  balanceTemplate: oneOf('Structural balance template', 'plan', BALANCE_TEMPLATES),
  // Units and language
  lang: oneOf('Language', 'units', LANG_CODES),
  langAuto: bool('Language follows the device until picked', 'units', { absent: false }),
  enParens: { label: 'English exercise names in parentheses, per language', group: 'units', type: 'langFlags' },
  enOnly: { label: 'English exercise names only, per language', group: 'units', type: 'langFlags' },
  wdec: { label: 'Weight decimals (1 or 2)', group: 'units', type: 'enum', values: [1, 2] },
  speedUnit: oneOf('Speed unit (null follows the weight unit)', 'units', ['kmh', 'mph'], { nullable: true }),
  measureUnit: oneOf('Length unit for measurements (null follows the weight unit)', 'units', ['cm', 'in'], { nullable: true }),
  volumeWarmups: bool('Count warm-ups in volume', 'units'),
  volumeBodyweight: bool('Count body weight in bodyweight lifts', 'units'),
  // Look
  theme: oneOf('Theme', 'look', ['dark', 'light', 'system']),
  accent: oneOf('Accent colour', 'look', ACCENT_IDS),
  body: oneOf('Body diagram', 'look', ['male', 'female']),
  exerciseView: oneOf('Exercise lists (list or cards)', 'look', ['list', 'cards']),
  heatmapMetric: oneOf('Activity heatmap shows (time or volume)', 'look', ['time', 'vol']),
  // Home
  showWeightCard: bool('Body weight card on Home', 'home'),
  homeFavLifts: bool('Favourite lifts on Home', 'home', { absent: true }),
  checkIn: bool('Gym check-in on Home', 'home'),
  connStatus: bool('Connection status banner', 'home'),
  connLocal: bool('The note on a device with no server', 'home'),
  shareMap: bool('Muscle map on a shared workout image', 'home'),
  shareHide: { label: 'Parts left off a shared workout image', group: 'home', type: 'set', values: SHARE_ELEMENTS },
  // Modules (feature add-ons, frontend/src/lib/modules.js)
  modules: { label: 'Feature add-ons on or off', group: 'modules', type: 'flags', keys: MODULE_IDS, absent: {}, locked: TOKEN_LOCKED_MODULES },
};

/** Known settings a token can read (with settings: view) and never change, each with why. */
export const READ_ONLY_SETTINGS = {
  unit: 'Switching kg and lb converts or relabels every stored weight, and the app asks which; change it in the app.',
  vitalsLocal: 'Moves health readings between this device and the server; only the device can do that.',
  equipProfiles: 'Gyms with their own plates, dumbbells, bars and stacks: a list too rich to check here.',
  activeEquipId: 'Switching the active gym swaps its plates, dumbbells, bars and stacks (lib/gym-inventory.js).',
  exAliases: 'Per-exercise names, merged entry by entry on every device.',
  exShownName: 'Per-exercise names, merged entry by entry on every device.',
  favEx: 'A list whose removals every device has to keep; change favourites in the app.',
  barWeights: 'Per-exercise equipment, part of a gym\'s inventory.',
  plates: 'A gym\'s plate inventory, stamped per unit.',
  loadKind: 'Per-exercise equipment, stamped entry by entry.',
  dbLoad: 'Per-exercise equipment, stamped entry by entry.',
  dumbbells: 'A gym\'s dumbbell inventory, stamped per unit.',
  bands: 'A gym\'s resistance-band inventory (names, colours, kg), edited in the app.',
  stackWeights: 'Per-exercise machine stacks, stamped entry by entry.',
  stacks: 'Named machine stacks, stamped entry by entry.',
  exUnit: 'Per-exercise units, stamped entry by entry.',
  exGoals: 'Per-exercise goals, stamped entry by entry.',
  periodGoals: 'Goals per month or year, stamped entry by entry.',
  exStatsOff: 'Exercises left out of statistics, stamped entry by entry.',
  balanceOverrides: 'Per-role exercise choices, stamped entry by entry.',
  gymCards: 'Membership codes: personal, so no token reads or changes them.',
  hints: 'Which one-time hints were shown: the app\'s own bookkeeping, not a setting.',
  lastGymCardId: 'Which membership card the check-in screen last showed: personal, so no token reads or changes it.',
  accentCustom: 'A colour of the user\'s own; pick it in the app.',
  restSound: 'Sound choices that may name the user\'s own recordings.',
  cueStyle: 'Voice settings that may carry the user\'s own lines.',
  cueLines: 'The user\'s own spoken lines.',
  wstep: 'Weight steps per unit, applied to every lift when changed in the app.',
  bwDaily: 'Which daily weigh-in counts also settles stored days (Settings applies it).',
  autoBackup: 'No screen of this version sets it, so what it should hold is not certain.',
};
/** Why any other setting key is read-only: the schema does not know it. */
export const UNKNOWN_SETTING = 'Not a setting openGym lets a token change.';

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function validTimeZone(tz) {
  if (typeof tz !== 'string' || tz.length < 1 || tz.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

// One value against one spec; `prev` is what is stored, so keys this version does not know may
// stay as they are (a newer app's) but never be added or changed.
function check(spec, v, prev) {
  if (v === null) return spec.nullable ? null : 'may not be null';
  switch (spec.type) {
    case 'boolean': return typeof v === 'boolean' ? null : 'must be true or false';
    case 'integer':
      if (!Number.isInteger(v)) return 'must be a whole number';
      if (v < spec.min || v > spec.max) return `must be between ${spec.min} and ${spec.max}`;
      return null;
    case 'enum': return spec.values.includes(v) ? null : 'must be one of ' + spec.values.join(', ');
    case 'string':
      if (typeof v !== 'string') return 'must be text';
      return new RegExp(spec.pattern).test(v) ? null : 'is not in the expected form';
    case 'timezone': return validTimeZone(v) ? null : 'must be a time zone name such as Europe/Zurich';
    case 'set': {
      if (!Array.isArray(v) || v.length > spec.values.length) return 'must be a list of ' + spec.values.join(', ');
      if (!v.every(x => spec.values.includes(x))) return 'may only hold ' + spec.values.join(', ');
      return new Set(v).size === v.length ? null : 'may not repeat an entry';
    }
    case 'flags': case 'langFlags': {
      if (!isMap(v)) return 'must be an object of true or false';
      const known = spec.type === 'flags' ? spec.keys : LANG_CODES;
      const old = isMap(prev) ? prev : {};
      // A locked module (TOKEN_LOCKED_MODULES) stays exactly as stored: not switched, not added,
      // and not dropped, which would put it back to its default.
      for (const [k, why] of Object.entries(spec.locked || {})) {
        const had = Object.hasOwn(old, k), has = Object.hasOwn(v, k);
        if (had !== has || (has && !same(old[k], v[k]))) return `${k} ${why}`;
      }
      for (const [k, x] of Object.entries(v)) {
        if (!known.includes(k)) {
          if (Object.hasOwn(old, k) && same(old[k], x)) continue;
          return `does not know ${JSON.stringify(k).slice(0, 40)}`;
        }
        if (typeof x !== 'boolean') return `${k} must be true or false`;
      }
      return null;
    }
    case 'object': {
      if (!isMap(v)) return 'must be an object';
      const old = isMap(prev) ? prev : {};
      for (const [k, x] of Object.entries(v)) {
        const f = Object.hasOwn(spec.fields, k) ? spec.fields[k] : null;
        if (!f) {
          if (Object.hasOwn(old, k) && same(old[k], x)) continue;
          return `does not know ${JSON.stringify(k).slice(0, 40)}`;
        }
        const why = check(f, x, old[k]);
        if (why) return `${k} ${why}`;
      }
      return null;
    }
    default: return 'cannot be changed';
  }
}

/** Whether a token may set `key` to `value`, given the stored `prev`. → { ok } or { ok:false, reason } */
export function validateSetting(key, value, prev) {
  if (typeof key !== 'string' || !Object.hasOwn(SETTINGS, key)) {
    const why = typeof key === 'string' && Object.hasOwn(READ_ONLY_SETTINGS, key) ? READ_ONLY_SETTINGS[key] : UNKNOWN_SETTING;
    return { ok: false, reason: 'read-only: ' + why };
  }
  const why = check(SETTINGS[key], value, prev);
  return why ? { ok: false, reason: `${key} ${why}` } : { ok: true };
}

export const isWritableSetting = key => typeof key === 'string' && Object.hasOwn(SETTINGS, key);

/** A value as the app reads it when the key is absent, for a key DEF does not carry; undefined otherwise. */
export const absentValue = key => (isWritableSetting(key) ? SETTINGS[key].absent : undefined);

/** The schema as plain JSON, for the MCP resource and for anyone listing what may change. */
export function settingsSchema() {
  const plain = s => JSON.parse(JSON.stringify(s));
  return {
    writable: Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, plain(s)])),
    readOnly: { ...READ_ONLY_SETTINGS },
    other: UNKNOWN_SETTING,
  };
}

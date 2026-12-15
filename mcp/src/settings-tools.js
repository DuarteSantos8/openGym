/* The profile's settings and modules, and what the connection itself may do (docs/API_TOKENS.md,
   "Settings"; docs/MCP_REMOTE.md):

     get_settings     settings:view   every known setting, its value, and whether a token may change it
     update_settings  settings:apply  a patch of settings, each checked against api/settings-schema.js
     list_modules     settings:view   the feature add-ons (frontend/src/lib/modules.js) and which are on
     set_module       settings:apply  one add-on on or off
     get_access       any token       the token's name, scopes and end; the activity log stays in the app

   The writes save through the api like the plan tools (routine-tools.js writePlan): over the
   revision read, never blind, with dry_run and expected_revision. The api checks every setting
   again (400 bad-setting): the check here is so the assistant hears what is wrong before it
   sends anything. Nothing here reads or serves exercise media, photos or videos. */
import { z } from 'zod'
import { getState, currentProfile } from './state.js'
import { isScoped } from './api-client.js'
import { writePlan } from './routine-tools.js'
import { SETTINGS, READ_ONLY_SETTINGS, SETTING_GROUPS, TOKEN_LOCKED_MODULES, PRIVATE_SETTINGS, validateSetting, isWritableSetting, absentValue, settingsSchema } from '../../api/settings-schema.js'
import { MODULES, MODULE_IDS, isOn, setModule } from '../../frontend/src/lib/modules.js'

// Where the person sees what a token did (frontend Settings > API tokens). The log has the writes,
// the refused writes, and when the token was made or revoked; it does not list what a token looked at.
const ACTIVITY_WHERE = 'What this connection changed, and what it was refused, is listed in openGym: Settings > API tokens > this token > Recent activity. Only the person signed in to the app can see it.'
const LOCKED_IDS = Object.keys(TOKEN_LOCKED_MODULES)
const MERGED = new Set(['object', 'flags', 'langFlags'])
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const noState = () => ({ error: 'no synced state yet: sign in at least once from a device so the openGym api can save a state file for this profile' })
const revisionOf = S => (typeof S?._rev === 'number' ? S._rev : null)
// Scalars of a read-only setting are shown (unit, the active gym's id); lists and maps (gyms,
// plates, membership codes) are named only: they are long, and some are personal.
const small = v => v === null || ['string', 'number', 'boolean'].includes(typeof v)

/** Every known setting as the assistant reads it. */
export function settingsView(S, group) {
  const out = {}
  for (const [k, spec] of Object.entries(SETTINGS)) {
    if (group && spec.group !== group) continue
    const set = Object.hasOwn(S, k) && S[k] !== undefined
    out[k] = { label: spec.label, group: spec.group, writable: true, value: set ? S[k] : (absentValue(k) ?? null), set }
  }
  if (!group) {
    for (const [k, why] of Object.entries(READ_ONLY_SETTINGS)) {
      // Membership codes and the like are personal data a token never reads: not even named.
      if (PRIVATE_SETTINGS.includes(k)) continue
      const has = Object.hasOwn(S, k) && S[k] !== undefined
      out[k] = { writable: false, why, ...(has && small(S[k]) ? { value: S[k] } : {}), set: has }
    }
  }
  return out
}

export const getSettingsTool = {
  name: 'get_settings',
  description: 'The profile\'s settings: for each one its value, a label, its group (' + SETTING_GROUPS.join(', ') + ') and whether you may change it with update_settings (writable). Read-only ones say why. Pass `revision` to update_settings as expected_revision when the user confirmed a change on what you showed.',
  schema: {
    group: z.enum(SETTING_GROUPS).optional().describe('Only the settings of one group.'),
  },
  handler: (p = {}) => {
    const S = getState()
    if (!S) return noState()
    return { revision: revisionOf(S), settings: settingsView(S, p.group), how_to_change: 'update_settings with a patch of writable keys; dry_run: true first to show the user before and after.' }
  },
}

// Checks a patch against the schema before any network call: keys only, plus the values of
// settings that are not merged (a merged object is checked once it is merged with what is stored).
function precheck(changes) {
  const problems = []
  const keys = Object.keys(changes)
  if (!keys.length) problems.push({ field: 'changes', problem: 'name at least one setting to change' })
  if (keys.length > 40) problems.push({ field: 'changes', problem: 'at most 40 settings at once' })
  for (const k of keys) {
    if (!isWritableSetting(k)) { problems.push({ field: k, problem: validateSetting(k, changes[k]).reason }); continue }
    if (MERGED.has(SETTINGS[k].type) && isMap(changes[k])) continue
    const r = validateSetting(k, changes[k], undefined)
    if (!r.ok) problems.push({ field: k, problem: r.reason })
  }
  return problems
}

export const updateSettingsTool = {
  name: 'update_settings',
  description: 'Change settings: `changes` is a patch of setting keys from get_settings (writable ones only) to new values. An object setting (reminder, wc, modules, enParens, enOnly) is merged with what is stored, so { reminder: { time: "07:30" } } changes the time only. Every value is checked against openGym\'s settings schema first; nothing is saved when one is wrong. Use dry_run: true to show the user before and after, then save. With expected_revision (from get_settings) nothing is saved if the profile changed since.',
  schema: {
    changes: z.record(z.string(), z.any()).describe('Setting key → new value, e.g. { "restSec": 120, "theme": "light" }.'),
    dry_run: z.boolean().optional().describe('Show before and after, save nothing.'),
    expected_revision: z.number().int().min(0).optional().describe('The revision get_settings said; nothing is saved if the profile moved since.'),
  },
  handler: async (p = {}, { env = process.env, fetchImpl } = {}) => {
    const changes = isMap(p.changes) ? p.changes : {}
    const early = precheck(changes)
    if (early.length) return { saved: false, problems: early, next: 'Nothing was saved. Use get_settings for the keys you may change and their values.' }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: Number.isInteger(p.expected_revision) ? p.expected_revision : null,
      change: S => {
        const problems = []
        const done = []
        for (const [k, v] of Object.entries(changes)) {
          const prev = S[k]
          const next = MERGED.has(SETTINGS[k].type) && isMap(v) && isMap(prev) ? { ...prev, ...v } : v
          const r = validateSetting(k, next, prev)
          if (!r.ok) { problems.push({ field: k, problem: r.reason }); continue }
          done.push({ key: k, before: prev === undefined ? (absentValue(k) ?? null) : prev, after: next })
          S[k] = next
        }
        if (problems.length) return { problems }
        // Picking a language in the app fixes it (Settings: langAuto off); the same here, or the
        // device language would win again on the next start.
        if ('lang' in changes && !('langAuto' in changes) && S.langAuto === true) S.langAuto = false
        return { result: done, changes: done, what: 'settings ' + done.map(d => d.key).join(', ') }
      },
      view: (S, out) => ({ changes: out.changes }),
    })
  },
}

// A locked module (api/settings-schema.js TOKEN_LOCKED_MODULES) is switched in the app only.
const lockedWhy = m => `${m.title} ${TOKEN_LOCKED_MODULES[m.id]}`

export function modulesView(S) {
  return MODULES.map(m => ({
    id: m.id, title: m.title, description: m.desc, group: m.group, on: isOn(S, m.id), ...(m.optIn ? { opt_in: true } : {}),
    ...(Object.hasOwn(TOKEN_LOCKED_MODULES, m.id) ? { locked: true, why_locked: lockedWhy(m) } : {}),
  }))
}

export const listModulesTool = {
  name: 'list_modules',
  description: 'The feature add-ons openGym can switch on and off (effort, plates, strength levels, body, motivation, …) and which are on. Most only show or hide parts of the app, and off deletes no data. ' + LOCKED_IDS.join(', ') + ' are locked (locked: true, with why_locked): they decide what leaves the server or who sees the data, so only the user switches them, in the app. Change one of the others with set_module.',
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    return { revision: revisionOf(S), modules: modulesView(S) }
  },
}

export const setModuleTool = {
  name: 'set_module',
  description: 'Switch one feature add-on (an id from list_modules) on or off in the app. Off hides it in openGym and deletes nothing; on brings it all back. ' + LOCKED_IDS.join(', ') + ' are locked: they decide what leaves the server or who sees the data, and only the user switches them, in the app; asking for one is refused. dry_run: true shows before and after.',
  schema: {
    module: z.enum(MODULE_IDS).describe('The add-on id from list_modules.'),
    on: z.boolean(),
    dry_run: z.boolean().optional(),
    expected_revision: z.number().int().min(0).optional(),
  },
  handler: async (p = {}, { env = process.env, fetchImpl } = {}) => {
    if (!MODULE_IDS.includes(p.module)) return { saved: false, problems: [{ field: 'module', problem: 'one of ' + MODULE_IDS.join(', ') }] }
    if (typeof p.on !== 'boolean') return { saved: false, problems: [{ field: 'on', problem: 'true or false' }] }
    if (Object.hasOwn(TOKEN_LOCKED_MODULES, p.module)) {
      return { saved: false, problems: [{ field: 'module', problem: `${p.module} ${TOKEN_LOCKED_MODULES[p.module]}` }], next: 'Nothing was saved. Ask the user to switch it in openGym: Settings > Modules.' }
    }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: Number.isInteger(p.expected_revision) ? p.expected_revision : null,
      change: S => {
        const before = isOn(S, p.module)
        const prev = S.modules
        setModule(S, p.module, p.on)
        const r = validateSetting('modules', S.modules, prev)
        if (!r.ok) return { problems: [{ field: 'module', problem: r.reason }] }
        return { result: true, before, what: `module ${p.module} ${p.on ? 'on' : 'off'}` }
      },
      view: (S, out) => ({ module: p.module, before: out.before, after: isOn(S, p.module) }),
    })
  },
}

/** What this connection may do. Never the activity log: that is the app's. */
export function accessView() {
  const p = currentProfile()
  if (!p) {
    return { kind: 'data folder', scopes: 'everything in this profile (this server reads its data folder directly; writes go through the openGym server)', where_to_see_activity: ACTIVITY_WHERE }
  }
  const scoped = isScoped(p.api?.token)
  const held = p.scopes && typeof p.scopes === 'object' ? Object.fromEntries(Object.entries(p.scopes).filter(([, lv]) => lv === 'view' || lv === 'apply')) : null
  return {
    kind: scoped ? 'scoped token' : 'paired session',
    ...(p.access?.name ? { token_name: p.access.name } : {}),
    scopes: scoped ? (held || {}) : 'everything in this profile (a paired session)',
    expires: p.access?.exp ? new Date(p.access.exp).toISOString() : null,
    levels: 'view: may read; apply: may change.',
    where_to_see_activity: ACTIVITY_WHERE,
  }
}

export const getAccessTool = {
  name: 'get_access',
  description: 'What this connection to openGym may see and change: the token\'s name, its scopes per category (view or apply) and when it ends. What it changed, and what it was refused, is listed in the app (Settings > API tokens > this token > Recent activity), not here.',
  schema: {},
  handler: () => accessView(),
}

export const SETTINGS_TOOLS = [getSettingsTool, updateSettingsTool, listModulesTool, setModuleTool, getAccessTool]
export const SETTINGS_WRITES = ['update_settings', 'set_module']

/* Resources (MCP resources/list and resources/read), gated like the tools. JSON only. */
export const RESOURCES = [
  { name: 'settings-schema', uri: 'opengym://settings/schema', title: 'openGym settings schema', description: 'Every setting a token may change, with its type and range, and the read-only ones with why.', needs: ['settings', 'view'], read: () => settingsSchema() },
  { name: 'settings-current', uri: 'opengym://settings/current', title: 'openGym settings', description: 'The profile\'s settings as get_settings reads them.', needs: ['settings', 'view'], read: () => getSettingsTool.handler({}) },
  { name: 'modules', uri: 'opengym://modules', title: 'openGym feature add-ons', description: 'Which feature add-ons are on, as list_modules reads them.', needs: ['settings', 'view'], read: () => listModulesTool.handler({}) },
  { name: 'access', uri: 'opengym://access', title: 'This connection', description: 'The token\'s name, scopes and end, as get_access reads them.', needs: 'any', read: () => accessView() },
]

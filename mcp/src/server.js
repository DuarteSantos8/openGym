/* The tools as one MCP server, for either transport: stdio (index.js) and Streamable HTTP
   (http.js). With a scoped token's `scopes`, only the tools it can use are listed: a token that
   may only see workouts gets no plan tools and no write tools. The api checks every read and
   write again on its side (api/tokens.js); this list is so a client does not offer what would
   only be refused. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TOOLS } from './tools.js'
import { WRITE_TOOLS } from './write-tools.js'
import { ROUTINE_TOOLS } from './routine-tools.js'
import { ASSISTANT_TOOLS, ASSISTANT_WRITE_TOOLS } from './assistant-tools.js'
import { PLAN_TOOLS } from './plan-tools.js'
import { SETTINGS_TOOLS, SETTINGS_WRITES, RESOURCES } from './settings-tools.js'
import { MEASUREMENT_TOOLS } from './measurement-tools.js'
import { withTool } from './api-client.js'

export const VERSION = '0.5.1'
export const ALL_TOOLS = [...TOOLS, ...PLAN_TOOLS, ...WRITE_TOOLS, ...ROUTINE_TOOLS, ...ASSISTANT_TOOLS, ...MEASUREMENT_TOOLS, ...SETTINGS_TOOLS]

// What each tool needs of a scoped token: [category, level] (api/tokens.js TOKEN_CATEGORIES).
export const TOOL_NEEDS = {
  list_routines: ['plans', 'view'], get_routine: ['plans', 'view'], preview_session: ['plans', 'view'],
  get_week_plan: ['plans', 'view'], get_programme: ['plans', 'view'],
  // plan-tools.js: reads the targets and equipment profiles, saves nothing
  draft_plan: ['plans', 'view'],
  list_workouts: ['workouts', 'view'], get_workout: ['workouts', 'view'], estimate_1rm: ['workouts', 'view'],
  muscle_balance: ['workouts', 'view'], get_bodyweight: ['bodyweight', 'view'],
  // Shoes and kit (R13) go with the workout history (api/tokens.js KEY_CATEGORY.gear).
  list_gear: ['workouts', 'view'],
  // The library is not the user's data: any token that may see workouts or plans gets it.
  search_exercises: [['workouts', 'view'], ['plans', 'view']],
  log_workout: ['workouts', 'apply'],
  create_routine: ['plans', 'apply'], update_routine: ['plans', 'apply'], delete_routine: ['plans', 'apply'],
  // assistant-tools.js
  get_recovery: ['workouts', 'view'], get_training_summary: ['workouts', 'view'],
  log_bodyweight: ['bodyweight', 'apply'], set_weight_goal: ['bodyweight', 'apply'],
  // measurement-tools.js: the body measurement check-ins
  get_measurements: ['measurements', 'view'], log_measurement: ['measurements', 'apply'],
  set_progression: ['plans', 'apply'], create_programme: ['plans', 'apply'],
  // settings-tools.js: the profile's settings and feature add-ons (api/settings-schema.js)
  get_settings: ['settings', 'view'], list_modules: ['settings', 'view'],
  update_settings: ['settings', 'apply'], set_module: ['settings', 'apply'],
  // What the connection itself may do: every token may ask.
  get_access: 'any',
}
const RANK = { off: 0, view: 1, apply: 2 }
const WRITES = new Set(['log_workout', 'create_routine', 'update_routine', 'delete_routine', 'log_measurement', ...ASSISTANT_WRITE_TOOLS.map(t => t.name), ...SETTINGS_WRITES])
// Saying it again leaves the same thing saved. Not log_bodyweight: a second weight on a day
// without a time is a second reading, which is how a morning and an evening weigh-in are kept.
// log_measurement is: a day holds one check-in, and the same values again change nothing.
const IDEMPOTENT = new Set(['log_workout', 'log_measurement', 'set_weight_goal', 'set_progression', 'update_settings', 'set_module'])

/** Whether a token holding `scopes` can use tool `name`. No scopes (the data folder, a paired
 *  session): every tool. A tool not in TOOL_NEEDS is never offered to a scoped token. */
export function toolAllowed(name, scopes) {
  if (!scopes) return true
  const need = TOOL_NEEDS[name]
  if (!need) return false
  if (need === 'any') return true
  const alternatives = Array.isArray(need[0]) ? need : [need]
  return alternatives.some(([cat, lv]) => (RANK[scopes[cat]] || 0) >= RANK[lv])
}

/* What the assistant reads once when it connects (MCP `instructions`): how the tools fit together,
   so Claude, ChatGPT or Gemini plan with the library's ids and ask before they write. */
export const INSTRUCTIONS = [
  'openGym is the user\'s own gym tracker: their routines, weekly plan, programmes, logged workouts and body weight.',
  'Read before you advise: list_routines and get_week_plan for the plan, list_workouts and estimate_1rm for how training went, muscle_balance for what is under- or over-trained.',
  'To build or change a plan, find each exercise with search_exercises and pass its id, then call create_routine or update_routine with dry_run: true, show the user the preview and save only after they agree.',
  'For a new plan from scratch, draft_plan drafts a week with openGym\'s own generator from the user\'s goal, days, minutes, equipment and experience; show it, then save its routines with create_routine (dry_run first).',
  'To log a session the user describes, use log_workout (dry_run first if you had to guess anything).',
  'get_recovery says which muscles are ready, get_training_summary how consistent the weeks were. log_bodyweight files a weigh-in and set_weight_goal the goal; set_progression picks how a routine or one exercise progresses; create_programme turns the current plan into a block of weeks with targets (dry_run first, start only when asked).',
  'get_measurements reads the body measurement check-ins (waist, arms, body fat, blood pressure, the user\'s own fields) and lists the fields there are; log_measurement records one (one check-in a day: a second call for the same day changes only the fields given; dry_run first if you had to guess anything).',
  'Weights are in the profile\'s unit (kg or lb) unless you say otherwise. Deleting needs the user\'s explicit yes.',
  'get_settings shows the profile\'s settings and which you may change; update_settings changes them (dry_run first, show before and after, save after the user agrees). list_modules and set_module show and switch the app\'s feature add-ons; integrations, nutrition and community are locked (they decide what leaves the server or who sees the data), so the user switches those in the app.',
  'get_access says what this connection may see and change and when it ends. What it changed, and what it was refused, is listed for the user in openGym: Settings > API tokens > this token > Recent activity; point them there when they ask.',
  'A tool that is missing was not granted: the user picks what you may see and change when they connect openGym.',
].join(' ')

/** A McpServer with the tools `scopes` allow. `around(fn)` runs each call (the HTTP server puts
 *  the request's profile around it). */
export function buildServer({ scopes = null, around = fn => fn() } = {}) {
  // `name` is the id clients key tools by (mcp__opengym__…); `title` is what a client shows.
  const server = new McpServer({ name: 'opengym', title: 'openGym', version: VERSION, websiteUrl: 'https://opengym.ch' }, { instructions: INSTRUCTIONS })
  for (const t of ALL_TOOLS) {
    if (!toolAllowed(t.name, scopes)) continue
    const annotations = WRITES.has(t.name)
      ? { readOnlyHint: false, destructiveHint: t.name === 'delete_routine', idempotentHint: IDEMPOTENT.has(t.name), openWorldHint: false }
      : { readOnlyHint: true, openWorldHint: false }
    server.tool(t.name, t.description, t.schema, annotations, async params => {
      try {
        // withTool: every write this call makes says which tool it was (X-OpenGym-Tool), for the
        // profile's token activity log.
        const result = await withTool(t.name, () => around(() => t.handler(params || {})))
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: `${err.code || 'ERROR'}: ${err.message}` }] }
      }
    })
  }
  // The same data as resources, for clients that read context that way. JSON only: no media.
  for (const r of RESOURCES) {
    const [cat, lv] = r.needs === 'any' ? [] : r.needs
    if (scopes && r.needs !== 'any' && (RANK[scopes[cat]] || 0) < RANK[lv]) continue
    server.registerResource(r.name, r.uri, { title: r.title, description: r.description, mimeType: 'application/json' }, async uri => {
      const value = await around(() => r.read())
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }] }
    })
  }
  return server
}

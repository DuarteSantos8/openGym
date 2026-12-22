/* The tools as one MCP server, for either transport: stdio (index.js) and Streamable HTTP
   (http.js). With a scoped token's `scopes`, only the tools it can use are listed: a token that
   may only see workouts gets no plan tools and no write tools. The api checks every read and
   write again on its side (api/tokens.js); this list is so a client does not offer what would
   only be refused. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ignoredFields, withIgnored } from './ignored-fields.js'
import { TOOLS } from './tools.js'
import { WRITE_TOOLS } from './write-tools.js'
import { ROUTINE_TOOLS } from './routine-tools.js'
import { BODYWEIGHT_TOOLS } from './bodyweight-tools.js'
import { PLAN_TOOLS } from './plan-tools.js'
import { RECORD_TOOLS } from './record-tools.js'

export const VERSION = '0.2.0'
export const ALL_TOOLS = [...TOOLS, ...WRITE_TOOLS, ...ROUTINE_TOOLS, ...BODYWEIGHT_TOOLS, ...PLAN_TOOLS, ...RECORD_TOOLS]
// Two tools with one name would stop the server at startup: say which.
{
  const seen = new Set()
  for (const t of ALL_TOOLS) {
    if (seen.has(t.name)) throw new Error(`[opengym-mcp] two tools are named ${t.name}`)
    seen.add(t.name)
  }
}

// What each tool needs of a scoped token: [category, level] (api/tokens.js TOKEN_CATEGORIES).
export const TOOL_NEEDS = {
  list_routines: ['plans', 'view'], get_routine: ['plans', 'view'], preview_session: ['plans', 'view'],
  get_week_plan: ['plans', 'view'], get_programme: ['plans', 'view'],
  list_workouts: ['workouts', 'view'], get_workout: ['workouts', 'view'], estimate_1rm: ['workouts', 'view'],
  muscle_balance: ['workouts', 'view'], get_bodyweight: ['bodyweight', 'view'],
  get_measurements: ['measurements', 'view'],
  // The library is not the user's data: any token that may see workouts or plans gets it.
  search_exercises: [['workouts', 'view'], ['plans', 'view']],
  // The starred shortlist is picked from the library, for planning and logging alike.
  list_favourites: [['workouts', 'view'], ['plans', 'view']],
  log_workout: ['workouts', 'apply'],
  // Plan and record tools require a full paired session (not a scoped token).
  ...Object.fromEntries(['read_plan', 'assign_weekday', 'override_day', 'save_routine', 'read_profile',
    'delete_bodyweight', 'correct_workout', 'delete_workout', 'set_day_note',
    'log_measurement', 'save_programme', 'control_programme', 'set_profile'].map(n => [n, ['session', 'apply']])),
  create_routine: ['plans', 'apply'], update_routine: ['plans', 'apply'], delete_routine: ['plans', 'apply'],
  // One of the user's own exercises, for the plans an assistant builds (the api files customEx under
  // Workouts and Plans alike; this tool asks for Plans, where making exercises belongs).
  create_exercise: ['plans', 'apply'],
  log_bodyweight: ['bodyweight', 'apply'],
}
const RANK = { off: 0, view: 1, apply: 2 }
const WRITES = new Set(['log_workout', 'create_routine', 'update_routine', 'delete_routine', 'create_exercise', 'log_bodyweight',
  'assign_weekday', 'override_day', 'save_routine',
  'delete_bodyweight', 'correct_workout', 'delete_workout', 'set_day_note',
  'log_measurement', 'save_programme', 'control_programme', 'set_profile'])
const DESTRUCTIVE = new Set(['delete_routine', 'delete_bodyweight', 'delete_workout', 'correct_workout', 'control_programme', 'set_profile', 'save_routine'])

/** Whether a token holding `scopes` can use tool `name`. No scopes (the data folder, a paired
 *  session): every tool. A tool not in TOOL_NEEDS is never offered to a scoped token. */
export function toolAllowed(name, scopes) {
  if (!scopes) return true
  const need = TOOL_NEEDS[name]
  if (!need) return false
  const alternatives = Array.isArray(need[0]) ? need : [need]
  return alternatives.some(([cat, lv]) => (RANK[scopes[cat]] || 0) >= RANK[lv])
}

/* What the assistant reads once when it connects (MCP `instructions`): how the tools fit together,
   so Claude, ChatGPT or Gemini plan with the library's ids and ask before they write. */
export const INSTRUCTIONS = [
  'openGym is the user\'s own gym tracker: their routines, weekly plan, logged workouts and body weight.',
  'Read before you advise: list_routines and get_week_plan for the plan, list_workouts and estimate_1rm for how training went, muscle_balance for what is under- or over-trained, list_favourites for the exercises the user starred, get_bodyweight and get_measurements for the body.',
  'To build or change a plan, find each exercise with search_exercises and pass its id, then call create_routine or update_routine with dry_run: true, show the user the preview and save only after they agree.',
  'An exercise the library lacks is added as the user\'s own with create_exercise (or create_custom on a routine\'s exercise), once they confirm the name.',
  'For cardio routine targets, put `minutes`, `speed`, and optional `incline` on the exercise object; use `speed_unit` for kmh or mph. A note does not set a numeric duration. Do not apply these fields to slots already in distance mode; change the mode in the app first.',
  'Routines can sit in folders in Plan (a programme, a training block): list_routines has the folders in use and each routine\'s own, and `folder` on create_routine or update_routine files one. Put a new routine beside the ones it belongs with, and ask when it is not clear which folder. A folder named Archive (or that word in the user\'s language) is for routines no longer in use: it stays folded and its routines are left off the watch, so file nothing there the user still trains with.',
  'To log a session the user describes, use log_workout (dry_run first if you had to guess anything); a weigh-in, log_bodyweight.',
  'With a paired session: read_profile before changing weigh-ins (log_bodyweight, delete_bodyweight), measurements, day notes, programmes or settings; correct_workout replaces a logged session\'s exercises; read_plan, assign_weekday and override_day change the week.',
  'Weights are in the profile\'s unit (kg or lb) unless you say otherwise. Deleting needs the user\'s explicit yes.',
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
      ? { readOnlyHint: false, destructiveHint: DESTRUCTIVE.has(t.name), idempotentHint: t.name === 'log_workout', openWorldHint: false }
      : { readOnlyHint: true, openWorldHint: false }
    const run = async params => {
      try {
        // A write keeps the keys it does not know (loose objects) only to say them (#1613).
        const ignored = WRITES.has(t.name) ? ignoredFields(t.schema, params || {}) : []
        const result = await around(() => t.handler(params || {}))
        return { content: [{ type: 'text', text: JSON.stringify(withIgnored(result, ignored), null, 2) }] }
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: `${err.code || 'ERROR'}: ${err.message}` }] }
      }
    }
    if (WRITES.has(t.name)) server.registerTool(t.name, { description: t.description, inputSchema: z.looseObject(t.schema), annotations }, run)
    else server.tool(t.name, t.description, t.schema, annotations, run)
  }
  return server
}

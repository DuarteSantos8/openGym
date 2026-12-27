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
import { GYM_TOOLS } from './gym-tools.js'
import { WORKOUT_EDIT_TOOLS } from './workout-edit-tools.js'
import { BODYWEIGHT_TOOLS } from './bodyweight-tools.js'

export const VERSION = '0.2.0'
export const ALL_TOOLS = [...TOOLS, ...WRITE_TOOLS, ...ROUTINE_TOOLS, ...GYM_TOOLS, ...WORKOUT_EDIT_TOOLS, ...BODYWEIGHT_TOOLS]

// What each tool needs of a scoped token: [category, level] (api/tokens.js TOKEN_CATEGORIES).
export const TOOL_NEEDS = {
  list_routines: ['plans', 'view'], get_routine: ['plans', 'view'], preview_session: ['plans', 'view'],
  get_week_plan: ['plans', 'view'], get_programme: ['plans', 'view'],
  list_workouts: ['workouts', 'view'], get_workout: ['workouts', 'view'], estimate_1rm: ['workouts', 'view'], get_strength_progress: ['workouts', 'view'],
  muscle_balance: ['workouts', 'view'], get_bodyweight: ['bodyweight', 'view'],
  get_measurements: ['measurements', 'view'],
  // The library is not the user's data: any token that may see workouts or plans gets it.
  search_exercises: [['workouts', 'view'], ['plans', 'view']],
  // The starred shortlist is picked from the library, for planning and logging alike.
  list_favourites: [['workouts', 'view'], ['plans', 'view']],
  log_workout: ['workouts', 'apply'], update_workout: ['workouts', 'apply'],
  create_routine: ['plans', 'apply'], update_routine: ['plans', 'apply'], delete_routine: ['plans', 'apply'],
  list_gyms: ['plans', 'view'], update_gyms: ['plans', 'apply'], assign_workouts_gym: ['workouts', 'apply'],
  // One of the user's own exercises, for the plans an assistant builds (the api files customEx under
  // Workouts and Plans alike; this tool asks for Plans, where making exercises belongs).
  create_exercise: ['plans', 'apply'],
  log_bodyweight: ['bodyweight', 'apply'],
}
const RANK = { off: 0, view: 1, apply: 2 }
const WRITES = new Set(['log_workout', 'update_workout', 'create_routine', 'update_routine', 'delete_routine', 'update_gyms', 'assign_workouts_gym', 'create_exercise', 'log_bodyweight'])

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
  'Read before you advise: list_routines and get_week_plan for the plan, list_workouts and get_strength_progress for how training went, muscle_balance for what is under- or over-trained, list_favourites for the exercises the user starred, get_bodyweight and get_measurements for the body.',
  'To build or change a plan, find each exercise with search_exercises and pass its id, then call create_routine or update_routine with dry_run: true, show the user the preview and save only after they agree.',
  'Gyms: list_gyms first. To create, rename or switch gyms, or keep an exercise\'s numbers per gym, call update_gyms; to file past workouts to a gym and recompute their trophies, call assign_workouts_gym. Both with dry_run: true first, and save only after the user agrees.',
  'An exercise the library lacks is added as the user\'s own with create_exercise (or create_custom on a routine\'s exercise), once they confirm the name.',
  'For cardio routine targets, put `minutes`, `speed`, and optional `incline` on the exercise object; use `speed_unit` for kmh or mph. A note does not set a numeric duration. Do not apply these fields to slots already in distance mode; change the mode in the app first.',
  'Routines can sit in folders in Plan (a programme, a training block): list_routines has the folders in use and each routine\'s own, and `folder` on create_routine or update_routine files one. Put a new routine beside the ones it belongs with, and ask when it is not clear which folder. A folder named Archive (or that word in the user\'s language) is for routines no longer in use: it stays folded and its routines are left off the watch, so file nothing there the user still trains with.',
  'To log a session the user describes, use log_workout (dry_run first if you had to guess anything); a weigh-in, log_bodyweight. To correct a set of a workout already logged, use update_workout with dry_run: true first, and save only after the user agrees.',
  'Weights are in the profile\'s unit (kg or lb) unless you say otherwise. Deleting needs the user\'s explicit yes.',
  'A tool that is missing was not granted: the user picks what you may see and change when they connect openGym.',
].join(' ')

/** A McpServer with the tools `scopes` allow. `around(fn)` runs each call (the HTTP server puts
 *  the request's profile around it). `callOptions` is the handlers' second argument ({ env, fetchImpl }),
 *  for a host that saves in-process instead of over the network (the Cloudflare Worker). */
export function buildServer({ scopes = null, around = fn => fn(), callOptions } = {}) {
  // `name` is the id clients key tools by (mcp__opengym__…); `title` is what a client shows.
  const server = new McpServer({ name: 'opengym', title: 'openGym', version: VERSION, websiteUrl: 'https://opengym.ch' }, { instructions: INSTRUCTIONS })
  for (const t of ALL_TOOLS) {
    if (!toolAllowed(t.name, scopes)) continue
    const annotations = WRITES.has(t.name)
      ? { readOnlyHint: false, destructiveHint: t.name === 'delete_routine', idempotentHint: t.name === 'log_workout', openWorldHint: false }
      : { readOnlyHint: true, openWorldHint: false }
    const run = async params => {
      try {
        // A write keeps the keys it does not know (loose objects) only to say them (#1613).
        const ignored = WRITES.has(t.name) ? ignoredFields(t.schema, params || {}) : []
        const result = await around(() => t.handler(params || {}, callOptions))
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

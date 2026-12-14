#!/usr/bin/env node
// Builds docs/acceptance/ironvane-capabilities.json, the machine-readable
// capability manifest, from the hand-curated source plus the live registries:
//
//   node scripts/build-capabilities.mjs
//   node scripts/build-capabilities.mjs --check   # fail if stale, never write
//
// Every reference in the source is validated: an unknown route, module, api
// operation, mcp tool or test file is an error that lists the offenders, so the
// manifest cannot drift from the code. Output is deterministic (sorted, no
// timestamps): re-running it only dirties the file when something changed.
//
// js-yaml lives in the repo-root package.json (devDependency, build-time only),
// the same arrangement as scripts/build-api-docs.mjs.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yaml from 'js-yaml'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = 'docs/acceptance/ironvane-capabilities.source.json'
const OUT = 'docs/acceptance/ironvane-capabilities.json'
const APP = 'frontend/src/App.jsx'
const MODULES = 'frontend/src/lib/modules.js'
const OPENAPI = 'api/openapi.yaml'
const MCP = 'mcp/src/server.js'
const ASK = 'api/coach/core/ask-actions.js'
const METHODS = new Set(['get', 'post', 'put', 'delete', 'patch'])

const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
// UTF-16 code-unit order: what a bare .sort() gives strings, so the committed manifest keeps its order.
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const sortStr = arr => [...new Set(arr)].sort(byCodeUnit)

/* ------------------------------------------------------------ registries */

function loadRoutes () {
  const text = read(APP)
  const found = []
  for (const m of text.matchAll(/<Route\s+path="([^"]+)"/g)) {
    // The catch-all redirect is not a capability surface.
    if (m[1] !== '*') found.push(m[1])
  }
  // The Cloud edition account screen renders outside <Routes> (the view()
  // pre-auth branch); it is still a hash path in App.jsx.
  for (const m of text.matchAll(/pathname === '(\/[^']*)'/g)) found.push(m[1])
  return sortStr(found)
}

function modulesFallback (text) {
  // Flat { id, group, ... } literals with no nested braces. `[^{}]` (not `[^}]`) before id: so a
  // run of `{` is not rescanned from every one of them.
  const out = []
  for (const m of text.matchAll(/\{[^{}]*?\bid:\s*'([^']+)'[^}]*?\}/g)) {
    const g = /group:\s*'([^']+)'/.exec(m[0])
    if (!g) continue
    out.push({ id: m[1], group: g[1], optIn: /optIn:\s*true/.test(m[0]) })
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1))
}

async function loadModules () {
  try {
    const mod = await import(pathToFileURL(path.join(root, MODULES)).href)
    return mod.MODULES
      .map(m => ({ id: m.id, group: m.group, optIn: m.optIn === true }))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
  } catch {
    return modulesFallback(read(MODULES))
  }
}

function loadApi () {
  const spec = yaml.load(read(OPENAPI))
  const ops = []
  for (const [p, methods] of Object.entries(spec.paths || {})) {
    for (const [m, op] of Object.entries(methods || {})) {
      if (!METHODS.has(m) || !op || typeof op !== 'object') continue
      ops.push({ op: `${m.toUpperCase()} ${p}`, tags: [...(op.tags || [])].sort(byCodeUnit) })
    }
  }
  return ops.sort((a, b) => (a.op < b.op ? -1 : 1))
}

function needsOf (need) {
  const list = Array.isArray(need[0]) ? need : [need]
  return {
    scopes: sortStr(list.map(([cat]) => cat)),
    write: list.some(([, lv]) => lv === 'apply')
  }
}

function mcpFallback (text) {
  const block = /TOOL_NEEDS\s*=\s*\{([\s\S]*?)\n\}/.exec(text)?.[1] || ''
  const out = []
  // \b: a name starts at a word boundary, so a long word is not rescanned from every letter.
  for (const m of block.matchAll(/\b(\w+):\s*(\[(?:[^\][]|\[[^\]]*\])*\])/g)) {
    const pairs = [...m[2].matchAll(/\['([^']+)',\s*'([^']+)'\]/g)].map(x => [x[1], x[2]])
    if (!pairs.length) continue
    const { scopes, write } = needsOf(pairs.length === 1 && !m[2].startsWith('[[') ? pairs[0] : pairs)
    out.push({ name: m[1], scopes, write })
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1))
}

async function loadMcp () {
  try {
    const mod = await import(pathToFileURL(path.join(root, MCP)).href)
    return Object.entries(mod.TOOL_NEEDS)
      .map(([name, need]) => ({ name, ...needsOf(need) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1))
  } catch {
    return mcpFallback(read(MCP))
  }
}

async function loadCoachActions () {
  try {
    const mod = await import(pathToFileURL(path.join(root, ASK)).href)
    return [...mod.ACTION_TYPES]
  } catch {
    const inner = /ACTION_TYPES\s*=\s*\[([^\]]*)\]/.exec(read(ASK))?.[1] || ''
    return [...inner.matchAll(/'([^']+)'/g)].map(m => m[1])
  }
}

export async function loadRegistries () {
  const [routes, modules, apiOperations, mcpTools, coachActions] = await Promise.all([
    loadRoutes(), loadModules(), loadApi(), loadMcp(), loadCoachActions()
  ])
  return { routes, modules, apiOperations, mcpTools, coachActions }
}

/* ------------------------------------------------------------ validation */

const STATUSES = new Set(['VERIFIED_LOCAL', 'IMPLEMENTED_UNVERIFIED', 'PARTIAL', 'DISABLED_BY_POLICY', 'BLOCKED_EXTERNAL', 'NOT_APPLICABLE'])
const ID_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/
const FLAG_RE = /^[A-Z][A-Z0-9_]*$/
const OWNER_RE = /^state:[A-Za-z][A-Za-z0-9]*$/

const isRelFile = p => {
  if (typeof p !== 'string' || !p || path.isAbsolute(p) || p.includes('..')) return false
  try {
    return fs.statSync(path.join(root, p)).isFile()
  } catch {
    return false
  }
}

export function validate (source, registries) {
  const errors = []
  if (!Array.isArray(source)) return { ok: false, errors: ['source is not an array'] }
  const routes = new Set(registries.routes)
  const modules = new Map(registries.modules.map(m => [m.id, m]))
  const api = new Set(registries.apiOperations.map(o => o.op))
  const tools = new Set(registries.mcpTools.map(t => t.name))
  const seen = new Set()
  source.forEach((e, i) => {
    const at = `entry ${e && e.id ? JSON.stringify(e.id) : `#${i}`}`
    if (!e || typeof e !== 'object') return errors.push(`${at}: not an object`)
    if (typeof e.id !== 'string' || !ID_RE.test(e.id)) errors.push(`${at}: bad id (want area.feature in kebab-case)`)
    else if (seen.has(e.id)) errors.push(`${at}: duplicate id`)
    else seen.add(e.id)
    for (const k of ['title', 'group', 'edition', 'dataOwner', 'status', 'gate', 'notes']) {
      if (typeof e[k] !== 'string' || (k !== 'gate' && !e[k])) errors.push(`${at}: ${k} must be a non-empty string`)
    }
    for (const k of ['routes', 'modules', 'serverFlags', 'api', 'mcpTools', 'tests']) {
      if (!Array.isArray(e[k]) || e[k].some(v => typeof v !== 'string')) errors.push(`${at}: ${k} must be an array of strings`)
    }
    if (e.edition !== 'all' && e.edition !== 'cloud') errors.push(`${at}: bad edition ${JSON.stringify(e.edition)}`)
    if (!STATUSES.has(e.status)) errors.push(`${at}: bad status ${JSON.stringify(e.status)}`)
    if (typeof e.dataOwner === 'string' && !['server:db.json', 'supabase', 'stripe', 'external-snapshot'].includes(e.dataOwner) && !OWNER_RE.test(e.dataOwner)) {
      errors.push(`${at}: bad dataOwner ${JSON.stringify(e.dataOwner)}`)
    }
    // A field that is not a list was reported above; its items are not read, so a value such as
    // a number cannot throw here before the report is made.
    const items = v => (Array.isArray(v) ? v : [])
    for (const r of items(e.routes)) if (!routes.has(r)) errors.push(`${at}: unknown route ${r}`)
    for (const m of items(e.modules)) if (!modules.has(m)) errors.push(`${at}: unknown module ${m}`)
    for (const f of items(e.serverFlags)) if (!FLAG_RE.test(f)) errors.push(`${at}: bad server flag ${f}`)
    for (const o of items(e.api)) if (!api.has(o)) errors.push(`${at}: unknown api op ${o}`)
    for (const t of items(e.mcpTools)) if (!tools.has(t)) errors.push(`${at}: unknown mcp tool ${t}`)
    for (const t of items(e.tests)) if (!isRelFile(t)) errors.push(`${at}: unknown test file ${t}`)
  })
  return { ok: errors.length === 0, errors }
}

/* ------------------------------------------------------------------ build */

export async function build () {
  const registries = await loadRegistries()
  const source = JSON.parse(read(SOURCE))
  const v = validate(source, registries)
  if (!v.ok) throw new Error(`capability source invalid:\n${v.errors.join('\n')}`)
  const moduleById = new Map(registries.modules.map(m => [m.id, m]))
  const tagsByOp = new Map(registries.apiOperations.map(o => [o.op, o.tags]))
  const capabilities = [...source]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map(e => ({
      ...e,
      resolvedModules: e.modules.map(id => ({ id, group: moduleById.get(id).group, optIn: moduleById.get(id).optIn })),
      resolvedApi: e.api.map(op => ({ op, tags: tagsByOp.get(op) }))
    }))
  const usedRoutes = new Set(capabilities.flatMap(e => e.routes))
  const usedOps = new Set(capabilities.flatMap(e => e.api))
  const usedTools = new Set(capabilities.flatMap(e => e.mcpTools))
  const out = {
    schemaVersion: 1,
    generatedFrom: { files: [SOURCE, APP, MODULES, OPENAPI, MCP, ASK] },
    registries: {
      routes: registries.routes,
      modules: registries.modules,
      apiOperations: { count: registries.apiOperations.length, list: registries.apiOperations },
      mcpTools: registries.mcpTools,
      coachActions: registries.coachActions
    },
    capabilities,
    coverage: {
      routesWithoutCapability: registries.routes.filter(r => !usedRoutes.has(r)),
      apiOpsWithoutCapability: registries.apiOperations.map(o => o.op).filter(o => !usedOps.has(o)),
      mcpToolsWithoutCapability: registries.mcpTools.map(t => t.name).filter(t => !usedTools.has(t))
    }
  }
  return { out, text: JSON.stringify(out, null, 2) + '\n' }
}

/* ------------------------------------------------------------------- main */

function diffSummary (current, fresh) {
  const lines = []
  const curCaps = new Map((current.capabilities || []).map(e => [e.id, e]))
  const newCaps = new Map(fresh.capabilities.map(e => [e.id, e]))
  const added = [...newCaps.keys()].filter(id => !curCaps.has(id)).sort(byCodeUnit)
  const removed = [...curCaps.keys()].filter(id => !newCaps.has(id)).sort(byCodeUnit)
  const changed = [...newCaps.keys()].filter(id => curCaps.has(id) && JSON.stringify(curCaps.get(id)) !== JSON.stringify(newCaps.get(id))).sort(byCodeUnit)
  if (added.length) lines.push(`capabilities added: ${added.join(', ')}`)
  if (removed.length) lines.push(`capabilities removed: ${removed.join(', ')}`)
  if (changed.length) lines.push(`capabilities changed: ${changed.join(', ')}`)
  for (const [key, fmt] of [
    ['routes', r => r.registries.routes],
    ['modules', r => r.registries.modules.map(m => m.id)],
    ['apiOperations', r => r.registries.apiOperations.list.map(o => o.op)],
    ['mcpTools', r => r.registries.mcpTools.map(t => t.name)],
    ['coachActions', r => r.registries.coachActions]
  ]) {
    const a = new Set(fmt(current)), b = new Set(fmt(fresh))
    const plus = [...b].filter(x => !a.has(x)).sort(byCodeUnit)
    const minus = [...a].filter(x => !b.has(x)).sort(byCodeUnit)
    if (plus.length) lines.push(`${key} added: ${plus.join(', ')}`)
    if (minus.length) lines.push(`${key} removed: ${minus.join(', ')}`)
  }
  for (const k of ['routesWithoutCapability', 'apiOpsWithoutCapability', 'mcpToolsWithoutCapability']) {
    const a = JSON.stringify((current.coverage || {})[k]), b = JSON.stringify(fresh.coverage[k])
    if (a !== b) lines.push(`coverage.${k} changed: ${a} -> ${b}`)
  }
  if (!lines.length) lines.push('output differs (formatting or key order)')
  return lines
}

async function main () {
  const check = process.argv.includes('--check')
  const outPath = path.join(root, OUT)
  if (check && !fs.existsSync(outPath)) {
    console.error(`${OUT} is missing; run without --check to generate it`)
    process.exitCode = 1
    return
  }
  const { out, text } = await build()
  if (!check) {
    fs.writeFileSync(outPath, text)
    console.log(`wrote ${OUT} (${out.capabilities.length} capabilities)`)
    return
  }
  const current = fs.readFileSync(outPath, 'utf8')
  if (current === text) return
  console.error(`${OUT} is stale; run node scripts/build-capabilities.mjs to regenerate:`)
  for (const line of diffSummary(JSON.parse(current), out)) console.error(`  ${line}`)
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch(err => {
    console.error(err.message || err)
    process.exitCode = 1
  })
}

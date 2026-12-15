#!/usr/bin/env node
// A quick sanity check of the Garmin app that needs no Connect IQ SDK (the compiler needs the
// device files, which need a Garmin login: docs/GARMIN.md). Not a compiler: it catches the slips a
// compiler would, early and in CI-free comfort:
//   - brackets, braces and parentheses that do not pair up (strings and comments skipped)
//   - a Rez.Strings id the English strings do not have, or a language missing one
//   - a (:color) helper without its (:mono) twin (or (:big) without (:small)), or the other way round
//   - a product in manifest.xml that is not a Connect IQ device id (when the SDK is there; the
//     SDK Manager's device files count too)
//   - an em dash in the copy
//   - a raw System.getTimer() compare (it wraps after ~24.8 days; compare differences)
//   - a function named like a Monkey C keyword (`has`, `instanceof`, …): the parser stops there
//   - a manifest version that is not the app's (frontend/package.json), as for Zepp OS and Wear OS
//
//   node frontend/garmin/check.mjs [path to the Connect IQ SDK]
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const problems = []
const bad = (file, msg) => problems.push(`${file}: ${msg}`)

// Strips comments and string/char literals, keeping line breaks for line numbers.
function code (src) {
  let out = ''
  for (let i = 0; i < src.length; i++) {
    const c = src[i], d = src[i + 1]
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue }
    if (c === '/' && d === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i++ } i++; continue }
    if (c === '"' || c === "'") {
      const q = c
      i++
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; if (src[i] === '\n') break; i++ }
      out += q + q
      continue
    }
    out += c
  }
  return out
}

function pairs (file, src) {
  const open = { '(': ')', '[': ']', '{': '}' }
  const stack = []
  let line = 1
  for (const c of src) {
    if (c === '\n') line++
    if (open[c]) stack.push([c, line])
    else if (c === ')' || c === ']' || c === '}') {
      const top = stack.pop()
      if (!top || open[top[0]] !== c) { bad(file, `line ${line}: '${c}' does not close ${top ? `'${top[0]}' from line ${top[1]}` : 'anything'}`); return }
    }
  }
  if (stack.length) bad(file, `'${stack.at(-1)[0]}' from line ${stack.at(-1)[1]} is never closed`)
}

const KEYWORDS = new Set(['and', 'as', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'do', 'else', 'enum', 'extends', 'false', 'finally', 'for', 'function', 'has', 'hidden', 'if', 'import', 'instanceof', 'me', 'module', 'native', 'new', 'null', 'or', 'private', 'protected', 'public', 'return', 'self', 'static', 'switch', 'throw', 'true', 'try', 'typedef', 'using', 'var', 'while'])

const ids = file => new Set([...readFileSync(file, 'utf8').matchAll(/<string id="([a-z0-9_]+)">/g)].map(m => m[1]))
const eng = ids(join(here, 'resources', 'strings', 'strings.xml'))

const srcDir = join(here, 'source')
for (const f of readdirSync(srcDir).filter(f => f.endsWith('.mc'))) {
  const raw = readFileSync(join(srcDir, f), 'utf8')
  const src = code(raw)
  pairs(f, src)
  for (const m of raw.matchAll(/Rez\.Strings\.([A-Za-z0-9_]+)/g)) if (!eng.has(m[1])) bad(f, `Rez.Strings.${m[1]} is not in resources/strings`)
  // statements that look cut off: a line ending in an operator before a closing brace
  src.split('\n').forEach((l, i) => { if (/[^=!<>]=\s*$/.test(l) && !/^\s*\/\//.test(l)) bad(f, `line ${i + 1}: ends in '=': ${l.trim()}`) })
  for (const m of src.matchAll(/\bfunction\s+(\w+)/g)) if (KEYWORDS.has(m[1])) bad(f, `function ${m[1]}: a Monkey C keyword`)
  // System.getTimer() wraps (signed 32 bit, ~24.8 days): compare differences, never the raw value (#1928)
  src.split('\n').forEach((l, i) => { if (/(?<!-\s*)System\.getTimer\(\)\s*[<>]|[<>]=?\s*System\.getTimer\(\)/.test(l)) bad(f, `line ${i + 1}: compares System.getTimer() directly: ${l.trim()}`) })
  // twins: what one kind of watch builds, the other needs too (monkey.jungle picks one)
  // (color / mono both ways; a (:small) or (:nofixui) stub needs its real (:big) / (:fixui) one,
  // while a real one only the annotated code calls needs no stub; a (:nohands) screen needs
  // the Crossover's (:hands) one)
  const named = t => [...src.matchAll(new RegExp(`\\(:${t}\\)\\s*function\\s+(\\w+)`, 'g'))].map(m => m[1]).sort()
  for (const [a, b, both] of [['color', 'mono', true], ['big', 'small', false], ['fixui', 'nofixui', false], ['hands', 'nohands', false]]) {
    const one = named(a)
    const two = named(b)
    if (both ? one.join() !== two.join() : two.some(n => !one.includes(n))) bad(f, `(:${a}) ${one} and (:${b}) ${two} do not pair up`)
  }
}

for (const dir of readdirSync(here).filter(d => d.startsWith('resources-'))) {
  const file = join(here, dir, 'strings', 'strings.xml')
  const got = ids(file)
  for (const k of eng) if (!got.has(k)) bad(dir, `missing ${k}`)
  for (const k of got) if (!eng.has(k)) bad(dir, `${k} is not in English`)
}
for (const dir of ['resources', ...readdirSync(here).filter(d => d.startsWith('resources-'))]) {
  const xml = readFileSync(join(here, dir, 'strings', 'strings.xml'), 'utf8')
  if (/—/.test(xml)) bad(dir, 'an em dash in the copy')
  if (/%\d\$[sd]/.test(xml)) bad(dir, 'an Android placeholder (%1$s) Monkey C does not fill')
}

const manifest = readFileSync(join(here, 'manifest.xml'), 'utf8')
const products = [...manifest.matchAll(/<iq:product id="([a-z0-9_]+)"\/>/g)].map(m => m[1])
const appVersion = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version
const ciqVersion = (manifest.match(/<iq:application [^>]*version="([^"]+)"/) || [])[1]
if (ciqVersion !== appVersion) bad('manifest.xml', `version ${ciqVersion} is not the app's ${appVersion} (frontend/package.json)`)
const sdk = process.argv[2] || process.env.CIQ_SDK
const refDir = sdk && join(sdk, 'resources', 'device-reference')
if (refDir && existsSync(refDir)) {
  // also the device files the SDK Manager downloaded: they can be newer than the SDK (the fēnix 9
  // line came as device files while the SDK was still 9.2.0)
  const devDir = process.env.CIQ_DEVICES || join(homedir(), '.Garmin', 'ConnectIQ', 'Devices')
  const known = new Set([...readdirSync(refDir), ...(existsSync(devDir) ? readdirSync(devDir) : [])])
  for (const p of products) if (!known.has(p)) bad('manifest.xml', `${p} is not a Connect IQ device id`)
}
const jungle = readFileSync(join(here, 'monkey.jungle'), 'utf8')
for (const m of jungle.matchAll(/^(\w+)\.excludeAnnotations/gm)) if (m[1] !== 'base' && !products.includes(m[1])) bad('monkey.jungle', `${m[1]} is not in manifest.xml`)

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`garmin check: ${products.length} products, ${eng.size} strings, sources pair up`)

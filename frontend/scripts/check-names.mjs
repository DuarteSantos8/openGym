// Names used but never defined or imported, in the .js and .jsx files that `tsc -p .` skips
// (checkJs is off). Two branches can merge without a conflict and still lose an import: the finish
// summary would have crashed that way in 1.4.9. Only these errors count, everything else tsc says
// about untyped JavaScript is ignored. Runs with `npm run typecheck`.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Set by Vite's define, or a browser API without types.
const KNOWN = new Set(['__APP_VERSION__', '__SEASON_CLOCK__', 'BarcodeDetector'])
// Cannot find name (with and without a suggestion), no exported member (three wordings), no value for a shorthand.
const ERROR = /^(.+)\((\d+),\d+\): error TS(?:2304|2552|2305|2614|2724|18004): (.*)$/

const dir = mkdtempSync(join(tmpdir(), 'check-names-'))
const config = join(dir, 'tsconfig.json')
writeFileSync(config, JSON.stringify({ extends: join(ROOT, 'tsconfig.json'), include: [join(ROOT, 'src/**/*')],
  compilerOptions: { checkJs: true, strict: false, noUncheckedIndexedAccess: false } }))
const run = spawnSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', config, '--pretty', 'false'],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
rmSync(dir, { recursive: true, force: true })

const lines = run.stdout.split('\n')
// Untyped code always gives tsc something to say: silence means it did not run, not that all is well.
if (run.error || !lines.some(l => /: error TS\d+: /.test(l)) || lines.some(l => /^error TS/.test(l))) {
  console.error('check-names: tsc did not run properly', run.error || '', run.stderr, lines.slice(0, 5).join('\n'))
  process.exit(2)
}
const bad = lines.map(l => ERROR.exec(l)).filter(m => m && !KNOWN.has(/'([^']+)'/.exec(m[3])?.[1]))
for (const [, file, line, text] of bad) console.error(`${relative(ROOT, resolve(ROOT, file))}:${line}: ${text}`)
console.log(bad.length ? `${bad.length} undefined names.` : 'No undefined names in src/.')
process.exit(bad.length ? 1 : 0)

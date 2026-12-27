// What the browser reads before Home is the import graph of main.jsx. One plain import of these
// anywhere in it puts them back into every start; they load when they are opened.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SRC = dirname(fileURLToPath(import.meta.url))
function firstLoad() {
  const seen = new Map([[resolve(SRC, 'main.jsx'), null]])
  for (const [file] of seen) {
    if (!/\.(jsx?|ts)$/.test(file)) continue
    for (const m of readFileSync(file, 'utf8').matchAll(/^\s*(?:import|export)\s(?!type\b)(?:[^'"`;]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm)) {
      const to = resolve(dirname(file), m[1])
      if (!seen.has(to) && existsSync(to)) seen.set(to, file)
    }
  }
  return seen
}

it('the importer, the Coach sheet and the phone\'s first screens are not part of a start', () => {
  const seen = firstLoad()
  const path = f => { const out = []; for (let x = resolve(SRC, f); x; x = seen.get(x)) out.push(relative(SRC, x)); return out.join(' < ') }
  expect(seen.size).toBeGreaterThan(150)
  expect(seen.has(resolve(SRC, 'views/Workout.jsx'))).toBe(true)
  const found = ['lib/import-csv.js', 'lib/exercise-match.js', 'lib/log-workout.ts', 'components/TypedWorkoutSheet.jsx', 'components/WorkoutCoachSheet.jsx',
    'lib/coach-api.js', 'coach.css', 'admin.css', 'views/MobileOnboarding.jsx', 'views/PermissionSteps.jsx', 'views/Admin.jsx', 'views/Trainer.jsx']
    .filter(f => seen.has(resolve(SRC, f))).map(path)
  expect(found).toEqual([])
})

import { readFileSync } from 'node:fs'
import { transformHistoryBadge } from './history-badge.mjs'
import { applyStructural } from './structural.mjs'

const historyPath = 'frontend/src/sheets.jsx'
const layers = ['worker', 'pwa', 'training']
const readLayer = name => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'))

export function overlayEdits(readSource) {
  const source = readSource(historyPath)
  const updates = new Map([[historyPath, transformHistoryBadge(source)]])
  for (const layer of layers) {
    for (const [path, edits] of Object.entries(readLayer(layer))) {
      try {
        updates.set(path, applyStructural(path, updates.get(path) ?? readSource(path), edits))
      } catch (error) {
        throw new Error(`${layer}: ${error.message}`)
      }
    }
  }
  // PWA recovery: refuse poisoned cached code and keep the installed shell immutable.
  // Fail closed on upstream changes to these exact anchors.
  const swPath = 'frontend/public/sw.js'
  let sw = updates.get(swPath)
  for (const [before, after] of [
  [
    "caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {",
    "caches.match(e.request, { ignoreSearch: true }).then(hit => isCodeResponse(hit) ? hit : fetch(e.request).then(res => {"
  ],
  [
    "fetch(e.request).then(res => {\n      clearTimeout(slow)\n      if (res.ok && !res.redirected)",
    "fetch(e.request, e.request.mode === 'navigate' ? { cache: 'no-cache' } : undefined).then(res => {\n      clearTimeout(slow)\n      if (e.request.mode !== 'navigate' && res.ok && !res.redirected)"
  ]
]) {
    if (sw.split(before).length !== 2) throw new Error('PWA recovery anchor changed: ' + before)
    sw = sw.replace(before, after)
  }
  updates.set(swPath, sw)
  return updates
}

export const addedFiles = [
  'frontend/src/lib/adaptive-progression.js',
  'frontend/src/lib/record-period.js',
  'frontend/src/lib/tenrm.test.js',
  'frontend/src/components/workout-overlay.css',
  'frontend/src/lib/exercise-families.js',
  'frontend/src/lib/exercise-families.json',
  'frontend/src/lib/exercise-families.test.js',
  'frontend/src/lib/workout-reference-sets.js',
  'frontend/src/lib/workout-reference-sets.test.js',
]

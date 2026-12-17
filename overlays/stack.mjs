import { readFileSync } from 'node:fs'
import { applyStructural } from './structural.mjs'

const layers = ['worker', 'pwa', 'training']
const readLayer = name => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'))

export function overlayEdits(readSource) {
  const updates = new Map()
  for (const layer of layers) {
    for (const [path, edits] of Object.entries(readLayer(layer))) {
      try {
        updates.set(path, applyStructural(path, updates.get(path) ?? readSource(path), edits))
      } catch (error) {
        throw new Error(`${layer}: ${error.message}`)
      }
    }
  }
  return updates
}

export const addedFiles = [
  'api/coach/core/record-phase.js',
  'api/test/coach-record-phase.test.js',
  'frontend/src/lib/set-record-text.js',
  'frontend/src/lib/trophy-kinds.test.js',
]

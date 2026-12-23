import test from 'node:test'
import assert from 'node:assert/strict'
import { externalCataloguePlugin } from './external-catalogue-plugin.mjs'

test('only external builds replace generated catalogue modules', () => {
  const off = externalCataloguePlugin(false), on = externalCataloguePlugin(true)
  const path = '/repo/frontend/src/lib/exercises-data.js'
  assert.equal(off.load(path), null)
  assert.match(on.load(path), /__openGymCatalogue/)
  assert.match(on.load('/repo/frontend/src/instr/de.js'), /instructions/)
  assert.equal(on.load('/repo/frontend/src/lib/exercises.ts'), null)
  const id = on.resolveId('./exercise-muscle-map.json')
  assert.match(on.load(id), /muscleMap/)
  assert.match(on.load(on.resolveId('./catalogue-v13-ids.json')), /v13Ids/)
})

test('external build rewrites JSON attributes only for the catalogue imports', () => {
  const plugin = externalCataloguePlugin(true)
  const source = "import M from './exercise-muscle-map.json' with { type: 'json' }\n" +
    "import V from './catalogue-v13-ids.json' with { type: 'json' }\n" +
    "import X from './other.json' with { type: 'json' }"
  const result = plugin.transform(source, '/repo/frontend/src/lib/exercises.ts')
  assert.match(result, /exercise-muscle-map\.json'$/m)
  assert.match(result, /catalogue-v13-ids\.json'$/m)
  assert.match(result, /other\.json' with/)
  assert.equal(externalCataloguePlugin(false).transform(source, '/repo/frontend/src/lib/exercises.ts'), null)
})

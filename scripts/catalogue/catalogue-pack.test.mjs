import test from 'node:test'
import assert from 'node:assert/strict'
import { makeCataloguePack, validateCataloguePack, catalogueMediaPaths } from '../../frontend/src/lib/catalogue-pack.js'

const exercise = { id: '0025', name: 'bench press', bodyPart: 'chest', equipment: 'barbell',
  target: 'pectorals', secondaryMuscles: ['triceps'], category: 'strength', femaleVariant: '2440',
  muscleMap: { primaries: ['chest'], weights: { chest: 1 } }, instructions: ['Lift.'], description: 'Press.' }
const variant = { id: '2440', variantOf: '0025' }

test('converts source catalogue into the app format including aliases and translations', () => {
  const pack = makeCataloguePack([exercise, variant], { de: { '0025': { name: 'Bankdrücken' } } }, ['0025'])
  assert.equal(pack.rows.length, 1)
  assert.deepEqual(pack.rows[0], { id: '0025', n: 'bench press', bp: 'chest', eq: 'barbell',
    tg: 'pectorals', mg: 'triceps', sm: ['triceps'], img: '0025.webp', gif: '0025.mp4', cat: 'strength', fv: '2440' })
  assert.equal(pack.aliases['2440'], '0025')
  assert.deepEqual(pack.muscleMap['0025'], { primaries: ['chest'], muscleWeights: { chest: 1 } })
  assert.equal(pack.translations.de.name['0025'], 'Bankdrücken')
  assert.equal(pack.translations.en.instructions['0025'][0], 'Lift.')
  assert.deepEqual(validateCataloguePack(pack), pack)
  assert.deepEqual(catalogueMediaPaths(pack), new Set([
    'media/still/0025.webp', 'media/clip/0025.mp4', 'media/still/2440.webp', 'media/clip/2440.mp4'
  ]))
})

test('rejects invalid and duplicate identifiers and malformed packs', () => {
  const pack = makeCataloguePack([exercise], {}, [])
  assert.throws(() => validateCataloguePack({ ...pack, version: 2 }))
  assert.throws(() => validateCataloguePack({ ...pack, rows: [pack.rows[0], pack.rows[0]] }))
  assert.throws(() => validateCataloguePack({ ...pack, rows: [{ ...pack.rows[0], id: '../x' }] }))
  assert.throws(() => validateCataloguePack({ ...pack, rows: [{ ...pack.rows[0], img: '../x.webp' }] }))
  assert.throws(() => validateCataloguePack({ ...pack, aliases: { '2440': '9999' } }))
})

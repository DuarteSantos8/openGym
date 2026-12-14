import { describe, expect, it } from 'vitest'
import { compactExerciseName } from './exercise-families.js'
import data from './exercise-families.json'

describe('semantic exercise families', () => {
  it.each([
    ['2267','Leg Press'],['2661','Row'],['0576','Chest Press'],
    ['2291','Lat Pull'],['11254','Rev Fly'],['0599','Leg Curl'],
    ['0178','Lat Raise'],['0175','Cable Crunch'],['0430','Tri Ext'],
    ['0294','Biceps Curl'],['0585','Leg Ext'],
    ['0199','Tri Push'],['2777','Shoulder Ext'],
  ])('labels exercise %s as %s', (id, name) => expect(compactExerciseName(id, 'Fallback')).toBe(name))
  it.each([
    ['8225','Renegade Row Walk'], ['2980','Renegade Row'],
    ['1385','Calf Raise'], ['1501','Side Plank Row'], ['11275','Side Plank Row'],
    ['1775','Side Plank Add'], ['3460','Side Plank Add'],
    ['3264','Side Plank Leg Raise'], ['3770','Squat + Row'], ['3786','Squat + Row'],
    ['4132','Sumo Deadlift + Pull'], ['3577','Lunge + Clean & Press'],
    ['10560','Bench Press Catch'], ['6553','Single-leg RDL'],
    ['4629','Squat + Row'], ['4736','Push-up + Row'],
  ])('preserves the movement in %s as %s', (id, name) => expect(compactExerciseName(id, 'Fallback')).toBe(name))
  it.each([
    ['Shoulder Ext. Rotation', 'Ext Rot'],
    ['Shoulder Int. Rotation', 'Int Rot'],
    ['External Rotation', 'Ext Rot'],
    ['Shoulder Extension', 'Shoulder Ext'],
    ['Lateral Raise', 'Lat Raise'],
    ['Concentration Curl', 'Conc Curl'],
    ['Hip Abduction', 'Hip Abd'],
    ['Hip Adduction', 'Hip Add'],
    ['Triceps Kickback', 'Tri Kickb'],
    ['Glute Kickback', 'Glute Kickb'],
    ['Scapular Retraction', 'Scap Retr'],
    ['Straight-arm Pulldown', 'Str Arm Pull'],
    ['Mountain Climber', 'Mtn Climber'],
    ['Hamstring Stretch', 'Ham Stretch'],
    ['Close-grip Press', 'Close Grip'],
  ])('shortens every catalogue variant of %s to %s', (family, expected) => {
    const ids = Object.keys(data.entries).filter(id => data.families[data.entries[id]] === family)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(compactExerciseName(id, 'Fallback')).toBe(expected)
  })
  it('falls back for unknown IDs', () => expect(compactExerciseName('custom-abc','My Reverse Pull Down')).toBe('My Reverse Pull Down'))
  it('has only valid, compact family references', () => {
    for (const family of Object.values(data.entries)) {
      expect(data.families[family]).toBeTruthy()
      expect(data.families[family].length).toBeLessThanOrEqual(24)
    }
    expect(new Set(Object.values(data.families)).size).toBe(Object.keys(data.families).length)
  })
  it('keeps variant distinctions and avoids dropping a compound movement', () => {
    expect(compactExerciseName('0035', 'Fallback')).toBe('Skullcrusher')
    expect(compactExerciseName('0316', 'Fallback')).toBe('Incl Press')
    expect(compactExerciseName('2920', 'Fallback')).toBe('Single-leg RDL')
    expect(compactExerciseName('10997', 'Fallback')).toBe('Handstand to Planche')
    expect(compactExerciseName('__proto__', 'Custom')).toBe('Custom')
  })
})

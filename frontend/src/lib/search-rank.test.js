// What people type at the gym finds the lift they mean: the query list of the 1.4.8 search audit, each
// with the lift that has to be among the first three. An id is the one everyday exercise for those
// words, a pattern is for searches where any of a few names is right. Tune the ranking in
// lib/exercises.ts against the whole list, not against the one search somebody reported.
import { describe, expect, it } from 'vitest'
import { CATALOGUE, EXIDX, matchExercise, searchExercises } from './exercises.ts'

const WANTED = [
  ['single arm row', '0292'], ['one arm dumbbell row', '0292'], ['1 arm row', '0292'],
  ['single leg rdl', /single leg.*(romanian )?deadlift/],
  ['bulgarian split squat', /bulgarian split squat|split squat/], ['bss', '2290'],
  ['rdl', /^barbell romanian deadlift/], ['db rdl', /^dumbbell romanian deadlift/], ['ohp', '1162'],
  ['db ohp', /dumbbell.*(shoulder|overhead) press/], ['bp', /barbell bench press/],
  ['db bench', /^dumbbell bench press/], ['cgbp', '0030'], ['bb row', '0027'], ['bor', '0027'], ['ghr', '3193'],
  ['ghd', /glute.ham/], ['t bar row', /t.bar row/], ['tbar row', /t.bar row/], ['t-bar', /t.bar row/],
  ['hack squat', /hack squat/], ['goblet squat', /goblet squat/], ['front squat', /^barbell front squat/],
  ['back squat', '0043'], ['squat', '0043'], ['squats', '0043'], ['bench', '0025'], ['deadlifts', '0032'],
  ['conventional deadlift', '0032'], ['curl', '0031'], ['curls', '0031'],
  ['bicep curl', /^(barbell|dumbbell) (biceps )?curl$/], ['lateral raise', /^dumbbell lateral raise$/],
  ['side raise', '0334'], ['lat raise', /^dumbbell lateral raise$/], ['side lateral raise', /lateral raise/],
  ['lat pulldown', '0198'], ['pull down', '0198'], ['lat pull down', '0198'],
  ['leg extension', /^lever leg extension/], ['leg extensions', /^lever leg extension/],
  ['quad extension', /leg extension/], ['leg curl', /lying leg curl|seated leg curl/],
  ['hamstring curl', /leg curl/], ['calf raises', /calf raise/], ['calves', /calf raise/],
  ['face pull', /face pull/], ['facepull', /face pull/], ['facepulls', /face pull/],
  ['rear delt fly', /rear.*(fly|lateral)/], ['reverse fly', /reverse fly/], ['reverse pec deck', '0602'],
  ['pec deck', /pec deck|seated fly|lever.*fly/], ['pec dec', /pec deck|seated fly/], ['pec fly', /fly/],
  ['chest fly', /fly/], ['cable fly', /cable.*fly/], ['cable crossover', /cable.*cross/],
  ['cable cross over', /cable.*cross/], ['hip thrust', /^barbell hip thrust|hip thrust/],
  ['hipthrust', /hip thrust/], ['hip thrusts', /hip thrust/], ['tricep pushdown', /pushdown/],
  ['triceps push down', /push.?down/], ['rope pushdown', /rope.*pushdown|pushdown.*rope/], ['tricep rope', /rope/],
  ['tricep extension', /triceps extension/], ['skull crushers', /lying triceps extension|skull/],
  ['skullcrusher', /lying triceps extension|skull/], ['preacher curl', /preacher curl/],
  ['scott curl', /preacher curl/], ['hammer curl', /^dumbbell hammer curl/], ['farmers walk', '2133'],
  ["farmer's carry", /farmer/], ["farmer’s walk", /farmer/], ['shrugs', /^(barbell|dumbbell) shrug/],
  ['good morning', /good morning/], ['good mornings', /good morning/], ['nordic curl', /nordic/],
  ['chin up', /^chin.up$/], ['chinups', /^chin.up$/], ['pullups', '0652'], ['weighted pull up', /weighted pull.up/],
  ['assisted pull up', /assisted pull.up/], ['dips', /dip/], ['dip', /^(chest|triceps) dip/], ['push up', '0662'],
  ['pushups', '0662'], ['press ups', '0662'], ['ab wheel', /wheel/], ['ab rollout', /rollout|wheel/],
  ['leg raise', /leg raise/], ['hanging leg raises', /hanging leg raise/], ['plank', /plank/],
  ['russian twist', /russian twist/], ['incline bench', /^barbell incline bench press/],
  ['incline db press', /^dumbbell incline bench press/],
  ['incline dumbell bench pres', /^dumbbell incline bench press/], ['decline bench', /^barbell decline bench/],
  ['smith squat', /smith.*squat/], ['smith machine bench press', /smith.*bench press/],
  ['machine chest press', /chest press/], ['chest press', /chest press/], ['chest press machine', /chest press/],
  ['seated row', /seated row/], ['cable row', /cable.*seated row|seated.*row/], ['low row', /low.*row/],
  ['pendlay row', /pendlay/], ['arnold press', /arnold/], ['shoulder press machine', /lever.*shoulder press/],
  ['military press', /military/], ['landmine press', /landmine/], ['kb swing', /kettlebell swing/],
  ['kettlebell swings', /kettlebell swing/], ['clean and jerk', /clean and jerk/],
  ['clean & jerk', /clean and jerk/], ['snatch', /^barbell.*snatch/], ['box jumps', '3650'], ['adductor', /adduct/],
  ['abductor machine', /abduct/], ['hip abduction', /abduct/], ['inner thigh machine', /adduct/],
  ['back extension', /back extension|hyperextension/], ['hyperextensions', /hyperextension/],
  ['step ups', /step.up/], ['walking lunges', /walking lunge/], ['lunges', /lunge/], ['treadmill', /treadmill/],
  ['running', '0685'], ['bike', /bike|cycl/], ['rowing machine', '1161'], ['rower', '1161'], ['stairmaster', '2311'],
  ['elliptical', /ellip/], ['trap bar deadlift', /trap bar deadlift/], ['hex bar deadlift', '0811'],
  ['sumo deadlift', /^barbell sumo/], ['stiff legged deadlift', /stiff/], ['zercher', /zercher/],
  ['kickback', /kickback/], ['glute kickback', /kick.?back/], ['belt squat', /belt squat/], ['v bar', /v.bar/],
  ['ez bar curl', /ez.*curl/], ['ez curl', /ez.*curl/], ['ezbar curl', /ez.*curl/],
  ['concentration curl', /concentration/], ['straight arm pulldown', /straight arm/], ['pullover', /pullover/],
  ['upright row', /upright row/], ['wrist curl', /wrist curl/], ['forearm', '0126'], ['forearms', /wrist/],
  ['legs', /squat|leg press/], ['quads', /squat|leg press/], ['glutes', /hip thrust|bridge/],
  ['hamstrings', /leg curl|romanian/], ['core', '0274'], ['abs', /crunch|plank/], ['arms', /curl/],
  ['traps', /shrug/], ['lats', /pulldown|pull.up/], ['chest dumbbell', /^dumbbell.*(press|fly)/],
  ['dumbbell chest', /^dumbbell.*(press|fly)/], ['cable back', /cable/],
  ['triceps cable', /cable.*(pushdown|triceps)/], ['resistance band row', /band.*row/],
  ['barbel squat', /^barbell (full |)squat/], ['deadlfit', /deadlift$/], ['romainian deadlift', /romanian deadlift/],
  ['bulgerian split squat', /split squat/], ['tricpes extension', /triceps extension/],
  ['shoudler press', /shoulder press/], ['laterial raise', /lateral raise/], ['lat pull-down', '0198'],
  ['press leg', /leg press/], ['row cable seated', /cable.*seated.*row|seated.*row/],
  ['squat goblet', /goblet squat/], ['press bench incline dumbbell', /incline bench press/],
  ['overhead press', /overhead press|military|shoulder press/],
  ['overhead tricep extension', /overhead.*triceps extension/], ['db curls', /^dumbbell (biceps )?curl/],
  ['sldl', /stiff/], ['oblique', /oblique|side/], ['cossack squat', /cossack/], ['pistol squat', /pistol/],
  ['muscle up', /muscle.up/], ['sissy squat', /sissy/], ['reverse hyper', /reverse hyper/],
  ['copenhagen plank', '1775'], ['dead bug', /dead bug/], ['bird dog', /bird dog/], ['pallof press', /pallof/],
  ['wood chopper', /chop/], ['bayesian curl', '0190'], ['spider curl', /spider/], ['jm press', /jm/],
  ['meadows row', '4038'], ['seal row', /seal|prone.*row|incline row/],
  ['chest supported row', /chest supported|incline row/], ['helms row', '9698'],
  ['hammer strength chest press', '0577'], ['iso lateral row', /^lever .*row/], ['z press', /z press/],
  ['tib raise', /tibialis/], ['tibialis raise', /tibialis/], ['nordic hamstring curl', /nordic/],
  ['suitcase carry', /suitcase/], ['bodyweight squat', '1197'], ['air squat', /^air squat$/],
]

const first = (q, n = 3) => searchExercises(CATALOGUE, q).slice(0, n)
const ids = (q, n) => first(q, n).map(e => e.id)

it.each(WANTED)('"%s" has its lift in the first three', (q, wanted) => {
  const top = first(q)
  expect(top.some(e => (typeof wanted === 'string' ? e.id === wanted : wanted.test(e.n))), top.map(e => e.n).join(' ; ')).toBe(true)
})

describe('a bare word opens on the lift people mean', () => {
  it.each([
    ['squat', '0043'], ['curls', '0031'], ['ohp', '1162'], ['press ups', '0662'], ['pullups', '0652'], ['deadlift', '0032'],
    ['side raises', '0334'], ['bodyweight squat', '1197'], ['forearm', '0126'], ['rower', '1161'], ['running', '0685'],
    ['farmers walk', '2133'], ['single arm row', '0292'], ['1-arm row', '0292'], ['core', '0274'],
  ])('%s', (q, id) => { expect(ids(q, 1)).toEqual([id]) })
})

it('lists a plain name before the same name with something in brackets', () => {
  const names = searchExercises(CATALOGUE, 'russian twist').map(e => e.n)
  expect(names[0]).toBe('russian twist')
  expect(names.indexOf('dumbbell russian twist')).toBeLessThan(names.indexOf('russian twist (with medicine ball)'))
})

it('guesses at typos only for a word nothing has', () => {
  // "power" and "lower" are one letter from "rower".
  expect(searchExercises(CATALOGUE, 'rower').every(e => /row/.test(e.n))).toBe(true)
  expect(first('romainian deadlift', 1)[0].n).toMatch(/romanian deadlift/)
})

it('still finds an exercise of your own that is named the way it was typed', () => {
  const own = [
    { id: 'c1', n: 'Clean & Jerk', bp: 'full body', eq: 'barbell', custom: true },
    { id: 'c2', n: 'Scott curl', bp: 'upper arms', eq: 'barbell', custom: true },
  ]
  const list = [...own, ...CATALOGUE]
  expect(searchExercises(list, 'clean & jerk').slice(0, 3)).toContain(own[0])
  expect(searchExercises(list, 'scott curl')[0]).toBe(own[1])
  expect(matchExercise(EXIDX['0070'], 'scott curl')).toBe(true)
  expect(matchExercise(EXIDX['0070'], 'hex bar')).toBe(false)
})

it.each(['squat', 'curl', 'deadlift', 'back squat', 'ohp', 'plank', 'running', 'core', 'press ups', 'hex bar deadlift'])(
  'opens "%s" on your own exercise of that name', q => {
    const own = { id: 'c1', n: q[0].toUpperCase() + q.slice(1), bp: 'upper legs', eq: 'barbell', custom: true }
    expect(searchExercises([own, ...CATALOGUE], q)[0]).toBe(own)
  })

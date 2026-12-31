import { describe, expect, it, vi } from 'vitest'
import { workoutVolume } from './history.ts'
import { parseWhen, parseWorkoutCSV, parseBodyweight, mergeImport } from './import-csv.js'
import { muscleWeightsOf } from './muscles.ts'

const CSV = [
  'Date,Exercise,Weight,Reps,Set Type',
  '2026-08-08,Bench Press,100,5,Warm-up',
  '2026.08.08,Bench Press,80,5,Working',
  '8 Aug 2026,Bench Press,80,5,Working',
  '2026/08/08,Bench Press,85,3,Working',
].join('\n')

describe('CSV warm-up provenance', () => {
  it('retains the imported warm-up phase and excludes it from topW', () => {
    const parsed = parseWorkoutCSV(CSV, { unit: 'kg' })
    const entry = parsed.workouts[0].entries[0]

    expect(parsed.warmups).toBe(1)
    expect(entry.sets).toEqual([
      { w: 100, r: 5, done: true, phase: 'warmup' },
      { w: 80, r: 5, done: true },
      { w: 80, r: 5, done: true },
      { w: 85, r: 3, done: true },
    ])
    expect(entry.topW).toBe(85)
  })
})

// gravl writes its units in parentheses ("Weight (kg)", "Set Duration (sec)"). Header text is
// normalised before it is matched, so the alias table has to hold the normalised form — an alias
// written with the parentheses can never match. Sample rows are from the gravl export in !21.
const GRAVL = [
  'Date,Start Date,Workout,Source,Workout Duration (min),Energy,Exercise,Superset,Set,Set Type,Reps,Weight (kg),Distance (km),Set Duration (sec),Incline,Steps,Effort,Workout Notes',
  '2026/01/01,1:11 PM,Push Day,,11,11,Chin Up,No,1,Normal,11,11,0,,,,Ideal,felt strong',
  '2026/01/22,2:22 PM,External Something,APP,21,22,Walking,No,0,Normal,0,0,0,22,,,,',
].join('\n')

describe('gravl export', () => {
  it('reads slash dates, parenthesised weight and per-set duration', () => {
    const parsed = parseWorkoutCSV(GRAVL, { unit: 'kg' })

    expect(parsed.skipped).toBe(0)
    expect(parsed.from).toBe('2026-01-01')
    expect(parsed.to).toBe('2026-01-22')

    const [lift, cardio] = parsed.workouts
    expect(lift.name).toBe('Push Day')
    expect(lift.entries[0].sets).toEqual([{ w: 11, r: 11, done: true }])

    // "Set Duration (sec)" is seconds, not minutes: read as `time` it would land as 22 minutes.
    expect(cardio.entries[0].sets).toEqual([{ min: 0.4, speed: 0, done: true }])
  })
})

// A finished workout stores `vol = workoutVolume(w)`, which leaves warm-ups out; an imported one
// wrote the sum of every set, so the History row, the heatmap and the month totals read a number
// the app's own arithmetic never produces — and it stays wrong forever (QA C14).
const HEVY_WARMUPS = [
  'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe',
  '"QA","03 Mar 2025, 18:00","03 Mar 2025, 19:00","","Bench Press (Barbell)",,"",0,warmup,20,10,,,',
  '"QA","03 Mar 2025, 18:00","03 Mar 2025, 19:00","","Bench Press (Barbell)",,"",1,normal,60,5,,,',
  '"QA","03 Mar 2025, 18:00","03 Mar 2025, 19:00","","Bench Press (Barbell)",,"",2,normal,60,5,,,',
  '"QA","03 Mar 2025, 18:00","03 Mar 2025, 19:00","","Squat (Barbell)",,"",0,warmup,40,5,,,',
  '"QA","03 Mar 2025, 18:00","03 Mar 2025, 19:00","","Squat (Barbell)",,"",1,normal,100,5,,,',
].join('\n')

describe('imported volume', () => {
  it('stores the work-set volume, the same number workoutVolume computes', () => {
    const [w] = parseWorkoutCSV(HEVY_WARMUPS, { unit: 'kg' }).workouts
    expect(w.vol).toBe(1100)
    expect(w.vol).toBe(workoutVolume(w))
  })
})

// Two exports of the same account, the second one a week later. Each parse invents fresh ids for
// the names it cannot match, so the merge has to find the custom exercise the first import created
// — otherwise the Library lists "Zorb Roller" twice with half the history each (QA C12).
const hevyDay = (title, day, name, w, r) =>
  `"${title}","${day} Mar 2025, 18:00","${day} Mar 2025, 19:00","","${name}",,"",0,normal,${w},${r},,,`
const HEVY_HEAD = HEVY_WARMUPS.split('\n')[0]
const EXPORT_A = [HEVY_HEAD, hevyDay('Day A', '02', 'Zorb Roller', 49, 8), hevyDay('Day A', '02', 'Bench Press (Barbell)', 80, 5)].join('\n')
const EXPORT_B = [HEVY_HEAD, hevyDay('Day A', '02', 'Zorb Roller', 49, 8), hevyDay('Day B', '09', 'Zorb Roller', 30, 15)].join('\n')

// Hevy's CSV writes a line break inside a note as the two characters `\n`, and a weight read
// from another unit kept only a tenth, so 45 lb came in as 20.4 kg (44.97 lb).
describe('Hevy notes and converted weights', () => {
  const note = (desc, exNote) =>
    `"Legs","03 Mar 2025, 18:00","03 Mar 2025, 19:00","${desc}","Squat (Barbell)",,"${exNote}",0,normal,100,5,,,`

  it('turns Hevy\'s escaped line breaks back into line breaks', () => {
    const [w] = parseWorkoutCSV([HEVY_HEAD, note('Felt slow.\\nKnee ok', 'Belt on\\r\\nLast set hard')].join('\n'), { unit: 'kg' }).workouts
    expect(w.note).toBe('Felt slow.\nKnee ok')
    expect(w.entries[0].note).toBe('Belt on\nLast set hard')
  })

  it('leaves another app\'s notes as they are', () => {
    const [w] = parseWorkoutCSV('Date,Exercise,Weight,Reps,Notes\n2025-03-03,Squat,100,5,a\\nb', { unit: 'kg' }).workouts
    expect(w.entries[0].note).toBe('a\\nb')
  })

  it('reads distance_miles from an imperial Hevy export', () => {
    const head = HEVY_HEAD.replace('weight_kg', 'weight_lbs').replace('distance_km', 'distance_miles')
    const run = '"Run","25 Nov 2026, 07:05","25 Nov 2026, 08:00","","Running",,"",0,normal,,,3.1,1800,'
    const p = parseWorkoutCSV([head, run].join('\n'), { unit: 'lb' })
    expect(p.skipped).toBe(0)
    expect(p.workouts[0].entries[0].sets[0]).toMatchObject({ min: 30, speed: 10 })
  })

  it('keeps a converted weight to the hundredth', () => {
    const p = parseWorkoutCSV('Date,Exercise,Weight,Weight Unit,Reps\n2025-03-03,Squat,45,lbs,5', { unit: 'kg' })
    expect(p.workouts[0].entries[0].sets[0].w).toBe(20.41)
    const back = parseWorkoutCSV('Date,Exercise,Weight,Weight Unit,Reps\n2025-03-03,Squat,20.41,kg,5', { unit: 'lb' })
    expect(back.workouts[0].entries[0].sets[0].w).toBe(45)
  })
})

describe('mergeImport and custom exercises', () => {
  const fresh = () => ({ workouts: [], customEx: [], exWeights: {}, bodyweight: [] })

  it('keeps an unknown exercise and its sets without guessing a muscle group', () => {
    const S = fresh()
    mergeImport(S, parseWorkoutCSV(EXPORT_A, { unit: 'kg' }))

    const [zorb] = S.customEx
    expect(zorb.bp).toBeNull()
    expect(muscleWeightsOf(zorb)).toEqual({})
    expect(S.workouts[0].entries[0]).toMatchObject({
      id: zorb.id,
      sets: [{ w: 49, r: 8, done: true }],
    })
    expect(S.workouts[0].entries[1].id).toBe('0025')
  })

  it('still uses the category in the file or a recognised word in the exercise name', () => {
    const csv = [
      'Date,Exercise,Weight,Reps,Category',
      '2025-03-02,Zorb Roller,49,8,Shoulders',
      '2025-03-02,Zorb Neck Pulley,5,10,',
    ].join('\n')

    const { customEx } = parseWorkoutCSV(csv, { unit: 'kg' })
    expect(customEx.map(ex => ex.bp)).toEqual(['shoulders', 'neck'])
  })

  it('reuses the custom exercise an earlier import created for the same name', () => {
    const S = fresh()
    mergeImport(S, parseWorkoutCSV(EXPORT_A, { unit: 'kg' }))
    const [zorb] = S.customEx
    expect(zorb.n).toBe('zorb roller')

    expect(mergeImport(S, parseWorkoutCSV(EXPORT_B, { unit: 'kg' }))).toEqual({ added: 1, skipped: 1 })
    expect(S.customEx).toHaveLength(1)
    // The new day points at the existing exercise, so its history is one line, not two.
    expect(S.workouts.map(w => w.entries[0].id)).toEqual([zorb.id, zorb.id])
    expect(S.exWeights[zorb.id]).toEqual({ w: 30, d: '2025-03-09' })
  })

  it('matches the name regardless of case and spacing, including one the user made by hand', () => {
    const S = fresh()
    S.customEx.push({ id: 'mine', n: 'Zorb  Roller ', bp: 'waist', custom: true })
    mergeImport(S, parseWorkoutCSV(EXPORT_A, { unit: 'kg' }))
    expect(S.customEx).toHaveLength(1)
    expect(S.customEx[0].bp).toBe('waist')
    expect(S.workouts[0].entries.map(e => e.id)).toEqual(['mine', '0025'])
  })
})

// Hevy (and Strong) localize the date on every CSV row to the language the app was set to.
// A French history imported as five months out of twelve: janv./mars/sept./oct./nov. happen
// to look English, while `févr.`/`août`/`déc.` carry an accent inside the first three letters
// and `avr.`/`mai`/`juin`/`juil.` are simply other words. Every rejected row was dropped as
// `skipped`, so 778 Hevy workouts came in as 323.
const FR_MONTHS = [
  ['20 janv. 2024, 18:00', '2024-01-20'],
  ['12 févr. 2024, 18:00', '2024-02-12'],
  ['3 mars 2024, 18:00', '2024-03-03'],
  ['8 avr. 2024, 18:00', '2024-04-08'],
  ['14 mai 2024, 18:00', '2024-05-14'],
  ['2 juin 2024, 18:00', '2024-06-02'],
  ['9 juil. 2024, 18:00', '2024-07-09'],
  ['21 août 2024, 18:00', '2024-08-21'],
  ['5 sept. 2024, 18:00', '2024-09-05'],
  ['7 oct. 2024, 18:00', '2024-10-07'],
  ['11 nov. 2024, 18:00', '2024-11-11'],
  ['23 déc. 2024, 18:00', '2024-12-23'],
]

describe('localized month names', () => {
  it('reads all twelve French months', () => {
    for (const [input, day] of FR_MONTHS) {
      expect(parseWhen(input), input).toMatchObject({ d: day })
    }
  })

  // juin and juil. share their first three letters, so a 3-letter key cannot tell them apart.
  it('tells June from July past the third letter', () => {
    expect(parseWhen('2 juin 2024').d).toBe('2024-06-02')
    expect(parseWhen('2 juillet 2024').d).toBe('2024-07-02')
    expect(parseWhen('2 giugno 2024').d).toBe('2024-06-02')
    expect(parseWhen('2 luglio 2024').d).toBe('2024-07-02')
  })

  // Dutch writes March as "maart" (short "mrt."), which none of the prefixes above reach: every
  // March row of a Dutch export was skipped. The rest of the Dutch year shares its keys with others.
  it('reads all twelve Dutch months, written out and shortened', () => {
    const long = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
    const short = ['jan.', 'feb.', 'mrt.', 'apr.', 'mei', 'jun.', 'jul.', 'aug.', 'sep.', 'okt.', 'nov.', 'dec.']
    for (const names of [long, short]) {
      names.forEach((name, i) => {
        const input = `4 ${name} 2024, 18:00`
        expect(parseWhen(input), input).toMatchObject({ d: `2024-${String(i + 1).padStart(2, '0')}-04` })
      })
    }
    // a word that only starts like it is still no month
    expect(parseWhen('4 maar 2024')).toBe(null)
  })

  it('still reads English, month-first and numeric dates', () => {
    expect(parseWhen('18 Sep 2022, 10:30')).toMatchObject({ d: '2022-09-18' })
    expect(parseWhen('22 Dec 2025, 08:00')).toMatchObject({ d: '2025-12-22' })
    expect(parseWhen('Aug 8, 2026')).toMatchObject({ d: '2026-08-08' })
    expect(parseWhen('2026-08-08')).toMatchObject({ d: '2026-08-08' })
    expect(parseWhen('07/03/2024')).toMatchObject({ d: '2024-03-07' })
  })

  // A word that is not a month must not be read as one: the row falls through and is skipped
  // rather than landing on an invented date.
  it('rejects a word that names no month', () => {
    expect(parseWhen('1 blah 2024')).toBe(null)
    expect(parseWhen('')).toBe(null)
  })

  it('imports a French Hevy export whole', () => {
    const csv = [
      'title,start_time,end_time,exercise_title,set_index,set_type,weight_kg,reps',
      ...FR_MONTHS.map(([when], i) =>
        `Séance,"${when}","${when}",Bench Press,${i + 1},normal,80,5`),
    ].join('\n')
    const parsed = parseWorkoutCSV(csv, { unit: 'kg' })

    expect(parsed.source).toBe('Hevy')
    expect(parsed.skipped).toBe(0)
    expect(parsed.sets).toBe(12)
    expect(parsed.workouts).toHaveLength(12)   // one per month, none dropped
    expect(parsed.from).toBe('2024-01-20')
    expect(parsed.to).toBe('2024-12-23')
  })
})

// Strong's current export (GitHub #394): ';'-separated, "Workout #" in front of the name, the
// workout's length in seconds and distances in meters.
const STRONG_NEW = [
  '"Workout #";"Date";"Workout Name";"Duration (sec)";"Exercise Name";"Set Order";"Weight (kg)";"Reps";"RPE";"Distance (meters)";"Seconds";"Notes";"Workout Notes"',
  '1;"2026-09-01 18:00:00";"Push";3720;"Bench Press (Barbell)";1;60;10;;;0;"";""',
  '1;"2026-09-01 18:00:00";"Push";3720;"Bench Press (Barbell)";2;62,5;8;8;;0;"";""',
  '1;"2026-09-01 18:00:00";"Push";3720;"Plank";1;0;0;;;60;"";""',
  '2;"2026-09-03 07:30:00";"Legs";1800;"Running";1;0;0;;5000;1500;"";""',
].join('\n')

describe('Strong semicolon export', () => {
  it('reads the columns, the duration in seconds and meters as meters', () => {
    const parsed = parseWorkoutCSV(STRONG_NEW, { unit: 'kg' })
    expect(parsed.error).toBeUndefined()
    expect(parsed.source).toBe('Strong')
    const [push, legs] = parsed.workouts
    expect(push.name).toBe('Push')
    expect((push.end - push.start) / 60000).toBe(62)
    expect(push.entries[0].sets.map(s => s.w)).toEqual([60, 62.5])
    expect(push.entries[1].sets[0].sec).toBe(60)
    expect(legs.name).toBe('Legs')
    expect((legs.end - legs.start) / 60000).toBe(30)
    // 5000 m in 25 min is 12 km/h, not 12,000.
    expect(legs.entries[0].sets[0]).toMatchObject({ min: 25, speed: 12 })
  })
})

describe('cardio effort imports', () => {
  it('keeps RPE on a run row so fatigue can account for duration and effort', () => {
    const csv = [
      'Date,Workout Name,Exercise,Distance km,Seconds,RPE',
      '2026-09-10,Tempo Run,Run,5,1500,8',
    ].join('\n')
    const parsed = parseWorkoutCSV(csv, { unit: 'kg' })

    expect(parsed.rpeSets).toBe(1)
    expect(parsed.workouts[0].entries[0].sets[0]).toMatchObject({
      min: 25, speed: 12, rpe: 8, done: true,
    })
  })
})

describe('session past midnight', () => {
  it('Hevy CSV: 23:30 to 00:20 the next day is 50 minutes on the start day', () => {
    const csv = [
      '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"',
      '"Run","6 Sep 2026, 23:30","7 Sep 2026, 00:20","","Running",,"",0,"normal",,,8.2,2900,',
    ].join('\n')
    const [w] = parseWorkoutCSV(csv, { unit: 'kg' }).workouts
    expect(w.d).toBe('2026-09-06')
    expect((w.end - w.start) / 60000).toBe(50)
  })
})

describe('impossible dates and numbers', () => {
  it('parseWhen refuses days that do not exist, are ancient or in the future', () => {
    for (const s of ['0001-01-01', '9999-12-31', '2026-02-31', '2026-13-45', '31/02/2024', '2024-03-07 25:00']) {
      expect(parseWhen(s), s).toBeNull()
    }
    expect(parseWhen('2024-02-29')).toEqual({ d: '2024-02-29', t: null })
  })

  it('skips broken rows instead of filing them', () => {
    const csv = [
      'Date,Exercise,Category,Weight,Weight Unit,Reps',
      '2026-09-10,Squat,Legs,100,kgs,5',
      '2026-09-10,Leg Press,Legs,1e308,kgs,10',
      '2026-09-10,Leg Press,Legs,-50,kgs,-5',
      '2026-09-10,Leg Press,Legs,99999999,kgs,999999',
      '2026-09-10,Leg Press,Legs,200,kgs,1001',
      '0001-01-01,Ancient Lift,Legs,50,kgs,5',
      '9999-12-31,Future Lift,Legs,50,kgs,5',
      '2026-02-31,Bad Date Lift,Legs,50,kgs,5',
    ].join('\n')
    const parsed = parseWorkoutCSV(csv, { unit: 'kg' })
    expect(parsed.skipped).toBe(7)
    expect(parsed.workouts).toHaveLength(1)
    expect(parsed.workouts[0].entries.flatMap(e => e.sets)).toEqual([{ w: 100, r: 5, done: true }])
  })

  it('body weight drops future days and impossible weights', () => {
    const parsed = parseBodyweight('Date,Weight (kg)\n2026-01-01,70\n2026-01-02,-70\n2026-01-03,9000\n2099-01-01,70', { unit: 'kg' })
    expect(parsed.bodyweight.map(b => b.d)).toEqual(['2026-01-01'])
  })
})


describe('AM/PM time parsing', () => {
  it('converts 12-hour times and keeps 24-hour times', () => {
    expect(parseWhen('2026-09-06 12:20 AM')).toEqual({ d: '2026-09-06', t: 20 * 60000 })
    expect(parseWhen('2026-09-06 12:20 PM')).toEqual({ d: '2026-09-06', t: 12 * 3600000 + 20 * 60000 })
    expect(parseWhen('2026-09-06 1:05 p.m.')).toEqual({ d: '2026-09-06', t: 13 * 3600000 + 5 * 60000 })
    expect(parseWhen('2026-09-06 1:05 P.M.')).toEqual({ d: '2026-09-06', t: 13 * 3600000 + 5 * 60000 })
    expect(parseWhen('6 Sep 2026, 1:05 A.M.')).toEqual({ d: '2026-09-06', t: 1 * 3600000 + 5 * 60000 })
    expect(parseWhen('Sep 6, 2026, 1:05 P.M.')).toEqual({ d: '2026-09-06', t: 13 * 3600000 + 5 * 60000 })
    expect(parseWhen('06/09/2026, 1:05 A.M.')).toEqual({ d: '2026-09-06', t: 1 * 3600000 + 5 * 60000 })
    expect(parseWhen('2026-09-06 13:05')).toEqual({ d: '2026-09-06', t: 13 * 3600000 + 5 * 60000 })
    expect(parseWhen('2026-09-06 1:05:30 PM')).toEqual({ d: '2026-09-06', t: 13 * 3600000 + 5 * 60000 + 30 * 1000 })
    expect(parseWhen('6 Sep 2026, 1:05:30 pm')).toEqual({ d: '2026-09-06', t: 13 * 3600000 + 5 * 60000 + 30 * 1000 })
  })

  it('rejects an impossible 12-hour clock value', () => {
    expect(parseWhen('2026-09-06 13:05 PM')).toBeNull()
    expect(parseWhen('2026-09-06 1:05:99 PM')).toBeNull()
  })

  it.each(['2025-12-27', '27 Dec 2025,', 'Dec 27, 2025,', '27/12/2025,'])('keeps seconds and AM/PM separate for %s', date => {
    expect(parseWhen(`${date} 1:05:30 PM`)).toEqual({ d: '2025-12-27', t: 13 * 3600000 + 5 * 60000 + 30 * 1000 })
    expect(parseWhen(`${date} 12:05:30 AM`)).toEqual({ d: '2025-12-27', t: 5 * 60000 + 30 * 1000 })
    expect(parseWhen(`${date} 13:05:30`)).toEqual({ d: '2025-12-27', t: 13 * 3600000 + 5 * 60000 + 30 * 1000 })
    expect(parseWhen(`${date} 11:59:99 PM`)).toBeNull()
    expect(parseWhen(`${date} 23:59:99`)).toBeNull()
  })

  it('imports Hevy afternoon workouts with their full duration', () => {
    const csv = [
      HEVY_HEAD,
      '"Push","Dec 27, 2025, 12:04 PM","Dec 27, 2025, 1:25 PM","","Chest Press (Machine)",,"",0,"normal",20,12,,,',
      '"Legs","Dec 28, 2025, 6:10 PM","Dec 28, 2025, 7:00 PM","","Leg Press (Machine)",,"",0,"normal",60,10,,,',
    ].join('\n')
    const parsed = parseWorkoutCSV(csv, { unit: 'kg' })
    expect(parsed.skipped).toBe(0)
    expect(parsed.workouts).toHaveLength(2)
    const [push, legs] = parsed.workouts
    expect(push.start).toBe(new Date(2025, 11, 27, 12, 4).getTime())
    expect((push.end - push.start) / 60000).toBe(81)
    expect(legs.start).toBe(new Date(2025, 11, 28, 18, 10).getTime())
    expect((legs.end - legs.start) / 60000).toBe(50)
  })

  it('parses numeric dd/mm/yy dates and rejects malformed years (#2188)', () => {
    expect(parseWhen('07/03/24')).toEqual({ d: '2024-03-07', t: null })
    expect(parseWhen('7/3/24')).toEqual({ d: '2024-03-07', t: null })
    expect(parseWhen('20.12.26')).toEqual({ d: '2026-12-20', t: null })
    expect(parseWhen('29/02/24')).toEqual({ d: '2024-02-29', t: null })
    expect(parseWhen('01/01/99')).toEqual({ d: '1999-01-01', t: null })
    expect(parseWhen('27/12/25, 1:05:30 PM')).toEqual({ d: '2025-12-27', t: 13 * 3600000 + 5 * 60000 + 30 * 1000 })
    expect(parseWhen('29/02/25')).toBeNull()
    expect(parseWhen('07/03/202')).toBeNull()
    expect(parseWhen('01/01/69')).toBeNull()

    const csv = 'Date,Exercise,Weight,Reps\n27/12/25,Bench Press,80,5\n'
    const parsed = parseWorkoutCSV(csv, { unit: 'kg' })
    expect(parsed.skipped).toBe(0)
    expect(parsed.workouts).toHaveLength(1)
    expect(parsed.from).toBe('2025-12-27')
  })
})

describe('day and month in a numeric date (#2188)', () => {
  const days = dates => parseWorkoutCSV('Date,Exercise,Weight,Reps\n' + dates.map(d => d + ',Bench Press,80,5\n').join(''), { unit: 'kg' }).workouts.map(w => w.d).sort()
  it('one date that can only be month first settles the whole file, two digits or four', () => {
    expect(days(['12/05/24', '12/25/24'])).toEqual(['2024-12-05', '2024-12-25'])
    expect(days(['12/05/2024', '12/25/2024'])).toEqual(['2024-12-05', '2024-12-25'])
  })
  it('stays day first when the file says so, says nothing, or says both', () => {
    expect(days(['25/12/24', '05/12/24'])).toEqual(['2024-12-05', '2024-12-25'])
    expect(days(['03/04/24'])).toEqual(['2024-04-03'])
    expect(days(['03/04/24', '25/12/24', '12/26/24'])).toEqual(['2024-04-03', '2024-12-25', '2024-12-26'])
  })
  it('reads a body-weight file the same way', () => {
    const b = parseBodyweight('Date,Weight\n12/05/24,80\n12/25/24,79\n', { unit: 'kg' })
    expect(b.bodyweight.map(x => x.d).sort()).toEqual(['2024-12-05', '2024-12-25'])
  })
  it('reads the end of a workout and a Strong measurements file the same way', () => {
    const { workouts } = parseWorkoutCSV('Title,start_time,end_time,exercise_title,set_index,weight_kg,reps\n'
      + 'Push,12/05/2024 23:30,12/06/2024 00:20,Bench Press,0,80,5\nPush,12/25/2024 18:00,12/25/2024 19:00,Bench Press,0,80,5\n', { unit: 'kg' })
    expect(workouts.map(w => [w.d, (w.end - w.start) / 60000])).toEqual([['2024-12-05', 50], ['2024-12-25', 60]])
    const b = parseBodyweight('Date,Measurement Type,Value,Unit\n12/05/2024,Weight,80,kg\n12/25/2024,Weight,79,kg\n', { unit: 'kg' })
    expect(b.bodyweight.map(x => x.d).sort()).toEqual(['2024-12-05', '2024-12-25'])
  })
  it('puts the measurements of a row on the same day as its weight', () => {
    const b = parseBodyweight('date,weight_kg,waist_cm\n12/05/2024,80,84\n12/25/2024,79,83\n', { unit: 'kg' })
    expect(b.measurements.map(x => x.d).sort()).toEqual(['2024-12-05', '2024-12-25'])
  })
  it('keeps the start time of our own export when the day-first reading is still ahead', () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00') })
    try {
      const { workouts } = parseWorkoutCSV('date,start_time,exercise,exercise_id,set_type,weight_kg,reps\n'
        + '05/12/2026,05/12/2026 07:15,Bench Press,,normal,80,5\n05/25/2026,05/25/2026 07:15,Bench Press,,normal,80,5\n', { unit: 'kg' })
      expect(workouts.map(w => [w.d, new Date(w.start).getHours()])).toEqual([['2026-05-12', 7], ['2026-05-25', 7]])
    } finally { vi.useRealTimers() }
  })
})

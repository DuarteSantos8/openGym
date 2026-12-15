// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js'

// What an import does with a record that is already there, and what the person is told before and
// after. One test per way in; each runs the real sheet on the real stores and reads the screen, not
// the helper behind it. The rules, as they stand:
//   - a file from another app: a day that already has a workout (or a weigh-in, or a check-in) keeps
//     its own, the file's is left out, and the sheet says how many days that is. There is no
//     "replace" choice anywhere in it.
//   - Liftosaur and Liftoff routines: one imported before stays as it is, and the sheet says so.
//   - Hevy: workouts and weigh-ins as above. A routine imported from Hevy before is REPLACED by
//     Hevy's version (lib/import-hevy.js mergeHevyRoutines), and the sheet says so before Import.
//   - a plan file and a routine link: always added as new routines, said on the sheet; the weekly
//     schedule is the one thing that is replaced, and only when its switch is turned on.
//   - a health file: per kind "N new of M". A session already there is not new. A day of vitals whose
//     values differ counts as new and takes the file's values (a day you removed is never brought back).
//   - OpenNutriTracker: an entry that came from the same source id is updated in place, and the
//     result says how many.
// ImportPreviews.cancel.test.jsx covers the backup (replace, merge or cancel).
globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../lib/nav.js', async importOriginal => ({ ...(await importOriginal()), nav: vi.fn() }))

const { DEF, useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { bindUI } = await import('./ui.jsx')
const { importFromApp, importFromHevy } = await import('./ImportSheets.jsx')
const { healthImportSheet } = await import('./HealthImportSheet.jsx')
const { openRoutinePayload, _resetRoutineLinksForTests } = await import('./RoutineShare.jsx')
const { importPlanFile } = await import('../sheets.jsx')
const { default: OntImport } = await import('./nutrition/OntImport.jsx')
const { encodePayload, routineLinkBundle } = await import('../lib/routine-link.js')
const { buildPlanBundle } = await import('../lib/plan-share.js')
const { mergeImport, parseImport } = await import('../lib/import-csv.js')
const { hevyRoutinesHere, parseHevyRoutines } = await import('../lib/import-hevy.js')
const { activitiesOf } = await import('../lib/activities.js')

const BENCH = '0025'
const mounted = []
const clone = x => structuredClone(x)

beforeEach(() => {
  bindUI(useUI)
  localStorage.clear(); sessionStorage.clear()
  _resetRoutineLinksForTests()
  useUI.setState({ sheets: [], toast: vi.fn() })
  useStore.setState({
    user: null, ready: true,
    S: {
      ...clone(DEF), unit: 'kg', customEx: [], workouts: [], routines: [], week: {}, bodyweight: [], measurements: [], activities: {},
      modules: { nutrition: true }, nutritionEntries: [],
    },
  })
  useStore.getState().update(() => {})
})
afterEach(() => {
  act(() => { while (mounted.length) { const [r, h] = mounted.pop(); r.unmount(); h.remove() } })
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const S = () => useStore.getState().S
const seed = fn => act(() => { useStore.getState().update(s => fn(s)) })
const toastMsg = () => useUI.getState().toast.mock.calls.at(-1)?.[0]
function mount(node) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(node))
  return { host, root }
}
function show(sheet = useUI.getState().sheets.at(-1)) {
  const close = vi.fn(() => useUI.getState().closeSheet(sheet.id))
  return { sheet, close, ...mount(sheet.render(close)) }
}
const find = (host, label, sel = 'button') => [...host.querySelectorAll(sel)].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const press = (host, label) => act(() => find(host, label).click())
const tile = (host, label) => [...host.querySelectorAll('.tile')].find(x => x.querySelector('.l').textContent === label)?.querySelector('.v').textContent
const lines = host => [...host.querySelectorAll('.small')].map(x => x.textContent)
const type = (input, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const ask = async (text, name = 'export.csv') => {
  await importFromApp(new File([text], name))
  return useUI.getState().sheets.at(-1) ? show() : null
}
const csv = (head, ...rows) => [head, ...rows].join('\n')

/* ------------------------------------ a file from another app ------------------------------------ */

describe('workouts in a file from another app', () => {
  const HEAD = 'Date,Workout Name,Exercise Name,Set Order,Weight,Reps'
  const FILE = csv(HEAD, '2026-01-02 10:00:00,Push,Bench Press (Barbell),1,60,5', '2026-01-09 10:00:00,Push,Bench Press (Barbell),1,62,5')
  const MINE = { id: 'mine', d: '2026-01-02', name: 'Mine', entries: [{ id: BENCH, sets: [{ w: 100, r: 3, done: true }] }] }

  it('a day that already has a workout keeps it: the file’s is left out, and the sheet says how many', async () => {
    seed(s => { s.workouts = [clone(MINE)] })
    const { host } = await ask(FILE)
    expect(tile(host, 'Workouts')).toBe('2')                                   // what the file holds
    expect(lines(host)).toContain('1 days already have data here and will be left alone.')
    expect(find(host, 'Import').disabled).toBe(false)
    // No way to choose "replace" here: the sheet offers Import, Cancel and the exercise choices only.
    expect(host.textContent).not.toMatch(/replace|overwrit/i)
    press(host, 'Import')
    expect(S().workouts.find(w => w.id === 'mine')).toEqual(MINE)               // untouched
    expect(S().workouts.map(w => w.d).sort()).toEqual(['2026-01-02', '2026-01-09'])
    expect(S().workouts.filter(w => w.d === '2026-01-02')).toHaveLength(1)
    expect(toastMsg()).toBe('1 workout imported')
  })

  it('a file whose days are all here is "nothing new", and importing it changes nothing', async () => {
    seed(s => { s.workouts = [clone(MINE), { id: 'mine2', d: '2026-01-09', name: 'Mine too', entries: [] }] })
    const before = clone(S())
    const { host } = await ask(FILE)
    expect(lines(host)).toContain('2 days already have data here and will be left alone.')
    const go = find(host, 'Nothing new to import')
    expect(go.disabled).toBe(true)
    act(() => go.click())
    expect(S()).toEqual(before)
  })

  it('the same file twice: the second time adds nothing', async () => {
    const first = await ask(FILE)
    press(first.host, 'Import')
    expect(S().workouts).toHaveLength(2)
    const again = await ask(FILE)
    expect(lines(again.host)).toContain('2 days already have data here and will be left alone.')
    expect(find(again.host, 'Nothing new to import').disabled).toBe(true)
    expect(S().workouts).toHaveLength(2)
  })

  // The day a session lands on is the day in the file, read on the clock it was written on.
  it('a session late in the evening stays on the day the file gives', async () => {
    const { host } = await ask(csv(HEAD, '2026-03-14 23:50:00,Late,Bench Press (Barbell),1,60,5'))
    press(host, 'Import')
    expect(S().workouts.map(w => w.d)).toEqual(['2026-03-14'])
  })
})

describe('body weight and measurements in a file', () => {
  const BODY = csv('Date,weight_kg,waist_cm', '2026-01-02,80,90', '2026-01-03,81,91', '2026-01-09,82,92')

  it('a day that already has a weigh-in or a check-in keeps it, and the sheet counts those days', async () => {
    // One weigh-in on the 2nd and one measurement check-in on the 3rd are already here.
    seed(s => {
      mergeImport(s, parseImport(csv('Date,weight_kg,waist_cm', '2026-01-02,79,'), { unit: 'kg' }))
      mergeImport(s, parseImport(csv('Date,weight_kg,waist_cm', '2026-01-03,,88'), { unit: 'kg' }))
    })
    const kept = { w: S().bodyweight.find(b => b.d === '2026-01-02').w, waist: S().measurements.find(m => m.d === '2026-01-03').waist }
    expect(kept).toEqual({ w: 79, waist: 88 })
    const { host } = await ask(BODY)
    expect(tile(host, 'Weigh-ins')).toBe('3')
    expect(tile(host, 'Body measurements')).toBe('3')
    expect(tile(host, 'New')).toBe('4')                                          // 6 in the file, 2 days already here
    expect(lines(host)).toContain('2 days already have data here and will be left alone.')
    expect(host.textContent).not.toMatch(/replace|overwrit/i)
    press(host, 'Import')
    expect(S().bodyweight.map(b => [b.d, b.w]).sort()).toEqual([['2026-01-02', 79], ['2026-01-03', 81], ['2026-01-09', 82]])
    expect(S().measurements.map(m => [m.d, m.waist]).sort()).toEqual([['2026-01-02', 90], ['2026-01-03', 88], ['2026-01-09', 92]])
    expect(toastMsg()).toBe('2 weigh-ins imported · 2 measurement check-ins imported')
  })
})

describe('runs and matches in an Apple Health export', () => {
  const RUN = '<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="42.5" durationUnit="min" totalDistance="8.2" totalDistanceUnit="km" sourceName="Strava" startDate="2026-10-05 07:00:00 +0200" endDate="2026-10-05 07:42:30 +0200"/>'
  const WEIGH = '<Record type="HKQuantityTypeIdentifierBodyMass" unit="kg" value="80" startDate="2026-10-05 08:00:00 +0200"/>'
  const XML = body => `<?xml version="1.0"?><HealthData>${body}</HealthData>`

  it('an export with runs and no weigh-in is something to import, not "nothing"', async () => {
    const { host } = await ask(XML(RUN), 'export.xml')
    expect(host).toBeTruthy()
    expect(tile(host, 'Activities')).toBe('1')
    expect(tile(host, 'New')).toBe('1')
    press(host, 'Import')
    expect(activitiesOf(S())).toHaveLength(1)
    expect(activitiesOf(S())[0].d).toBe('2026-10-05')
    expect(toastMsg()).toBe('1 activity imported')
  })

  it('a run that is already here is not new: there is no line for it, the New tile is how it shows', async () => {
    const first = await ask(XML(RUN + WEIGH), 'export.xml')
    press(first.host, 'Import')
    const again = await ask(XML(RUN + WEIGH), 'export.xml')
    expect(tile(again.host, 'Activities')).toBe('1')
    expect(tile(again.host, 'New')).toBe('0')
    expect(find(again.host, 'Nothing new to import').disabled).toBe(true)
    expect(activitiesOf(S())).toHaveLength(1)
    expect(S().bodyweight).toHaveLength(1)
  })
})

describe('routines in a Liftosaur export', () => {
  const PROGRAM = JSON.stringify({
    version: '20260901000000', settings: { units: 'kg', exercises: {} }, stats: {}, history: [],
    programs: [{ vtype: 'program', id: 'p1', name: 'Basic', planner: { vtype: 'planner', name: 'Basic', weeks: [
      { name: 'Week 1', days: [{ name: 'Workout A', exerciseText: 'Squat / 3x5 / 60kg' }] },
    ] } }],
  })

  it('one imported before stays as it is, and the sheet says so', async () => {
    const first = await ask(PROGRAM, 'liftosaur.json')
    expect(tile(first.host, 'Routines')).toBe('1')
    press(first.host, 'Import')
    expect(S().routines).toHaveLength(1)
    seed(s => { s.routines[0].name = 'My squat day' })
    const again = await ask(PROGRAM, 'liftosaur.json')
    expect(lines(again.host)).toContain('1 routine is already here and will be left alone.')
    expect(find(again.host, 'Nothing new to import').disabled).toBe(true)
    expect(S().routines).toHaveLength(1)
    expect(S().routines[0].name).toBe('My squat day')
  })
})

/* ---------------------------------------------- Hevy ---------------------------------------------- */

describe('the Hevy import, when something from an earlier import is already here', () => {
  const TEMPLATES = [{ id: '4E5257DE', title: 'Lat Pulldown - Close Grip (Cable)', type: 'weight_reps', primary_muscle_group: 'lats', secondary_muscle_groups: [], equipment: 'machine', is_custom: false }]
  const WORKOUT = {
    id: 'w1', title: 'Pull', start_time: '2026-08-25T10:10:24+00:00', end_time: '2026-08-25T11:10:08+00:00',
    exercises: [{ index: 0, title: 'Latzug', exercise_template_id: '4E5257DE', sets: [{ index: 0, type: 'normal', weight_kg: 52, reps: 10, distance_meters: null, duration_seconds: null, rpe: null }] }],
  }
  const ROUTINE = { id: 'r1', title: 'Pull day (Hevy)', exercises: [{ title: 'Latzug', exercise_template_id: '4E5257DE', superset_id: null, sets: [{ type: 'normal', weight_kg: 52, reps: 10 }, { type: 'normal', weight_kg: 52, reps: 10 }] }] }
  const NOTE = 'Routines you already imported from Hevy are replaced with Hevy’s version. Changes you made to them are lost.'
  const answer = body => ({ ok: true, status: 200, headers: new Headers(), json: async () => body })

  // What this Hevy account holds. `body` is Hevy's body-weight log.
  function account({ workouts = [], routines = [], body = [] } = {}) {
    globalThis.fetch = vi.fn(async url => {
      const path = new URL(String(url)).pathname
      if (path.endsWith('/exercise_templates')) return answer({ exercise_templates: TEMPLATES, page_count: 1 })
      if (path.endsWith('/workouts')) return answer({ workouts, page_count: 1 })
      if (path.endsWith('/routines')) return answer({ routines, page_count: 1 })
      return answer({ body_measurements: body, page_count: 1 })
    })
  }
  async function preview() {
    importFromHevy()
    const view = show()
    type(view.host.querySelector('input[type="password"]'), 'hevy-key-1234')
    await act(async () => find(view.host, 'Fetch from Hevy').click())
    await vi.waitFor(() => expect(tile(view.host, 'Workouts')).toBeDefined())
    return view
  }
  const earlier = () => ({ id: 'mine-r', name: 'My own pull day', hevyId: 'r1', ex: [{ id: BENCH, sets: 1, reps: 1, weight: 5 }] })
  let realFetch
  beforeEach(() => { realFetch = globalThis.fetch })
  afterEach(() => { globalThis.fetch = realFetch })

  it('a routine imported before is replaced by Hevy’s, and the sheet says so before Import', async () => {
    seed(s => { s.routines = [earlier()] })
    account({ routines: [ROUTINE] })
    const { host } = await preview()
    expect(lines(host)).toContain(NOTE)
    expect(host.textContent).not.toContain('added as new plans')
    press(host, 'Import')
    expect(S().routines).toHaveLength(1)                                         // replaced in place, not added again
    expect(S().routines[0]).toMatchObject({ id: 'mine-r', hevyId: 'r1', name: 'Pull day (Hevy)' })
    expect(S().routines[0].ex).toHaveLength(1)
    expect(S().routines[0].ex[0]).toMatchObject({ sets: 2, reps: 10, weight: 52 })
  })

  it('counts only new routines as new when a Hevy import also replaces a plan', async () => {
    seed(s => { s.routines = [earlier()] })
    account({ routines: [ROUTINE, { ...ROUTINE, id: 'r2', title: 'New day' }] })
    const { host } = await preview()
    expect(lines(host)).toContain('1 new of 2 · 2 exercises')
    expect(lines(host)).toContain(NOTE)
    expect(host.textContent).not.toContain('added as new plans')
    press(host, 'Import')
    expect(S().routines.map(r => r.name)).toEqual(['Pull day (Hevy)', 'New day'])
    expect(toastMsg()).toBe('2 routines imported')
  })

  it('the result counts the routine it replaced, not "nothing new"', async () => {
    seed(s => { s.routines = [earlier()] })
    account({ routines: [ROUTINE] })
    const { host } = await preview()
    press(host, 'Import')
    expect(toastMsg()).toBe('1 routine imported')
  })

  it('turning the routines off leaves the routine as it was, and takes the note away', async () => {
    seed(s => { s.routines = [earlier()] })
    const kept = clone(S().routines)
    account({ workouts: [WORKOUT], routines: [ROUTINE] })
    const { host } = await preview()
    expect(lines(host)).toContain(NOTE)
    const row = [...host.querySelectorAll('.row.between')].find(r => r.textContent.includes('Import routines'))
    act(() => row.querySelector('[role="switch"]').click())
    expect(lines(host)).not.toContain(NOTE)
    press(host, 'Import')
    expect(S().routines).toEqual(kept)
    expect(toastMsg()).toBe('1 workout imported')
  })

  it('a routine that was not imported before is added, with no note', async () => {
    seed(s => { s.routines = [{ id: 'other', name: 'Mine', ex: [] }] })
    account({ routines: [ROUTINE] })
    const { host } = await preview()
    expect(lines(host)).not.toContain(NOTE)
    expect(lines(host)).toContain('1 routines · 1 exercises, added as new plans')
    press(host, 'Import')
    expect(S().routines.map(r => r.name)).toEqual(['Mine', 'Pull day (Hevy)'])
    expect(toastMsg()).toBe('1 routine imported')
  })

  // Hevy can list one routine twice in an account. It is one routine: the sheet, the warning and the
  // result all read the last copy, once.
  const AGAIN = { ...ROUTINE, title: 'Pull day (Hevy), edited' }                  // the same id, 'r1'

  it('the same routine twice in the account is one routine on the sheet and one in the result', async () => {
    account({ routines: [ROUTINE, AGAIN] })
    const { host } = await preview()
    expect(tile(host, 'Routines')).toBe('1')
    expect(lines(host)).toContain('1 routines · 1 exercises, added as new plans')
    expect(lines(host)).not.toContain(NOTE)
    press(host, 'Import')
    expect(S().routines.map(r => r.name)).toEqual(['Pull day (Hevy), edited'])    // the last copy
    expect(toastMsg()).toBe('1 routine imported')
  })

  it('with one imported before, the two copies replace it once, and the result counts one', async () => {
    seed(s => { s.routines = [earlier()] })
    account({ routines: [ROUTINE, AGAIN] })
    const { host } = await preview()
    expect(tile(host, 'Routines')).toBe('1')
    expect(lines(host)).toContain('0 new of 1 · 1 exercise')
    expect(lines(host)).toContain(NOTE)
    press(host, 'Import')
    expect(S().routines).toHaveLength(1)
    expect(S().routines[0]).toMatchObject({ id: 'mine-r', hevyId: 'r1', name: 'Pull day (Hevy), edited' })
    expect(toastMsg()).toBe('1 routine imported')
  })

  it('a routine Hevy gave no id for is always added', () => {
    const parsed = parseHevyRoutines([{ ...ROUTINE, id: undefined }], TEMPLATES, { unit: 'kg' })
    expect(hevyRoutinesHere({ routines: [{ id: 'x', hevyId: null, name: 'x', ex: [] }] }, parsed)).toBe(0)
  })

  it('counts the routines a merge would replace, and only those', () => {
    const parsed = parseHevyRoutines([ROUTINE, { ...ROUTINE, id: 'r2', title: 'Other' }], TEMPLATES, { unit: 'kg' })
    expect(hevyRoutinesHere({ routines: [earlier()] }, parsed)).toBe(1)
    expect(hevyRoutinesHere({ routines: [] }, parsed)).toBe(0)
    expect(hevyRoutinesHere({}, parsed)).toBe(0)
  })

  it('counts a routine once however many times the account lists it', () => {
    const parsed = parseHevyRoutines([ROUTINE, AGAIN, { ...ROUTINE, id: 'r2', title: 'Other' }], TEMPLATES, { unit: 'kg' })
    expect(parsed.routines.map(r => r.name)).toEqual(['Pull day (Hevy), edited', 'Other'])
    expect(hevyRoutinesHere({ routines: [earlier()] }, parsed)).toBe(1)
    expect(hevyRoutinesHere({ routines: [] }, parsed)).toBe(0)
  })

  it('workouts and weigh-ins on days that are already here are left alone, and the sheet says how many', async () => {
    // Hevy gives the workout as a moment in time; its day is the day on this device's clock, so the
    // seeded day is worked out the same way and the test holds in every timezone. A weigh-in has a
    // plain date and needs no such step.
    const at = new Date(WORKOUT.start_time)
    const workoutDay = [at.getFullYear(), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-')
    seed(s => {
      s.workouts = [{ id: 'mine', d: workoutDay, name: 'Mine', entries: [] }]
      s.bodyweight = [{ d: '2026-08-25', w: 79, t: 1, src: 'import' }]
    })
    account({ workouts: [WORKOUT], body: [{ date: '2026-08-25', weight_kg: 80 }] })
    const { host } = await preview()
    // both rows say it: the workouts row and the weigh-ins row
    expect(lines(host).filter(x => x === '0 new · 1 days already here')).toHaveLength(2)
    expect(find(host, 'Nothing new to import').disabled).toBe(true)
    expect(S().workouts).toHaveLength(1)
    expect(S().bodyweight[0].w).toBe(79)
  })
})

/* ------------------------------------ a plan file, a routine link ------------------------------------ */

describe('a plan file and a routine link, imported twice', () => {
  const PLAN = JSON.stringify(buildPlanBundle({
    unit: 'kg', customEx: [], week: { 1: ['p1'] },
    routines: [{ id: 'p1', name: 'Friend push', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 40 }] }],
  }, 'Friend plan'))
  const NEW_NOTE = 'These are added as new routines. Nothing you already have is touched.'

  async function addPlan({ schedule = false } = {}) {
    importPlanFile(new File([PLAN], 'plan.json', { type: 'application/json' }))
    await vi.waitFor(() => expect(useUI.getState().sheets.length).toBeGreaterThan(0))
    const view = show()
    expect(view.host.textContent).toContain(NEW_NOTE)
    if (schedule) act(() => view.host.querySelector('[role="switch"]').click())
    press(view.host, 'Add to my plan')
    useUI.setState({ sheets: [] })
  }

  it('a plan file is added as new routines each time, never over one you have', async () => {
    seed(s => { s.routines = [{ id: 'mine', name: 'Friend push', ex: [{ id: BENCH, sets: 5, reps: 5, weight: 100 }] }] })
    const mine = clone(S().routines[0])
    await addPlan()
    await addPlan()
    expect(S().routines).toHaveLength(3)
    expect(S().routines[0]).toEqual(mine)                                        // a routine of the same name is not touched
    expect(S().routines.slice(1).map(r => r.name)).toEqual(['Friend push', 'Friend push'])
    expect(S().week).toEqual({})                                                 // the schedule only with its switch
  })

  it('the weekly schedule is the one thing a plan file replaces, and only when asked', async () => {
    seed(s => { s.routines = [{ id: 'mine', name: 'Mine', ex: [] }]; s.week = { 1: ['mine'], 4: ['mine'] } })
    await addPlan({ schedule: true })
    expect(Object.keys(S().week)).toEqual(['1'])
    expect(S().week[1]).not.toEqual(['mine'])
  })

  it('a routine link is added as a new routine each time, with its own name', async () => {
    const own = { id: 'own', name: 'Push Day', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 60 }] }
    seed(s => { s.routines = [own] })
    const payload = await encodePayload(routineLinkBundle(S(), own, { weights: true, from: 'Sam' }))
    for (let i = 0; i < 2; i++) {
      _resetRoutineLinksForTests()
      expect(await openRoutinePayload(payload)).toBe(true)
      const view = show()
      expect(view.host.textContent).toContain('Added as a new routine. Nothing you already have is touched.')
      press(view.host, 'Add to my routines')
      useUI.setState({ sheets: [] })
    }
    expect(S().routines[0]).toEqual(own)
    expect(S().routines.map(r => r.name)).toEqual(['Push Day', 'Push Day (from Sam)', 'Push Day (from Sam) 2'])
  })
})

/* -------------------------------------------- a health file -------------------------------------------- */

describe('a health file, imported twice', () => {
  const GPX = '<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><type>running</type><trkseg>'
    + '<trkpt lat="47" lon="8"><time>2026-11-10T10:00:00Z</time></trkpt>'
    + '<trkpt lat="47.01" lon="8"><time>2026-11-10T10:30:00Z</time></trkpt></trkseg></trk></gpx>'
  const file = (name, text) => Object.assign(new Blob([text]), { name })
  let chosen
  beforeEach(() => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function () {
      Object.defineProperty(this, 'files', { value: [chosen], configurable: true })
      this.onchange()
    })
  })
  const row = (host, name) => [...host.querySelectorAll('button, [role="button"]')].find(b => b.textContent.includes(name))
  async function preview(source, f) {
    chosen = f
    healthImportSheet()
    const view = show()
    await act(async () => row(view.host, source).click())
    await act(async () => find(view.host, 'Choose a file').click())
    for (let i = 0; i < 200 && view.host.querySelector('[role="status"]'); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)) })
    return view
  }

  it('a run that is already here is not new, and the button says so', async () => {
    const first = await preview('Other watch or bike computer', file('run.gpx', GPX))
    expect(first.host.textContent).toContain('1 new of 1')
    await act(async () => find(first.host, 'Import').click())
    expect(useUI.getState().toast).toHaveBeenCalledWith('Imported 1 new entry.')
    useUI.setState({ sheets: [] })
    const again = await preview('Other watch or bike computer', file('run.gpx', GPX))
    expect(again.host.textContent).toContain('0 new of 1')
    expect(find(again.host, 'Nothing new to import.').disabled).toBe(true)
    expect(Object.values(S().activities)).toHaveLength(1)
  })

  // A day's sleep, heart rate and steps come only from these files, so a later file for the same
  // day is the newer reading: the values it carries replace the day's. The preview counts such a
  // day as "new" and does not say it is a replacement; the same values again are not new.
  it('a day of steps that differs is counted as new and replaced; the same steps again are not', async () => {
    seed(s => { s.vitals = { '2026-11-10': { steps: 5000, src: 'csv' } } })
    const differs = await preview('Spreadsheet (CSV)', file('steps.csv', 'Date,Steps\n2026-11-10,8000\n'))
    await act(async () => find(differs.host, 'Preview').click())
    expect(differs.host.textContent).toContain('1 new of 1')
    await act(async () => find(differs.host, 'Import').click())
    expect(S().vitals['2026-11-10'].steps).toBe(8000)
    useUI.setState({ sheets: [] })
    const same = await preview('Spreadsheet (CSV)', file('steps.csv', 'Date,Steps\n2026-11-10,8000\n'))
    await act(async () => find(same.host, 'Preview').click())
    expect(same.host.textContent).toContain('0 new of 1')
    expect(find(same.host, 'Nothing new to import.').disabled).toBe(true)
  })
})

/* ------------------------------------------ OpenNutriTracker ------------------------------------------ */

describe('an OpenNutriTracker export, imported twice', () => {
  const ROW = { id: '22d16a0e-fdb7-4956-b785-a1ffe219b60c', unit: 'g', amount: 50, type: 'lunch', dateTime: '2026-02-01T03:30:00.000',
    meal: { name: 'Beans', mealUnit: 'g', nutriments: { proteins100: 12 }, url: 'https://ignored.invalid/' } }
  const archive = rows => new Blob([zipSync({ 'user_intake.json': strToU8(JSON.stringify(rows)) })])
  async function choose(host, rows) {
    const input = host.querySelector('input[type="file"]')
    Object.defineProperty(input, 'files', { value: [archive(rows)], configurable: true })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await vi.dynamicImportSettled()
    })
    await vi.waitFor(() => expect(host.querySelector('[role="status"]').textContent).toContain('entries ready'))
  }

  // By source id: an entry this import made before is updated to what the file says now, and a
  // change made to it since is replaced. The preview counts entries and does not tell new from
  // updated; the toast after Import does ("Added: 0. Updated: 1. Unchanged: 0.").
  it('an entry from the same source id is updated in place, and only the result says so', async () => {
    const { host } = mount(<OntImport owner={null} />)
    await choose(host, [ROW])
    await act(async () => find(host, 'Import').click())
    expect(S().nutritionEntries).toHaveLength(1)
    const id = S().nutritionEntries[0].id
    seed(s => { s.nutritionEntries[0].amountG = 999 })             // the person changed the amount

    await choose(host, [ROW])
    expect(host.querySelector('[role="status"]').textContent).toBe('1 entries ready. 0 skipped.')
    expect(host.textContent).not.toMatch(/updated|replace|already/i)
    await act(async () => find(host, 'Import').click())
    expect(toastMsg()).toBe('Added: 0. Updated: 1. Unchanged: 0.')
    expect(S().nutritionEntries).toHaveLength(1)
    expect(S().nutritionEntries[0].id).toBe(id)
    expect(S().nutritionEntries[0].amountG).toBe(50)               // back to the file's value

    await choose(host, [ROW])
    await act(async () => find(host, 'Import').click())
    expect(toastMsg()).toBe('Added: 0. Updated: 0. Unchanged: 1.')
  })
})

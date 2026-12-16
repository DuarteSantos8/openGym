// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The other places a file or a link is read before it is added: a health file (Settings, Watch or
// health app), an activity file (Add-ons), a routine link, a plan file and a backup. Each shows what
// is in it first and writes only on its own "yes". ImportSheets.cancel.test.jsx does the same for a
// file from another app and for the Hevy import. Everything here runs the real sheets on the real
// stores, and compares what the app holds (S) and everything the device has saved (localStorage,
// sessionStorage) before and after. "Import" on the same screen is the control: it does write, so a
// check that nothing was written can fail.
globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../lib/nav.js', async importOriginal => ({ ...(await importOriginal()), nav: vi.fn() }))
// The files inside a backup zip are kept on the device only once the import is confirmed.
vi.mock('../lib/backup-media.js', async importOriginal => ({ ...(await importOriginal()), storeBackupMedia: vi.fn(async () => ({ stored: 1, skipped: 0 })) }))
vi.mock('../lib/media-sync.js', async importOriginal => ({ ...(await importOriginal()), syncMedia: vi.fn() }))

const { DEF, useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { bindUI } = await import('./ui.jsx')
const { nav } = await import('../lib/nav.js')
const { healthImportSheet } = await import('./HealthImportSheet.jsx')
const { openRoutinePayload, _resetRoutineLinksForTests } = await import('./RoutineShare.jsx')
const { importPlanFile } = await import('../sheets.jsx')
const { confirmBackupImport } = await import('./backup-restore.js')
const { readBackupFile, storeBackupMedia } = await import('../lib/backup-media.js')
const { ActivityPreview } = await import('../views/Addons.jsx')
const { encodePayload, routineLinkBundle } = await import('../lib/routine-link.js')
const { buildPlanBundle } = await import('../lib/plan-share.js')

const GPX = '<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><type>running</type><trkseg>'
  + '<trkpt lat="47" lon="8"><time>2026-11-10T10:00:00Z</time></trkpt>'
  + '<trkpt lat="47.01" lon="8"><time>2026-11-10T10:30:00Z</time></trkpt></trkseg></trk></gpx>'
const WEIGH_IN_CSV = 'Date,Weight\n2026-11-10,81.5\n'
const BENCH = '0025'
const MINE = { id: 'mine', d: '2025-12-01', name: 'Mine', entries: [] }
const OWN = { id: 'r-own', name: 'Own routine', ex: [{ id: BENCH, sets: 3, reps: 5 }] }
const file = (name, text) => Object.assign(new Blob([text]), { name })

const mounted = []
let fetchSpy
/** What the device holds: the state in memory, and every key saved in the browser. */
const dump = store => Object.fromEntries(Array.from({ length: store.length }, (_, i) => store.key(i)).map(k => [k, store.getItem(k)]))
const snapshot = () => ({ S: structuredClone(useStore.getState().S), local: dump(localStorage), session: dump(sessionStorage) })
const without = (snap, ...keys) => ({ ...snap, local: Object.fromEntries(Object.entries(snap.local).filter(([k]) => !keys.includes(k))) })

beforeEach(() => {
  bindUI(useUI)
  localStorage.clear(); sessionStorage.clear()
  nav.mockClear()
  storeBackupMedia.mockClear()
  fetchSpy = vi.spyOn(globalThis, 'fetch')       // happy-dom's fetch refuses at once (test-setup.js); a call is what is counted
  _resetRoutineLinksForTests()
  useUI.setState({ sheets: [], toast: vi.fn() })
  useStore.setState({
    user: null, ready: true,
    S: { ...structuredClone(DEF), unit: 'kg', customEx: [], workouts: [MINE], routines: [OWN], week: { 1: ['r-own'] }, bodyweight: [], activities: {} },
  })
  useStore.getState().update(() => {})       // saves the state on the device, so a later write would show
})
afterEach(() => {
  act(() => { while (mounted.length) { const [r, h] = mounted.pop(); r.unmount(); h.remove() } })
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function mount(node) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(node))
  return { host, root }
}
/** The sheet that was last opened, rendered the way the app renders it. */
function show(sheet = useUI.getState().sheets.at(-1)) {
  const close = vi.fn(() => useUI.getState().closeSheet(sheet.id))
  return { sheet, close, ...mount(sheet.render(close)) }
}
const find = (host, label, sel = 'button') => [...host.querySelectorAll(sel)].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const press = (host, label, sel) => act(() => find(host, label, sel).click())
const tapped = (host, text) => act(() => [...host.querySelectorAll('.menu-item')].find(x => x.textContent.includes(text)).click())
const isOpen = sheet => useUI.getState().sheets.some(s => s.id === sheet.id)

/* ------------------------------------- a health file ------------------------------------- */

describe('a health file, previewed (Settings, Watch or health app)', () => {
  let chosen
  beforeEach(() => {
    // The sheet opens a file picker; hand it the file the test chose.
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function () {
      Object.defineProperty(this, 'files', { value: [chosen], configurable: true })
      this.onchange()
    })
  })
  // Reading the file is async; wait until the screen has moved on.
  const settle = async host => {
    for (let i = 0; i < 200 && host.querySelector('[role="status"]'); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)) })
  }
  const row = (host, name) => [...host.querySelectorAll('button, [role="button"]')].find(b => b.textContent.includes(name))
  async function choose(source, f) {
    chosen = f
    healthImportSheet()
    const view = show()
    await act(async () => row(view.host, source).click())
    await act(async () => find(view.host, 'Choose a file').click())
    await settle(view.host)
    return view
  }

  it('previews a run, shows it as new, and has written nothing yet', async () => {
    const before = snapshot()
    const { host } = await choose('Other watch or bike computer', file('run.gpx', GPX))
    expect(host.textContent).toContain('What this file holds')
    expect(host.textContent).toContain('1 new of 1')
    expect(snapshot()).toEqual(before)
    expect(before.local.gym_state_v1).toBeTruthy()           // there was something to change
    expect(fetchSpy).not.toHaveBeenCalled()                  // "read on this device and never uploaded"
  })

  it('Back from the preview writes nothing', async () => {
    const before = snapshot()
    const { host } = await choose('Other watch or bike computer', file('run.gpx', GPX))
    await act(async () => find(host, 'Back').click())
    expect(host.textContent).toContain('Where is your file from?')
    expect(snapshot()).toEqual(before)
  })

  it('the sheet closed with the preview open (scrim, Escape) writes nothing', async () => {
    const before = snapshot()
    const { sheet } = await choose('Other watch or bike computer', file('run.gpx', GPX))
    act(() => useUI.getState().closeSheet(sheet.id))
    expect(isOpen(sheet)).toBe(false)
    expect(snapshot()).toEqual(before)
  })

  it('the screen going away with the preview open writes nothing', async () => {
    const before = snapshot()
    const { root } = await choose('Other watch or bike computer', file('run.gpx', GPX))
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
  })

  it('Import, on the same preview, does write (so the checks above can fail)', async () => {
    const before = snapshot()
    const { host } = await choose('Other watch or bike computer', file('run.gpx', GPX))
    await act(async () => find(host, 'Import').click())
    expect(Object.values(useStore.getState().S.activities)).toHaveLength(1)
    expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
    expect(useUI.getState().toast).toHaveBeenCalledWith('Imported 1 new entry.')
  })

  describe('a spreadsheet, whose columns are confirmed first', () => {
    it('closing on the column screen writes nothing at all', async () => {
      const before = snapshot()
      const { host, sheet } = await choose('Spreadsheet (CSV)', file('weights.csv', WEIGH_IN_CSV))
      expect(host.textContent).toContain('Which column is which?')
      act(() => useUI.getState().closeSheet(sheet.id))
      expect(snapshot()).toEqual(before)
      expect(localStorage.getItem('gym_csv_maps_v1')).toBeNull()
    })

    // The one thing kept before "Import": the choice of columns, so the next file with the same
    // headings is read the same way. The screen says so ("the next file with the same columns is
    // read the same way"); it holds heading names and column numbers, never a value from a row.
    it('Preview remembers the columns, and nothing else is written until Import', async () => {
      const before = snapshot()
      const { host } = await choose('Spreadsheet (CSV)', file('weights.csv', WEIGH_IN_CSV))
      await act(async () => find(host, 'Preview').click())
      expect(host.textContent).toContain('1 new of 1')
      const maps = JSON.parse(localStorage.getItem('gym_csv_maps_v1'))
      expect(Object.keys(maps)).toHaveLength(1)
      expect(JSON.stringify(maps)).not.toMatch(/81\.5|2026-11-10/)
      expect(without(snapshot(), 'gym_csv_maps_v1')).toEqual(before)
      await act(async () => find(host, 'Back').click())
      expect(without(snapshot(), 'gym_csv_maps_v1')).toEqual(before)
      expect(useStore.getState().S.bodyweight).toEqual([])
    })

    it('Import, on the same preview, does write the weigh-in', async () => {
      const { host } = await choose('Spreadsheet (CSV)', file('weights.csv', WEIGH_IN_CSV))
      await act(async () => find(host, 'Preview').click())
      await act(async () => find(host, 'Import').click())
      expect(useStore.getState().S.bodyweight).toHaveLength(1)
      expect(useStore.getState().S.bodyweight[0]).toMatchObject({ d: '2026-11-10' })
    })
  })
})

/* ----------------------------------- an activity file ----------------------------------- */

describe('an activity file, previewed (Add-ons)', () => {
  async function pick() {
    const view = mount(<ActivityPreview />)
    const input = view.host.querySelector('input[type="file"]')
    Object.defineProperty(input, 'files', { value: [file('run.gpx', GPX)], configurable: true })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    await vi.waitFor(() => expect(view.host.textContent).toContain('run.gpx'))
    await act(async () => {})
    return view
  }

  it('shows the activity and adds nothing until "Add to history"', async () => {
    const before = snapshot()
    const { host } = await pick()
    expect(find(host, 'Add to history')).toBeTruthy()
    expect(snapshot()).toEqual(before)
    expect(before.local.gym_state_v1).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()                  // "The file stays on your device"
  })

  it('the screen going away with the preview showing adds nothing', async () => {
    const before = snapshot()
    const { root } = await pick()
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
  })

  it('"Add to history", on the same preview, does write (so the checks above can fail)', async () => {
    const before = snapshot()
    const { host } = await pick()
    act(() => find(host, 'Add to history').click())
    expect(Object.values(useStore.getState().S.activities)).toHaveLength(1)
    expect(host.textContent).toContain('Added to history.')
    expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
  })
})

/* ------------------------------------ a routine link ------------------------------------ */

describe('a routine link, previewed', () => {
  async function open() {
    const payload = await encodePayload(routineLinkBundle(useStore.getState().S, OWN, { weights: true, from: 'Sam' }))
    expect(await openRoutinePayload(payload)).toBe(true)
    return show()
  }

  it('shows the routine and the note that it is added as a new one, and writes nothing', async () => {
    const before = snapshot()
    const { host } = await open()
    expect(host.textContent).toContain('Own routine')
    expect(host.textContent).toContain('Added as a new routine. Nothing you already have is touched.')
    expect(snapshot()).toEqual(before)
    expect(before.local.gym_state_v1).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('Cancel closes the preview and writes nothing', async () => {
    const before = snapshot()
    const { host, sheet, close } = await open()
    press(host, 'Cancel')
    expect(close).toHaveBeenCalledTimes(1)
    expect(isOpen(sheet)).toBe(false)
    expect(snapshot()).toEqual(before)
    expect(nav).not.toHaveBeenCalled()
  })

  it('the sheet closed any other way writes nothing', async () => {
    const before = snapshot()
    const { sheet } = await open()
    act(() => useUI.getState().closeSheet(sheet.id))
    expect(snapshot()).toEqual(before)
  })

  it('the screen going away with the preview open writes nothing', async () => {
    const before = snapshot()
    const { root } = await open()
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
  })

  it('"Add to my routines", on the same preview, does write (so the checks above can fail)', async () => {
    const before = snapshot()
    const { host } = await open()
    press(host, 'Add to my routines')
    const S = useStore.getState().S
    expect(S.routines).toHaveLength(2)
    expect(S.routines[0]).toEqual(OWN)                             // what was there is not touched
    expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
    expect(nav).toHaveBeenCalledWith('/plan/r/' + S.routines[1].id)
  })
})

/* ------------------------------------- a plan file ------------------------------------- */

describe('a plan file, previewed', () => {
  const PLAN = JSON.stringify(buildPlanBundle({
    unit: 'kg', customEx: [], week: { 1: ['p1'], 3: ['p2'] },
    routines: [
      { id: 'p1', name: 'Friend push', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 40 }] },
      { id: 'p2', name: 'Friend pull', ex: [{ id: BENCH, sets: 2, reps: 8, weight: 30 }] },
    ],
  }, 'Friend plan'))
  async function open() {
    importPlanFile(new File([PLAN], 'plan.json', { type: 'application/json' }))
    await vi.waitFor(() => expect(useUI.getState().sheets).toHaveLength(1))
    return show()
  }

  it('shows what is in the plan and that it is added as new routines, and writes nothing', async () => {
    const before = snapshot()
    const { host } = await open()
    expect(host.textContent).toContain('Import “Friend plan”')
    expect(host.textContent).toContain('These are added as new routines. Nothing you already have is touched.')
    expect(host.textContent).toContain('Replaces your current Mon–Sun assignments.')
    expect(snapshot()).toEqual(before)
    expect(before.local.gym_state_v1).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('Cancel, even after switching the weekly schedule on, writes nothing', async () => {
    const before = snapshot()
    const { host, sheet, close } = await open()
    act(() => host.querySelector('[role="switch"]').click())
    expect(host.querySelector('[role="switch"]').getAttribute('aria-checked')).toBe('true')
    press(host, 'Cancel')
    expect(close).toHaveBeenCalledTimes(1)
    expect(isOpen(sheet)).toBe(false)
    expect(snapshot()).toEqual(before)
    expect(nav).not.toHaveBeenCalled()
  })

  it('the sheet closed any other way, or the screen going away, writes nothing', async () => {
    const before = snapshot()
    const { sheet, root } = await open()
    act(() => useUI.getState().closeSheet(sheet.id))
    expect(snapshot()).toEqual(before)
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
  })

  it('"Add to my plan" with the schedule on does write: new routines, and the week replaced (so the checks above can fail)', async () => {
    const before = snapshot()
    const { host } = await open()
    act(() => host.querySelector('[role="switch"]').click())
    press(host, 'Add to my plan')
    const S = useStore.getState().S
    expect(S.routines).toHaveLength(3)
    expect(S.routines[0]).toEqual(OWN)
    expect(Object.keys(S.week).sort()).toEqual(['1', '3'])
    expect(S.week[1]).not.toEqual(['r-own'])
    expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
    expect(nav).toHaveBeenCalledWith('/plan')
  })
})

/* -------------------------------------- a backup file -------------------------------------- */

describe('a backup, read and confirmed', () => {
  const BACKUP_WORKOUT = { id: 'b1', d: '2026-01-02', name: 'From the backup', entries: [] }
  const backupFile = workouts => new File([JSON.stringify({ ...structuredClone(DEF), unit: 'kg', workouts, routines: [{ id: 'r-b', name: 'Backup routine', ex: [] }] })], 'opengym-backup.json', { type: 'application/json' })

  describe('when this device holds a workout the backup lacks', () => {
    async function ask() {
      const read = await readBackupFile(backupFile([BACKUP_WORKOUT]))
      await confirmBackupImport(read)
      return show()
    }

    it('reading the file and asking writes nothing, and the question says what replacing deletes', async () => {
      const before = snapshot()
      const { host } = await ask()
      expect(host.textContent).toContain('Import backup?')
      expect(host.textContent).toContain('This device has 1 workout that is not in this backup. Replacing deletes it.')
      expect(host.textContent).toContain('Replace anyway')
      expect(host.textContent).toContain('Merge them in')
      expect(snapshot()).toEqual(before)
      expect(before.local.gym_state_v1).toBeTruthy()
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('Cancel writes nothing', async () => {
      const before = snapshot()
      const { host, sheet } = await ask()
      tapped(host, 'Cancel')
      expect(isOpen(sheet)).toBe(false)
      expect(snapshot()).toEqual(before)
      expect(useUI.getState().toast).not.toHaveBeenCalled()
    })

    it('the sheet closed any other way writes nothing', async () => {
      const before = snapshot()
      const { sheet } = await ask()
      act(() => useUI.getState().closeSheet(sheet.id))
      expect(snapshot()).toEqual(before)
    })

    it('"Replace anyway" does write: only the backup is left (so the checks above can fail)', async () => {
      const before = snapshot()
      const { host } = await ask()
      tapped(host, 'Replace anyway')
      await act(async () => {})
      const S = useStore.getState().S
      expect(S.workouts.map(w => w.id)).toEqual(['b1'])
      expect(S.routines.map(r => r.id)).toEqual(['r-b'])
      expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
      expect(useUI.getState().toast).toHaveBeenCalledWith('Backup imported')
    })

    it('the photos and videos inside a backup zip are kept only once the import is confirmed', async () => {
      const read = await readBackupFile(backupFile([BACKUP_WORKOUT]))
      read.files = [{ hash: 'a'.repeat(64), entry: { name: 'media/' + 'a'.repeat(64) } }]
      await confirmBackupImport(read)
      const first = show()
      tapped(first.host, 'Cancel')
      expect(storeBackupMedia).not.toHaveBeenCalled()
      await confirmBackupImport(read)
      const second = show()
      tapped(second.host, 'Replace anyway')
      await act(async () => {})
      expect(storeBackupMedia).toHaveBeenCalledTimes(1)
      expect(storeBackupMedia.mock.calls[0][0]).toBe(read.files)
    })

    it('"Merge them in" keeps the workout this device had', async () => {
      const { host } = await ask()
      tapped(host, 'Merge them in')
      await act(async () => {})
      expect(useStore.getState().S.workouts.map(w => w.id).sort()).toEqual(['b1', 'mine'])
    })
  })

  describe('when nothing on this device would be lost', () => {
    async function ask() {
      await confirmBackupImport(await readBackupFile(backupFile([MINE, BACKUP_WORKOUT])))
      return show()
    }

    it('asks once, and Cancel writes nothing', async () => {
      const before = snapshot()
      const { host, sheet } = await ask()
      expect(host.textContent).toContain('This replaces all current data with the backup file.')
      press(host, 'Cancel')
      expect(isOpen(sheet)).toBe(false)
      expect(snapshot()).toEqual(before)
    })

    it('the question left unanswered, or the sheet closed, writes nothing', async () => {
      const before = snapshot()
      const { sheet } = await ask()
      expect(snapshot()).toEqual(before)
      act(() => useUI.getState().closeSheet(sheet.id))
      expect(snapshot()).toEqual(before)
    })

    it('"Import" does write (so the checks above can fail)', async () => {
      const before = snapshot()
      const { host } = await ask()
      press(host, 'Import')
      await act(async () => {})
      expect(useStore.getState().S.routines.map(r => r.id)).toEqual(['r-b'])
      expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
    })
  })
})

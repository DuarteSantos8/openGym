// The watch page and the shortcut card, run in node against stand-ins for the Zepp OS modules
// (test/fakes/zos.js): every screen draws, a routine starts from the wrist, the crown turns the
// weight, Done logs the set with its heart rate and starts the rest, the finish sends the phone's
// events, and nothing drawn leaves the round screen. Bundled the way zeus bundles it (esbuild).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import * as C from '../lib/session.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fake = join(root, 'test', 'fakes', 'zos.js')
const zos = { name: 'zos', setup (b) { b.onResolve({ filter: /^(@zos\/|@zeppos\/zml)/ }, () => ({ path: fake })) } }
async function load (entry) {
  const out = await build({ entryPoints: [join(root, entry)], bundle: true, write: false, format: 'iife', plugins: [zos], logLevel: 'silent' })
  let def = null
  const run = new Function('Page', 'AppWidget', out.outputFiles[0].text)
  run(o => { def = o }, o => { def = o })
  return def
}
const Z = () => globalThis.__zepp
// A fresh watch of this size, before the page is loaded (it reads the screen as it loads).
const fresh = (device = { width: 480, height: 480 }) => { globalThis.__zepp = { widgets: [], crown: null, key: null, storage: new Map(), device, request: null, buzzes: 0 } }
// The first sync runs on its own from build(): let it land.
const settle = () => new Promise(r => setTimeout(r, 5))
const texts = () => Z().widgets.filter(w => w.type === 'TEXT' || w.type === 'BUTTON').map(w => w.props.text)
const buttonOf = text => Z().widgets.find(w => w.type === 'BUTTON' && w.props.text === text)
const snapshot = {
  v: 1, unit: 'kg', restSec: 90, active: null,
  ready: { today: { routineIds: ['r-push'], name: 'Push day', entries: [{ id: '0025', name: 'Barbell Bench Press', mode: 'reps', restSec: 60, last: '55×8', step: 2.5, sets: [{ w: 60, r: 8, done: false, warmup: false }] }] }, others: [] },
  settings: { lang: 'en', restHaptics: true, show: { hr: true, last: true, next: true } }, streak: { weeks: 4, thisWeekDone: true },
}

function inside (w) {
  const { width: W, height: H } = Z().device
  const p = w.props
  if (p.x < 0 || p.y < 0 || p.x + p.w > W + 1 || p.y + p.h > H + 1) return false
  if (w.type !== 'BUTTON' || W !== H) return true
  // a button's corners on a round screen: inside the circle (with its rounded ends)
  const r = W / 2, cx = W / 2, cy = H / 2
  const rr = Math.min(p.h / 2, p.radius || 0)
  for (const [x, y] of [[p.x + rr, p.y], [p.x + p.w - rr, p.y], [p.x + rr, p.y + p.h], [p.x + p.w - rr, p.y + p.h]]) if (Math.hypot(x - cx, y - cy) > r + 2) return false
  return true
}

for (const device of [{ width: 480, height: 480 }, { width: 466, height: 466 }, { width: 360, height: 360 }, { width: 390, height: 450 }, { width: 320, height: 380 }]) {
  test(`a workout from the wrist, start to summary (${device.width}x${device.height})`, async () => {
    fresh(device)
    const p = await load('page/index.js')
    const sent = []
    Z().request = async ({ params }) => { sent.push(...params.events); return { accepted: params.events.map(e => e.id), json: JSON.stringify(snapshot) } }
    p.onInit()
    p.build()
    await settle()
    assert.ok(texts().includes('Push day'), 'today\'s routine on the start screen')
    assert.ok(texts().includes('4'), 'the streak')
    for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)

    buttonOf('Push day').props.click_func()
    assert.equal(p.state.screen, 'set')
    assert.ok(texts().includes('Barbell Bench Press'))
    assert.ok(texts().includes('Last time: 55×8'))
    for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
    // the weight tile, then the crown clockwise two notches: 60 → 65
    const weightTile = Z().widgets.find(w => w.type === 'TEXT' && w.props.text === '60')
    weightTile.listeners.up()
    Z().crown(1, -30)
    assert.ok(texts().includes('65'))
    Z().hr()
    buttonOf('Done').props.click_func()
    assert.equal(p.state.screen, 'finish', 'one set only: straight to the finish')
    await settle()
    const tick = sent.find(e => e.type === 'setDone')
    assert.equal(tick.w, 65)
    assert.equal(tick.r, 8)
    assert.deepEqual(tick.hr, { avg: 120, max: 120 })
    buttonOf('Finish and save').props.click_func()
    assert.equal(p.state.screen, 'summary')
    assert.ok(texts().includes('Workout saved'))
    for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
    await settle()
    assert.deepEqual(sent.map(e => e.type), ['start', 'setDone', 'finish'])
    assert.equal(sent[0].routineIds[0], 'r-push')
    p.onDestroy()
  })
}

test('the rest: a ring, the countdown, +15 and Skip; menu and discard take two taps', async () => {
  fresh()
  const p = await load('page/index.js')
  const two = JSON.parse(JSON.stringify(snapshot))
  two.ready.today.entries[0].sets.push({ w: 60, r: 8, done: false, warmup: false })
  const sent = []
  Z().request = async ({ params }) => { sent.push(...params.events); return { accepted: params.events.map(e => e.id), json: JSON.stringify(two) } }
  p.onInit(); p.build(); await settle()
  buttonOf('Push day').props.click_func()
  buttonOf('Done').props.click_func()
  assert.equal(p.state.screen, 'rest')
  assert.ok(Z().widgets.some(w => w.type === 'ARC'))
  assert.ok(texts().some(x => /^0:(59|60)|^1:00$/.test(x)), 'the countdown')
  buttonOf('+15').props.click_func()
  buttonOf('Skip').props.click_func()
  assert.equal(p.state.screen, 'set')
  // the exercise name opens the menu
  Z().widgets.find(w => w.props.text === 'Barbell Bench Press').listeners.up()
  assert.equal(p.state.screen, 'menu')
  buttonOf('Discard workout').props.click_func()
  assert.equal(p.state.screen, 'menu', 'one tap only arms it')
  buttonOf('Tap again to discard').props.click_func()
  assert.equal(p.state.screen, 'start')
  await settle()
  assert.equal(sent.at(-1).type, 'discard')
  p.onDestroy()
})

test('unpaired, the watch says how to pair', async () => {
  fresh()
  const p = await load('page/index.js')
  Z().request = async () => ({ unpaired: true })
  p.onInit(); p.build(); await settle()
  assert.ok(texts().some(x => /Pair me first/.test(x)))
  p.onDestroy()
})

for (const device of [{ width: 480, height: 480 }, { width: 360, height: 360 }, { width: 390, height: 450 }]) {
  test(`the idle title is the openGym lockup, not one accent label (${device.width}x${device.height})`, async () => {
    fresh(device)
    const p = await load('page/index.js')
    Z().request = async () => ({ unpaired: true })
    p.onInit(); p.build(); await settle()
    assert.ok(!texts().includes('openGym'), 'no single "openGym" label')
    const open = Z().widgets.find(w => w.type === 'TEXT' && w.props.text === 'open')
    const gym = Z().widgets.find(w => w.type === 'TEXT' && w.props.text === 'Gym')
    assert.equal(open.props.color, 0xeef1f6, '"open" in the light ink')
    assert.equal(gym.props.color, 0xa3e635, '"Gym" in brand green')
    assert.ok(gym.props.x > open.props.x)
    // the mark: the five official rectangles in brand green, left of the type, centred on it
    const mark = Z().widgets.filter(w => w.type === 'FILL_RECT' && w.props.color === 0xa3e635)
    assert.equal(mark.length, 5)
    const left = Math.min(...mark.map(w => w.props.x)), right = Math.max(...mark.map(w => w.props.x + w.props.w))
    const top = Math.min(...mark.map(w => w.props.y)), bottom = Math.max(...mark.map(w => w.props.y + w.props.h))
    assert.ok(right < open.props.x, 'mark before the type')
    assert.ok(Math.abs((right - left) / (bottom - top) - 352 / 174) < 0.1, 'the mark keeps its 352 x 174 shape')
    assert.ok(Math.abs((top + bottom) / 2 - (open.props.y + open.props.h / 2)) <= 1, 'mark centred on the type')
    // the lockup sits in the middle of the screen
    const lockRight = gym.props.x + gym.props.w - Math.round(8 * device.width / 480)
    assert.ok(Math.abs((left + lockRight) / 2 - device.width / 2) <= 2)
    for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
    p.onDestroy()
  })
}

test('the shortcut card: the streak and today\'s plan', async () => {
  fresh()
  const card0 = await load('app-widget/index.js')
  const state = { synced: true, streak: { weeks: 7, thisWeekDone: true }, ready: { today: { name: 'Legs', entries: [] }, others: [] }, settings: { lang: 'de' } }
  Z().storage.set('og_state', JSON.stringify(state))
  card0.build()
  assert.ok(texts().includes('7'))
  assert.ok(texts().includes('Heute: Legs'))
})

// #1479: every name is reachable, including the first routine on a rest day.
const options = names => names.map(name => ({ name, routineIds: [name], entries: snapshot.ready.today.entries }))
function routineNames (names) {
  const seen = new Set()
  for (let page = 0; page < names.length; page++) {
    for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
    for (const name of names) if (buttonOf(name)) seen.add(name)
    const next = buttonOf('›')
    if (!next) return [...seen]
    next.props.click_func()
    if (texts().some(text => /^1\/\d+$/.test(text))) return [...seen]
  }
  assert.fail('the pager did not wrap to the first page')
}

for (const device of [{ width: 480, height: 480 }, { width: 466, height: 466 }, { width: 360, height: 360 }, { width: 390, height: 450 }, { width: 320, height: 380 }]) {
  for (const names of [['A', 'B', 'C', 'D'], Array.from({ length: 9 }, (_, i) => `Routine ${i + 1}`)]) {
    for (const withToday of [true, false]) {
      test(`all ${names.length} routine names are reachable (${device.width}x${device.height}, ${withToday ? 'today' : 'rest day'})`, async t => {
        fresh(device)
        const p = await load('page/index.js')
        t.after(() => p.onDestroy())
        const all = options(names)
        const today = withToday ? all[0] : null
        const others = withToday ? all.slice(1) : all
        const events = []
        Z().request = async ({ params }) => {
          events.push(...params.events)
          return { accepted: params.events.map(e => e.id), json: JSON.stringify({ ...snapshot, ready: { today, others } }) }
        }
        p.onInit(); p.build(); await settle()
        assert.deepEqual(routineNames(names), names)
        const quick = buttonOf('Quick start')
        if (withToday) assert.equal(quick, undefined)
        else {
          assert.ok(quick)
          quick.props.click_func()
          await settle()
          assert.deepEqual(events.find(e => e.type === 'start').routineIds, [names[0]])
        }
      })
    }
  }
}

test('a matching routines file restores the fourth button, and a mismatch falls back to the snapshot', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  const names = ['A', 'B', 'C', 'D']
  const others = options(names)
  let hash = 'v1'
  Z().request = async ({ params }) => ({
    json: JSON.stringify({ ...snapshot, routinesHash: hash, ready: { today: { entries: [] }, others: others.slice(0, 3) } }),
    ...(params.routinesHash === '' ? { routines: JSON.stringify({ h: 'v1', others }) } : {}),
  })
  p.onInit(); p.build(); await settle()
  assert.ok(buttonOf('Quick start'))
  assert.deepEqual(routineNames(names), names)
  hash = 'v2'
  await p.syncNow()
  assert.deepEqual(routineNames(names), names.slice(0, 3))
})

test('an empty planned session with no routines shows the empty state', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  Z().request = async () => ({ json: JSON.stringify({ ...snapshot, ready: { today: { entries: [] }, others: [] } }) })
  p.onInit(); p.build(); await settle()
  assert.ok(texts().includes('Start one on your phone and it shows up here.'))
  assert.equal(buttonOf('Quick start'), undefined)
})

test('malformed routines and an unexpected sync error do not block the next sync', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  p.onInit()
  p.state.screen = 'start'
  const original = p.store.setRoutines
  p.store.setRoutines = () => { throw new Error('unexpected store failure') }
  Z().request = async () => ({ json: JSON.stringify(snapshot), routines: '{"h":"v1","others":[{"name":{"toString":1},"entries":[{"id":{"toString":1}}]}]}' })
  await p.syncNow()
  assert.equal(p.syncing, false)
  p.store.setRoutines = original
  Z().request = async () => ({ json: JSON.stringify({ ...snapshot, routinesHash: 'v2' }),
    routines: JSON.stringify({ h: 'v2', others: options(['Recovered']) }) })
  await p.syncNow()
  assert.ok(buttonOf('Recovered'))
})

test('a new pairing with no snapshot hides the old profile routine buttons', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  p.onInit()
  p.state.screen = 'start'
  Z().request = async () => ({ linkId: 'old', profileId: 'profile-one', json: JSON.stringify(snapshot) })
  await p.syncNow()
  assert.ok(buttonOf('Push day'))
  buttonOf('Push day').props.click_func()
  await settle()
  assert.ok(buttonOf('Done'))
  Z().request = async () => ({ linkId: 'new', profileId: 'profile-two', json: null })
  await p.syncNow()
  assert.equal(p.state.screen, 'start')
  assert.equal(buttonOf('Push day'), undefined)
  assert.equal(buttonOf('Done'), undefined)
  assert.equal(p.store.ready, null)
})

test('same-profile re-pairing keeps the completed set visible after a stale snapshot', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  const profileId = 'server|profile'
  const json = JSON.stringify(snapshot)
  Z().request = async () => ({ profileId, linkId: 'old', json })
  p.onInit()
  await p.syncNow()
  buttonOf('Push day').props.click_func()
  buttonOf('Done').props.click_func()
  await settle()
  assert.equal(p.state.screen, 'finish')
  assert.ok(texts().includes('1 of 1 sets'))
  Z().request = async () => ({ unpaired: true })
  await p.syncNow()
  Z().request = async () => ({ profileId, linkId: 'new', json })
  await p.syncNow()
  assert.equal(p.state.screen, 'finish')
  assert.ok(texts().includes('1 of 1 sets'))
  assert.ok(buttonOf('Finish and save'))
  assert.equal(p.store.state.workout.entries[0].sets[0].done, true)
})

test('adding a profile ID to the saved link keeps the active set screen until the profile changes', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  const today = structuredClone(snapshot.ready.today)
  const [row] = today.entries[0].sets
  today.entries[0].sets = [row, { ...row }, { ...row }]
  const [started] = C.start(C.applySnapshot(C.emptyState(), C.parseSnapshot(snapshot)), today, { wid: 'local', at: 10, id: 'start' })
  const [ticked] = C.tick(started, { ei: 0, si: 0, w: 65, r: 8, at: 20, id: 'tick' })
  const saved = C.skip(ticked, 0, 1)
  Z().storage.set('og_link', JSON.stringify({ paired: true, id: 'L' }))
  Z().storage.set('og_state', JSON.stringify(saved))
  p.onInit()
  p.go('set')
  const draft = p.state.draft
  assert.ok(texts().includes('Set 3 of 3'))

  Z().request = async () => ({ linkId: 'L', profileId: 'profile-one', json: JSON.stringify(snapshot) })
  await p.syncNow()
  assert.equal(p.store.link.profileId, 'profile-one')
  assert.equal(p.state.screen, 'set')
  assert.equal(p.state.draft, draft)
  assert.ok(texts().includes('Set 3 of 3'))
  assert.ok(buttonOf('Done'))
  assert.equal(p.store.state.workout.entries[0].sets[0].done, true)
  assert.ok(C.isSkipped(p.store.state, 0, 1))

  Z().request = async () => ({ linkId: 'new', profileId: 'profile-two', json: null })
  await p.syncNow()
  assert.equal(p.state.screen, 'start')
  assert.equal(p.state.draft, null)
  assert.equal(p.store.state.workout, null)
  assert.deepEqual(p.store.state.skipped, [])
  assert.equal(buttonOf('Done'), undefined)
})

test('an offline tick only reaches its profile, even on the first sync after re-pairing', async t => {
  fresh()
  const p = await load('page/index.js')
  t.after(() => p.onDestroy())
  const profileA = 'server|A'
  const profileB = 'server|B'
  let pairing = { profileId: profileA, linkId: 'link-A', json: JSON.stringify(snapshot) }
  let offline = false
  const requests = []
  Z().request = async ({ params }) => {
    if (offline) throw new Error('phone away')
    const samePairing = params.profileId === pairing.profileId || (!params.profileId && params.linkId === pairing.linkId)
    const sent = samePairing ? params.events : []
    requests.push({ profileId: pairing.profileId, queued: params.events, sent })
    return { ...pairing, accepted: sent.map(e => e.id) }
  }
  p.onInit()
  await p.syncNow()
  offline = true
  buttonOf('Push day').props.click_func()
  await settle()
  buttonOf('Done').props.click_func()
  await settle()
  const tick = p.store.outbox.find(e => e.type === 'setDone')
  assert.ok(tick)
  assert.equal(p.store.profileOf(tick.id), profileA)

  offline = false
  pairing = { profileId: profileB, linkId: 'link-B', json: null }
  await p.syncNow()
  assert.equal(p.store.link.profileId, profileB)
  assert.ok(requests.at(-1).queued.includes(tick))
  assert.deepEqual(requests.at(-1).sent, [])
  await p.syncNow()
  assert.deepEqual(requests.at(-1).queued, [])
  assert.ok(p.store.outbox.includes(tick))

  pairing = { profileId: profileA, linkId: 'new-link-A', json: JSON.stringify(snapshot) }
  await p.syncNow()
  assert.deepEqual(requests.at(-1).sent, [])
  await p.syncNow()
  assert.equal(requests.at(-1).profileId, profileA)
  assert.ok(requests.at(-1).sent.includes(tick))
  assert.deepEqual(p.store.outbox, [])
  assert.equal(p.store.profileOf(tick.id), null)
})

for (const device of [{ width: 480, height: 480 }, { width: 466, height: 466 }, { width: 360, height: 360 }, { width: 390, height: 450 }, { width: 320, height: 380 }]) {
  for (const action of ['allow', 'discard']) {
    test(`unowned events can be recovered or discarded safely (${action}, ${device.width}x${device.height})`, async t => {
      fresh(device)
      const p = await load('page/index.js')
      t.after(() => p.onDestroy())
      const pending = { id: 'pending', type: 'finish', wid: 'legacy', at: 1 }
      const other = { id: 'other', type: 'finish', wid: 'other', at: 1 }
      Z().storage.set('og_outbox', JSON.stringify([pending, other]))
      Z().storage.set('og_outbox_profiles', JSON.stringify({ other: 'server|other' }))
      const link = { profileId: 'server|current', linkId: 'link' }
      const sent = []
      Z().request = async ({ params }) => {
        const events = params.profileId === link.profileId ? params.events : []
        sent.push(...events)
        return { ...link, json: JSON.stringify(snapshot), accepted: events.map(e => e.id) }
      }
      p.onInit()
      await p.syncNow()
      const checkBounds = () => {
        for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
      }
      checkBounds()
      assert.ok(texts().includes('Saved on the watch, syncs later'))
      assert.ok(texts().includes('1'))
      assert.deepEqual(sent, [])
      if (action === 'allow') {
        buttonOf('Allow').props.click_func()
        await settle()
        assert.deepEqual(sent, [pending])
      } else {
        buttonOf('Discard workout').props.click_func()
        assert.deepEqual(p.store.unownedOutbox, [pending])
        await p.syncNow()
        checkBounds()
        buttonOf('Tap again to discard').props.click_func()
        assert.deepEqual(sent, [])
      }
      checkBounds()
      assert.ok(buttonOf('Push day'))
      assert.deepEqual(p.store.unownedOutbox, [])
      assert.deepEqual(p.store.outbox, [other])
      assert.equal(p.store.profileOf(other.id), 'server|other')
    })
  }
}

// Review 1.4.6: with the routines in pages, "phone out of reach" shows in the streak's caption.
test('phone out of reach shows while the routines are paged', async () => {
  fresh({ width: 390, height: 450 })
  const p = await load('page/index.js')
  const many = JSON.parse(JSON.stringify(snapshot))
  many.ready.others = Array.from({ length: 9 }, (_, i) => ({ name: `Routine ${i + 1}`, entries: snapshot.ready.today.entries }))
  Z().request = async ({ params }) => ({ accepted: params.events.map(e => e.id), json: JSON.stringify(many) })
  p.onInit(); p.build(); await settle()
  assert.ok(buttonOf('›'), 'paged')
  const caption = texts().find(x => /streak/i.test(x || ''))
  assert.ok(caption, 'the caption is the streak while the phone answers')
  p.store.setLink({ away: true })
  p.go('start')
  assert.ok(!texts().some(x => /streak/i.test(x || '')), 'the caption gave way')
  assert.ok(texts().some(x => /reach/i.test(x || '')), 'phone out of reach is said')
  p.onDestroy()
})

test('per-side set advances from Left to Right when Left is logged on the phone', async () => {
  fresh()
  const p = await load('page/index.js')
  const makeSnap = leftDone => ({
    v: 1, unit: 'kg', restSec: 90,
    active: {
      id: 'w-side', name: 'Legs', unit: 'kg', cur: 0, restSec: 60, rest: null,
      entries: [{ id: 'lu', name: 'Lunge', mode: 'reps', perSide: true, sets: [{ w: 20, r: 8, done: false, warmup: false, sides: { L: { w: 20, r: 8, done: leftDone }, R: { w: 20, r: 8, done: false } } }] }],
    },
    ready: null,
    settings: { lang: 'en', restHaptics: true, show: { hr: true, last: true, next: true } },
  })
  const sent = []
  let leftDone = false
  Z().request = async ({ params }) => {
    sent.push(...params.events)
    return { accepted: params.events.map(e => e.id), json: JSON.stringify(makeSnap(leftDone)) }
  }
  p.onInit(); p.build(); await settle()
  buttonOf('Continue workout').props.click_func()
  assert.equal(p.state.screen, 'set')
  assert.equal(p.state.draft.side, 'L')
  assert.ok(texts().some(x => /Left/.test(x || '')))

  leftDone = true
  await p.syncNow()
  assert.equal(p.state.draft.side, 'R')
  assert.ok(texts().some(x => /Right/.test(x || '')))

  buttonOf('Done').props.click_func()
  await settle()
  const ev = sent.find(e => e.type === 'setDone')
  assert.equal(ev.side, 'R')
  p.onDestroy()
})

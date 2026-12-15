// The watch page and the shortcut card, run in node against stand-ins for the Zepp OS modules
// (test/fakes/zos.js): every screen draws, a routine starts from the wrist, the crown turns the
// weight, Done logs the set with its heart rate and starts the rest, the finish sends the phone's
// events, and nothing drawn leaves the round screen. Bundled the way zeus bundles it (esbuild).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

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

// #1479: with many routines every one of them can be started from the wrist, a page at a time,
// with today's routine and without, and nothing drawn leaves the screen.
for (const device of [{ width: 480, height: 480 }, { width: 360, height: 360 }, { width: 390, height: 450 }, { width: 320, height: 380 }]) {
  for (const withToday of [true, false]) {
    test(`every routine is reachable on the start screen (${device.width}x${device.height}, ${withToday ? 'today' : 'rest day'})`, async () => {
      fresh(device)
      const p = await load('page/index.js')
      const names = Array.from({ length: 9 }, (_, i) => `Routine ${i + 1}`)
      const many = JSON.parse(JSON.stringify(snapshot))
      many.ready.others = names.map(name => ({ name, entries: snapshot.ready.today.entries }))
      if (!withToday) many.ready.today = null
      Z().request = async ({ params }) => ({ accepted: params.events.map(e => e.id), json: JSON.stringify(many) })
      p.onInit(); p.build(); await settle()
      const seen = new Set()
      for (let i = 0; i < 12; i++) {
        for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
        for (const n of names) if (texts().includes(n)) seen.add(n)
        const next = buttonOf('›')
        if (!next) break
        next.props.click_func()
      }
      // On a rest day the first of the others is behind Quick start.
      assert.deepEqual([...seen].sort(), (withToday ? names : names.slice(1)).sort())
      p.onDestroy()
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

test('a set on screen turns into the ready page when the phone\'s clock groups arrive; a hold on screen goes on', async () => {
  fresh()
  const p = await load('page/index.js')
  let clocks = null
  const makeSnap = () => ({
    v: 1, unit: 'kg', restSec: 90,
    active: {
      id: 'w-hiit', name: 'Day C', unit: 'kg', cur: 0, restSec: 60, rest: null,
      entries: [{ id: '3893', name: 'Assault Bike Run', mode: 'time', sets: [{ sec: 15, done: false, warmup: false }, { sec: 15, done: false, warmup: false }] }],
      ...(clocks ? { clocks } : {}),
    },
    ready: null,
    settings: { lang: 'en', restHaptics: true, show: { hr: true, last: true, next: true } },
  })
  Z().request = async ({ params }) => ({ accepted: params.events.map(e => e.id), json: JSON.stringify(makeSnap()) })
  p.onInit(); p.build(); await settle()
  buttonOf('Continue workout').props.click_func()
  assert.equal(p.state.screen, 'set')
  assert.ok(p.state.draft, 'the set page, the phone has sent no groups yet')

  // A hold running when the groups arrive goes on: it is the lifter's, and Stop logs it.
  buttonOf('Start hold').props.click_func()
  clocks = [{ at: [0], mode: 'intervals', title: 'Intervals', plan: '0:15 on, 1:10 off × 2', time: '2:35 on the clock' }]
  await p.syncNow()
  assert.ok(buttonOf('Stop'), 'the hold goes on')
  assert.ok(!buttonOf('Start the clock'))

  // Without a hold, the set on screen gives way to the ready page.
  p.go('set')
  assert.ok(buttonOf('Start the clock'), 'drawn as the ready page')
  clocks = null
  await p.syncNow()
  assert.ok(p.state.draft, 'the groups gone: a set again')
  clocks = [{ at: [0], mode: 'intervals', title: 'Intervals', plan: '0:15 on, 1:10 off × 2', time: '2:35 on the clock' }]
  await p.syncNow()
  assert.equal(p.state.draft, null)
  assert.ok(buttonOf('Start the clock'), 'the ready page')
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

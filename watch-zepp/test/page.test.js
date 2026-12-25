// The watch page and the shortcut card, run in node against stand-ins for the Zepp OS modules
// (test/fakes/zos.js): every screen draws, a routine starts from the wrist, the crown turns the
// weight, Done logs the set with its heart rate and starts the rest, the finish sends the phone's
// events, and nothing drawn leaves the round screen. Bundled the way zeus bundles it (esbuild).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { C } from '../lib/theme.js'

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
const textOf = text => Z().widgets.find(w => w.type === 'TEXT' && w.props.text === text)
function assertWarning (checkArmed) {
  const discard = buttonOf('Discard workout')
  const { normal_color, press_color } = discard.props
  assert.notEqual(normal_color, C.tile)
  assert.notEqual(press_color, C.tileHi)
  discard.props.click_func()
  assert.equal(buttonOf('Tap again to discard'), discard)
  assert.notEqual(discard.props.normal_color, normal_color)
  assert.notEqual(discard.props.press_color, press_color)
  checkArmed()
}
const devices = [
  { width: 480, height: 480, screenShape: 1 },
  { width: 466, height: 466 },
  { width: 360, height: 360, screenShape: 1 },
  { width: 390, height: 450, screenShape: 0 },
  { width: 320, height: 380 },
]
const snapshot = {
  v: 1, unit: 'kg', restSec: 90, active: null,
  ready: { today: { routineIds: ['r-push'], name: 'Push day', entries: [{ id: '0025', name: 'Barbell Bench Press', mode: 'reps', restSec: 60, last: '55×8', step: 2.5, sets: [{ w: 60, r: 8, done: false, warmup: false }] }] }, others: [] },
  settings: { lang: 'en', restHaptics: true, show: { hr: true, last: true, next: true } }, streak: { weeks: 4, thisWeekDone: true },
}

const round = () => Z().device.screenShape == null ? Math.abs(Z().device.width - Z().device.height) < 4 : Z().device.screenShape === 1
const background = w => w.type === 'FILL_RECT' && w.props.x === 0 && w.props.y === 0 &&
  w.props.w === Z().device.width && w.props.h === Z().device.height && w.props.color === 0

function inside (w) {
  const { width: W, height: H } = Z().device
  const { x, y, w: width, h, line_width } = w.props
  if (width <= 0 || h <= 0 || x < 0 || y < 0 || x + width > W || y + h > H) return false
  if (!round() || background(w)) return true
  const r = Math.min(W, H) / 2
  if (w.type === 'ARC') {
    return width === h && Math.hypot(x + width / 2 - W / 2, y + h / 2 - H / 2) + width / 2 + line_width / 2 <= r
  }
  return [x, x + width].every(xx => [y, y + h].every(yy => Math.hypot(xx - W / 2, yy - H / 2) <= r))
}

function separation (a, b) {
  return [Math.max(a.x - b.x - b.w, b.x - a.x - a.w), Math.max(a.y - b.y - b.h, b.y - a.y - a.h)]
}

function contains (a, b) {
  return b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h
}

function contrast (a, b) {
  const light = hex => [16, 8, 0].map(bit => ((hex >> bit) & 255) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y)
  return (bright + 0.05) / (dark + 0.05)
}

function assertLayout (screen) {
  const { width, height } = Z().device
  const scale = Math.min(width / (round() ? 480 : 390), height / (round() ? 480 : 450))
  const widgets = Z().widgets
  const buttons = widgets.filter(w => w.type === 'BUTTON')
  const tiles = widgets.filter(w => w.type === 'FILL_RECT' && w.listeners.up)
  const labels = widgets.filter(w => w.type === 'TEXT')
  const title = w => `${screen} ${w.type} "${w.props.text ?? ''}"`
  for (const w of widgets) assert.ok(inside(w), `${title(w)} leaves the screen`)
  assert.ok(buttons.filter(w => w.props.normal_color === 0xa3e635).length <= 1, `${screen} has multiple primary actions`)

  const targets = [...buttons, ...tiles, ...labels.filter(w => w.listeners.up && !tiles.some(t => contains(t.props, w.props)))]
  for (const [i, w] of targets.entries()) {
    assert.ok(Math.min(w.props.h, w.props.w) >= Math.round(64 * scale), `${title(w)} has a small target`)
    for (const b of targets.slice(i + 1)) {
      const [dx, dy] = separation(w.props, b.props)
      assert.ok(Math.max(dx, dy) >= Math.round(8 * scale), `${title(w)} and ${title(b)} are too close`)
    }
  }
  for (const [i, w] of labels.entries()) {
    const p = w.props
    const parent = tiles.find(w => contains(w.props, p))
    assert.ok(p.h >= Math.floor(p.text_size * 1.1), `${title(w)} is too short`)
    assert.ok(contrast(p.color, parent?.props.color ?? 0) >= 4.5, `${title(w)} has low contrast`)
    for (const b of [...buttons, ...labels.slice(i + 1), ...tiles.filter(w => w !== parent)]) {
      assert.ok(Math.max(...separation(p, b.props)) >= 0, `${title(w)} overlaps ${title(b)}`)
    }
  }
  for (const w of buttons) {
    const p = w.props
    assert.notEqual(p.normal_color, p.press_color, `${title(w)} lacks press feedback`)
    assert.ok(contrast(p.color, p.normal_color) >= 4.5, `${title(w)} has low contrast`)
    assert.ok(contrast(p.color, p.press_color) >= 4.5, `${title(w)} has low pressed contrast`)
    assert.ok(!p.text.includes('\n'), `${title(w)} is not a single-line capsule label`)
  }
}

for (const device of devices) {
  test(`a workout from the wrist, start to summary (${device.width}x${device.height})`, async context => {
    fresh(device)
    const p = await load('page/index.js')
    const sent = []
    Z().request = async ({ params }) => { sent.push(...params.events); return { accepted: params.events.map(e => e.id), json: JSON.stringify(snapshot) } }
    p.onInit()
    context.after(() => p.onDestroy())
    p.build()
    await settle()
    assert.ok(texts().includes('Push day'), 'today\'s routine on the start screen')
    assert.ok(texts().includes('4'), 'the streak')
    assertLayout('start')
    if (device.width === 390) {
      assert.equal(Z().statusBarVisible, false)
      assert.deepEqual([buttonOf('Push day').props.w, buttonOf('Push day').props.h], [346, 64])
      assert.equal(textOf('4').props.text_size, 64)
    }

    buttonOf('Push day').props.click_func()
    assert.equal(p.state.screen, 'set')
    assert.ok(texts().includes('Barbell Bench Press'))
    assert.ok(texts().includes('Last time: 55×8'))
    Z().hr()
    assert.ok(textOf('120 bpm'), 'heart rate appears alongside the previous set')
    assertLayout('set')
    // the weight tile, then the crown clockwise two notches: 60 → 65
    const weightTile = Z().widgets.find(w => w.type === 'TEXT' && w.props.text === '60')
    weightTile.listeners.up()
    const [activeTile, ...alsoActive] = Z().widgets.filter(w => w.type === 'FILL_RECT' && w.props.color === C.tileActive)
    assert.equal(alsoActive.length, 0)
    assert.ok(contains(activeTile.props, weightTile.props), 'the selected weight has the tinted fill')
    assert.ok(Z().widgets.some(w => w.type === 'STROKE_RECT' && w.props.color === 0xa3e635 && w.props.x === activeTile.props.x))
    Z().crown(1, -30)
    assert.ok(texts().includes('65'))
    Z().hr()
    buttonOf('Done').props.click_func()
    assert.equal(p.state.screen, 'finish', 'one set only: straight to the finish')
    assertLayout('finish')
    assertWarning(() => assertLayout('finish armed'))
    await settle()
    const tick = sent.find(e => e.type === 'setDone')
    assert.equal(tick.w, 65)
    assert.equal(tick.r, 8)
    assert.deepEqual(tick.hr, { avg: 120, max: 120 })
    buttonOf('Finish and save').props.click_func()
    assert.equal(p.state.screen, 'summary')
    assert.ok(texts().includes('Workout saved'))
    assertLayout('summary')
    await settle()
    assert.deepEqual(sent.map(e => e.type), ['start', 'setDone', 'finish'])
    assert.equal(sent[0].routineIds[0], 'r-push')
  })
}

for (const device of devices) {
  test(`rest, hold, menu and summary with extra details (${device.width}x${device.height})`, async context => {
    fresh(device)
    const p = await load('page/index.js')
    const plan = structuredClone(snapshot)
    const [lift] = plan.ready.today.entries
    lift.sets.push({ w: 60, r: 8, done: false, warmup: false })
    lift.best = { w: 50, r: 8 }
    plan.ready.today.entries.push({
      id: 'hold', name: 'Plank', mode: 'time', sets: [{ sec: 20, done: false, warmup: false }],
    })
    const sent = []
    Z().request = async ({ params }) => { sent.push(...params.events); return { accepted: params.events.map(e => e.id), json: JSON.stringify(plan) } }
    p.onInit()
    context.after(() => p.onDestroy())
    p.build()
    await settle()
    buttonOf('Push day').props.click_func()
    Z().hr()
    buttonOf('Done').props.click_func()
    assert.equal(p.state.screen, 'rest')
    assert.equal(Z().widgets.some(w => w.type === 'ARC'), round())
    assert.ok(texts().some(x => /^(0:59|1:00)$/.test(x)), 'the countdown')
    assert.ok(texts().some(x => /Next:.+Barbell Bench Press/.test(x)), 'the next set')
    assert.ok(textOf('120 bpm'), 'heart rate alongside the next set')
    assertLayout('rest')
    const end = p.state.rest.endsAt
    buttonOf('+15').props.click_func()
    assert.equal(p.state.rest.endsAt, end + 15000)
    buttonOf('Skip').props.click_func()
    assert.equal(p.state.screen, 'set')

    buttonOf('•••').props.click_func()
    assert.equal(p.state.screen, 'menu')
    assertLayout('menu')
    assertWarning(() => assertLayout('menu armed'))
    assert.equal(p.state.screen, 'menu', 'one tap only arms it')
    buttonOf('Cancel').props.click_func()
    textOf('Barbell Bench Press').listeners.up()
    assert.equal(p.state.screen, 'menu', 'the exercise name also opens the menu')
    assert.ok(buttonOf('Discard workout'), 'leaving the menu clears the armed state')
    buttonOf('Skip set').props.click_func()
    assert.equal(p.state.screen, 'set')
    assertLayout('timed set')
    buttonOf('Start hold').props.click_func()
    assert.equal(p.state.screen, 'hold')
    assert.ok(textOf('0:00'))
    assert.equal(Z().crown, null)
    assert.equal(Z().key, null)
    assertLayout('hold')
    buttonOf('Stop').props.click_func()
    assert.equal(p.state.screen, 'finish')
    buttonOf('Finish and save').props.click_func()
    assert.equal(p.state.screen, 'summary')
    assert.ok(texts().some(x => /120 \/ 120/.test(x)))
    assert.ok(texts().some(x => /PRs.*Barbell Bench Press/.test(x)))
    assertLayout('summary with heart rate and PRs')
    await settle()
    const timedSet = sent.filter(e => e.type === 'setDone').at(-1)
    assert.equal(typeof timedSet.sec, 'number')
    assert.equal(timedSet.w, undefined)
  })
}

test('menu discard requires two taps and sends the discard event', async context => {
  fresh()
  const p = await load('page/index.js')
  const sent = []
  Z().request = async ({ params }) => { sent.push(...params.events); return { accepted: params.events.map(e => e.id), json: JSON.stringify(snapshot) } }
  p.onInit()
  context.after(() => p.onDestroy())
  p.build()
  await settle()
  buttonOf('Push day').props.click_func()
  textOf('Barbell Bench Press').listeners.up()
  assertWarning(() => assert.equal(p.state.screen, 'menu'))
  buttonOf('Tap again to discard').props.click_func()
  assert.equal(p.state.screen, 'start')
  await settle()
  assert.equal(sent.at(-1).type, 'discard')
})

test('older square firmware can draw the pairing screen without the status bar API', async context => {
  fresh({ width: 320, height: 380 })
  Z().noStatusBarApi = true
  const p = await load('page/index.js')
  Z().request = async () => ({ unpaired: true })
  p.onInit()
  context.after(() => p.onDestroy())
  p.build()
  await settle()
  assert.ok(texts().some(x => /Pair me first/.test(x)))
  assertLayout('unpaired')
})

test('long routine and exercise names use bounded ellipsis and stay tappable', async context => {
  fresh({ width: 360, height: 360 })
  const p = await load('page/index.js')
  const plan = structuredClone(snapshot)
  plan.ready.today.name = 'Progressive overload training routine for shoulders, upper back and chest'
  plan.ready.today.entries[0].name = 'Single-arm kneeling overhead dumbbell press with a slow eccentric and paused repetitions'
  Z().request = async ({ params }) => ({ accepted: params.events.map(e => e.id), json: JSON.stringify(plan) })
  p.onInit()
  context.after(() => p.onDestroy())
  p.build()
  await settle()
  const routine = Z().widgets.find(w => w.type === 'BUTTON' && w.props.text.endsWith('…'))
  assert.ok(routine)
  routine.props.click_func()
  assertLayout('set with a long name')
  const exercise = Z().widgets.find(w => w.type === 'TEXT' && w.props.text.endsWith('…'))
  assert.ok(exercise)
  exercise.listeners.up()
  assert.equal(p.state.screen, 'menu')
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
    const lockRight = gym.props.x + gym.props.w
    assert.ok(Math.abs((left + lockRight) / 2 - device.width / 2) <= 2)
    for (const w of Z().widgets) assert.ok(inside(w), `${w.type} "${w.props.text || ''}" leaves the screen`)
    p.onDestroy()
  })
}

for (const card of [
  { w: 416, h: 180, margin: 32, radius: 32 },
  { w: 416, h: 200, margin: 32, radius: 32 },
  { w: 350, h: 160, margin: 20, radius: 24 },
  { w: 288, h: 120, margin: 16, radius: 24 },
]) {
  for (const active of [false, true]) {
    test(`shortcut card fits and opens from every layer (${card.w}x${card.h}, ${active ? 'active' : 'today'})`, async () => {
      fresh()
      Z().cardSize = card
      const app = await load('app-widget/index.js')
      const state = { synced: true, streak: { weeks: 7, thisWeekDone: true }, ready: { today: { name: 'Legs', entries: [] } }, settings: { lang: 'de' } }
      if (active) {
        state.workout = structuredClone(snapshot.ready.today)
        state.workout.entries[0].sets = Array.from({ length: 124 }, (_, i) => ({ done: i < 123 }))
      }
      Z().storage.set('og_state', JSON.stringify(state))
      app.build()
      assert.ok(textOf(active ? '123/124' : '7'))
      assert.ok(textOf(active ? 'Push day' : 'Heute: Legs'))
      const [bg, ...content] = Z().widgets
      assert.deepEqual([bg.props.x, bg.props.y, bg.props.w, bg.props.h, bg.props.radius], [card.margin, 0, card.w, card.h, card.radius])
      for (const [i, { props: p }] of content.entries()) {
        assert.ok(p.w > 0 && p.h > 0)
        assert.ok(p.x >= card.margin + 16 && p.x + p.w <= card.margin + card.w - 16)
        assert.ok(p.y >= 16 && p.y + p.h <= card.h - 16)
        for (const v of content.slice(i + 1)) assert.ok(Math.max(...separation(p, v.props)) >= 0)
      }
      for (const widget of [bg, ...content]) widget.listeners.up()
      assert.deepEqual(Z().routes, Z().widgets.map(() => ({ url: 'page/index' })))
    })
  }
}

// #1479: with many routines every one of them can be started from the wrist, a page at a time,
// with today's routine and without, and nothing drawn leaves the screen.
for (const device of devices) {
  for (const withToday of [true, false]) {
    test(`every routine is reachable on the start screen (${device.width}x${device.height}, ${withToday ? 'today' : 'rest day'})`, async context => {
      fresh(device)
      const p = await load('page/index.js')
      const names = Array.from({ length: 9 }, (_, i) => `Routine ${i + 1}`)
      const many = JSON.parse(JSON.stringify(snapshot))
      many.ready.others = names.map(name => ({ name, entries: snapshot.ready.today.entries }))
      if (!withToday) many.ready.today = null
      Z().request = async ({ params }) => ({ accepted: params.events.map(e => e.id), json: JSON.stringify(many) })
      p.onInit()
      context.after(() => p.onDestroy())
      p.build()
      await settle()
      assert.equal(p.startPage, 0)
      Z().crown(1, -10)
      assert.equal(p.startPage, 0, 'partial crown rotation')
      Z().crown(1, -5)
      assert.equal(p.startPage, 1, 'clockwise goes to the next page')
      assert.equal(Z().key(2, 1), true)
      assert.equal(p.startPage, 0, 'up goes to the previous page')
      assert.equal(Z().key(3, 1), true)
      assert.equal(p.startPage, 1, 'down goes to the next page')
      buttonOf('‹').props.click_func()
      assert.equal(p.startPage, 0, 'the previous button goes back')
      const seen = new Set()
      for (let i = 0; i < 12; i++) {
        assertLayout('paged start')
        for (const n of names) if (texts().includes(n)) seen.add(n)
        const next = buttonOf('›')
        if (!next) break
        next.props.click_func()
      }
      // On a rest day the first of the others is behind Quick start.
      assert.deepEqual([...seen].sort(), (withToday ? names : names.slice(1)).sort())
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

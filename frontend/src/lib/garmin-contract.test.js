// The Garmin wire contract, checked across the three languages that share it (docs/GARMIN.md):
// the watch (Monkey C, frontend/garmin/source), the phone's bridges (Java and Swift) and the page
// (lib/watch-sync.js, lib/garmin-snapshot.js). Nobody can run all of them together without a real
// Garmin, so this reads the sources: a field renamed, a type the phone does not know, an app id
// that is not the manifest's or a URL scheme missing from Info.plist fails here, not on a wrist.
// It also keeps garmin/test/watch-model.mjs (the watch as JavaScript, for the end-to-end tests in
// garmin-link.e2e.test.js) honest against the Monkey C it is a port of.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EV_KEYS, BATCH, MAX, HARD, RETRY_UNSENT_MS, RETRY_UNACKED_MS, GIVE_UP_MS, HELLO_EVERY_MS, HEARD_RESEND_MS, QUIET_MAX, NEED_MS, PLACES, emptyState } from '../../garmin/test/watch-model.mjs'
import { garminSnapshot, GARMIN_MAX_BYTES, GARMIN_ACKED_MAX } from './garmin-snapshot.ts'
import { GARMIN_STORE_ID } from './garmin-view.js'

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (...p) => readFileSync(join(frontend, ...p), 'utf8')
// Monkey C without its comments (a key named in a comment is not read by the watch)
const mc = f => read('garmin', 'source', f).replace(/\/\/.*$/gm, '')
const core = mc('Core.mc')
const app = mc('App.mc')
const watchSources = ['Core.mc', 'App.mc', 'Actions.mc', 'Views.mc', 'Ui.mc', 'Nav.mc'].map(mc).join('\n')
const java = read('android', 'app', 'src', 'ciq', 'java', 'ch', 'duartesantos', 'opengym', 'GarminLink.java')
const javaMessages = read('android', 'app', 'src', 'main', 'java', 'ch', 'duartesantos', 'opengym', 'GarminMessages.java')
const swift = read('ios', 'App', 'App', 'GarminLink.swift')
const watchSync = read('src', 'lib', 'watch-sync.ts')
const snapshotJs = read('src', 'lib', 'garmin-snapshot.ts')
const manifest = read('garmin', 'manifest.xml')
// (a plain yes or no, so a failure names the line here instead of printing a whole source file)
const has = (text, re) => re.test(text)

describe('the watch model is the Monkey C', () => {
  it('packs events in the same order', () => {
    const m = core.match(/const EV_KEYS = \[([^\]]+)\]/)
    expect(m[1].split(',').map(s => s.trim().replace(/"/g, ''))).toEqual(EV_KEYS)
    // hr is the one packed as [avg, max]: unpack knows it by its place
    expect(EV_KEYS[11]).toBe('hr')
    // the first PLACES by place, the rest as [-place, value] pairs (a short set, memory)
    expect(has(core, new RegExp(`const PLACES = ${PLACES};`))).toBe(true)
    expect(EV_KEYS[16]).toBe('restEnd')
    expect(has(core, /if \(k == 11\) \{ v = \{ "avg" => v\[0\], "max" => v\[1\] \}; \}/)).toBe(true)
  })

  it('has the same state', () => {
    const m = core.match(/function emptyState\(\) \{\s*return \{([\s\S]*?)\};/)
    const keys = [...m[1].matchAll(/"(\w+)" =>/g)].map(x => x[1])
    expect(keys.sort()).toEqual(Object.keys(emptyState()).sort())
  })

  it('sends, retries and gives up on the same clock', () => {
    expect(has(app, new RegExp(`const MAX = ${MAX};`))).toBe(true)
    expect(has(app, new RegExp(`const HARD = ${HARD};`))).toBe(true)
    expect(has(app, new RegExp(`ob\\.size\\(\\) - from > ${BATCH} \\? ${BATCH} :`))).toBe(true)
    expect(has(app, new RegExp(`Core\\.unsent\\(G\\.state\\) > 0 && since > \\(need \\? wait : ${RETRY_UNSENT_MS}\\)\\) \\{\\s*if \\(need\\) \\{\\s*quiet \\+= 1;`))).toBe(true)
    // the waits double while the phone stays silent: 60 s << quiet, up to << 4; 10 s << quiet
    // while the lifter waits for the next part of the workout (#1295)
    expect(HELLO_EVERY_MS).toBe(RETRY_UNACKED_MS)
    expect(has(app, new RegExp(`const NEED = ${NEED_MS};`))).toBe(true)
    expect(has(app, new RegExp(`var wait = \\(need \\? NEED : ${RETRY_UNACKED_MS}\\) << \\(quiet > ${QUIET_MAX} \\? ${QUIET_MAX} : quiet\\);`))).toBe(true)
    expect(has(app, /var need = Core\.needsPhone\(G\.state\);/)).toBe(true)
    expect(has(core, /return n == 0 \|\| \(toI\(s\["pos"\], 0\) >= n && hasMore\(s\)\);/)).toBe(true)
    expect(has(app, /Core\.unsent\(G\.state\) == 0 && since > wait/)).toBe(true)
    expect(has(app, /\(ask \|\| \(need && G\.state\["ob"\]\.size\(\) == 0\)\) && now - began > wait && hello\(\)/)).toBe(true)
    expect(has(app, new RegExp(`busy && now - began > ${GIVE_UP_MS}`))).toBe(true)
    // a snapshot is the phone speaking: what it did not name and was sent a while ago goes again
    expect(has(app, new RegExp(`Core\\.unsent\\(G\\.state\\) == 0 && System\\.getTimer\\(\\) - lastTry > ${HEARD_RESEND_MS}`))).toBe(true)
    expect(has(app, /Link\.heard\(\);/)).toBe(true)
    expect(has(app, /Core\.room\(G\.state, MAX, HARD\)/)).toBe(true)
    // only the newest change of the rest waits (Core.supersede), before room is made
    expect(has(app, /Core\.supersede\(G\.state, ev\);\s*Core\.room\(G\.state, MAX, HARD\)/)).toBe(true)
  })
})

describe('watch → phone: the events', () => {
  // every dictionary literal with a "type" in the watch's sources is an event
  const literals = [...watchSources.matchAll(/\{[^{}]*"type" => [^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g)].map(m => m[0])
  const typeOf = l => (l.match(/"type" => (?:discard \? )?"(\w+)"/) || [])[1]

  it('the watch makes the events the docs list, with fields the outbox can carry', () => {
    const types = new Set(literals.map(typeOf))
    expect([...types].sort()).toEqual(['discard', 'hello', 'rest', 'setDone', 'start', 'stillHere'])
    // (finish and discard share one literal: discard ? "discard" : "finish")
    expect(has(core, /"type" => discard \? "discard" : "finish"/)).toBe(true)
    for (const l of literals) {
      for (const [, k] of l.matchAll(/"(\w+)" =>/g)) expect(EV_KEYS, `${k} in ${l.slice(0, 60)}`).toContain(k)
    }
    // the optional fields of a set are added one by one
    for (const k of ['w', 'r', 'sec', 'side', 'hr']) expect(has(core, new RegExp(`ev\\["${k}"\\] = `))).toBe(true)
    // the effort goes under its kind's name: "rir" or "rpe", as the page reads it (effortFrom)
    expect(has(core, /ev\[eff\[0\]\] = eff\[1\]/)).toBe(true)
    expect(has(mc('Actions.mc'), /\[kind, v\]/)).toBe(true)
    expect(has(core, /same\(kind, "rpe"\)/)).toBe(true)
  })

  it('every field has a reader on the page, every type a branch', () => {
    // (the effort is read by its kind's name: effortFrom loops over 'rpe' and 'rir')
    // (`off` is read as ev?.off: phoneClock takes it off the event's times before anything else)
    const unread = EV_KEYS.filter(k => !new RegExp(`ev\\??\\.${k}\\b`).test(watchSync) && !(['rir', 'rpe'].includes(k) && /for \(const k of \['rpe', 'rir'\]\)/.test(watchSync)))
    expect(unread).toEqual([])
    expect(['start', 'setDone', 'finish', 'discard', 'stillHere', 'rest'].filter(t => !watchSync.includes(`ev.type === '${t}'`))).toEqual([])
    // hello never reaches the page: both bridges answer it themselves with the last snapshot
    expect(watchSync.includes("'hello'")).toBe(false)
    expect(has(javaMessages, /"hello"\.equals\(new JSONObject\(eventJson\)\.optString\("type"\)\)/)).toBe(true)
    expect(has(swift, /\(ev\["type"\] as\? String\) == "hello"/)).toBe(true)
  })

  it('goes out as { events: [...] } and both bridges read exactly that', () => {
    expect(app.match(/Communications\.transmit\(\{ "events" => /g)).toHaveLength(2)
    expect(has(javaMessages, /\.get\("events"\)/)).toBe(true)
    expect(has(swift, /dict\["events"\] as\? \[Any\]/)).toBe(true)
    // times are whole milliseconds as a Long (a Float would lose the seconds)
    expect(has(core, /Time\.now\(\)\.value\(\)\.toLong\(\) \* 1000l/)).toBe(true)
    expect(has(javaMessages, /optLong\("at", 0\)/)).toBe(true)
  })
})

describe('phone → watch: the snapshot', () => {
  const stateKeys = [...Object.keys(emptyState()), 'of']
  // what the watch makes itself: its summary, its events, a heart rate pair, a side
  const own = ['dur', 'vol', 'ended', 'avg', 'max', 'type', 'side', 'L', 'R', 'routineIds']
  const read1 = [...new Set([...watchSources.matchAll(/\["(\w+)"\]/g)].map(m => m[1]))].filter(k => !stateKeys.includes(k) && !own.includes(k))

  it('every key the watch reads is one the page sends', () => {
    const fixture = JSON.parse(read('garmin', 'test', 'snapshot.json'))
    const sent = new Set()
    const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { sent.add(k); walk(x) } }
    walk(fixture)
    const missing = read1.filter(k => !sent.has(k) && !new RegExp(`\\b${k}\\b`).test(watchSync + snapshotJs))
    expect(missing).toEqual([])
    // and the ones this watch alone gets are made by garminSnapshot
    const g = garminSnapshot({ unit: 'kg', restSec: 90, acked: ['a'], discarded: ['w0'], settings: { accent: '#A3E635', onAccent: '#000000', crown: 'weight', effort: 'rir', autoHolds: true, forgotten: { askMin: 20 } }, active: { id: 'w', cur: 0, entries: [{ id: 'e', mode: 'reps', sets: [{ w: 1, r: 1, done: true }] }] }, ready: { today: { name: 'A', routineIds: ['r'], entries: [] }, others: [] } })
    expect(Object.keys(g.settings).sort()).toEqual(['accent', 'askMin', 'autoHolds', 'crown', 'effort', 'lang', 'onAccent', 'restHaptics', 'show'])
    expect(g.active).toMatchObject({ count: 1, progress: [1, 1], volume: 1 })
    expect(g.active.entries[0].i).toBe(0)
    expect(g).toMatchObject({ acked: ['a'], discarded: ['w0'] })
    for (const k of ['acked', 'discarded', 'ready', 'today', 'others', 'active', 'settings', 'streak', 'count', 'progress', 'volume', 'i']) expect(read1).toContain(k)
  })

  it('arrives as a dictionary: both bridges turn the JSON into maps and lists, nulls left out', () => {
    expect(has(javaMessages, /if \(v != null\) out\.put\(k, v\)/)).toBe(true)
    expect(has(swift, /if v is NSNull \{ return nil \}/)).toBe(true)
    // the watch reads a missing key as null everywhere: no key is required by hasKey
    expect(watchSources.match(/snap\.hasKey|nx\.hasKey|row\.hasKey/g)).toBe(null)
    // a yes may arrive as the number 1 (NSNumber on the iPhone): the watch takes both
    expect(has(core, /function isTrue\(v\) \{\s*if \(v instanceof Lang\.Boolean\) \{ return v; \}\s*return \(v instanceof Lang\.Number/)).toBe(true)
    // (the one plain comparison left is the watch's own setting, never the phone's)
    expect(watchSources.match(/(==|!=) (true|false)\b/g)).toEqual(['== true'])
    expect(has(app, /getValue\("recordGc"\);\s*return v == null \|\| v == true;/)).toBe(true)
  })

  it('stays under what a watch and Garmin Connect take', () => {
    // 4 KB of JSON from the page; the Android SDK refuses a message over 16384 bytes serialized
    expect(GARMIN_MAX_BYTES).toBeLessThanOrEqual(4096)
    expect(GARMIN_ACKED_MAX).toBeGreaterThanOrEqual(BATCH * 2)
  })
})

describe('protocol 2 (docs/WATCH_SYNC.md): the clocks, one rest, set ids', () => {
  const actions = mc('Actions.mc')
  it('a hold keeps its set, logs that one, and ends unlogged when the phone logged it first (#1403), as the model does', () => {
    // the 3-2-1 (and a hold begun without one) remembers the set up then
    expect(has(actions, /G\.hcd = System\.getTimer\(\);\s*G\.hold = null;\s*G\.hfor = holdUp\(\);/)).toBe(true)
    expect(has(actions, /if \(G\.hfor == null\) \{\s*G\.hfor = holdUp\(\);\s*\}\s*var sec = Ed\.target\(\);/)).toBe(true)
    // every snapshot: a hold or its 3-2-1 whose set is done or gone is cancelled, before the phone's tick is followed
    expect(has(actions, /if \(\(G\.hold != null \|\| G\.hcd != null\) && G\.hfor != null && Core\.holdAt\(s, G\.hfor\) == null\) \{\s*holdCancel\(\);/)).toBe(true)
    // its end logs its own set, by the key the model uses (the set's id, else its place)
    expect(has(actions, /var at = Core\.holdAt\(G\.state, h\);\s*return at == null \? null : \[at\[0\], at\[1\], h\[1\]\];/)).toBe(true)
    expect(has(core, /return \(e == null \|\| si == null\) \? null : \[pkey\(e, pos, si, side\), side\];/)).toBe(true)
    expect(has(core, /!key\.equals\(pkey\(e, pos, si, side\)\) && !key\.equals\(placeKey\(e, pos, si, side\)\)/)).toBe(true)
  })

  it('the clock offset is the model\'s: 8 samples, the last five minutes, between the two bounds', async () => {
    const { CLOCK_SAMPLES, CLOCK_WINDOW_MS, CLOCK_LATE_MS, REST_SLACK_MS } = await import('../../garmin/test/watch-model.mjs')
    expect(has(core, new RegExp(`ck\\.size\\(\\) > ${CLOCK_SAMPLES}\\) \\{ ck = ck\\.slice\\(ck\\.size\\(\\) - ${CLOCK_SAMPLES}, null\\)`))).toBe(true)
    expect(has(core, new RegExp(`hi != null && now - toMs\\(c\\[0\\]\\) > ${CLOCK_WINDOW_MS}l\\) \\{ break; \\}`))).toBe(true)
    expect(has(core, new RegExp(`const LATE = ${CLOCK_LATE_MS};`))).toBe(true)
    expect(has(core, /if \(hi <= 0 \|\| \(lo == null && hi > LATE\)\) \{ return hi; \}\s*return \(lo == null \|\| lo <= 0\) \? 0l : \(lo < hi \? lo : hi\);/)).toBe(true)
    // the lower bound needs the events the snapshot names: read before they leave the outbox
    expect(has(core, /noteClock\(s, toMs\(snap\["now"\]\), arrOf\(snap\["acked"\]\)\);\s*ackOutbox\(/)).toBe(true)
    expect(has(core, new RegExp(`d > ${REST_SLACK_MS} \\|\\| d < -${REST_SLACK_MS}`))).toBe(true)
    // samples come from every snapshot (a Garmin gets each as a message, never as a context)
    // and the bridges stamp `now` as the snapshot leaves (they send the kept one again later)
    expect(has(java, /GarminMessages\.stamped\(snap, System\.currentTimeMillis\(\)\)/)).toBe(true)
    expect(has(swift, /ciq\.sendMessage\(GarminLink\.stamped\(snap, now: Date\(\)\)/)).toBe(true)
  })

  it('a tick sends restEnd, its set id and off; +15 / -15 / Skip pressed here send rest; nothing else does', () => {
    expect(has(core, /ev\["restEnd"\] = end;/)).toBe(true)
    expect(has(core, /ev\["sid"\] = row\["sid"\]/)).toBe(true)
    expect(has(core, /if \(o != 0\) \{ ev\["off"\] = o; \}/)).toBe(true)
    // Rest.add and Rest.skip are the only callers of restEvent (the lifter's own presses); the
    // rest running out (Rest.tick) and a rest the phone ended (Rest.followed) call stop()
    expect(watchSources.match(/Core\.restEvent\(/g)).toHaveLength(2)
    const restModule = app.slice(app.indexOf('module Rest {'), app.indexOf('function hapticsOn()'))
    const tick = restModule.slice(restModule.indexOf('function tick()'))
    expect(tick.includes('skip(')).toBe(false)
    const followed = restModule.slice(restModule.indexOf('function followed('), restModule.indexOf('function left('))
    expect(followed.includes('restEvent') || followed.includes('skip(')).toBe(false)
    // the tick's rest comes from the tick's own time, before it is sent
    const tickFn = actions.slice(actions.indexOf('function tick(pos'))
    expect(tickFn.indexOf('Core.tickRest(s, ev, rs)')).toBeGreaterThan(0)
    expect(tickFn.indexOf('Core.tickRest(s, ev, rs)')).toBeLessThan(tickFn.indexOf('Link.send(ev);'))
  })

  it('reads the snapshot fields protocol 2 adds, as the page sends them', () => {
    for (const k of ['restAt', 'restPaused', 'restLeft', 'now', 'sid', 'total']) {
      expect(watchSources, k).toContain(`["${k}"]`)
      expect(new RegExp(`\\b${k}\\b`).test(watchSync + snapshotJs), k).toBe(true)
    }
    // pending ticks by the set's id, else the entry and the place, never exId#setIdx alone
    expect(has(core, /"s:" \+ sid/)).toBe(true)
    expect(has(core, /"e" \+ toI\(e\["i"\], pos\) \+ ":" \+ strOf\(e\["id"\]\) \+ "#" \+ si/)).toBe(true)
  })
})

describe('the ids both ends find each other by', () => {
  const appId = manifest.match(/<iq:application id="([0-9a-f]{32})"/)[1]

  it('the watch app id is the same in the manifest, the Android bridge and the iPhone bridge', () => {
    expect(has(java, new RegExp(`APP_ID = "${appId}"`))).toBe(true)
    const dashed = swift.match(/appId = UUID\(uuidString: "([0-9a-fA-F-]{36})"\)/)[1]
    expect(dashed.replace(/-/g, '').toLowerCase()).toBe(appId)
  })

  it('the store id is the same wherever "Get openGym for Garmin" goes', () => {
    expect(GARMIN_STORE_ID).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(has(java, new RegExp(`STORE_ID = "${GARMIN_STORE_ID}"`))).toBe(true)
    expect(has(swift, new RegExp(`storeId: UUID\\? = UUID\\(uuidString: "${GARMIN_STORE_ID}"\\)`))).toBe(true)
    expect(read('..', 'docs', 'GARMIN.md')).toContain(GARMIN_STORE_ID)
  })

  it('the watch app asks for what it uses', () => {
    for (const p of ['Communications', 'Fit', 'Sensor']) expect(manifest).toContain(`<iq:uses-permission id="${p}"/>`)
    expect(has(manifest, /type="watch-app"/)).toBe(true)
  })
})

// Battery: nothing Monkey C can run here, so these read the source for the three places that kept
// the heart-rate sensor, the recording or the redraw running with no workout on the watch.
describe('the watch rests when there is no workout', () => {
  const actions = mc('Actions.mc')
  const body = (src, name) => src.match(new RegExp(`function ${name}\\([^)]*\\)[^{]*\\{([\\s\\S]*?)\\n    \\}`))[1]

  it('a workout discarded on the phone stops the recording and the sensor', () => {
    // a name with no letters (a routine or workout without one) is set as it is: lines() has no
    // line for it, and reaching for its last line crashed the summary and the start screen (#1294)
    expect(has(mc('Ui.mc'), /function setTitle\(dc, s, fonts, y, maxLines\) \{\s*if \(s\.length\(\) == 0\) \{\s*return \[fonts\[0\], \[s\]\];/)).toBe(true)
    // the branch of onPhone (took) with no workout left and no summary: it ends what the watch had running
    expect(has(body(app, 'took'), /else if \(G\.state\["w"\] == null\) \{\s*if \(had != null\) \{\s*Workout\.end\(false\);\s*Workout\.hrTotals\(\);\s*\}\s*Actions\.reset\(\);/)).toBe(true)
    // Workout.end turns the sensor off when no workout is left
    expect(has(body(app, 'end'), /G\.state\["w"\] == null && \(Sensor has :setEnabledSensors\)\) \{\s*Sensor\.setEnabledSensors\(\[\]\)/)).toBe(true)
  })

  it('a set rests as long as its own rest says, on the watch too: a warm-up\'s, one set in its menu', () => {
    const g = garminSnapshot({ unit: 'kg', restSec: 90, active: { id: 'w', cur: 0, entries: [{ id: 'e', mode: 'reps', restSec: 120, sets: [{ w: 1, r: 1, rest: 45 }, { w: 1, r: 1 }] }] } })
    expect(g.active.entries[0].sets.map(x => x.rest)).toEqual([45, undefined])
    expect(has(mc('Views.mc'), /Actions\.tick\(c\[0\], c\[1\], c\[4\], w, r, null, Core\.restFor\(e, c\[1\]\)\);/)).toBe(true)
    expect(has(actions, /Core\.restFor\(e, si\)\);/)).toBe(true)
  })

  it('cancelling the 3-2-1 turns the sensor it warmed up off, unless a workout runs', () => {
    expect(has(body(actions, 'cancelStart'), /G\.state\["w"\] == null && \(Sensor has :setEnabledSensors\)\) \{\s*Sensor\.setEnabledSensors\(\[\]\)/)).toBe(true)
  })

  it('the 1 s tick draws while a rest, a hold or the workout\'s time counts on screen, else when the minute or the heart rate moves', () => {
    const tick = body(app, 'onTick')
    // (looked at before Rest.tick ends the rest, so its last second is drawn too)
    expect(has(tick, /^\{?\s*var draw = G\.state\["w"\] != null && \(G\.state\["rest"\] != null \|\| G\.hold != null \|\| G\.page == :met\);\s*var ask = G\.ask;\s*Workout\.sample/)).toBe(true)
    expect(has(tick, /draw = draw \|\| min != _min \|\| G\.bpm != _bpm \|\| G\.ask != ask;/)).toBe(true)
    // what changed is stored once a second, and at once when the app closes
    expect(has(tick, /G\.flush\(\);/)).toBe(true)
    expect(has(body(app, 'onStop'), /G\.save\(\);\s*G\.flush\(\);/)).toBe(true)
    expect(has(tick, /if \(draw\) \{\s*WatchUi\.requestUpdate\(\);\s*\}/)).toBe(true)
    // no other unconditional redraw in the tick, and Link.sent now asks for its own (the sync line)
    expect(tick.match(/requestUpdate/g).length).toBe(1)
    expect(has(body(app, 'sent'), /flush\(\);\s*WatchUi\.requestUpdate\(\);/)).toBe(true)
  })
})

describe('the iPhone app is set up for Garmin Connect', () => {
  const plist = read('ios', 'App', 'App', 'Info.plist')
  const scheme = swift.match(/static let urlScheme = "([a-z-]+)"/)[1]

  it('Garmin Connect can come back with the picked watches', () => {
    expect(has(plist, new RegExp(`<key>CFBundleURLSchemes</key>\\s*<array>\\s*<string>${scheme}</string>`))).toBe(true)
    expect(has(swift, /initialize\(withUrlScheme: GarminLink\.urlScheme, uiOverrideDelegate: self/)).toBe(true)
    for (const f of ['SceneDelegate.swift', 'AppDelegate.swift']) expect(read('ios', 'App', 'App', f), f).toMatch(/GarminLink\.shared\.(handle|start)\(/)
    expect(read('ios', 'App', 'App', 'SceneDelegate.swift').match(/GarminLink\.shared\.handle\(url\)/g)).toHaveLength(2)
  })

  it('may ask whether Garmin Connect is installed, and use Bluetooth, also in the pocket', () => {
    expect(has(plist, /<key>LSApplicationQueriesSchemes<\/key>\s*<array>\s*<string>gcm-ciq<\/string>/)).toBe(true)
    expect(plist).toContain('<key>NSBluetoothAlwaysUsageDescription</key>')
    expect(has(plist, /<key>UIBackgroundModes<\/key>[\s\S]*?<string>bluetooth-central<\/string>/)).toBe(true)
  })

  it('keeps the picked watches across launches, registers them at launch, and waits until a watch is ready', () => {
    expect(has(swift, /func start\(\) \{[\s\S]*?let saved = loadDevices\(\)[\s\S]*?startSDK\(\)\s*use\(saved\)/)).toBe(true)
    expect(has(swift, /saveDevices\(picked\)\s*use\(picked\)/)).toBe(true)
    expect(has(swift, /ciq\.register\(forDeviceEvents: d, delegate: self\)\s*ciq\.register\(forAppMessages: app\(for: d\), delegate: self\)/)).toBe(true)
    // "connected" is not "ready to talk to" (Garmin's header): asked and sent again once it is
    expect(has(swift, /func deviceCharacteristicsDiscovered\(_ device: IQDevice\)/)).toBe(true)
    // no answer about the app is not "not installed"
    expect(has(swift, /guard let self, let st else \{ return \}/)).toBe(true)
  })
})

describe('the Android app is set up for Garmin Connect', () => {
  const gradle = read('android', 'app', 'build.gradle')

  it('the SDK is in the APK and Play builds only, and the F-Droid build says it has none', () => {
    expect(has(gradle, /sideloadImplementation "com\.garmin\.connectiq:ciq-companion-app-sdk:/)).toBe(true)
    expect(has(gradle, /playImplementation "com\.garmin\.connectiq:ciq-companion-app-sdk:/)).toBe(true)
    expect(has(gradle, /fdroidImplementation "com\.garmin/)).toBe(false)
    expect(has(gradle, /^\s*implementation "com\.garmin/m)).toBe(false)
    const fdroid = read('android', 'app', 'src', 'fdroid', 'java', 'ch', 'duartesantos', 'opengym', 'WatchBridgePlugin.java')
    expect(has(fdroid, /out\.put\("state", "build"\)/)).toBe(true)
    expect(has(fdroid, /import com\.garmin/)).toBe(false)
  })

  it('nothing of the SDK is used before it is ready, and everything is registered again when it comes back', () => {
    // every call into the SDK sits behind the "ready" state or inside refresh (which checks it)
    expect(has(java, /if \(!"ready"\.equals\(state\) \|\| ciq == null\) return;/)).toBe(true)
    expect(has(java, /private void pump\(IQDevice d, boolean first\) \{\s*if \(ciq == null \|\| !"ready"\.equals\(state\)\) return;/)).toBe(true)
    expect(java.match(/if \(ciq == null \|\| !"ready"\.equals\(state\)/g).length).toBeGreaterThanOrEqual(2)
    // Garmin Connect forgets what was registered when it goes away: onSdkReady registers anew
    expect(has(java, /public void onSdkReady\(\) \{[\s\S]*?registered\.clear\(\);\s*refresh\(\);/)).toBe(true)
    expect(has(java, /public void onSdkShutDown\(\) \{[\s\S]*?revive\(\)/)).toBe(true)
    // Garmin Connect missing is found before the SDK is touched
    expect(has(java, /if \(!gcmInstalled\(\)\) \{ state = "no-gcm"; WatchBridgePlugin\.notifyState\(\); return; \}/)).toBe(true)
    // the SDK is started and called on the main thread (it makes a Handler there)
    expect(has(java, /instance\.main\.post\(instance::start\)/)).toBe(true)
  })
})

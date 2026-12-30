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
import { EV_KEYS, BATCH, MAX, HARD, RETRY_UNSENT_MS, RETRY_UNACKED_MS, GIVE_UP_MS, HELLO_EVERY_MS, HEARD_RESEND_MS, QUIET_MAX, QUIET_START, NEED_MS, PLACES, emptyState } from '../../garmin/test/watch-model.mjs'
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
    // while the lifter waits for the next part of the workout (#1295); while a routine started
    // here by name has no exercises yet, the wait is capped at 10, 20 s so the phone opened a
    // moment later is heard promptly, and a hello goes even after the phone answered at launch.
    expect(HELLO_EVERY_MS).toBe(RETRY_UNACKED_MS)
    expect(has(app, new RegExp(`const NEED = ${NEED_MS};`))).toBe(true)
    expect(has(app, new RegExp(`const QUIET_START = ${QUIET_START};`))).toBe(true)
    expect(has(app, new RegExp(`const QUIET_MAX = ${QUIET_MAX};`))).toBe(true)
    expect(has(app, new RegExp(`var cap = Core\\.waitingStart\\(G\\.state\\) \\? QUIET_START : QUIET_MAX;`))).toBe(true)
    expect(has(app, new RegExp(`var wait = \\(need \\? NEED : ${RETRY_UNACKED_MS}\\) << \\(quiet > cap \\? cap : quiet\\);`))).toBe(true)
    expect(has(app, /var need = Core\.needsPhone\(G\.state\);/)).toBe(true)
    expect(has(core, /return n == 0 \|\| \(toI\(s\["pos"\], 0\) >= n && hasMore\(s\)\);/)).toBe(true)
    expect(has(app, /Core\.unsent\(G\.state\) == 0 && since > wait/)).toBe(true)
    expect(has(app, /var needHello = need && \(G\.state\["ob"\]\.size\(\) == 0 \|\| Core\.waitingStart\(G\.state\)\);/)).toBe(true)
    expect(has(app, /Core\.unsent\(G\.state\) == 0 && \(ask \|\| needHello\) && now - began > wait && hello\(\)/)).toBe(true)
    expect(has(app, new RegExp(`busy && now - began > ${GIVE_UP_MS}`))).toBe(true)
    // a snapshot is the phone speaking: what it did not name and was sent a while ago goes again
    expect(has(app, new RegExp(`Core\\.unsent\\(G\\.state\\) == 0 && System\\.getTimer\\(\\) - lastTry > ${HEARD_RESEND_MS}`))).toBe(true)
    expect(has(app, /Link\.heard\(\);/)).toBe(true)
    expect(has(app, /Core\.room\(G\.state, MAX, HARD\)/)).toBe(true)
    // only the newest change of the rest waits (Core.supersede), before room is made
    expect(has(app, /Core\.supersede\(G\.state, ev\);\s*Core\.room\(G\.state, MAX, HARD\)/)).toBe(true)
  })

  it('waits a bounded time for the phone on the start screen, then offers Retry and Cancel', () => {
    // Core: waitingStart (a local start whose exercises have not come back yet; a phone-started
    // freestyle workout has no `sh` and is not one), the timeout and the small-watch trim
    expect(has(core, /function waitingStart\(s\) \{\s*var w = dictOf\(s\["w"\]\);\s*return w != null && entries\(s\)\.size\(\) == 0 && same\(w\["id"\], s\["sh"\]\);/)).toBe(true)
    expect(has(core, /const WAIT_MS = 20000;/)).toBe(true)
    expect(has(core, /function waitOver\(since, now\) \{\s*return since == null \|\| now - since >= WAIT_MS;/)).toBe(true)
    expect(QUIET_START).toBe(1)
    expect(QUIET_MAX).toBe(4)
    // the watches with 128 KB or less (:small) keep other routines by name only; the bigger ones
    // keep them whole
    const bigTrim = core.match(/\(:big\)\s*function trimOthers\(rd\) \{([\s\S]*?)\n    \}/)
    expect(bigTrim && bigTrim[1].trim()).toBe('')
    const smallTrim = core.match(/\(:small\)\s*function trimOthers\(rd\) \{([\s\S]*?)\n    \}/)
    expect(smallTrim && /o\["entries"\] = \[\];\s*o\.remove\("count"\);/s.test(smallTrim[1])).toBe(true)
    // cancelling a start that was never handed to transmit drops it instead of sending start +
    // discard; an in-flight start (in `obx`) stays and gets the discard after it
    expect(has(core, /function dropUnsentStart\(s, wid\) \{[\s\S]*?for \(var i = sent; i < ob\.size\(\); i \+= 1\) \{[\s\S]*?if \(!handed\(s, i\) && same\(evField\(ob\[i\], 1\), "start"\) && same\(evField\(ob\[i\], 3\), wid\)/)).toBe(true)
    const finishBody = core.match(/function finish\(s, discard\) \{([\s\S]*?)\n    \}/)[1]
    expect(has(finishBody, /if \(discard && waitingStart\(s\) && same\(s\["sh"\], wid\) && dropUnsentStart\(s, wid\)\)/)).toBe(true)
    // the handed list (`obx`) is a state key and is pruned by every outbox rewrite
    expect(has(core, /"obx" => \[\]/)).toBe(true)
    expect(has(core, /function handed\(s, i\) \{\s*if \(i < toI\(s\["obn"\], 0\)\) \{ return true; \}\s*var id = evField\(s\["ob"\]\[i\], 0\);\s*return id instanceof Lang\.String && inArr\(arrOf\(s\["obx"\]\), id\);/)).toBe(true)
    expect((core.match(/trimHanded\(arrOf\(s\["obx"\]\), keptIds\)/g) || []).length).toBe(3)
    // hello (Retry included) waits for unsent events first: pump, then sent() continues it
    expect(has(app, /function helloNow\(\) \{\s*quiet = 0;\s*wantHello = true;\s*return pump\(\);/)).toBe(true)
    expect(has(app, /function pump\(\) \{[\s\S]*?if \(Core\.unsent\(G\.state\) > 0\) \{\s*flush\(\);\s*return true;\s*\}\s*if \(wantHello\) \{\s*return hello\(\);\s*\}/)).toBe(true)
    // a start's handed mark is saved before transmit and kept until the phone acks it; a failed
    // transmit unmarks only the starts it newly marked
    const flushBody = app.match(/function flush\(\) \{([\s\S]*?)\n    \}/)[1]
    expect(has(flushBody, /if \(Core\.same\(ev\["type"\], "start"\) && Core\.markHanded\(G\.state, ev\["id"\]\)\) \{\s*batch\.add\(ev\["id"\]\);\s*marked = true;\s*\}/)).toBe(true)
    expect(has(flushBody, /if \(marked\) \{\s*G\.save\(\);\s*\}\s*Communications\.transmit/)).toBe(true)
    expect(has(app.match(/function sent\(n, g\) \{([\s\S]*?)\n    \}/)[1], /Core\.unhand/)).toBe(false)
    const failedBody = app.match(/function failed\(g\) \{([\s\S]*?)\n    \}/)[1]
    expect(has(failedBody, /if \(Core\.unhand\(G\.state, batch\)\) \{\s*G\.save\(\);\s*\}/)).toBe(true)
    expect(has(core, /function markHanded\(s, id\) \{\s*if \(!\(id instanceof Lang\.String\)\) \{ return false; \}\s*var xs = arrOf\(s\["obx"\]\);\s*if \(inArr\(xs, id\)\) \{ return false; \}\s*xs\.add\(id\);\s*s\["obx"\] = xs;\s*return true;/)).toBe(true)
    expect(has(core, /function trimToday\(rd\) \{[\s\S]*?var all = toI\(t\["count"\], 0\);\s*t\["count"\] = all > es\.size\(\) \? all : es\.size\(\);/)).toBe(true)
    // Actions: a name-only start begins the wait timer; Retry sends a fresh hello; Cancel discards it
    const actions = mc('Actions.mc')
    const startNow = actions.match(/function startNow\(\) \{([\s\S]*?)\n    \}/)[1]
    expect(has(startNow, /G\.waitAt = Core\.waitingStart\(G\.state\) \? System\.getTimer\(\) : null;/)).toBe(true)
    expect(has(actions, /function retryWait\(\) \{[\s\S]*?G\.waitAt = System\.getTimer\(\);\s*Link\.helloNow\(\);/)).toBe(true)
    expect(has(actions, /function cancelWait\(\) \{[\s\S]*?G\.waitAt = null;\s*finish\(true\);/)).toBe(true)
    // Views: the timed-out wait screen and its button handling
    const views = mc('Views.mc')
    const waitScreen = views.match(/function waitScreen\(dc\) \{([\s\S]*?)\n    \}/)[1]
    expect(has(waitScreen, /if \(!Core\.waitOver\(G\.waitAt, System\.getTimer\(\)\)\) \{\s*Ui\.line\([^;]+;\s*Ui\.wrap\(dc, h \* 0\.58, xt, Ui\.t\(Rez\.Strings\.waiting_phone\)/)).toBe(true)
    expect(has(waitScreen, /Ui\.wrap\(dc, \(y0 \+ pillsTop\) \/ 2, xt, Ui\.t\(Rez\.Strings\.waiting_phone_late\)/)).toBe(true)
    expect(has(waitScreen, /if \(!Core\.waitingStart\(s\)\) \{\s*Ui\.line\([^;]+;\s*Ui\.wrap\(dc, h \* 0\.58, xt, Ui\.t\(Rez\.Strings\.log_on_phone\)/)).toBe(true)
    expect(has(waitScreen, /doneBox = Ui\.pill\(dc, pillsTop \+ ph \/ 2, Ui\.t\(Rez\.Strings\.retry\), true\);/)).toBe(true)
    expect(has(waitScreen, /altBox = Ui\.pill\(dc, bottom - ph \/ 2, Ui\.t\(Rez\.Strings\.cancel\), false\);/)).toBe(true)
    // wait-screen keys / taps only act on a local pending start, never on a phone-started one
    expect(views.match(/Core\.waitingStart\(G\.state\) && Core\.waitOver\(G\.waitAt, System\.getTimer\(\)\)/g)).toHaveLength(3)
    expect(views.match(/Actions\.retryWait\(\)/g)).toHaveLength(1)
    expect(views.match(/Actions\.cancelWait\(\)/g)).toHaveLength(3)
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

  it('the clock offset is the model\'s: 8 samples, the last five minutes, the smallest', async () => {
    const { CLOCK_SAMPLES, CLOCK_WINDOW_MS, REST_SLACK_MS } = await import('../../garmin/test/watch-model.mjs')
    expect(has(core, new RegExp(`ck\\.size\\(\\) > ${CLOCK_SAMPLES}\\) \\{ ck = ck\\.slice\\(ck\\.size\\(\\) - ${CLOCK_SAMPLES}, null\\)`))).toBe(true)
    expect(has(core, new RegExp(`now - toMs\\(c\\[0\\]\\) <= ${CLOCK_WINDOW_MS}l && \\(best == null \\|\\| d < best\\)`))).toBe(true)
    expect(has(core, new RegExp(`d > ${REST_SLACK_MS} \\|\\| d < -${REST_SLACK_MS}`))).toBe(true)
    // samples come from every snapshot (a Garmin gets each as a message, never as a context)
    expect(has(core, /noteClock\(s, toMs\(snap\["now"\]\)\)/)).toBe(true)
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
    expect(has(mc('Ui.mc'), /function title\(dc, s, fonts, y, maxLines\) \{\s*if \(s\.length\(\) == 0\) \{\s*return \[fonts\[0\], \[s\]\];/)).toBe(true)
    // the branch of onPhone (took) with no workout left and no summary: it ends what the watch had running
    expect(has(body(app, 'took'), /else if \(G\.state\["w"\] == null\) \{\s*if \(had != null\) \{\s*Workout\.end\(false\);\s*Workout\.hrTotals\(\);\s*\}\s*Actions\.reset\(\);/)).toBe(true)
    // Workout.end turns the sensor off when no workout is left
    expect(has(body(app, 'end'), /G\.state\["w"\] == null && \(Sensor has :setEnabledSensors\)\) \{\s*Sensor\.setEnabledSensors\(\[\]\)/)).toBe(true)
  })

  it('cancelling the 3-2-1 turns the sensor it warmed up off, unless a workout runs', () => {
    expect(has(body(actions, 'cancelStart'), /G\.state\["w"\] == null && \(Sensor has :setEnabledSensors\)\) \{\s*Sensor\.setEnabledSensors\(\[\]\)/)).toBe(true)
  })

  it('the 1 s tick draws in a workout and, without one, when the minute or the heart rate moves', () => {
    const tick = body(app, 'onTick')
    expect(has(tick, /var draw = G\.state\["w"\] != null \|\| min != _min \|\| G\.bpm != _bpm;/)).toBe(true)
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
    expect(has(java, /if \(snap == null \|\| ciq == null \|\| !"ready"\.equals\(state\)\) return;/)).toBe(true)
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

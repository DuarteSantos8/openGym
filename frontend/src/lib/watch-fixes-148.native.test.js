// 1.4.8 watch round: rules in the watch apps (Swift, Kotlin, Monkey C) and the Garmin links (Java,
// Swift) that cannot be compiled or run here. Their source is read, so a later edit that drops one
// fails here instead of on a wrist. Each app's own unit tests check the behaviour.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BUCKETS } from './effort.ts'

// The code alone, comments dropped (they often name what the code no longer does).
const code = p => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').map(l => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n')
const between = (src, a, b) => {
  const from = src.indexOf(a)
  if (from < 0) return ''
  const to = src.indexOf(b, from + a.length)
  return src.slice(from, to < 0 ? src.length : to)
}
const CORE = '../../ios/App/WatchCore/Sources/WatchCore/'
const WEAR = '../../android/wear/src/main/java/ch/duartesantos/opengym/wear/'
const GARMIN = '../../garmin/source/'
const list = s => s.split(',').map(Number)

describe('Apple Watch: a set ticked on the phone is the one the rest rates (#2090)', () => {
  const store = code('../../ios/App/Watch/SessionStore.swift')
  it('moves the chips to it before anything can leave early, with no rating of the set before', () => {
    expect(store).toMatch(/if let last = ticks\.last \{\s*self\.lastLogged = SetRef\(entry: last\.entryIdx, set: last\.setIdx\)\s*self\.lastSide = last\.side\s*self\.lastRated = nil\s*\}/)
  })
  it('as Wear OS does', () => {
    expect(between(code(WEAR + 'WearStore.kt'), 'private fun followPhoneTick', 'if (fix.value')).toMatch(/lastLogged\.value = SetRef\(t\.entryIdx, t\.setIdx\)\s*lastSide = t\.side\s*lastRated\.value = null/)
  })
})

describe('a logged set\'s rating shows when you step back to it (#1603)', () => {
  it('both watches read rpe and rir on a set and on a side', () => {
    const swift = code(CORE + 'Model.swift'), kt = code(WEAR + 'Model.kt')
    for (const [src, side, set] of [[swift, 'struct SideRow', 'struct SetRow'], [kt, 'data class SideRow', 'data class SetRow']]) {
      for (const from of [side, set]) for (const k of ['rpe', 'rir']) expect(between(src, from, '\n}')).toMatch(new RegExp(`va[rl] ${k}: Double\\? = null?`.replace('null?', '(nil|null)')))
    }
  })
  it('the fix opens on the rating logged, and sends one only when another is picked', () => {
    const store = code('../../ios/App/Watch/SessionStore.swift')
    expect(between(store, 'private func loadFix()', '\n    }')).toMatch(/fixRated = row\.rating\(effortKind, side: fixSide\)/)
    expect(between(store, 'func saveFix()', '\n    }')).toMatch(/fixEffort\.map \{ Effort\.Rating/)
    expect(code('../../ios/App/Watch/SetPage.swift')).toMatch(/let v = store\.fixEffort \?\? store\.fixRated/)
    const wear = code(WEAR + 'WearStore.kt')
    expect(between(wear, 'private fun loadFix', '\n    }')).toMatch(/rated = row\.rating\(_state\.value\.settings\.effort, side\)/)
    expect(between(wear, 'fun saveFix()', '\n    }')).toMatch(/f\.effort != null\) EffortRating\(kind, f\.effort\)/)
    expect(code(WEAR + 'ui/Screens.kt')).toMatch(/val v = fix\?\.effort \?: fix\?\.rated/)
  })
})

describe('Apple Watch: the exercise-done panel (#1639)', () => {
  const panel = between(code('../../ios/App/Watch/SetPage.swift'), 'struct ExerciseDonePanel', '\nstruct ')
  it('says so in the body size, white, and centres Overview between the arrows', () => {
    expect(panel).toMatch(/"All sets done"\)\)\s*\.font\(\.system\(\.body[^\n]*\n\s*\.foregroundStyle\(dimmed \? Theme\.label2 : Color\.white\)/)
    expect(panel).toMatch(/Text\("Overview"\)[^\n]*\n\s*\.buttonStyle\(RowButtonStyle\(alignment: \.center\)\)/)
  })
  it('a list\'s rows keep their leading edge', () => {
    expect(code('../../ios/App/Watch/Theme.swift')).toMatch(/var alignment: Alignment = \.leading/)
  })
})

describe('a weighted hold shows its load (#2195)', () => {
  it('while it runs, the load that will be logged', () => {
    expect(between(code('../../ios/App/Watch/RestHold.swift'), 'struct HoldView', '\n}')).toMatch(/Text\("Hold"\) \+ Text\(verbatim: store\.holdLoad/)
    expect(code('../../ios/App/Watch/SessionStore.swift')).toMatch(/var holdLoad: String\? \{[^}]*\(e\.sets\[si\]\.w \?\? 0\) > 0[^}]*\}\s*return loadText\(weight, e, w\)/)
    expect(between(code(WEAR + 'ui/Screens.kt'), 'fun HoldView', '\n}')).toMatch(/R\.string\.hold\), WearStore\.holdLoad\(\)/)
    expect(between(code(GARMIN + 'Views.mc').split('(:big)\n    function hold(dc)')[1], '{', 'doneBox')).toMatch(/Rez\.Strings\.hold\) \+ \(load != null && load > 0/)
  })
  it('in Up next, after its seconds', () => {
    expect(between(code('../../ios/App/Watch/SessionStore.swift'), 'var nextSetNumbers', '\n    }')).toMatch(/if e\.isTimed \{[\s\S]*?holdText\(sec, weight, e, w\)/)
    expect(code(GARMIN + 'Views.mc')).toMatch(/if \(Core\.isTimed\(e\)\) \{\s*nums = Ui\.clock\([^\n]*Ui\.fmtW\(ww\)/)
  })
})

describe('the Garmin link', () => {
  const java = code('../../android/app/src/ciq/java/ch/duartesantos/opengym/GarminLink.java')
  const swift = code('../../ios/App/App/GarminLink.swift')
  it('one "not installed" does not block sending for good (#2144)', () => {
    expect(java).toMatch(/if \(!GarminUse\.sendsTo\(connected\(id\), has, took\.contains\(id\), wid, tried\.get\(id\)\)\) continue;/)
    expect(java).toMatch(/trustsNotInstalled\(connected\([^\n]*spoke\.contains/)
    expect(swift).toMatch(/where GarminLink\.sendsTo\(connected: connected\(d\), installed: installed\[d\.uuid\]/)
    expect(swift).toMatch(/return installed != false \|\| took \|\| \(wid \?\? ""\) != tried/)
    for (const p of ['../../android/app/src/gms/java/ch/duartesantos/opengym/WatchBridgePlugin.java', '../../ios/App/App/WatchBridgePlugin.swift']) expect(code(p)).toMatch(/"garminTry"/)
  })
  it('every answer is noted for "Check the connection"', () => {
    expect(java).toMatch(/void answered\([^{]*\{[\s\S]*?lastSend = status[^\n]*\n\s*if \(ok\) note\("deliveredAt"\)[\s\S]*?lane\.done\(n, ok\)/)
    expect(swift).toMatch(/func answered\([^{]*\{\s*lastSend = code\s*if code == 0 \{ WatchBridgePlugin\.note\("garminDeliveredAt"\) \}[\s\S]*?\.done\(n, ok: code == 0\)/)
  })
  it('iPhone: a snapshot lost on the way goes once more, while it is the latest (#2167)', () => {
    expect(swift).toMatch(/first && \[1, 2, 5, 8, 9\]\.contains\(result\)/)
    expect(swift).toMatch(/sendsAgain\(code, first: first\)[\s\S]*?lane\.stillLatest\(n, self\.lastSnapshot\)[\s\S]*?self\.pump\(d, first: false\)/)
  })
})

describe('Wear OS: the rest\'s taps are marked as an alarm (#2122)', () => {
  const src = code(WEAR + 'Haptics.kt')
  it('the end, the ten-second nudge and the last three seconds', () => {
    for (const fn of ['restOver', 'restSoon', 'restCount', 'count']) expect(between(src, `fun ${fn}(`, '\n    fun '), fn).toMatch(/[^.]alarm\(ctx, VibrationEffect/)
    expect(src).toMatch(/SDK_INT >= 33\) Api33\.alarm\(v, effect\)/)
    expect(src).toMatch(/setUsage\(AudioAttributes\.USAGE_ALARM\)/)
  })
  it('VibrationAttributes stays out of the class an older watch loads (as #1168)', () => {
    expect(src.replace(between(src, 'private object Api33', '\n    }'), '')).not.toMatch(/VibrationAttributes\./)
  })
})

describe('Wear OS: the workout service does not hang on the heart rate alone (#2122, #2047)', () => {
  const src = code(WEAR + 'WorkoutService.kt')
  it('starts wherever Android lets it, and takes the heart rate in once it is allowed', () => {
    expect(src).toMatch(/if \(mayRun\(app\) && !fromPhone\)/)
    expect(src).toMatch(/if \(alive\) \{ if \(!fromPhone && hasHrPermission\(app\)\) running\?\.measure\(\); return \}/)
  })
  it('a missing permission shows on the Metrics page and a tap leads to it', () => {
    expect(src).toMatch(/WearStore\.noteHrAllowed\(hasHrPermission\(app\)\)/)
    expect(code(WEAR + 'ui/Screens.kt')).toMatch(/if \(showHr && hr == null && hrMissing\)[\s\S]{0,300}R\.string\.allow[\s\S]{0,200}allowHr\(\)/)
    expect(code(WEAR + 'MainActivity.kt')).toMatch(/LocalAllowHr provides \{ allowHr\(\) \}/)
    // a double tap asks once: the second request would come back refused and open the settings over the dialog
    expect(between(code(WEAR + 'MainActivity.kt'), 'fun allowHr()', 'askHr.launch')).toMatch(/if \(couldAsk != null\) return/)
  })
})

describe('Wear OS: a connected watch the Data Layer does not list still links (#1870)', () => {
  const src = code('../../android/app/src/gms/java/ch/duartesantos/opengym/WatchBridgePlugin.java')
  it('is asked directly, and its answer or an event of its own is the proof', () => {
    expect(between(src, 'private void probe(', '\n    }')).toMatch(/sendRequest\(id, PING[\s\S]*prove\(ctx, id\)/)
    expect(between(src, 'static boolean store(', 'getString("event")')).toMatch(/prove\(ctx, uri\.getHost\(\)\)/)
  })
  it('an event from a listed watch does not make the page send the snapshot again', () => {
    expect(between(src, 'static void prove(', '\n    }')).toMatch(/listed\.contains\(node\)\) return;[\s\S]*isNews\(node, listed, was, now\)\) return;[\s\S]*notifyState\(\)/)
    expect(src).toMatch(/installed = WatchNodes\.anyInstalled\(withApp, seen, now\)/)
  })
  it('messages, open and ping go to it too', () => {
    expect(src.match(/reach\(ctx\)/g).length).toBeGreaterThanOrEqual(3)
  })
})

describe('the Google Play build\'s health permissions (src/play)', () => {
  it('the two Play manifests leave out the same ten permissions, the two new writes among them', () => {
    const path = p => fileURLToPath(new URL(`../../android/app/src/${p}/AndroidManifest.xml`, import.meta.url))
    const health = (p, tail = '') => [...readFileSync(path(p), 'utf8').matchAll(new RegExp(`android:name="android\\.permission\\.health\\.(\\w+)"${tail}`, 'g'))].map(m => m[1])
    const gone = health('play', ' tools:node="remove"')
    expect(health('playNoBackgroundLocation', ' tools:node="remove"')).toEqual(gone)
    expect(gone).toEqual(expect.arrayContaining(['WRITE_HEART_RATE', 'WRITE_TOTAL_CALORIES_BURNED']))
    expect(health('main').filter(p => !gone.includes(p)).sort()).toEqual(['READ_BODY_FAT', 'READ_EXERCISE', 'READ_HEART_RATE', 'READ_LEAN_BODY_MASS',
      'READ_WEIGHT', 'WRITE_ACTIVE_CALORIES_BURNED', 'WRITE_EXERCISE', 'WRITE_WEIGHT'])
  })
})

describe('no RIR question after a timed set (#1582)', () => {
  it('Apple Watch and Wear OS: one rule, on the rest, the done panel and the set being fixed', () => {
    expect(code(CORE + 'RestMath.swift')).toMatch(/!e\.isCardio && !row\.warmup && !\(e\.isTimed && kind == "rir"\)/)
    expect(code('../../ios/App/Watch/SessionStore.swift')).toMatch(/var canRateLast: Bool \{ Effort\.canRate\(state, lastLogged\) \}/)
    expect(code('../../ios/App/Watch/SetPage.swift')).toMatch(/Effort\.rates\(kind, entry, row\) \{ fixEffort\(kind\) \}/)
    expect(code(WEAR + 'WatchLogic.kt')).toMatch(/!e\.isCardio && !row\.warmup && !\(e\.isTimed && kind == "rir"\)/)
    expect(code(WEAR + 'ui/Screens.kt')).toMatch(/fixing && Effort\.rates\(it, e, row\)/)
  })
  it('Garmin too', () => {
    expect(code(GARMIN + 'Actions.mc')).toMatch(/&& !\(Core\.isTimed\(e\) && !Core\.same\(st\["effort"\], "rpe"\)\)/)
  })
})

describe('the watches\' effort chips are the phone\'s steps (#1864)', () => {
  const apps = {
    'Apple Watch': [code(CORE + 'RestMath.swift'), /kind == "rpe" \? \[([\d, ]+)\] : \[([\d, ]+)\]/],
    'Wear OS': [code(WEAR + 'WatchLogic.kt'), /if \(kind == "rpe"\) listOf\(([\d., ]+)\) else listOf\(([\d., ]+)\)/],
    Garmin: [code(GARMIN + 'Core.mc'), /same\(kind, "rpe"\) \? \[([\d, ]+)\] : \[([\d, ]+)\]/],
  }
  for (const [name, [src, re]] of Object.entries(apps)) {
    it(`${name}: 0 to ${BUCKETS}+ reps left, and RPE as its mirror`, () => {
      const [, rpe, rir] = src.match(re)
      expect(list(rir)).toEqual([...Array(BUCKETS + 1).keys()])
      expect(list(rpe)).toEqual(list(rir).map(v => 10 - v))
      expect(src).toContain(`"${BUCKETS}+"`)
      expect(src).not.toContain('"3+"')
    })
  }
})

describe('a timed per-side set in a superset: both sides before the partner', () => {
  it('every watch reads half and turn, and rests the pause between the sides', () => {
    const swift = code(CORE + 'SessionCore.swift'), kt = code(WEAR + 'SessionCore.kt'), mc = code(GARMIN + 'Core.mc')
    expect(between(code(CORE + 'Model.swift'), 'struct SetRow', '\n}')).toMatch(/var half: String\? = nil\s*var turn: Double\? = nil/)
    expect(between(code(WEAR + 'Model.kt'), 'data class SetRow', '\n)')).toMatch(/val half: String\? = null,\s*val turn: Double\? = null/)
    expect(between(swift, 'static func next(after', '.group')).toMatch(/if let turn = turnAfter\(s, entry: ei, set: si\) \{ return \(ei, turn > 0\) \}/)
    expect(between(kt, 'fun next(', 'e.group')).toMatch(/turnAfter\(s, ei, si\)\?\.let \{ return ei to \(it > 0\) \}/)
    expect(between(mc, 'function next(', '"group"')).toMatch(/turn != null\) \{ return \[pos, turn > 0\]; \}/)
    expect(code('../../ios/App/Watch/SessionStore.swift')).toMatch(/let restFor = SessionCore\.turnAfter\(next, entry: ei, set: si\) \?\? e\.sets\[si\]\.rest/)
    expect(code(WEAR + 'WearStore.kt')).toMatch(/\(SessionCore\.turnAfter\(s1, ei, si\) \?: e\.sets/)
    expect(code(GARMIN + 'Actions.mc')).toMatch(/rs = turn != null \? turn : restSec;/)
  })
})

describe('Wear OS: an effort chip on the rest rates every side done, as on the Apple Watch (#1929)', () => {
  it('goes through SetFix.rate and sends each side', () => {
    const rate = between(code(WEAR + 'WearStore.kt'), 'fun rateLast', '\n    }')
    expect(rate).toMatch(/SetFix\.rate\(_state\.value, ref\.entry, ref\.set, lastSide/)
    expect(rate).toMatch(/events\.forEach \{ PhoneLink\.send\(app, it\) \}/)
  })
})

describe('a move of the phone that came with a tick still pending is made once it is through', () => {
  // The rule itself runs in watch-sync.sim.test.js, on the port in watch-sim.js.
  it('on the Apple Watch, Wear OS and Garmin', () => {
    expect(code(CORE + 'SessionCore.swift')).toMatch(/s\.missedAt = behind && !s\.pending\.isEmpty \? s\.entryIndex : nil/)
    expect(code(WEAR + 'SessionCore.kt')).toMatch(/missedAt = if \(behind && !followedCur\) at else null/)
    expect(code(GARMIN + 'Core.mc')).toMatch(/s\["mv"\] = \(behind && !go\) \? onId : null;/)
  })
})

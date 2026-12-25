// openGym on a Zepp OS watch: one page that draws one screen at a time, picked from the state
// (lib/session.js, the Wear OS SessionCore's port). The screens mirror the Wear OS app's:
//
//   start    today's routine with one tap, Quick start, a few more; the week streak on top
//   set      the exercise, set k of n, weight and reps as two big tiles; the crown (or + and -)
//            turns the lime-outlined one, Done logs the set with its heart rate
//   rest     a ring that empties, the countdown, the next set, +15 and Skip; a nudge ten seconds
//            before the end, a clear buzz at the end
//   menu     skip a set, finish, discard (two taps); a tap on the exercise name opens it
//   finish   Finish and save, Continue, Discard
//   summary  time, sets, volume, heart rate and the PRs; "Ended on your phone" when it was
//
// Everything reaches the phone as the Apple Watch's events, through the Side Service and the
// user's own server (app-side/index.js, docs/ZEPP_OS.md). No exercise media: text and numbers only.
import { BasePage } from '@zeppos/zml/base-page'
import { createWidget, deleteWidget, getTextLayout, setStatusBarVisible, widget, prop, align, text_style, event } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_ROUND, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { LocalStorage } from '@zos/storage'
import { getText } from '@zos/i18n'
import { onDigitalCrown, offDigitalCrown, onKey, offKey, KEY_HOME, KEY_UP, KEY_DOWN, KEY_EVENT_CLICK } from '@zos/interaction'
import { HeartRate, Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_STRONG_REMINDER } from '@zos/sensor'
import { setPageBrightTime, resetPageBrightTime, pauseDropWristScreenOff, resetDropWristScreenOff, setWakeUpRelaunch } from '@zos/display'
import * as S from '../lib/session.js'
import { createStore, syncOnce } from '../lib/store.js'
import { t, setLang } from '../lib/i18n.js'
import { fmt, clock, short } from '../lib/fmt.js'
import { C, T, TAP, GAP, INSET } from '../lib/theme.js'

const POLL_MS = 15000
// The crown: this many degrees turn the value one step (a notch on most Zepp watches is ~15°).
const CROWN_STEP_DEG = 15

const { width: W, height: H, screenShape } = getDeviceInfo()
const ROUND = screenShape == null || (screenShape !== SCREEN_SHAPE_ROUND && screenShape !== SCREEN_SHAPE_SQUARE)
  ? Math.abs(W - H) < 4
  : screenShape === SCREEN_SHAPE_ROUND
const k = Math.min(W / (ROUND ? 480 : 390), H / (ROUND ? 480 : 450))
const u = n => Math.round(n * k)
const cy = Math.round(H / 2)

/* ---------- drawing ---------- */

let widgets = []
const add = (type, props) => { const w = createWidget(type, props); widgets.push(w); return w }
function clearAll () { for (const w of widgets) { try { deleteWidget(w) } catch (e) { /* gone */ } } widgets = [] }

// Fit the whole row at its outer edge, including the corners of rectangular hit areas.
function rowWidth (y, h) {
  if (!ROUND) return W - u(INSET) * 2
  const r = Math.min(W, H) / 2
  const dy = Math.max(Math.abs(y - H / 2), Math.abs(y + h - H / 2))
  return 2 * Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)) - u(INSET))
}

function centered (y, h, w) {
  return { x: Math.floor((W - w) / 2), y, w, h }
}

function pair (y, h, maxW) {
  const gap = u(GAP)
  const w = Math.min(u(maxW), Math.floor((rowWidth(y, h) - gap) / 2))
  const { x } = centered(y, h, 2 * w + gap)
  return [{ x, w, h }, { x: x + w + gap, w, h }]
}

function label (text, y, { size = T.label, color = C.quiet, h = u(size * 1.4), w = null, x = null, wrap = false, alignH = align.CENTER_H } = {}) {
  const box = centered(y, h, w || rowWidth(y, h))
  const px = u(size)
  if (wrap) {
    // Leave room for two lines even in scripts with tall glyphs.
    const rows_max = Math.max(1, Math.floor(h / (px * 1.32)))
    try {
      const layout = getTextLayout(text, { text_size: px, text_width: box.w, wrapped: 1, rows_max })
      if (layout.result === 1) text = layout.text
    } catch (e) { /* firmware without measurement */ }
  }
  return add(widget.TEXT, {
    ...box, x: x == null ? box.x : x,
    text, text_size: px, color,
    align_h: alignH, align_v: align.CENTER_V,
    text_style: wrap ? text_style.WRAP : text_style.ELLIPSIS,
  })
}

function button (text, y, onClick, { w = null, h = u(TAP), x = null, primary = false, danger = false, size = T.body, onLong = null } = {}) {
  const box = centered(y, h, w || Math.min(ROUND ? u(348) : W, rowWidth(y, h)))
  const safeText = value => ellipsize(value, u(size), box.w - u(16))
  const props = {
    ...box, x: x == null ? box.x : x,
    text: safeText(text), text_size: u(size), radius: Math.floor(h / 2),
    color: primary ? C.onLime : danger ? C.warningText : C.text,
    normal_color: primary ? C.lime : danger ? C.warning : C.tile,
    press_color: primary ? C.limePress : danger ? C.warningPress : C.tileHi,
    click_func: () => onClick(),
  }
  if (onLong) props.longpress_func = () => onLong()
  const control = add(widget.BUTTON, props)
  if (!danger) return control
  return () => control.setProperty(prop.MORE, {
    ...props, text: safeText(t('discard_confirm')), normal_color: C.warningArmed, press_color: C.warningArmedPress,
  })
}

function ellipsize (text, size, width) {
  if (textWidth(text, size) <= width) return text
  const chars = Array.from(text)
  let lo = 0, hi = chars.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (textWidth(chars.slice(0, mid).join('') + '…', size) <= width) lo = mid
    else hi = mid - 1
  }
  return chars.slice(0, lo).join('').trimEnd() + '…'
}

// The openGym lockup (assets/logo/opengym-logo-dark.svg): the official mark as its five plain
// rectangles (352 x 174 grid, square corners), then "open" in light ink and "Gym" in brand green.
// The mark is 1.07x the type, 0.2x away from it, as in the SVG and card-draw.js drawBrand. Drawn
// from FILL_RECTs and two TEXTs, so no image asset and next to no memory.
const MARK = [[0, 73, 352, 28], [0, 30, 36, 114], [51, 0, 47, 174], [254, 0, 47, 174], [316, 30, 36, 114]]
function textWidth (text, size) {
  try {
    const l = getTextLayout(text, { text_size: size, text_width: 0, wrapped: 0 })
    if (l && l.width > 0) return Math.ceil(l.width)
  } catch (e) { /* firmware without it */ }
  return Math.ceil(text.length * size * 0.58)
}

function numberSize (text, size, width) {
  const measured = textWidth(text, size)
  return measured > width ? Math.floor(size * width / measured) : size
}

function updateNumber (control, text, size, width) {
  control.setProperty(prop.MORE, { text, text_size: numberSize(text, u(size), width) })
}

function lockup (y, size = T.title) {
  const px = u(size)
  const h = Math.round(px * 1.4)
  const markH = Math.round(px * 1.07)
  const markW = Math.round(markH * 352 / 174)
  const gap = Math.round(px * 0.2)
  const openW = textWidth('open', px)
  const gymW = textWidth('Gym', px)
  const x0 = Math.round((W - (markW + gap + openW + gymW)) / 2)
  const my = y + Math.round((h - markH) / 2)
  const s = markH / 174
  for (const [rx, ry, rw, rh] of MARK) {
    add(widget.FILL_RECT, { x: x0 + Math.round(rx * s), y: my + Math.round(ry * s), w: Math.max(1, Math.round(rw * s)), h: Math.max(1, Math.round(rh * s)), color: C.brand })
  }
  const tx = x0 + markW + gap
  const t1 = { y, h, text_size: px, align_h: align.LEFT, align_v: align.CENTER_V, text_style: text_style.NONE }
  add(widget.TEXT, { ...t1, x: tx, w: openW, text: 'open', color: C.brandInk })
  add(widget.TEXT, { ...t1, x: tx + openW, w: gymW, text: 'Gym', color: C.brand })
}

function tap (w, fn) { try { w.addEventListener(event.CLICK_UP, fn) } catch (e) { /* not tappable */ } }

/* ---------- haptics ---------- */

let vib = null
function buzz (mode) {
  try {
    if (!vib) vib = new Vibrator()
    vib.stop()
    vib.setMode({ mode })
    vib.start()
  } catch (e) { /* no motor */ }
}

/* ---------- the page ---------- */

Page(
  BasePage({
    state: {
      screen: 'start',
      focus: 'r',        // the tile the crown turns: 'w' or 'r' (or 's' for a hold)
      draft: null,       // { ei, si, side, w, r, sec }
      rest: null,        // { endsAt, total, ei, si }
      summary: null,
      discardArmed: false,
      crownAcc: 0,
    },

    onInit () {
      if (!ROUND) { try { setStatusBarVisible(false) } catch (e) { /* older firmware */ } }
      this.store = createStore(new LocalStorage())
      const own = getText('lang')
      setLang((this.store.state.settings && this.store.state.settings.lang) || (own !== 'lang' ? own : 'en'))
      // Back to openGym when the wrist comes up, not the watch face, while a workout runs.
      try { setWakeUpRelaunch({ relaunch: true }) } catch (e) { /* older firmware */ }
      this.hrSamples = []
      this.hrAll = []
      this.hrNow = 0
      this.startHeart()
    },

    build () {
      this.go(this.store.state.workout ? 'set' : 'start')
      this.syncNow()
      this.poll = setInterval(() => this.syncNow(), POLL_MS)
    },

    onDestroy () {
      clearInterval(this.poll)
      clearInterval(this.tickTm)
      this.stopHeart()
      this.unbindInputs()
      try { resetPageBrightTime() } catch (e) { /* none set */ }
      try { resetDropWristScreenOff() } catch (e) { /* none set */ }
    },

    /* ---------- the link ---------- */

    async syncNow () {
      // One at a time; an event made meanwhile goes right after, not with the next poll.
      if (this.syncing) { this.again = true; return }
      this.syncing = true
      this.again = false
      const before = this.store.state.workout
      let deviceName = ''
      try { deviceName = getDeviceInfo().deviceName || '' } catch (e) { deviceName = '' }
      const r = await syncOnce(this.store, opts => this.request(opts), { now: Date.now(), name: deviceName })
      this.syncing = false
      if (this.again) setTimeout(() => this.syncNow(), 0)
      const s = this.store.state
      if (s.settings && s.settings.lang) setLang(s.settings.lang)
      // What changed on the phone decides whether the screen does.
      if (this.state.screen === 'start') return this.go('start')
      if (before && !s.workout && ['set', 'hold', 'rest', 'menu', 'finish'].includes(this.state.screen)) {
        // Finished or discarded on the phone while the watch had it.
        this.state.summary = S.summary(before, Date.now(), { endedOnPhone: true, hr: S.hrOf(this.hrAll) })
        return this.go('summary')
      }
      if (['set', 'hold'].includes(this.state.screen) && s.workout && r === 'ok') {
        // A rest started on the phone runs here too.
        const rest = s.workout.rest
        if (rest && rest.endsAt > Date.now() + 1500 && (!this.state.rest || Math.abs(this.state.rest.endsAt - rest.endsAt) > 1500)) {
          const [ei] = this.current()
          this.state.rest = { endsAt: rest.endsAt, total: Math.max(1, (rest.endsAt - Date.now()) / 1000), ei, si: S.setIndex(s, ei) }
          return this.go('rest')
        }
        const d = this.state.draft
        const row = d && s.workout.entries[d.ei] && s.workout.entries[d.ei].sets[d.si]
        // The set (or side) on screen was ticked on the phone: on to the next.
        if (!row || row.done || S.sideUp(row) !== d.side) this.go('set')
      }
    },

    /** A change made here, saved, its event queued and sent at once. */
    commit (next, ev) {
      this.store.commit(next, ev)
      if (ev) this.syncNow()
    },

    /* ---------- heart rate ---------- */

    startHeart () {
      if (this.hr) return
      try {
        this.hr = new HeartRate()
        this.hrCb = () => {
          const v = this.hr.getCurrent()
          if (!(v > 30 && v < 240)) return
          this.hrNow = v
          if (this.store.state.workout) { this.hrSamples.push(v); this.hrAll.push(v); if (this.hrAll.length > 4000) this.hrAll.shift() }
          if (this.hrText) { try { this.hrText.setProperty(prop.TEXT, v + ' bpm') } catch (e) { /* redrawn */ } }
        }
        this.hr.onCurrentChange(this.hrCb)
      } catch (e) { this.hr = null }
    },
    stopHeart () { try { if (this.hr) this.hr.offCurrentChange(this.hrCb) } catch (e) { /* off */ } this.hr = null },

    /* ---------- inputs ---------- */

    bindInputs (turn, up = 1) {
      this.unbindInputs()
      this.state.crownAcc = 0
      try {
        onDigitalCrown({
          callback: (key, degree) => {
            if (key !== KEY_HOME) return
            this.state.crownAcc += degree
            const steps = Math.trunc(this.state.crownAcc / CROWN_STEP_DEG)
            if (!steps) return
            this.state.crownAcc -= steps * CROWN_STEP_DEG
            // Counter-clockwise is positive on Zepp OS: clockwise (negative) turns the value up.
            turn(-steps)
          },
        })
        this.crownOn = true
      } catch (e) { this.crownOn = false }
      // Watches with buttons instead of a crown (T-Rex, Active Edge): up and down step it.
      try {
        onKey({
          callback: (key, ev) => {
            if (ev !== KEY_EVENT_CLICK) return false
            if (key === KEY_UP) { turn(up); return true }
            if (key === KEY_DOWN) { turn(-up); return true }
            return false
          },
        })
        this.keysOn = true
      } catch (e) { this.keysOn = false }
    },
    unbindInputs () {
      if (this.crownOn) { try { offDigitalCrown() } catch (e) { /* off */ } this.crownOn = false }
      if (this.keysOn) { try { offKey() } catch (e) { /* off */ } this.keysOn = false }
    },

    keepAwake (on) {
      try {
        if (on) { setPageBrightTime({ brightTime: 60000 }); pauseDropWristScreenOff({ duration: 60000 }) } else { resetPageBrightTime(); resetDropWristScreenOff() }
      } catch (e) { /* firmware without it */ }
    },

    /* ---------- where things are ---------- */

    /** The exercise and set up now: [ei, si], si null on the finish page. */
    current () {
      const s = this.store.state
      const w = s.workout
      if (!w) return [0, null]
      const n = w.entries.length
      let ei = Math.max(0, Math.min(n, s.entryIndex))
      for (let i = 0; i < n; i++) {
        const at = (ei + i) % n
        const si = S.setIndex(s, at)
        if (si != null) return [at, si]
      }
      return [n, null]
    },

    go (screen) {
      clearInterval(this.tickTm)
      this.unbindInputs()
      this.hrText = null
      clearAll()
      this.state.screen = screen
      this.state.discardArmed = false
      add(widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: C.bg })
      this.keepAwake(screen === 'set' || screen === 'rest')
      const draw = { start: this.drawStart, set: this.drawSet, rest: this.drawRest, menu: this.drawMenu, finish: this.drawFinish, summary: this.drawSummary }[screen]
      draw.call(this)
    },

    /* ---------- start ---------- */

    drawStart () {
      const s = this.store.state
      const link = this.store.link
      if (s.workout) {
        const [done, all] = S.progress(s)
        label(t('workout'), cy - u(150))
        label(s.workout.name || t('workout'), cy - u(110), { size: T.title, color: C.text, h: u(90), wrap: true })
        label(t('sets_of', done, all), cy - u(10))
        button(t('continue_workout'), cy + u(50), () => this.go('set'), { primary: true })
        return
      }
      if (link.paired === false) {
        lockup(cy - u(110))
        label(t('not_paired'), cy - u(60), { size: T.body, color: C.text, h: u(150), wrap: true })
        return
      }
      if (!s.synced) {
        lockup(cy - u(110))
        label(link.away ? t('phone_away') : t('syncing'), cy - u(50), { size: T.body, color: C.text, h: u(110), wrap: true })
        label(t('open_phone_once'), cy + u(70), { h: u(100), wrap: true })
        return
      }
      // The streak, big, lime once this week has a workout (the Wear OS Tile's rule).
      const st = s.streak || { weeks: 0, thisWeekDone: false }
      label(String(st.weeks), cy - u(196), { size: T.number, color: st.thisWeekDone ? C.lime : C.text, h: u(78) })
      const ready = s.ready || { today: null, others: [] }
      const others = (ready.others || []).filter(r => r.entries.length)
      const today = ready.today && ready.today.entries.length ? ready.today : null
      const first = today || others[0]
      const rest = today ? others : others.slice(1)
      const h = u(TAP)
      const stride = h + u(GAP)
      const firstY = cy - u(43)
      const othersY = firstY + stride
      const lastY = cy + u(120)
      const capacity = 1 + Math.floor((lastY - othersY) / stride)
      const per = rest.length > capacity ? capacity - 1 : capacity
      const pages = Math.max(1, Math.ceil(rest.length / per))
      const page = Math.min(Math.max(0, this.startPage || 0), pages - 1)
      this.startPage = page
      const showAwayInCaption = link.away && rest.length >= capacity
      label(t(showAwayInCaption ? 'phone_away' : 'week_streak'), cy - u(116), { color: showAwayInCaption ? C.text : C.quiet })
      label(t(today ? 'today' : 'rest_day'), cy - u(79))
      if (!first) label(t('start_on_phone'), firstY, { h: u(90), wrap: true })
      else button(today ? today.name || t('start_workout') : t('quick_start'), firstY, () => this.startSession(first), { primary: true })
      let y = othersY
      for (const r of rest.slice(page * per, page * per + per)) {
        button(r.name, y, () => this.startSession(r), { size: T.label })
        y += stride
      }
      if (pages > 1) {
        const bw = u(TAP), counterW = u(96), gap = u(GAP)
        const { x } = centered(lastY, h, bw * 2 + counterW + gap * 2)
        const turn = d => { this.startPage = ((page + d) % pages + pages) % pages; this.go('start') }
        button('‹', lastY, () => turn(-1), { x, w: bw, size: T.title })
        label(`${page + 1}/${pages}`, lastY, { h, w: counterW, x: x + bw + gap })
        button('›', lastY, () => turn(1), { x: x + bw + counterW + gap * 2, w: bw, size: T.title })
        this.bindInputs(turn, -1)
      } else if (link.away && !showAwayInCaption) {
        label(t('phone_away'), Math.max(y, cy + u(first ? 125 : 75)))
      }
    },

    startSession (session) {
      const now = Date.now()
      const [next, ev] = S.start(this.store.state, session, { wid: S.makeId('watch', now), at: now, id: S.makeId('ev', now) })
      this.hrAll = []
      this.commit(next, ev)
      this.go('set')
    },

    /* ---------- set ---------- */

    drawSet () {
      const s = this.store.state
      const w = s.workout
      if (!w) return this.go('start')
      const [ei, si] = this.current()
      if (si == null) return this.go('finish')
      if (ei !== s.entryIndex) this.store.commit({ ...s, entryIndex: ei })
      const e = w.entries[ei]
      const row = e.sets[si]
      const side = S.sideUp(row)
      const d0 = this.state.draft
      if (!d0 || d0.ei !== ei || d0.si !== si || d0.side !== side) {
        const src = side && row.sides ? row.sides[side] : row
        this.state.draft = { ei, si, side, w: src.w != null ? src.w : row.w || 0, r: src.r != null ? src.r : row.r || 0, sec: row.sec || 0 }
        this.state.focus = S.isTimed(e) ? 's' : 'r'
        this.hrSamples = []
      }
      const d = this.state.draft
      const unit = S.weightUnit(e, w.unit)
      const work = e.sets.filter(x => !x.warmup)
      const wi = work.indexOf(row)

      // The header: set k of n with its tag, the exercise name (a tap opens the menu).
      const tag = row.warmup ? t('warmup') : side ? (side === 'L' ? t('left') : t('right')) : e.group ? t('superset') : ''
      label(row.warmup ? tag : t('set_of', wi + 1, work.length) + (tag ? '  ' + tag : ''), cy - u(190), { color: row.warmup ? C.warm : C.quiet })
      const headY = cy - u(154), headH = u(76), moreW = u(TAP)
      const head = centered(headY, headH, rowWidth(headY, headH))
      const nameW = head.w - moreW - u(GAP)
      const openMenu = () => this.go('menu')
      tap(label(e.name, headY, { x: head.x, w: nameW, h: headH, size: T.body, color: C.text, wrap: true }), openMenu)
      button('•••', headY, openMenu, { x: head.x + nameW + u(GAP), w: moreW, h: headH, size: T.label })

      const metaY = cy - u(75), metaH = u(34)
      const last = !S.isCardio(e) && s.settings.show.last && e.last
      const hasHr = s.settings.show.hr
      const bpm = this.hrNow ? this.hrNow + ' bpm' : ''
      if (hasHr && last) {
        const meta = centered(metaY, metaH, rowWidth(metaY, metaH))
        const hrW = u(112), gap = u(GAP)
        this.hrText = label(bpm, metaY, { x: meta.x, w: hrW, color: C.red })
        label(t('last_time', e.last), metaY, { x: meta.x + hrW + gap, w: meta.w - hrW - gap })
      } else if (hasHr) this.hrText = label(bpm, metaY, { color: C.red })
      else if (last) label(t('last_time', e.last), metaY)

      if (S.isCardio(e)) {
        label(t('log_on_phone'), cy - u(40), { size: T.body, color: C.text, h: u(100), wrap: true })
        button(t('skip'), cy + u(90), () => this.skipSet(), { primary: true })
        return
      }

      const turn = steps => {
        const dd = this.state.draft
        if (this.state.focus === 'w') dd.w = S.stepWeight(dd.w, S.stepOf(e, w.unit), steps)
        else if (this.state.focus === 's') dd.sec = Math.max(0, Math.min(3600, (dd.sec || 0) + steps * 5))
        else dd.r = S.stepReps(dd.r, steps)
        this.refreshTiles()
        buzz(VIBRATOR_SCENE_SHORT_STRONG)
      }
      this.bindInputs(turn)

      // The tiles: two numbers (one for a hold), the one the crown turns outlined in lime.
      const tileH = u(99), ty = cy - u(39)
      const tiles = S.isTimed(e) ? [['s', t('hold')]] : [['w', e.bodyweight ? t('added_weight') : unit], ['r', t('reps')]]
      const boxes = tiles.length === 1 ? [centered(ty, tileH, u(224))] : pair(ty, tileH, 178)
      this.tiles = {}
      tiles.forEach(([key, unitLabel], i) => {
        const { x, w } = boxes[i]
        const surface = { x, y: ty, w, h: tileH, radius: u(24) }
        const bg = add(widget.FILL_RECT, { ...surface, color: C.tile })
        const ring = add(widget.STROKE_RECT, { ...surface, line_width: u(3), color: C.tile })
        const inset = u(8)
        const value = label('', ty + u(3), { x: x + inset, w: w - 2 * inset, h: u(61), size: 52, color: C.text })
        const unitT = label(unitLabel, ty + u(64), { x: x + inset, w: w - 2 * inset })
        const pick = () => { this.state.focus = key; this.refreshTiles() }
        for (const x2 of [bg, ring, value, unitT]) tap(x2, pick)
        this.tiles[key] = { bg, ring, value, width: w - 2 * inset }
      })
      this.refreshTiles()

      // − and + for watches without a crown (and for anyone who prefers a tap).
      const by = ty + tileH + u(GAP)
      const [minus, plus] = pair(by, u(TAP), 104)
      button('−', by, () => turn(-1), { ...minus, size: T.title })
      button('+', by, () => turn(1), { ...plus, size: T.title })

      const doneY = by + u(TAP) + u(GAP)
      if (S.isTimed(e)) button(t('start_hold'), doneY, () => this.startHold(), { primary: true, size: T.label })
      else button(t('done'), doneY, () => this.done(), { primary: true, onLong: () => this.skipSet() })
    },

    refreshTiles () {
      const d = this.state.draft
      if (!d || !this.tiles) return
      for (const [key, w] of Object.entries(this.tiles)) {
        const v = key === 'w' ? fmt(d.w) : key === 's' ? clock(d.sec) : fmt(d.r)
        try {
          const active = this.state.focus === key
          updateNumber(w.value, v, 52, w.width)
          w.bg.setProperty(prop.MORE, { color: active ? C.tileActive : C.tile })
          w.ring.setProperty(prop.MORE, { color: active ? C.lime : C.tile })
        } catch (e) { /* redrawn next time */ }
      }
    },

    done (secOverride = null) {
      const s = this.store.state
      const d = this.state.draft
      if (!d) return
      const e = s.workout.entries[d.ei]
      const now = Date.now()
      const timed = S.isTimed(e)
      const [next, ev] = S.tick(s, {
        ei: d.ei, si: d.si, side: d.side,
        w: timed ? null : d.w, r: timed ? null : d.r, sec: timed ? (secOverride != null ? secOverride : d.sec) : null,
        at: now, id: S.makeId('ev', now), hr: S.hrOf(this.hrSamples),
      })
      if (!ev) return
      buzz(VIBRATOR_SCENE_SHORT_STRONG)
      const [ni, rest] = S.next(next, d.ei, d.si)
      this.commit({ ...next, entryIndex: ni }, ev)
      this.state.draft = null
      const restSec = e.restSec || next.workout.restSec || next.restSec || 0
      if (rest && restSec > 0 && ni < next.workout.entries.length) {
        this.state.rest = { endsAt: now + restSec * 1000, total: restSec, ei: ni, si: S.setIndex(next, ni) }
        return this.go('rest')
      }
      this.go(ni >= next.workout.entries.length ? 'finish' : 'set')
    },

    skipSet () {
      const d = this.state.draft
      const s = this.store.state
      if (!d || !s.workout) return
      const skipped = S.skip(s, d.ei, d.si)
      const [ni] = S.next(skipped, d.ei, d.si)
      this.store.commit({ ...skipped, entryIndex: ni })
      this.state.draft = null
      this.go(ni >= skipped.workout.entries.length ? 'finish' : 'set')
    },

    // The elapsed time counts up until Stop logs the hold.
    startHold () {
      const startedAt = Date.now()
      clearAll()
      this.unbindInputs()
      this.state.screen = 'hold'
      this.hrText = null
      add(widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: C.bg })
      label(t('hold'), cy - u(145), { size: T.title, color: C.quiet })
      const timeY = cy - u(86), timeH = u(132)
      const big = label('0:00', timeY, { size: T.hero, color: C.text, h: timeH })
      button(t('stop'), cy + u(80), () => { clearInterval(this.tickTm); this.done(Math.round((Date.now() - startedAt) / 1000)) }, { primary: true })
      this.tickTm = setInterval(() => { try { updateNumber(big, clock((Date.now() - startedAt) / 1000), T.hero, rowWidth(timeY, timeH)) } catch (e) { /* gone */ } }, 1000)
    },

    /* ---------- rest ---------- */

    drawRest () {
      const r = this.state.rest
      const s = this.store.state
      if (!r || !s.workout) return this.go('set')
      let progress
      if (ROUND) {
        const diameter = Math.min(W, H) - u(16)
        const ring = { ...centered(Math.floor((H - diameter) / 2), diameter, diameter), start_angle: -90, end_angle: 270, line_width: u(8) }
        add(widget.ARC, { ...ring, color: C.track })
        const arc = add(widget.ARC, { ...ring, color: C.lime })
        progress = fraction => arc.setProperty(prop.MORE, { start_angle: -90, end_angle: -90 + Math.round(360 * fraction) })
      } else {
        const barY = cy + u(14), barH = u(6)
        const bar = { ...centered(barY, barH, rowWidth(barY, barH)), radius: Math.floor(barH / 2) }
        add(widget.FILL_RECT, { ...bar, color: C.track })
        const fill = add(widget.FILL_RECT, { ...bar, color: C.lime })
        progress = fraction => fill.setProperty(prop.MORE, { w: Math.max(1, Math.round(bar.w * fraction)) })
      }
      label(t('rest'), cy - u(154), { size: T.title })
      const timeY = cy - u(109), timeH = u(120), timeW = rowWidth(timeY, timeH)
      const big = label('', timeY, { size: T.hero, color: C.text, h: timeH, w: timeW })
      const e = s.workout.entries[r.ei]
      if (s.settings.show.next && e && r.si != null) label(t('next_set', e.name, r.si + 1), cy + u(26), { h: u(64), wrap: true })
      if (s.settings.show.hr) this.hrText = label(this.hrNow ? this.hrNow + ' bpm' : '', cy + u(92), { color: C.red })
      const by = cy + u(136)
      const [extend, skip] = pair(by, u(TAP), ROUND ? 120 : 168)
      button('+15', by, () => { r.endsAt += 15000; r.total += 15; this.warned = false }, extend)
      button(t('skip'), by, () => this.endRest(false), { ...skip, size: T.label, primary: true })
      this.warned = false
      const tickRest = () => {
        const left = (r.endsAt - Date.now()) / 1000
        if (left <= 0) return this.endRest(true)
        try {
          updateNumber(big, clock(Math.ceil(left)), T.hero, timeW)
          progress(Math.max(0, Math.min(1, left / r.total)))
        } catch (err) { /* redrawn */ }
        // A nudge ten seconds before the end (once), the strong buzz at the end.
        if (left <= 10 && !this.warned && r.total > 20) { this.warned = true; if (s.settings.restHaptics) buzz(VIBRATOR_SCENE_SHORT_STRONG) }
      }
      tickRest()
      this.tickTm = setInterval(tickRest, 250)
    },

    endRest (timeUp) {
      clearInterval(this.tickTm)
      if (timeUp && this.store.state.settings.restHaptics) buzz(VIBRATOR_SCENE_STRONG_REMINDER)
      this.state.rest = null
      this.hrSamples = []
      this.go('set')
    },

    /* ---------- menu ---------- */

    drawMenu () {
      label(t('workout'), cy - u(180), { size: T.title })
      button(t('skip_set'), cy - u(126), () => this.skipSet())
      button(t('finish_workout'), cy - u(50), () => this.go('finish'))
      this.discardButton(cy + u(26))
      button(t('cancel'), cy + u(102), () => this.go('set'), { primary: true })
    },

    discardButton (y) {
      const arm = button(t('discard_workout'), y, () => {
        if (!this.state.discardArmed) {
          this.state.discardArmed = true
          arm()
          return
        }
        this.end(true)
      }, { danger: true, size: T.label })
    },

    /* ---------- finish ---------- */

    drawFinish () {
      const s = this.store.state
      if (!s.workout) return this.go('start')
      const [done, all] = S.progress(s)
      label(done >= all ? t('all_sets_done') : t('finish_workout_q'), cy - u(170), { size: T.title, color: C.text, h: u(48) })
      label(t('sets_of', done, all), cy - u(115))
      button(t('finish_and_save'), cy - u(70), () => this.end(false), { primary: true })
      button(t('continue_workout'), cy + u(14), () => this.go('set'))
      this.discardButton(cy + u(90))
    },

    end (discard) {
      const s = this.store.state
      const w = s.workout
      if (!w) return this.go('start')
      const now = Date.now()
      const [next, ev] = S.finish(s, { at: now, id: S.makeId('ev', now), discard })
      this.commit(next, ev)
      if (discard) return this.go('start')
      this.state.summary = S.summary(w, now, { hr: S.hrOf(this.hrAll) })
      buzz(VIBRATOR_SCENE_SHORT_STRONG)
      this.go('summary')
    },

    /* ---------- summary ---------- */

    drawSummary () {
      const m = this.state.summary
      if (!m) return this.go('start')
      label(m.endedOnPhone ? t('ended_on_phone') : t('workout_saved'), cy - u(184), { color: C.lime })
      label(m.name || t('workout'), cy - u(146), { size: T.title, color: C.text, h: u(50) })
      // Three columns for time, sets and volume.
      const cols = [[m.duration != null ? clock(m.duration) : '0:00', t('time')], [String(m.sets), t('sets')], [short(m.volume), m.unit]]
      const cw = Math.floor(rowWidth(cy - u(88), u(90)) / 3)
      const { x: x0 } = centered(cy - u(88), u(90), cw * 3)
      cols.forEach(([v, l], i) => {
        const value = label('', cy - u(88), { x: x0 + i * cw, w: cw, size: 36, color: C.text, h: u(52) })
        updateNumber(value, v, 36, cw - u(8))
        label(l, cy - u(88) + u(52), { x: x0 + i * cw, w: cw })
      })
      let y = cy + u(8)
      if (m.hrAvg) { label(t('heart_rate') + ': ' + m.hrAvg + ' / ' + m.hrMax, y, { color: C.red }); y += u(40) }
      if (m.prs.length) label(t('prs') + ': ' + m.prs.slice(0, 2).join(', ') + (m.prs.length > 2 ? ' +' + (m.prs.length - 2) : ''), y, { color: C.lime, h: u(64), wrap: true })
      button(t('done'), cy + u(126), () => { this.state.summary = null; this.go('start') }, { primary: true })
    },
  }),
)


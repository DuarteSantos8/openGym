import { useEffect, useLayoutEffect, useRef } from 'react'
import { useUI } from '../store/useUI.js'
import { keyboardOpen } from '../lib/viewport-guard.js'
import { dismissesOnRelease, scrolledAboveTop } from '../lib/sheet-dismiss.js'
import { trapTab, canTakeFocusBack } from '../lib/focus-trap.js'

// Putting the page back after a sheet closes takes up to three goes (see the un-pin below): now,
// next frame, and once the keyboard's dismiss animation is over. Anything else that wants to
// scroll in that same commit is overwritten. Rating a set closes the effort picker AND ticks the
// set in one tap, and the superset card's "bring the partner's row into view" was undone about
// 3 ms after it was asked for, every time. afterScrollRestore runs fn once the sequence is done,
// or straight away when none is running, and returns a canceller for the caller's effect cleanup.
//
// It does not get a timer of its own. Two ~350 ms timers armed a few milliseconds apart run in
// whichever order the browser likes, and on a phone the re-assert can come second and undo the
// scroll. So the last re-assert runs these itself, in its own timer callback, right after its own
// scrollTo: there is no ordering left to get wrong.
const RESTORE_MS = 350
let restoreUntil = 0
// Real closes, counted, so the last re-assert can tell whether it belongs to the latest one. That,
// not the clock, ends the sequence: with Date.now() coarsened or jittered (privacy.resistFingerprinting
// rounds it to 100 ms) a deadline read in that callback can still look a few ms away, and a waiter
// would then sit in the queue with nothing left to run it.
let closes = 0
let waiting = []
export function afterScrollRestore(fn) {
  if (!(restoreUntil - Date.now() > 0)) { fn(); return () => {} }
  waiting.push(fn)
  return () => { waiting = waiting.filter(x => x !== fn) }
}
// Whether that sequence is still running, for a scroll that would rather not happen at all than
// come after it: the superset card's scroll when the marker did not move (views/Workout.jsx) used
// to be undone by the restore on the spot, and skipping it keeps that exactly.
export const scrollRestorePending = () => restoreUntil - Date.now() > 0
// Called by the last re-assert of close number `close`, once it has had its say. Two reasons to
// leave the queue alone and let a later re-assert take it: a second sheet closed inside this window
// (its own last re-assert drains it), or the page is pinned again behind a newly opened sheet,
// where a scroll would be meaningless; that sheet's own un-pin comes with a fresh sequence.
const drainScrollRestore = close => {
  if (!close || close !== closes || document.body.style.position === 'fixed') return
  restoreUntil = 0
  const queue = waiting
  waiting = []
  for (const fn of queue) {
    try { fn() } catch (e) { /* one caller must not keep the others waiting */ }
  }
}

// One bottom sheet (or centered dialog) with swipe-to-dismiss.
function Sheet({ sheet }) {
  const closeSheet = useUI(s => s.closeSheet)   // not the whole store: an open sheet re-rendered on every rest tick
  const ref = useRef(null)
  // startY null = no gesture. axis stays null until the finger has travelled far enough to
  // tell a vertical pull from a sideways scroll; 'x' hands the gesture to whatever scrolls
  // horizontally under it (chip strips, heatmap) and the sheet stays put.
  const idle = () => ({ startX: null, startY: null, axis: null, delta: 0, vy: 0, lastY: 0, lastT: 0 })
  const drag = useRef(idle())

  // a gesture that begins on a slider (or opted-out control) belongs to that control, not to
  // the sheet's swipe-to-dismiss — so it keeps working while you drag. Horizontal strips are
  // opted out too: a sideways scroll must never wobble or pull down the sheet.
  const NODRAG = 'input[type=range], [data-nodrag], .chips, .hm-wrap'
  const begin = (target, x, y) => {
    const el = ref.current
    if (target.closest && target.closest(NODRAG)) { drag.current = idle(); return }
    // Only from the very top: the sheet, and anything scrollable inside it, at rest (#897).
    if (scrolledAboveTop(target, el)) { drag.current = idle(); return }
    drag.current = { ...idle(), startX: x, startY: y, lastY: y, lastT: performance.now() }
  }
  const move = (e, x, y) => {
    const el = ref.current, d = drag.current
    if (d.startY === null) return
    // synthetic events (tests) may carry no x at all: treat that as straight down
    const dx = Number.isFinite(x) ? x - d.startX : 0, dy = y - d.startY
    if (d.axis === null) {
      // axis lock after ~10px: clearly-more-vertical wins the sheet, anything else is a scroll.
      // A first move up is a scroll of the content, and the rest of that touch stays one.
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      d.axis = Math.abs(dy) > Math.abs(dx) * 1.2 && dy > 0 ? 'y' : 'x'
      if (d.axis === 'x') return
    }
    if (d.axis === 'x') return
    const now = performance.now()
    // velocity from the last move, so a fast short flick can still be told from a slow drag
    if (now > d.lastT) { d.vy = (y - d.lastY) / (now - d.lastT); d.lastY = y; d.lastT = now }
    if (dy > 0 && el.scrollTop <= 0) {
      e.preventDefault()
      d.delta = dy
      el.style.transition = 'none'
      el.style.transform = `translateY(${dy}px)`
    } else if (d.delta > 0) {
      // the pull reversed above the start: snap back before the sheet is allowed to scroll,
      // otherwise it scrolls while still hanging below its resting place
      e.preventDefault()
      d.delta = 0
      el.style.transform = 'translateY(0px)'
    }
  }
  const onTouchStart = e => begin(e.target, e.touches[0].clientX, e.touches[0].clientY)
  const onTouchMove = e => move(e, e.touches[0].clientX, e.touches[0].clientY)
  const onTouchEnd = () => {
    const el = ref.current, d = drag.current
    if (d.startY === null) return
    el.style.transition = 'transform .2s'
    // Where the pull was going decides, not where it was let go (lib/sheet-dismiss.js, #897).
    // A release that has not moved for a moment carries no speed.
    const vy = performance.now() - d.lastT > 80 ? 0 : d.vy
    if (dismissesOnRelease({ delta: d.delta, vy, height: el.offsetHeight }) && !sheet.locked) { el.style.transform = 'translateY(110%)'; setTimeout(() => closeSheet(sheet.id), 180) }
    else el.style.transform = ''
    drag.current = idle()
  }
  // Mouse drag (desktop testing / trackpads): same swipe-to-dismiss behaviour.
  const onMouseDown = e => { if (e.button === 0) begin(e.target, e.clientX, e.clientY) }
  const onMouseMove = e => move(e, e.clientX, e.clientY)
  const onMouseUp = () => onTouchEnd()

  // non-passive touchmove so preventDefault works (bottom sheets only; centered dialogs have no ref)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      el.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [])

  // A sheet is a dialog (1.4.5 QA): it says so, takes its heading as its name, and takes the
  // focus when it opens, so the Tab key and a screen reader start inside it instead of on the
  // page behind. The focus goes to the sheet itself, never to its first field: that would bring
  // the keyboard up on a phone. A sheet that focuses a field of its own (the picker's search)
  // keeps it. Closing hands the focus back to the button that opened the sheet.
  const box = useRef(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const opener = document.activeElement
    const title = el.querySelector('h1, h2, h3')?.textContent?.trim()
    if (title) el.setAttribute('aria-label', title)
    if (!el.contains(opener)) { try { el.focus({ preventScroll: true }) } catch (e) { /* no focus here */ } }
    return () => {
      const a = document.activeElement
      if (a && a !== document.body && !el.contains(a)) return   // something else took it meanwhile
      if (canTakeFocusBack(opener)) { try { opener.focus({ preventScroll: true }) } catch (e) { /* gone */ } }
    }
  }, [])
  const dialog = { role: 'dialog', 'aria-modal': 'true', tabIndex: -1 }

  const close = () => closeSheet(sheet.id)
  // Full screen, on black: a photo or video opened from a workout (WorkoutMedia.jsx). No
  // backdrop to tap, no drag to dismiss — the viewer has its own close button, and back closes
  // it like any sheet.
  if (sheet.kind === 'viewer') return <div>{sheet.render(close)}</div>
  if (sheet.kind === 'center') {
    return (
      <div>
        <div className="mback" onClick={() => { if (!sheet.locked) close() }} />
        <div className={'center' + (sheet.wide ? ' wide' : '')} ref={box} {...dialog}>{sheet.render(close)}</div>
      </div>
    )
  }
  return (
    <div>
      <div className="mback" onClick={() => { if (!sheet.locked) close() }} />
      <div className="sheet" ref={el => { ref.current = el; box.current = el }} {...dialog} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
        onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onMouseLeave={onMouseUp}>
        <div className="grab" />
        {sheet.render(close)}
      </div>
    </div>
  )
}

// history.go() is asynchronous. A second action can replace the closing sheet's
// entry before WebKit returns to the page underneath. Run that action on the
// matching popstate instead, and allow the caller to cancel on unmount.
let rewinding = null
export function afterSheetRewind(fn) {
  const pending = rewinding
  if (!pending) { fn(); return }
  pending.actions.add(fn)
  return () => pending.actions.delete(fn)
}

export default function Modals() {
  const sheets = useUI(s => s.sheets)
  const closeSheet = useUI(s => s.closeSheet)
  const prevLen = useRef(0)
  const rewindActions = useRef(null)
  const pushedEntries = useRef(0)
  const sheetEntries = useRef([])
  // What the restore sequence below has armed and not yet run, so none of it runs once this
  // component is gone (see the unmount cleanup under the un-pin).
  const restoreTimers = useRef(new Set())
  const restoreFrames = useRef(new Set())

  // Every opened sheet gets a history entry so Android back dismisses it instead of
  // leaving the page (issue #63). Keep the pushed-entry count and each active sheet's
  // live-entry status explicit: sheet count cannot tell whether popstate already spent
  // an entry (especially for a locked sheet) or whether several sheets opened at once.
  //
  // A rewind lands later than it is asked for, on an entry the browser fixed when it was asked.
  // An entry pushed in between would be stepped over and still counted, and closing that sheet
  // would then go back one page too far (History became Home). So while one is under way on this
  // page, a new sheet waits for its entry and a further close waits for its rewind (onPop).
  const pushEntry = entry => {
    entry.live = true
    // Numbered one past the page's, as the router numbers a push: a page that takes this
    // entry over (closeThenNav) or is pushed after it gets its index from it, and Settings'
    // back reads that index to tell whether there is a page to go back to.
    const idx = history.state?.idx
    history.pushState(typeof idx === 'number' ? { openGymSheet: true, idx: idx + 1 } : { openGymSheet: true }, '')
    pushedEntries.current++
  }
  useEffect(() => {
    const prev = prevLen.current
    prevLen.current = sheets.length
    if (sheets.length > prev) {
      for (let i = prev; i < sheets.length; i++) {
        const entry = { openedAt: location.href, live: false, waiting: rewindActions.current?.from === location.href }
        sheetEntries.current.push(entry)
        if (!entry.waiting) pushEntry(entry)
      }
    } else if (sheets.length < prev) {
      const closedEntries = sheetEntries.current.splice(sheets.length, prev - sheets.length)
      const rewind = closedEntries.filter(entry =>
        entry.live && !(typeof entry.openedAt === 'string' && location.href !== entry.openedAt)).length
      if (rewind > 0) {
        pushedEntries.current = Math.max(0, pushedEntries.current - rewind)
        if (rewindActions.current?.from === location.href) rewindActions.current.more += rewind
        else {
          rewinding = { from: location.href, actions: new Set(), more: 0 }
          rewindActions.current = rewinding
          history.go(-rewind)
        }
      }
      // Entries skipped because the app moved on remain in pushedEntries as deliberate
      // leaks until a later popstate consumes them with no corresponding active sheet.
    }
  }, [sheets.length])

  useEffect(() => {
    const onPop = () => {
      if (rewindActions.current) {
        const pending = rewindActions.current
        if (pending.more > 0 && location.href === pending.from) {
          const more = pending.more
          pending.more = 0
          history.go(-more)
          return
        }
        rewindActions.current = null
        if (rewinding === pending) rewinding = null
        const landed = location.href
        // An action may replace the page's entry, so it runs before a waiting sheet covers it. The
        // sheet's entry then belongs to whichever page the action left showing.
        if (landed === pending.from) {
          for (const run of pending.actions) run()
        }
        for (const entry of sheetEntries.current) {
          if (!entry.waiting) continue
          entry.waiting = false
          if (entry.openedAt !== landed) continue
          entry.openedAt = location.href
          pushEntry(entry)
        }
        return
      }
      if (pushedEntries.current <= 0) return
      pushedEntries.current--
      // The browser has already spent one pushed entry. Mark the latest live active
      // sheet entry spent even when the sheet is locked; with no active entry this is a
      // moved-on leak, which is still accounted for by the counter decrement above.
      for (let i = sheetEntries.current.length - 1; i >= 0; i--) {
        if (sheetEntries.current[i].live) {
          sheetEntries.current[i].live = false
          break
        }
      }
      const top = sheets[sheets.length - 1]
      if (top && !top.locked) closeSheet(top.id)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [sheets, closeSheet])

  // lock the page behind any open sheet (iOS-safe)
  useEffect(() => {
    if (!sheets.length) return
    const onKey = e => {
      if (e.key === 'Escape') { const top = useUI.getState().sheets[useUI.getState().sheets.length - 1]; if (top && !top.locked) useUI.getState().closeSheet(top.id) }
      // Tab stays inside the sheet on top (lib/focus-trap.js).
      if (e.key === 'Tab') {
        // A native modal dialog above the sheets (the lift ritual) keeps its own Tab order.
        const over = document.activeElement?.closest?.('dialog[open]')
        if (over && !over.closest('#modal-root')) return
        const boxes = document.querySelectorAll('#modal-root [role="dialog"]')
        const to = trapTab(boxes[boxes.length - 1], document.activeElement, e.shiftKey)
        if (to) { e.preventDefault(); try { to.focus() } catch (err) { /* */ } }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sheets.length])
  // A layout effect, not a passive one: the pin and, above all, the un-pin plus the scroll
  // restore have to land in the same frame as the sheet's own mount/unmount. Run after paint,
  // iOS showed a frame with the body un-pinned at scroll 0 — the page "jumped down and back" on
  // every RIR pick, which closes the sheet and starts a rest in one tap (2026-09-18).
  useLayoutEffect(() => {
    if (!sheets.length) return
    // A text field on the page behind (a set's weight, the Library search) keeps focus when a
    // button opens a sheet — WebKit does not blur on button taps — and its keyboard then
    // stays up under the sheet, or leaves the viewport displaced when it finally goes. The
    // sheet owns the screen now; a field inside the sheet (the picker search) is left alone.
    const a = document.activeElement
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) && !a.closest?.('#modal-root')) a.blur?.()
    const y = window.scrollY || 0
    const b = document.body.style
    b.position = 'fixed'; b.top = -y + 'px'; b.left = '0'; b.right = '0'; b.width = '100%'
    return () => {
      // A workout layout change can move the anchor while this sheet is open.
      const restoreY = -(parseFloat(b.top) || 0)
      b.position = b.top = b.left = b.right = b.width = ''
      // Tell anything that scrolls for its own reasons how long this will go on (afterScrollRestore),
      // but only when a sheet really did close. React StrictMode runs this cleanup immediately after
      // the effect when Modals mounts with a sheet already up, and arming the window there would make
      // anything waiting on the restore wait RESTORE_MS for a page nobody is putting back: late in
      // dev, on time in production. In production this cleanup runs on the close path alone.
      const close = useUI.getState().sheets.length ? 0 : ++closes
      if (close) restoreUntil = Date.now() + RESTORE_MS
      window.scrollTo(0, restoreY)
      // iOS scrolls asynchronously; a restore issued in the same task as the un-pin can be applied
      // a frame late or against the still-short layout. Say it once more on the next frame.
      if (typeof window.requestAnimationFrame === 'function') {
        const frame = window.requestAnimationFrame(() => { restoreFrames.current.delete(frame); if (document.body.style.position !== 'fixed') window.scrollTo(0, restoreY) })
        restoreFrames.current.add(frame)
      }
      // If the sheet closed with the keyboard still up (tap "+" in the picker, then finish),
      // iOS scrolls the page again while the keyboard dismisses — after the line above ran.
      // Ask once more when that animation is over. The window-level guard in
      // lib/viewport-guard.js covers the keyboard closing while a sheet stays open.
      // This last one also hands the page over to anything that has been waiting for the sequence
      // to finish (afterScrollRestore), in this same callback, right after its own scrollTo, so a
      // scroll of someone else's cannot be undone by a re-assert still to come.
      //
      // The re-assert itself is for the keyboard case only: without one there is nothing to undo,
      // and a late restore would overwrite a scroll the page behind made on purpose because the
      // sheet closed — the workout list going to the current exercise after ⋯ → Layout → List
      // (issue #224). At this point the sheet's field is already out of the DOM but the keyboard
      // has not started to go, so the visual viewport still tells the truth. The timer is armed
      // either way, because the hand-over is the only thing that drains the queue.
      //
      // A workout list that collapsed a finished exercise while the sheet was up has already put
      // its own anchor back (WorkoutScrollAnchor); it says so, and the re-assert stands down.
      const hadKeyboard = keyboardOpen()
      let anchored = false
      const onAnchor = () => { anchored = true }
      window.addEventListener('workout-scroll-anchor', onAnchor, { once: true })
      const timer = window.setTimeout(() => {
        restoreTimers.current.delete(timer)
        window.removeEventListener('workout-scroll-anchor', onAnchor)
        if (hadKeyboard && !anchored && document.body.style.position !== 'fixed') window.scrollTo(0, restoreY)
        drainScrollRestore(close)
      }, RESTORE_MS)
      restoreTimers.current.add(timer)
    }
  }, [sheets.length > 0])
  // The restore sequence above is this component's own: a timer or a frame it armed must not run
  // against a page that is gone. Unmounting with a sheet open used to leave the 350 ms timer
  // armed, and a test file that ended before it came due then took an unhandled "window is not
  // defined" from it, which failed the whole run (PR #245). React runs this cleanup after the
  // layout effect's, so it cancels the one that cleanup arms on its way out as well. In the app
  // Modals is mounted for the life of the page, so a normal close is never cancelled.
  useEffect(() => () => {
    if (rewinding === rewindActions.current) rewinding = null
    for (const timer of restoreTimers.current) window.clearTimeout(timer)
    restoreTimers.current.clear()
    if (typeof window.cancelAnimationFrame === 'function') {
      for (const frame of restoreFrames.current) window.cancelAnimationFrame(frame)
    }
    restoreFrames.current.clear()
  }, [])

  if (!sheets.length) return null
  return (
    <div id="modal-root" className="open">
      {sheets.map(s => <Sheet key={s.id} sheet={s} />)}
    </div>
  )
}

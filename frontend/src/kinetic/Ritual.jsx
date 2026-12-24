import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import './ritual.css'
import Icon from '../components/Icon.jsx'
import { liftConfig, normalizedLift, springStep } from '../first-rep/lift.js'
import { t } from '../lib/i18n.js'
import { vibrate } from '../lib/sound.js'
import { clank } from './clank.js'
import { LETTERS, endRitual, ritualPace } from './ritual.js'

const RISE = 1.15 // how far the iron travels in the scene
const TRAVEL = 170 // px the finger travels
const piecesOf = word => LETTERS.test(word) ? [...word] : [word]

export default function Ritual({ at, name, iron, plate }) {
  const dialog = useRef(null)
  const canvas = useRef(null)
  const word = useRef(null)
  const foot = useRef(null)
  const go = useRef(null)
  const [ready, setReady] = useState(false)
  const starting = at === 'start'
  const words = name.toLocaleUpperCase().split(/\s+/).filter(Boolean).slice(0, 4)

  useLayoutEffect(() => {
    const el = dialog.current
    const before = document.activeElement
    el.showModal()
    return () => {
      el.close()
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const el = dialog.current
    const surface = canvas.current
    const css = getComputedStyle(el)
    const token = key => css.getPropertyValue(key).trim()
    const letters = [...(word.current?.querySelectorAll('i') || [])]
    let scene = null, timeline = null, held = null, gone = false, raf = 0, last = 0
    let x = 0, v = 0, want = 0, swing = 0
    const pose = () => scene?.pose
    const draw = () => scene?.request()

    // The iron follows the finger on a spring; the ends of a bar lag behind the middle.
    function tick(now) {
      const p = pose()
      const dt = Math.min(0.033, (now - last) / 1000 || 0.016)
      last = now
      const before = v
      ;({ x, v } = springStep({ x, v }, want, dt))
      swing += ((-60 * p.bend + (starting ? 1 : -1) * (v * 1.1 + (v - before) * 3)) - 7 * swing) * dt
      p.bend = Math.max(-0.16, Math.min(0.26, p.bend + swing * dt))
      p.y = RISE * (starting ? x : 1 - x)
      draw()
      raf = held || Math.abs(v) + Math.abs(swing) > 0.004 || Math.abs(x - want) > 0.002 ? requestAnimationFrame(tick) : 0
    }
    const wake = () => { if (!raf && scene) { last = performance.now(); raf = requestAnimationFrame(tick) } }

    const leave = () => { if (!gone) endRitual() }
    function commit() {
      if (timeline) return
      held = null
      want = 1
      wake()
      vibrate(starting ? 20 : [30, 40, 70])
      timeline = gsap.timeline({ onUpdate: draw, onComplete: leave }).timeScale(ritualPace())
      // gsap slows a timeline whose frames come late; on a slow phone the clock still ends it.
      queueMicrotask(() => setTimeout(leave, timeline.totalDuration() / timeline.timeScale() * 1000 + 600))
      timeline.to(foot.current, { autoAlpha: 0, duration: 0.15 }, 0)
      const p = pose()
      if (starting) {
        timeline.add(() => clank(0.7), 0)
        if (p) timeline.to(p, { part: 1, duration: 0.56, ease: 'power3.in' }, 0.12)
        timeline.to(letters, { y: innerHeight, duration: 0.45, ease: 'power3.in', stagger: Math.min(0.05, 0.4 / letters.length) }, 0.1)
          .to(el, { opacity: 0, duration: 0.25, ease: 'power2.out' }, '>-0.15')
        return
      }
      timeline.add(() => clank(1.8), 0.14)
      if (p) timeline.fromTo(p, { shake: 0 }, { keyframes: { shake: [0, 1, -0.6, 0.3, 0] }, duration: 0.3 }, 0.14)
        .to(p, { heat: 1, duration: 0.3 }, 0.4)
        .to(p, { gather: 1, duration: 0.42, ease: 'power3.in' }, 0.42)
        .to(p, { part: 1, duration: 0.5, ease: 'power3.in' }, 0.4)
        .set(p, { fade: 0, mheat: 1 }, 0.84)
        .fromTo(p, { medal: 0.55 }, { medal: 1, duration: 0.5, ease: 'back.out(1.5)', immediateRender: false }, 0.84)
        .add(() => clank(1.2), 0.86)
        .to(p, { mheat: 0, duration: 1.2, ease: 'power1.in' }, 1.1)
      timeline.to(el, { opacity: 0, duration: 0.3, ease: 'power2.out' }, p ? 2.5 : 0.3)
    }

    // One tap anywhere while it plays ends it.
    const down = e => {
      if (timeline) { e.preventDefault(); leave(); return }
      if (held || e.button || !scene || e.target.closest('button')) return
      el.setPointerCapture(e.pointerId)
      held = { id: e.pointerId, y: e.clientY, last: e.clientY, t: e.timeStamp }
      wake()
    }
    const move = e => {
      if (held?.id !== e.pointerId) return
      const way = starting ? 1 : -1
      const dt = e.timeStamp - held.t
      want = normalizedLift(way * (held.y - e.clientY), TRAVEL, dt > 0 ? way * (held.last - e.clientY) / dt * 1000 : 0)
      held.last = e.clientY
      held.t = e.timeStamp
      if (want >= liftConfig.threshold) commit()
    }
    const up = e => { if (held?.id === e.pointerId) { held = null; want = 0; wake() } }
    const noDrag = e => e.preventDefault()
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(type, up)
    el.addEventListener('dragstart', noDrag)
    go.current = commit

    // Words and button first; the iron joins them when its code has arrived. Without it they still work.
    const font = css.getPropertyValue('--font-display').trim() || css.fontFamily
    Promise.all([import('./ritual-scene.js'), document.fonts.load('700 40px ' + font).catch(() => {})]).then(([{ createRitual }]) => {
      if (gone || timeline) return
      scene = createRitual(surface, {
        iron, font, glass: root.dataset.look === 'glass', light: root.dataset.theme === 'light', accent: token('--acc'),
        ink: token('--label'), bg: token('--bg'), lost: () => { scene?.dispose(); scene = null; if (!timeline) setReady(false) },
      })
      if (starting) {
        if (root.dataset.look === 'glass') { scene.word(letters); word.current.dataset.drawn = '' }
      } else {
        scene.stamp(plate)
        Object.assign(scene.pose, { y: RISE, heat: 0.92 })
      }
      setReady(true)
      draw()
    }).catch(() => { /* No 3D here: the words and the button do everything. */ })

    return () => {
      gone = true
      cancelAnimationFrame(raf)
      timeline?.kill()
      scene?.dispose()
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.removeEventListener(type, up)
      el.removeEventListener('dragstart', noDrag)
    }
  }, [])

  return <dialog ref={dialog} className="iv-ritual" data-at={at} data-ready={ready || undefined} aria-label={name}
    onCancel={e => { e.preventDefault(); endRitual() }}>
    {starting && <div className="iv-ritual-word" ref={word} aria-hidden="true" style={{ '--longest': Math.max(...words.map(w => [...w].length)), '--lines': words.length }}>
      {words.map((w, i) => <span key={i}>{piecesOf(w).map((c, j) => <i key={j}>{c}</i>)}</span>)}
    </div>}
    <canvas ref={canvas} aria-hidden="true" />
    <button type="button" className="iconbtn iv-ritual-x" aria-label={t('Skip')} onClick={endRitual}><Icon name="xmark" /></button>
    <div className="iv-ritual-foot" ref={foot}>
      {ready && <p aria-hidden="true"><Icon name={starting ? 'arrowUp' : 'arrowDown'} />{starting ? t('Drag up to lift') : t('Lower it to finish')}</p>}
      <button type="button" className="btn primary" autoFocus onClick={() => go.current?.()}>{starting ? t('Start') : t('Finish')}</button>
    </div>
  </dialog>
}

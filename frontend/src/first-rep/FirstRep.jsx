import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { animate, stagger } from 'motion/react'
import { t, useLang } from '../lib/i18n.js'
import { BrandMark } from '../components/BrandLogo.jsx'
import { SEEN } from './entrance.js'
import { liftConfig, normalizedLift, transition } from './lift.js'
import './first-rep.css'

const preference = 'iv_first_rep_seen'
const reduced = '(prefers-reduced-motion: reduce)'
const defaultScene = () => import('./scene.js')
function initialState() {
  if (window.matchMedia?.(reduced).matches) return 'AUTH_READY'
  try {
    // A pre-existing local profile may have an expired session on this device.
    if (SEEN.some(key => localStorage.getItem(key) !== null)) return 'AUTH_READY'
  } catch { /* private browser */ }
  return 'IDLE'
}
function remember() {
  try { localStorage.setItem(preference, '1') } catch { /* preference is optional */ }
}

export default function FirstRep({ children, onReady, loadScene = defaultScene }) {
  useLang()
  const [state, setState] = useState(initialState)
  const current = useRef(state)
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const sceneLoaderRef = useRef(loadScene)
  sceneLoaderRef.current = loadScene
  const canvas = useRef(null)
  const panel = useRef(null)
  const meter = useRef(null)
  const scene = useRef(null)
  const pointer = useRef(null)
  const focus = useRef(false)
  const [ready, setReady] = useState(false)
  const [completed, setCompleted] = useState(false)
  const revealed = ['AUTH_READY', 'AUTH_REVEAL', 'FALLBACK'].includes(state)

  function send(event) {
    const next = transition(current.current, event)
    if (next === current.current) return false
    current.current = next
    setState(next)
    return true
  }

  function release() {
    const p = pointer.current
    pointer.current = null
    if (p?.element.hasPointerCapture?.(p.id)) p.element.releasePointerCapture(p.id)
  }

  function progress(amount) {
    const percent = Math.floor(Math.min(amount / liftConfig.threshold, 1) * 100)
    meter.current?.style.setProperty('--lift', percent + '%')
    meter.current?.setAttribute('aria-valuenow', String(percent))
    scene.current?.lift(amount)
  }

  function cancel(e) {
    if (!pointer.current || (e?.pointerId != null && e.pointerId !== pointer.current.id)) return
    release()
    if (send('CANCEL')) {
      progress(0)
      send('RESET')
    }
  }

  function complete() {
    if (!send('COMPLETE')) return
    release()
    progress(1)
    remember()
    setCompleted(true)
    scene.current?.complete()
  }

  function activate() {
    readyRef.current?.()
    if (pointer.current || !send('GRIP')) return
    send('MOVE')
    complete()
  }

  function grip(e) {
    if (e.button !== 0 || !e.isPrimary || pointer.current || !send('GRIP')) return
    readyRef.current?.()
    const element = e.currentTarget
    const travel = Math.min(liftConfig.distance, element.closest('.rep-stage').clientHeight * 0.23)
    pointer.current = { id: e.pointerId, start: e.clientY, y: e.clientY, time: e.timeStamp, travel, element }
    try { element.setPointerCapture(e.pointerId) } catch { cancel(e); return }
    scene.current?.grip()
  }

  function move(e) {
    const p = pointer.current
    if (p?.id !== e.pointerId) return
    const speed = (p.y - e.clientY) * 1000 / Math.max(1, e.timeStamp - p.time)
    p.time = e.timeStamp
    p.y = e.clientY
    send('MOVE')
    const x = normalizedLift(p.start - p.y, p.travel, speed)
    if (x >= liftConfig.threshold) complete()
    else progress(x)
  }

  function skip() {
    readyRef.current?.()
    release()
    remember()
    focus.current = true
    send('SKIP')
    scene.current?.finish()
  }

  useEffect(() => {
    if (current.current === 'AUTH_READY') { readyRef.current?.(); return }
    let live = true
    const media = window.matchMedia(reduced)
    const fail = () => {
      if (!live) return
      readyRef.current?.()
      release()
      scene.current?.dispose()
      scene.current = null
      setReady(false)
      if (current.current !== 'AUTH_READY') send('FAIL')
    }
    const simplify = () => {
      if (!media.matches) return
      readyRef.current?.()
      release()
      send('REDUCED_MOTION')
      scene.current?.dispose()
      scene.current = null
      setReady(false)
    }
    const blur = () => cancel()
    const key = e => {
      if (e.key === 'Escape') cancel()
      if (e.code === 'Space' && !e.repeat && e.target === document.body && scene.current &&
          panel.current?.getBoundingClientRect().top >= window.innerHeight - 2 && ['IDLE', 'RESETTING'].includes(current.current)) {
        e.preventDefault()
        activate()
      }
    }
    window.addEventListener('blur', blur)
    window.addEventListener('keydown', key)
    media.addEventListener?.('change', simplify)
    sceneLoaderRef.current().then(({ createScene }) => {
      if (!live || !['IDLE', 'RESETTING', 'GRIPPED', 'LIFTING'].includes(current.current)) return
      scene.current = createScene(canvas.current, { fail, rest: () => send('REST') })
      setReady(true)
      readyRef.current?.()
    }).catch(fail)
    return () => {
      live = false
      release()
      scene.current?.dispose()
      scene.current = null
      media.removeEventListener?.('change', simplify)
      window.removeEventListener('blur', blur)
      window.removeEventListener('keydown', key)
    }
  }, [])

  useEffect(() => {
    if (state === 'COMPLETED') {
      const timer = setTimeout(() => { focus.current = true; send('REVEAL') }, 370)
      return () => clearTimeout(timer)
    }
    if (state === 'AUTH_REVEAL') {
      const timer = setTimeout(() => send('READY'), 640)
      return () => clearTimeout(timer)
    }
    if (state === 'RESETTING') {
      const timer = setTimeout(() => send('REST'), 560)
      return () => clearTimeout(timer)
    }
  }, [state])

  useLayoutEffect(() => {
    if (!revealed || !focus.current) return
    focus.current = false
    const el = panel.current
    window.scrollTo(0, 0)
    const first = el.querySelector('button:not(:disabled), a[href], input:not(:disabled)') || el
    first.focus({ preventScroll: true })
    if (first.getBoundingClientRect().bottom > window.innerHeight) first.scrollIntoView({ block: 'center' })
    if (state !== 'AUTH_REVEAL') return
    const wide = window.matchMedia('(min-width: 900px)').matches
    const slide = animate(el, wide ? { x: [54, 0] } : { y: [44, 0] }, { duration: 0.5, ease: 'easeOut' })
    const buttons = el.querySelectorAll('button')
    const fade = buttons.length && animate(buttons, { opacity: [0.6, 1] }, { duration: 0.26, delay: stagger(0.035) })
    return () => { slide.complete(); if (fade) fade.complete() }
  }, [revealed, state])

  return <div className="first-rep" data-state={state} data-rendered={ready} data-auth={revealed}>
    <div className="rep-stage">
      <canvas aria-hidden="true" ref={canvas} />
      <div className="rep-header">
        <div className="rep-brand" dir="ltr"><BrandMark height={23} color="currentColor" /><span>IRONVANE</span></div>
        {!revealed && <button type="button" className="rep-skip" onClick={skip}>{t('Skip to sign in')} <span aria-hidden="true">↗</span></button>}
      </div>
      {!revealed && <h1 className="rep-title" dir="ltr" lang="en">THE FIRST <em>REP</em></h1>}
      {ready && !revealed && <>
        <div className="rep-meter" ref={meter} role="progressbar" aria-label={t('Lift progress')}
          aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" dir="ltr">
          <div className="rep-track" />
        </div>
        <button type="button" className="rep-grip" aria-label={t('Lift to sign in')} aria-describedby="rep-instruction"
          onPointerDown={grip} onPointerMove={move} onPointerUp={cancel} onPointerCancel={cancel}
          onLostPointerCapture={cancel} onClick={e => { if (!e.detail) activate() }} />
        <button type="button" className="rep-instruction" id="rep-instruction" onClick={activate}>
          <svg viewBox="0 0 32 28" fill="none" stroke="currentColor" strokeWidth="2.7" aria-hidden="true">
            <path d="m5 23 11-9 11 9" /><path d="m5 13 11-9 11 9" opacity=".55" />
          </svg>
          <strong>{t('Drag up to lift')}</strong>
          <span>{t('Press Space or tap to lift')}</span>
        </button>
        {completed && <span className="rep-pulse" aria-hidden="true" />}
      </>}
      <span className="rep-status" role="status">{completed ? t('Rep complete') : ''}</span>
    </div>
    <section className="rep-auth" ref={panel} tabIndex={-1} onClickCapture={remember}>
      {state === 'FALLBACK' && <svg aria-hidden="true" width="96" height="46" viewBox="0 0 96 46"
        style={{ alignSelf: 'end' }} fill="#202521" stroke="#a4a9a5" strokeWidth="2">
        <path d="M26 19h44v8H26z" fill="#a4a9a5" />
        <path d="M9 4h16l6 7v24l-6 7H9l-6-7V11z M71 4h16l6 7v24l-6 7H71l-6-7V11z" />
        <path d="M21 5v36M75 5v36" stroke="#ff6b2c" />
      </svg>}
      {children}
    </section>
  </div>
}

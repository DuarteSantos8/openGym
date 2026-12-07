// The Extension Lab's 3D body (EP12). React owns intent, status, window and selection;
// the optional renderer owns only GPU resources and camera. The 2D map and list never need WebGL.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { MUSCLES, MUSCLE_NAME } from '../lib/muscles.js'
import { weekStartOf } from '../lib/format.js'
import { muscleLevels3d, levelColors, MODEL_URL, WINDOWS, LEVEL_WORD } from '../lib/muscle-3d.js'
import { t } from '../lib/i18n.js'
import BodyMap from './BodyMap.jsx'

const base = () => (import.meta.env?.BASE_URL || './')
const loadScene = async (...args) => (await import('../lib/anatomy-scene.js')).createAnatomyScene(...args)

export default function AnatomyViewer({ createScene = loadScene, now }) {
  const workouts = useStore(s => s.S?.workouts)
  const body = useStore(s => s.S?.body)
  const ws = useStore(s => weekStartOf(s.S))
  const host = useRef(null)
  const scene = useRef(null)
  const toggle = useRef(null)
  const cameraTools = useRef(null)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('closed') // closed | loading | ready | error
  const [problem, setProblem] = useState('')
  const [win, setWin] = useState(7)
  const [selected, setSelected] = useState(null)
  const levels = useMemo(() => muscleLevels3d(workouts, { win, ...(now ? { now } : {}), ws }), [workouts, ws, win, now])
  const ready = open && status === 'ready'

  useEffect(() => {
    if (!open) return undefined
    let alive = true, failed = false
    const abort = new AbortController()
    const target = host.current
    const release = () => { const current = scene.current; scene.current = null; current?.dispose() }
    const fail = message => {
      failed = true
      if (cameraTools.current?.contains(document.activeElement)) toggle.current?.focus()
      abort.abort(); release()
      setStatus('error'); setProblem(message)
    }
    setStatus('loading'); setProblem('')
    const reduceMotion = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    Promise.resolve().then(() => {
      if (!alive) return null
      return createScene(target, {
        url: base() + MODEL_URL, colors: levelColors(), reduceMotion, signal: abort.signal,
        onPick: ({ id, lost }) => {
          if (!alive || failed) return
          if (lost) { fail(t('The 3D view stopped. Close it and open it again.')); return }
          setSelected(MUSCLES.includes(id) ? id : null)
        },
      })
    }).then(s => {
      if (!s) return
      if (!alive || failed) { s.dispose(); return }
      scene.current = s; setStatus('ready')
    }).catch(e => {
      if (!alive || failed || abort.signal.aborted) return
      fail(e?.code === 'webgl' ? t('This device or browser cannot show 3D. The list below has the same information.') : t('The 3D body could not load. The list below has the same information.'))
    })
    return () => { alive = false; abort.abort(); release() }
  }, [open, createScene])

  useEffect(() => { if (ready) scene.current?.setLevels(levels) }, [levels, ready])
  useEffect(() => { if (ready) scene.current?.highlight(selected) }, [selected, ready])

  const toggle3d = () => {
    setStatus(open ? 'closed' : 'loading')
    setProblem('')
    setOpen(!open)
  }
  return <section className="addon-card anatomy-card" aria-labelledby="addon-anatomy-title">
    <div className="addon-headline">
      <div><span className="addon-kicker">{t('Anatomy · your training')}</span><h2 id="addon-anatomy-title">{t('3D muscle map')}</h2></div>
      <span className="addon-state">{ready ? t('3D on') : t('3D off')}</span>
    </div>
    <p>{t('The muscles your logged sets reached, on an anatomical model, shaded like the muscle map in Stats.')}</p>
    <div className="addon-input-row anatomy-controls">
      <label className="addon-field">{t('Window')}
        <select value={win} onChange={e => setWin(Number(e.target.value))}>
          {WINDOWS.map(w => <option key={w.days} value={w.days}>{t(w.label)}</option>)}
        </select>
      </label>
      <button ref={toggle} type="button" className="btn" aria-expanded={open} aria-controls="addon-anatomy-canvas" onClick={toggle3d}>{open ? t('Close 3D') : t('Show in 3D')}</button>
    </div>
    <div className="anatomy-stage" data-state={status}>
      {!ready && <div className="anatomy-static" aria-hidden="true"><BodyMap body={body} levels={levels} selected={selected} decorative /></div>}
      <div id="addon-anatomy-canvas" ref={host} className="addon-3d" aria-hidden="true" hidden={!open} />
    </div>
    {open && status === 'loading' && <p className="addon-note" role="status">{t('Loading the model…')}</p>}
    {problem && <p className="addon-error" role="alert">{problem}</p>}
    {ready && <>
      <div ref={cameraTools} className="anatomy-camera-tools">
        <button type="button" className="btn" onClick={() => scene.current?.setView?.('front')}>{t('Front view')}</button>
        <button type="button" className="btn" onClick={() => scene.current?.setView?.('back')}>{t('Back view')}</button>
      </div>
      <p className="addon-footnote">{t('Drag to turn the body; tap a muscle to find it in the list.')}</p>
    </>}
    <ul className="addon-muscles" aria-label={t('Muscles and how much this window trained them')}>
      {MUSCLES.map(m => <li key={m}>
        <button type="button" aria-pressed={selected === m} onClick={() => setSelected(s => (s === m ? null : m))}>
          <span className={'hm-c l' + (levels[m] | 0)} aria-hidden="true" />
          <span>{t(MUSCLE_NAME[m] || m)}</span><small>{t(LEVEL_WORD[levels[m] | 0])}</small>
        </button>
      </li>)}
    </ul>
    <p className="addon-footnote">{t('Model: Z-Anatomy (CC BY-SA 4.0), from BodyParts3D © The Database Center for Life Science (CC BY-SA 2.1 Japan); simplified for this app. Not a diagnostic tool.')}</p>
  </section>
}

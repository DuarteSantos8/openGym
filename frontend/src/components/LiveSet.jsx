import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t, getLang } from '../lib/i18n.js'
import { uid } from '../lib/format.js'
import { exUnitOf, storedWeight } from '../lib/ex-unit.js'
import { startPoseSession } from '../lib/pose-session.js'
import { appendLiveSet, armFrame, liveCounter } from '../lib/rep-live.js'
import { useWakeLock } from '../lib/wakelock.js'

const messages = {
  denied: 'Camera access was declined. Allow it in your browser or system settings to try again.',
  unavailable: 'This device or browser has no camera the app can use.',
  model: 'The pose model is not in this build or could not load. Manual logging is unaffected.',
  save: 'Could not add this set. Check the active workout and log manually.',
  lost: 'Camera stopped. Check your count before saving.'
}

function spokenCounts(signal, report) {
  const synth = window.speechSynthesis
  let pending = null
  let timeout
  const clear = () => { clearTimeout(timeout); timeout = undefined }
  signal.addEventListener('abort', clear, { once:true })
  function flush() {
    if (signal.aborted) return
    const local = synth?.getVoices().filter(v => v.localService) || []
    const lang = getLang().toLowerCase()
    const voice = local.find(v => v.lang.toLowerCase() === lang) ||
      local.find(v => v.lang.toLowerCase().split('-')[0] === lang.split('-')[0]) || local[0]
    if (!voice || !window.SpeechSynthesisUtterance) {
      if (pending !== null && timeout === undefined) {
        timeout = setTimeout(() => { if (!signal.aborted) report(true) }, 1000)
      }
      return
    }
    clear()
    report(false)
    if (pending === null) return
    const phrase = new window.SpeechSynthesisUtterance(String(pending))
    phrase.voice = voice
    try { synth.speak(phrase); pending = null } catch { report(true) }
  }
  synth?.addEventListener('voiceschanged', flush, { signal })
  flush()
  return n => { pending = n; flush() }
}

export default function LiveSet({ mode, id, name }) {
  const video = useRef(null)
  const run = useRef(null)
  const saving = useRef(false)
  const startedAt = useRef(null)
  const completedAt = useRef(0)
  const restEnd = useRef(0)
  const group = useRef(null)
  const expected = useRef(null)
  const [phase, setPhase] = useState('ready')
  const [frame, setFrame] = useState(null)
  const [rows, setRows] = useState([])
  const [count, setCount] = useState(0)
  const [weight, setWeight] = useState('')
  const [rest, setRest] = useState('90')
  const [remaining, setRemaining] = useState(0)
  const [rear, setRear] = useState(false)
  const [right, setRight] = useState(false)
  const [speech, setSpeech] = useState(false)
  const [auto, setAuto] = useState(false)
  const [error, setError] = useState('')
  const [silent, setSilent] = useState(false)
  const [unit] = useState(() => exUnitOf(useStore.getState().S,id))
  const running = phase === 'opening' || phase === 'tracking'
  const review = phase === 'review'
  const valid = weight !== '' && +weight >= 0 && +weight <= 9999 && Number.isFinite(+weight)
  useWakeLock(running || remaining > 0)

  useEffect(() => () => run.current?.abort(), [])
  useEffect(() => {
    if (!remaining) return
    const end = restEnd.current
    const timer = setTimeout(() => setRemaining(Math.max(0,Math.round((end-Date.now())/1000))),1000)
    return () => clearTimeout(timer)
  }, [remaining])

  async function save(reps) {
    if (saving.current) return
    saving.current = true
    const key = group.current
    const { workout, owner } = expected.current
    const start = startedAt.current
    const at = completedAt.current
    const guard = ({ S, user }) => user?.id === owner && S.active?.id === workout &&
      exUnitOf(S,id) === unit && !S.active?.editingWorkoutId && !S.active?.backfill && !S.active?.learnSession
    try {
      const saved = await useStore.getState().withWorkoutLock(() => {
        useStore.getState().update(s => {
          appendLiveSet(s,id,reps,storedWeight(s,id,+weight),key,workout,at,start)
        }, true, { guard, checkSyncLimit:true })
        return useStore.getState().S.active?.entries.some(entry =>
          entry.id === id && entry.sets.some(set => set.liveSetId === key))
      }, true)
      if (saved) {
        setPhase('saved')
        setError('')
        return
      }
    } catch { /* preserve the review on storage failure */ }
    finally { saving.current = false }
    setError('save')
  }

  async function start() {
    if (run.current) return
    const { S, user } = useStore.getState()
    expected.current = { workout:S.active?.id, owner:user?.id }
    group.current = uid()
    startedAt.current = null
    const controller = new AbortController()
    run.current = { abort:() => controller.abort(), finish:() => finish('') }
    const { signal } = controller
    const player = video.current
    const track = liveCounter(mode)
    const announce = speech ? spokenCounts(signal, setSilent) : null
    let hits = [], lastRep = 0
    setRows([])
    setCount(0)
    setFrame(null)
    setRemaining(0)
    setSilent(false)
    setError('')
    setPhase('opening')

    function finish(reason) {
      if (signal.aborted) return
      controller.abort()
      run.current = null
      setPhase(hits.length ? 'review' : 'ready')
      setError(reason)
      if (hits.length) {
        const left = +rest * 1000 - (performance.now() - lastRep)
        restEnd.current = Date.now() + left
        setRemaining(Math.max(0,Math.ceil(left/1000)))
        if (auto && !reason) save(hits.length)
      }
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish('lost') }, { signal })
    window.addEventListener('pagehide', () => finish('lost'), { signal })
    try {
      await startPoseSession({
        video:player, delegate:'CPU', facingMode:rear ? 'environment' : 'user', signal,
        onError:() => finish('lost'),
        onFrame({ landmarks }) {
          if (signal.aborted) return
          const now = performance.now()
          const sample = armFrame(landmarks,player.videoWidth,player.videoHeight,Number(right))
          setFrame(sample)
          if (!sample) return
          startedAt.current ??= Date.now()
          const hit = track(sample.angle,now)
          if (!hit) return
          completedAt.current = Date.now()
          lastRep = now
          hits = [...hits,hit]
          setRows(hits)
          setCount(hits.length)
          announce?.(hits.length)
        }
      })
      if (signal.aborted) return
      setPhase('tracking')
      const timer = setInterval(() => {
        if (hits.length && performance.now() - lastRep >= 10000) finish('')
      },250)
      signal.addEventListener('abort', () => clearInterval(timer), { once:true })
    } catch (e) { finish(messages[e.code] ? e.code : 'unavailable') }
  }

  const toggle = (label,value,change) => <label><input type="checkbox" checked={value}
    onChange={e => change(e.target.checked)} /> {t(label)}</label>
  const latest = rows[rows.length-1]
  return <div className="rb-work rb-live">
    <div>
      <div className={rear ? 'rb-feed' : 'rb-feed mirror'} hidden={!running}>
        <video muted playsInline ref={video} />
        {frame && <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <polyline points={frame.arm.map(p => [100*p.x,100*p.y].join(',')).join(' ')} />
          {frame.arm.map((p,i) => <circle key={i} cx={100*p.x} cy={100*p.y} r="1.4" />)}
        </svg>}
        <strong>{count} {t('Reps')} · {frame ? Math.round(frame.angle)+'°' : '–'}</strong>
      </div>
      <h2>{name}</h2>
      <p role="status">{phase === 'opening' ? t('Starting camera…') : running ?
        (frame ? t('Tracking elbow angle') : t('Move your shoulder, elbow and wrist into view.')) :
        phase === 'saved' ? t('Set added to your active workout.') : review ? t('Check the estimated count.') :
        t('Place your phone to the side. Start with your arm extended. Keep your shoulder, elbow and wrist visible.')}</p>
      {running && <button type="button" className="rb-primary" onClick={() => run.current?.finish()}>{t('Stop camera')}</button>}
      {error && <p role="alert">{t(messages[error])}</p>}
      {silent && <p>{t('No local voice available.')}</p>}
      {remaining > 0 && <div className="rb-actions"><b>{t('Rest')} · {remaining}s</b>
        <button type="button" onClick={() => setRemaining(0)}>{t('Skip')}</button></div>}
      {!running && rows.length > 0 && <details>
        <summary>{t('Detected reps')} · {rows.length}</summary>
        <div className="rb-records"><table>
          <thead><tr><th>{t('Rep')}</th><th>{t('Elbow range')}</th><th>{t('Pull')}</th><th>{t('Lower')}</th></tr></thead>
          <tbody>{rows.map((row,i) => <tr key={i}><td>{i+1}</td><td>{row.range}°</td>
            <td>{(row.pull/1000).toFixed(1)}s</td><td>{(row.lower/1000).toFixed(1)}s</td></tr>)}</tbody>
        </table></div>
      </details>}
      {latest && <div className="rb-stats"><b>{count} {t('Reps')}</b><span>{t('Last rep')} · {latest.range}° · {t('Pull')} {(latest.pull/1000).toFixed(1)}s · {t('Lower')} {(latest.lower/1000).toFixed(1)}s</span></div>}
    </div>
    <section>
      {!running && <>
        <div className="rb-fields">
          <label>{t('Weight')} ({unit})<input type="number" min="0" max="9999" step="any" value={weight} onChange={e => setWeight(e.target.value)} /></label>
          {review ? <label>{t('Reps')}<input type="number" min="1" max="999" value={count} onChange={e => setCount(e.target.value)} /></label> :
            <label>{t('Rest (s)')}<input type="number" min="0" max="600" value={rest} onChange={e => setRest(e.target.value)} /></label>}
        </div>
        {review ? <div className="rb-actions">
          <button className="rb-primary" type="button" disabled={!valid || !Number.isInteger(+count) || +count < 1 || +count > 999}
            onClick={() => save(+count)}>{t('Add to workout')}</button>
          <button type="button" onClick={() => { setPhase('ready'); setRows([]); setError(''); setRemaining(0) }}>{t('Discard')}</button>
        </div> : <>
          {toggle('Rear camera',rear,setRear)}
          {toggle('Track right arm',right,setRight)}
          {toggle('Speak rep numbers',speech,setSpeech)}
          {toggle('Automatically add completed sets',auto,setAuto)}
          <button type="button" className="rb-primary" disabled={(auto && !valid) || !(+rest >= 0 && +rest <= 600)}
            onClick={start}>{t('Start camera')}</button>
        </>}
      </>}
      <p>{t('Camera frames stay on this device. A set ends 10 seconds after the last rep or when you stop the camera.')}</p>
      <p>{t('Logging adds a set to your active workout or starts a new one. Enter the weight to log a set.')}</p>
    </section>
  </div>
}

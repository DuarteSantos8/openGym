import { useEffect, useRef, useState } from 'react'
import { exerciseNameFor, t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { MAX_SECONDS, importTracks, summarize, markRep, measure, atTime } from '../lib/repbuddy.js'
import { inspectFrame } from '../lib/repbuddy-vision.js'
import { clock, paint } from '../lib/repbuddy-hud.js'
import { useWakeLock } from '../lib/wakelock.js'
import LiveSet from './LiveSet.jsx'
import Icon from './Icon.jsx'
import './repbuddy.css'

const exercises = { row: '0861', curl: '0165', lat: '0198' }
const nameOf = mode => exerciseNameFor(exOr(exercises[mode]))
const clamp = (n, max) => Math.min(max, Math.max(1, Number.parseInt(n, 10) || 1))
const seconds = n => n == null ? '–' : n.toFixed(1) + 's'

function FileButton({ label, accept, onFile, disabled }) {
  return <label className="rb-file">{label}
    <input type="file" aria-label={label} accept={accept} disabled={disabled} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) onFile(file)
    }} />
  </label>
}

export default function RepBuddy({ back }) {
  const [live, setLive] = useState(false)
  const [file, setFile] = useState(null)
  const [mode, setMode] = useState('row')
  return <div className="rb">
    <button type="button" data-back="" className="sp-back" onClick={live ? () => setLive(false) : back}><Icon name="chevronLeft" />{t('Back')}</button>
    <header><span className="rb-light" />{t('Movement · on this device')}</header>
    <h1>Rep Buddy</h1>
    {live ? <LiveSet mode={mode} id={exercises[mode]} name={nameOf(mode)} /> : !file ? <div className="rb-start">
      <h2>{t('Exercise')}</h2>
      <div className="rb-options">{Object.keys(exercises).map(key =>
        <button type="button" key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
          {nameOf(key)}<Icon name={mode === key ? 'check' : 'chevronRight'} />
        </button>)}</div>
      <div className="rb-actions"><button className="rb-primary" type="button" onClick={() => setLive(true)}>
        <Icon name="camera" />{t('Live camera')}
      </button></div>
      <p>{t('Pick one of yours. It stays on this device.')}</p>
      <FileButton label={t('Choose from your videos')} accept="video/*" onFile={setFile} />
      <p>POV · 1 {t('Set')} · ≤ {clock(MAX_SECONDS)}</p>
    </div> : <Studio file={file} mode={mode} close={() => setFile(null)} />}
  </div>
}

function Studio({ file, mode, close }) {
  const video = useRef(null), canvas = useRef(null)
  const frames = useRef([]), recording = useRef(null), running = useRef(null)
  const [rows, setRows] = useState([])
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [phase, setPhase] = useState('idle')
  const [review, setReview] = useState(false)
  const [error, setError] = useState('')
  const audio = useRef(null)
  const [sound, setSound] = useState(false)
  const [output, setOutput] = useState(null)
  const [settings, setSettings] = useState({ set: 1, target: 11, rest: mode === 'curl' ? 60 : 90 })
  const [cutoff, setCutoff] = useState(null)
  const probe = useRef(null)
  useWakeLock(phase === 'play' || phase === 'scan' || phase === 'export')
  const busy = phase !== 'idle'
  const locked = phase === 'export' || phase === 'scan' || phase === 'import'
  const labels = { set: t('Set'), target: t('Target'), rest: t('Rest (s)') }
  const words = { set: labels.set, reps: t('Reps'), rest: t('Rest'), tempo: t('Tempo'),
    pause: t('Pause'), short: t('shorter'), slow: t('Slower'), motion: t('Motion') }
  const name = nameOf(mode)

  const draw = () => paint(canvas.current, video.current, {
    ...settings, rows, frames: frames.current, mode, name, words, scanning: running.current === 'scan'
  })
  function stop() {
    running.current = null
    video.current?.pause()
    if (video.current) video.current.muted = true
    if (audio.current) audio.current.context.suspend().catch(() => {})
    const recorder = recording.current
    recording.current = null
    if (recorder) {
      if (recorder.state !== 'inactive') recorder.stop()
      recorder.stream.getTracks().forEach(track => track.stop())
    }
  }
  function cancel() {
    if (running.current === 'scan') frames.current = []
    stop()
    if (video.current) setTime(video.current.currentTime)
    setPhase('idle')
  }
  useEffect(() => {
    const player = video.current
    const url = URL.createObjectURL(file)
    player.src = url
    const interrupt = () => { if (document.hidden) cancel() }
    document.addEventListener('visibilitychange', interrupt)
    return () => {
      clearTimeout(probe.current)
      probe.current = null
      document.removeEventListener('visibilitychange', interrupt)
      stop()
      audio.current?.context.close().catch(() => {})
      audio.current = null
      player.pause()
      player.removeAttribute('src')
      player.load()
      URL.revokeObjectURL(url)
    }
  }, [file])
  useEffect(() => () => { if (output) URL.revokeObjectURL(output.url) }, [output])

  function seek(t) {
    video.current.currentTime = t
    setTime(t)
  }
  function apply(data, until = null) {
    frames.current = data
    setRows(measure(data, mode, until ?? duration))
    setReview(true)
    setCutoff(until)
    setOutput(null)
  }
  function fail(message) {
    clearTimeout(probe.current)
    probe.current = null
    cancel()
    setError(message)
  }
  async function readCache(cache) {
    setError('')
    setPhase('import')
    running.current = 'import'
    try {
      if (cache.size > 16 * 1024 * 1024) throw Error('size')
      const raw = await cache.text()
      if (running.current !== 'import') return
      apply(importTracks(JSON.parse(raw), duration))
      seek(0)
      cancel()
    } catch { if (running.current === 'import') fail(t('Could not read that file')) }
  }

  function start(action) {
    const player = video.current
    setError('')
    if (action !== 'play' || player.ended) seek(0)
    if (action === 'scan') {
      frames.current = []
      setReview(false)
      setRows([])
      setCutoff(null)
      setOutput(null)
    }
    running.current = action
    setPhase(action)
    player.play().catch(() => { if (running.current === action) fail(t('Could not load')) })
  }

  function saveVideo() {
    let stream
    try {
      const type = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(s => MediaRecorder.isTypeSupported(s))
      if (!type) throw Error('format')
      stream = canvas.current.captureStream(25)
      // Optional source audio goes only to the encoder. Never request microphone access.
      if (sound) {
        if (!audio.current) {
          const context = new AudioContext()
          const destination = context.createMediaStreamDestination()
          context.createMediaElementSource(video.current).connect(destination)
          audio.current = { context, destination }
        }
        const { context, destination } = audio.current
        context.resume().catch(() => {
          if (running.current === 'export') fail(t('Could not save'))
        })
        video.current.muted = false
        stream.addTrack(destination.stream.getAudioTracks()[0].clone())
      }
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 3500000 })
      recording.current = recorder
      const chunks = []
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      recorder.onerror = () => { if (recording.current === recorder) fail(t('Could not save')) }
      recorder.onstop = () => {
        if (recording.current !== recorder) return
        cancel()
        if (!chunks.length) return setError(t('Could not save'))
        const blob = new Blob(chunks, { type })
        setOutput({ url: URL.createObjectURL(blob), ext: type.startsWith('video/mp4') ? 'mp4' : 'webm' })
      }
      setOutput(null)
      start('export')
    } catch {
      stream?.getTracks().forEach(track => track.stop())
      fail(t('Not supported in this browser.'))
    }
  }
  useEffect(() => {
    if (!duration) return
    const player = video.current
    if (!busy) { draw(); return }
    if (phase === 'import') return
    const sample = document.createElement('canvas')
    sample.width = 96
    sample.height = 144
    const ctx = sample.getContext('2d', { willReadFrequently: true })
    let raf, previousTime = -1
    const tick = () => {
      if (running.current !== phase) return
      if (!player.seeking && player.readyState >= 2) {
        const now = player.currentTime
        const data = frames.current
        const prev = data[data.length - 1]
        if (phase === 'scan' && (!prev || now - prev.t >= 0.075)) {
          ctx.drawImage(player, 0, 0, 96, 144)
          const pixels = ctx.getImageData(0, 0, 96, 144).data
          data.push({ t: now, ...inspectFrame(pixels, 96, 144, prev?.position) })
        }
        draw()
        if (phase === 'export' && recording.current?.state === 'inactive' && !player.ended) {
          try { recording.current.start() } catch { fail(t('Could not save')); return }
        }
        if (now - previousTime > 0.09) { setTime(now); previousTime = now }
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [phase, duration, rows, settings, review, cutoff])

  function finish() {
    const action = running.current
    running.current = null
    if (action === 'export') {
      if (recording.current?.state === 'recording') recording.current.stop()
      else fail(t('Could not save'))
      return
    }
    if (action === 'scan') {
      apply(frames.current)
      seek(0)
    } else setTime(duration)
    setPhase('idle')
  }
  function prepare(v) {
    if (!Number.isFinite(v.duration) || v.duration <= 0 || !v.videoWidth || !v.videoHeight) return fail(t('Could not read that file'))
    if (v.duration > MAX_SECONDS) return fail(t('That video is too long. Max {0} seconds.', MAX_SECONDS))
    const ratio = v.videoWidth / v.videoHeight
    if (ratio < 0.2 || ratio > 4) return fail(t('Not supported in this browser.'))
    const width = Math.min(960, Math.round(1280 * ratio / 2) * 2)
    canvas.current.width = width
    canvas.current.height = Math.round(width / ratio / 2) * 2
    setDuration(v.duration)
  }

  const near = rows.some(r => Math.abs(r.t - time) < 0.25)
  const state = atTime(rows, time, settings.rest)
  return <div className="rb-work">
    <div className="rb-stage">
      <video ref={video} muted playsInline preload="auto" aria-hidden="true" onEnded={finish}
        onError={() => fail(t('Could not read that file'))}
        onLoadedMetadata={({ currentTarget: v }) => {
          if (Number.isFinite(v.duration)) return prepare(v)
          // Local WebM recordings may lack a duration header. Seek past the
          // permitted end to make the browser discover the actual timeline.
          probe.current = setTimeout(() => {
            probe.current = null
            fail(t('Could not read that file'))
          }, 10000)
          try { v.currentTime = MAX_SECONDS + 1 } catch { fail(t('Could not read that file')) }
        }}
        onDurationChange={({ currentTarget: v }) => {
          if (probe.current != null && Number.isFinite(v.duration)) {
            clearTimeout(probe.current)
            probe.current = null
            v.currentTime = 0
            prepare(v)
          }
        }} onLoadedData={draw} onSeeked={draw} />
      <canvas ref={canvas} hidden={!duration} aria-label={name} />
      {!!duration && <div className="rb-transport">
        <button type="button" disabled={phase === 'import'} onClick={() => busy ? cancel() : start('play')}>
          {locked ? t('Cancel') : busy ? t('Pause') : t('Play')}
        </button>
        <input type="range" min="0" max={duration} step="0.01" aria-label={t('Time')} value={time}
          disabled={locked} onChange={e => { cancel(); seek(+e.target.value) }} />
        <span>{clock(time)} / {clock(duration)}</span>
      </div>}
    </div>
    <section>
      <h2>{name}</h2>
      {error && <p role="alert">{error}</p>}
      {!error && !duration && <p role="status">{t('Loading')}</p>}
      {!!duration && <>
        <div className="rb-fields">{Object.entries(labels).map(([key, label]) =>
          <label key={key}>{label}<input type="number" min="1" max={key === 'rest' ? 900 : 200}
            value={settings[key]} disabled={busy} onChange={e => {
              setSettings({ ...settings, [key]: e.target.value === '' ? '' : clamp(e.target.value, +e.target.max) })
              setOutput(null)
            }} onBlur={() => { if (!settings[key]) setSettings({ ...settings, [key]: 1 }) }} /></label>)}</div>
        {!review && <div className="rb-actions">
          <button className="rb-primary" type="button" disabled={busy} onClick={() => start('scan')}>{t('Start')} · {t('Automatic')}</button>
          <FileButton label={t('Import') + ' tracks.json'} accept=".json" disabled={busy} onFile={readCache} />
        </div>}
        {locked && <p role="status">{phase === 'export' ? t('Export') : phase === 'scan' ? t('Motion') : t('Import')} · {Math.floor(time * 100 / duration)}%</p>}
        {review && <>
          <div className="rb-stats"><b>{t('Reps')} · {state.current?.n || 0} / {rows.length}</b>
            <span>{state.rest == null ? t('Estimate') : t('Rest') + ' ' + clock(state.rest)}</span></div>
          <div className="rb-actions">
            <button type="button" disabled={busy || (cutoff != null && time > cutoff)} onClick={() => {
              setRows(markRep(rows, time, mode)); setOutput(null)
            }}>{near ? t('Remove') : t('Add')} · {t('Rep')} {seconds(time)}</button>
            <button type="button" disabled={busy} onClick={() => {
              setCutoff(time); setRows(summarize(rows.filter(r => r.t <= time), mode)); setOutput(null)
            }}>{t('Finish')} · {seconds(time)}</button>
            <button type="button" disabled={busy} onClick={() => apply(frames.current)}>{t('Reset')}</button>
          </div>
          {rows.length > 0 ? <div className="rb-records"><table>
            <thead><tr><th>{t('Rep')}</th><th>{t('Time')}</th><th>{t('Pull')}</th><th>{t('Lower')}</th><th>{t('Motion')}</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.t} className={state.current === r ? 'rb-current' : ''}>
              <td><button type="button" disabled={locked} aria-label={t('Rep') + ' ' + r.n}
                onClick={() => { cancel(); seek(r.t) }}>{r.n}</button></td>
              <td>{seconds(r.t)}</td><td>{seconds(r.pull)}</td><td>{seconds(r.back)}</td>
              <td>{r.range == null ? '–' : Math.round(r.range * 100) + '%'}
                {r.pause && <small>{t('Pause')}</small>}{r.slow && <small>{t('Slower')}</small>}{r.short && <small>{t('shorter')}</small>}</td>
            </tr>)}</tbody>
          </table></div> : <p>{t('No match')} · {t('Add')} {t('Rep')}</p>}
          {rows.length > 0 && <div className="rb-actions">
            <label className="rb-sound"><input type="checkbox" disabled={busy} checked={sound} onChange={e => {
              setSound(e.target.checked); setOutput(null)
            }} />{t('Original')} · {t('Sound')}</label>
            {output ? <a className="rb-primary" href={output.url} download={'IronVane-RepBuddy.' + output.ext}>{t('Download')}</a>
              : <button className="rb-primary" type="button" disabled={busy} onClick={saveVideo}>{t('Export')} · {t('Video')}{!sound && ' (' + t('Silent') + ')'}</button>}
          </div>}
        </>}
      </>}
      <button type="button" className="rb-remove" onClick={close}>{t('Remove video')}</button>
    </section>
  </div>
}

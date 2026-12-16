import { memo, useEffect, useRef, useState } from 'react'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { musclesOf, MUSCLE_NAME } from '../lib/muscles.js'
import { useStore } from '../store/useStore.js'
import BodyMap from './BodyMap.jsx'
import Icon from './Icon.jsx'

const clock = value => Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0')

// This is the catalogue's muscle map, not a prediction based on video pixels.
const TrainingTarget = memo(function TrainingTarget({ ex }) {
  const figure = useStore(s => s.S.body)
  const weights = musclesOf(ex)
  const groups = Object.keys(weights).sort((a, b) => weights[b] - weights[a])
  if (!groups.length) return null
  const levels = Object.fromEntries(groups.map(k => [k, weights[k] === weights[groups[0]] ? 4 : 2]))
  return <div className="iv-target">
    <span className="iv-target-title">{t('Muscles')}</span>
    <BodyMap levels={levels} body={figure} decorative />
    <div>{groups.slice(0, 3).map(k => <span key={k}>{t(MUSCLE_NAME[k] || k)}</span>)}</div>
  </div>
})

// The parent keys this by source. A late play promise or decode error cannot
// change the next exercise. A seek is a deliberate stop for inspection.
export default function TechniquePlayer({ ex, src, poster, w, h, fps, stock = false, onError, restoreFocus = false }) {
  const player = useRef(null)
  const stage = useRef(null)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [rate, setRate] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [pending, setPending] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [full, setFull] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [size, setSize] = useState({ w, h })
  const intent = useRef(0)
  const playButton = useRef(null)
  const triggered = useRef(false)
  const fail = () => onError(triggered.current && stage.current?.contains(document.activeElement))
  const label = exerciseNameFor(ex)
  const portrait = !stock && size.h > size.w
  const step = fps ? 1 / fps : 0.01

  useEffect(() => {
    const el = player.current
    const stop = () => { intent.current++; el.pause(); setPending(false) }
    const background = () => { if (document.hidden) stop() }
    const screen = () => setFull(document.fullscreenElement === stage.current)
    const io = typeof IntersectionObserver === 'function' && new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && document.fullscreenElement !== stage.current && !el.webkitDisplayingFullscreen) stop()
    })
    io?.observe?.(el)
    document.addEventListener('visibilitychange', background)
    document.addEventListener('fullscreenchange', screen)
    return () => {
      intent.current++
      io?.disconnect?.()
      document.removeEventListener('visibilitychange', background)
      document.removeEventListener('fullscreenchange', screen)
      el.pause()
    }
  }, [])

  useEffect(() => {
    if (restoreFocus) playButton.current?.focus({ preventScroll: true })
  }, [restoreFocus])
  useEffect(() => {
    if (!expanded && !full) return
    const escape = event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (expanded) setExpanded(false)
      else document.exitFullscreen?.()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [expanded, full])

  function pause() {
    intent.current++
    player.current.pause()
    setPlaying(false)
    setPending(false)
  }
  async function play(restart = false) {
    const el = player.current
    const attempt = ++intent.current
    triggered.current = true
    setBlocked(false)
    setPending(true)
    try {
      if (restart) el.currentTime = 0
      el.defaultMuted = el.muted = true
      el.playbackRate = rate
      await el.play()
    } catch (error) {
      if (attempt !== intent.current) return
      if (error.name === 'NotSupportedError') fail()
      else setBlocked(true)
    } finally {
      if (attempt === intent.current) setPending(false)
    }
  }
  function seek(value) {
    pause()
    const to = Math.max(0, Math.min(duration, value))
    player.current.currentTime = to
    setTime(to)
  }
  async function fullscreen() {
    try {
      if (expanded) { setExpanded(false); return }
      if (full) { await document.exitFullscreen(); return }
      if (stage.current.requestFullscreen) { await stage.current.requestFullscreen(); return }
      if (player.current.webkitEnterFullscreen) { player.current.webkitEnterFullscreen(); return }
    } catch { /* Embedded browsers may refuse fullscreen. Keep an inline zoom. */ }
    setExpanded(true)
  }
  const toggle = () => playing || pending ? pause() : play()
  const action = playing || pending ? t('Pause') : t('Play')
  const shape = { '--film-ratio': size.w + ' / ' + size.h, '--film-width': size.w + 'px' }
  return <div className={'iv-film' + (stock ? ' stock' : '') + (portrait ? ' portrait' : '') + (expanded ? ' expanded' : '')}
    style={shape} ref={stage} data-nodrag="">
    <div className="iv-film-scene">
      <div className="iv-film-frame">
        <video ref={player} src={src} poster={poster} width={w} height={h} loop muted playsInline preload="none"
          aria-label={label + ', ' + t('video')} onError={fail}
          onLoadedMetadata={({ currentTarget: el }) => {
            if (el.videoWidth && el.videoHeight) setSize({ w: el.videoWidth, h: el.videoHeight })
            if (Number.isFinite(el.duration)) setDuration(el.duration)
            el.playbackRate = rate
          }}
          onDurationChange={({ currentTarget: el }) => setDuration(Number.isFinite(el.duration) ? el.duration : 0)}
          onTimeUpdate={({ currentTarget: el }) => setTime(el.currentTime)}
          onWaiting={() => { if (player.current && !player.current.paused) setPending(true) }}
          onPlaying={({ currentTarget: el }) => {
            if (el.paused) return
            setPlaying(true); setPending(false); setBlocked(false)
          }}
          onPause={({ currentTarget: el }) => {
            if (!el.paused) return
            setPlaying(false); setPending(false)
          }} />
        <button type="button" className="iv-film-hit" onClick={toggle} aria-label={action + ' · ' + label}>
          {!playing && !time && <span><Icon name={pending ? 'pause' : 'play'} /></span>}
        </button>
      </div>
      {(stock || portrait) && !full && !expanded && <TrainingTarget ex={ex} />}
    </div>
    {blocked && <div role="status" className="small">{t('Could not load')} <button type="button" onClick={() => { playButton.current.focus(); play() }}>{t('Retry')}</button></div>}
    <div className="iv-film-rail" dir="ltr">
      <span>{clock(time)}</span>
      <input type="range" aria-label={t('Time')} min="0" max={duration || 1} step={step} value={time}
        aria-valuetext={clock(time) + '.' + String(Math.floor(time * 1000) % 1000).padStart(3, '0') + ' / ' + clock(duration)} disabled={!duration}
        onInput={e => seek(Number(e.currentTarget.value))} />
      <span>{duration ? clock(duration) : '–:––'}</span>
    </div>
    <div className="iv-film-tools">
      <button type="button" ref={playButton} className="iv-film-play" onClick={toggle} aria-label={action} title={action}>
        <Icon name={playing || pending ? 'pause' : 'play'} />
      </button>
      <button type="button" onClick={() => play(true)} aria-label={t('Restart')} title={t('Restart')}><Icon name="reset" /></button>
      <div className="iv-film-speeds" role="group" aria-label={t('Playback speed')} dir="ltr">
        {[0.25, 0.5, 1].map(n => <button type="button" key={n} data-rate={n} aria-pressed={rate === n}
          onClick={() => { player.current.playbackRate = n; setRate(n) }}>{n}×</button>)}
      </div>
      <button type="button" className="iv-film-expand" onClick={fullscreen} aria-label={full || expanded ? t('Minimize') : t('Full screen')}>
        <Icon name={full || expanded ? 'minimize' : 'expand'} />
      </button>
    </div>
  </div>
}

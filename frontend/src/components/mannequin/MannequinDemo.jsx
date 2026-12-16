// The movement demo on the exercise sheet (EP26-T01, E5a): the rig when the device can show it
// and the person has not asked for no motion, and a still key pose with the words that go with
// it otherwise. The words are there either way, so the picture is never the only explanation.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { t } from '../../lib/i18n.js'
import { Button } from '../ui.jsx'
import Icon from '../Icon.jsx'
import { lowMotion } from '../../kinetic/motion.js'
import { RIG, keyFrameFor, poseFor, skeletonAt, project } from './poses.js'
import './mannequin.css'

const Mannequin = lazy(() => import('./Mannequin.jsx'))

/** Whether the device can make a WebGL context at all. The probe is given back straight away. */
function hasWebGL() {
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('webgl2') || canvas.getContext('webgl')
    if (!ctx) return false
    ctx.getExtension?.('WEBGL_lose_context')?.loseContext()
    return true
  } catch { return false }
}

// A guide's family alone does not guarantee a recognisable match. These are the
// existing pattern examples whose joint action applies. In particular, don't
// show an arm curl for leg extension, a dead bug for a plank, or squats for a sled.
const examples = {
  squat: ['1197', '1760', '0043', '1004'],
  lunge: ['0781', '2960', '0612', '0909'],
  hinge: ['1459', '0085', '0032', '4618'],
  'push-h': ['0662', '0915', '0025', '0289'],
  'push-v': ['0426', '0997', '1162'],
  'pull-h': ['0293', '0027', '3896', '1323', '3381'],
  'pull-v': ['2330', '0905', '0652', '1326'],
  core: ['0276'],
  isolation: ['0294', '0031', '0313', '4063'],
}

/**
 * The still picture: the key pose drawn from the same skeleton the 3D rig uses, so the two always
 * show the same thing. Plain SVG, so it needs no WebGL and no network.
 */
function MannequinStill({ pattern, frame }) {
  const { poses, left, top, width, height } = useMemo(() => {
    // One camera across the whole sequence so a step never moves the floor.
    const poses = poseFor(pattern).map(f => Object.fromEntries(
      Object.entries(skeletonAt(pattern, f.at)).map(([name, point]) => [name, project(point)]),
    ))
    const points = poses.flatMap(p => Object.values(p))
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
    const pad = RIG.headR + .015
    const left = Math.min(...xs) - pad, top = Math.min(...ys) - pad
    return { poses, left, top, width: Math.max(...xs) + pad - left, height: Math.max(...ys) + pad - top }
  }, [pattern])
  const p = poses[poseFor(pattern).indexOf(frame)]
  // project() puts the rig's height upwards, so the picture's y runs the other way, as SVG wants.
  const line = (...names) => 'M ' + names.map(n => `${p[n][0].toFixed(3)} ${p[n][1].toFixed(3)}`).join(' L ')
  // Variable widths retain the taper at elbows and ankles in the static view.
  const shape = (start, end, widths) => {
    const [x, y] = p[start], dx = p[end][0] - x, dy = p[end][1] - y
    const length = Math.hypot(dx, dy) || 1
    const edge = sign => widths.map((radius, i) => {
      const u = i / (widths.length - 1)
      return [(x + u * dx - sign * dy * radius / length).toFixed(3),
        (y + u * dy + sign * dx * radius / length).toFixed(3)].join(' ')
    })
    return 'M ' + [...edge(1), ...edge(-1).reverse()].join(' L ') + ' Z'
  }
  const limb = side => <>
    <path d={shape('hip' + side, 'knee' + side, [.074, .082, .071, .046])} />
    <path d={shape('knee' + side, 'ankle' + side, [.043, .056, .04, .023])} />
    <path d={line('ankle' + side, 'heel' + side, 'toe' + side)} className="mm-sole" />
    <path d={shape('shoulder' + side, 'elbow' + side, [.054, .051, .035])} />
    <path d={shape('elbow' + side, 'wrist' + side, [.034, .038, .024])} />
  </>
  return <svg data-mm-still={pattern} className="mm-still" viewBox={`${left} ${top} ${width} ${height}`}
    role="img" aria-label={t('Movement demo')}>
    <line className="mm-still-floor" x1={left} y1={0} x2={left + width} y2={0} />
    <g className="mm-still-far">{limb('L')}</g>
    <path className="mm-still-body" d={shape('pelvis', 'chest', [.098, .079, .086, .105])} />
    <path className="mm-still-body" d={line('chest', 'head')} />
    <path className="mm-still-body" d={line('shoulderL', 'shoulderR')} />
    <g className="mm-still-near">{limb('R')}</g>
    <circle className="mm-still-head" cx={p.head[0]} cy={p.head[1]} r={RIG.headR} />
  </svg>
}

export default function MannequinDemo({ pattern, exerciseId, createScene }) {
  if (!keyFrameFor(pattern) || (exerciseId != null && !examples[pattern]?.includes(exerciseId))) return null
  return <Movement key={pattern + exerciseId} pattern={pattern} exerciseId={exerciseId} createScene={createScene} />
}

function Movement({ pattern, exerciseId, createScene }) {
  const key = keyFrameFor(pattern)
  const frames = poseFor(pattern)
  const [why, setWhy] = useState(() => lowMotion() ? 'motion' : hasWebGL() ? null : 'webgl')
  const [frame, setFrame] = useState(key)
  const [step, setStep] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [view, setView] = useState('default')
  const [speed, setSpeed] = useState(1)

  function fallback(reason) {
    setPlaying(false)
    setFrame(key)
    setWhy(reason)
  }
  useEffect(() => {
    if (why) return
    const pause = () => { if (document.hidden) setPlaying(false) }
    const reduce = () => { if (lowMotion()) fallback('motion') }
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const changes = new MutationObserver(reduce)
    changes.observe(document.documentElement, { attributeFilter: ['class'] })
    document.addEventListener('visibilitychange', pause)
    media?.addEventListener?.('change', reduce)
    return () => {
      changes.disconnect()
      document.removeEventListener('visibilitychange', pause)
      media?.removeEventListener?.('change', reduce)
    }
  }, [why, key])

  const index = frames.indexOf(frame)
  function move(by) {
    const next = frames[(index + by + frames.length) % frames.length]
    setPlaying(false)
    setFrame(next)
    setStep({ at: next.at })
  }
  const still = <MannequinStill pattern={pattern} frame={frame} />
  return <section className="mm-demo" data-mm-pattern={pattern} aria-label={t('Movement demo')}>
    <h4 className="sec">{pattern === 'squat' ? t('Movement demo') : t('Movement pattern example')}</h4>
    <div className="mm-stage">
      {why ? still : <Suspense fallback={still}>
        <Mannequin pattern={pattern} exerciseId={exerciseId} playing={playing} createScene={createScene}
          view={view} speed={speed} step={step} onFrame={setFrame} onError={() => fallback('webgl')} />
      </Suspense>}
      <div className="mm-controls">
        {!why && <Button type="button" variant="tinted" className="mm-demo-play" icon={playing ? 'pause' : 'play'}
          onClick={() => setPlaying(p => !p)}>{playing ? t('Pause') : t('Play')}</Button>}
        <div className="mm-step" role="group" aria-label={t('Movement demo')}>
          <button type="button" data-mm-prev aria-label={t('Previous')} onClick={() => move(-1)}><Icon name="chevronLeft" /></button>
          <span>{t('{0} of {1}', index + 1, frames.length)}</span>
          <button type="button" data-mm-next aria-label={t('Next')} onClick={() => move(1)}><Icon name="chevronRight" /></button>
        </div>
      </div>
      {!why && <div className="mm-options">
        <select data-mm-view aria-label={t('Movement demo') + ' · 3D'} value={view} onChange={e => setView(e.target.value)}>
          <option value="default">3D · {t('Default')}</option>
          <option value="front">{t('Front view')}</option>
          <option value="back">{t('Back view')}</option>
        </select>
        <select data-mm-speed aria-label={t('Speed')} value={speed} onChange={e => setSpeed(Number(e.target.value))}>
          {[.25, .5, 1].map(rate => <option value={rate} key={rate}>{t('Speed')} · {rate}×</option>)}
        </select>
      </div>}
    </div>
    {why === 'motion' && <p className="mm-demo-note">{t('Motion is off on this device, so the key position is shown instead.')}</p>}
    {why === 'webgl' && <p className="mm-demo-note">{t('This device cannot show the 3D movement, so the key position is shown instead.')}</p>}
    <p className="mm-demo-text" aria-live={playing ? 'off' : 'polite'}>{t(frame.note)}</p>
    {pattern === 'squat' && exerciseId !== '1197' && <p className="mm-demo-note">{t('Movement pattern example')} · {t('No equipment')}</p>}
  </section>
}

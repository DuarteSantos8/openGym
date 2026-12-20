import { useState } from 'react'
import Icon from '../components/Icon.jsx'

const moving = new Set(['notebook', 'calendar', 'rack', 'plates', 'treadmill', 'bands', 'mat', 'bag', 'journal', 'timer', 'profile'])

// The still and alternate pose share a camera. Request the pose only on intent.
// The label and hit area survive missing images, offline use and forced colors.
export function ObjectArt({ name, hero = false, pose = false, className = '' }) {
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const src = './station/' + name
  return <span className={'iv-object ' + className} data-object={name} aria-hidden="true">
    {failed ? <Icon name={hero ? 'dumbbell' : 'chevronRight'} /> : <>
      <img src={src + '.webp'} width={hero ? 896 : 384} height={hero ? 560 : 320}
        alt="" draggable="false" loading={hero ? 'eager' : 'lazy'} onError={() => setFailed(true)} />
      {pose && moving.has(name) && <img className="iv-pose" src={src + '-active.webp'}
        alt="" draggable="false" width="384" height="320" hidden={!ready}
        onLoad={() => setReady(true)} onError={() => setReady(false)} />}
    </>}
  </span>
}

export function useObjectPose(name) {
  const [pose, setPose] = useState(false)
  function prepare() {
    if (moving.has(name) && !pose && !document.documentElement.classList.contains('reduce-motion') &&
        !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) setPose(true)
  }
  return [pose, { onPointerEnter: prepare, onFocus: prepare }]
}

export function StationTile({ name, label, detail, className = '', ...props }) {
  const [pose, events] = useObjectPose(name)
  const toggle = props['aria-pressed'] !== undefined
  return <button type="button" {...props} data-station={name} className={'iv-tile ' + className}
    {...events}>
    <ObjectArt name={name} pose={pose} />
    <span className="iv-tile-text"><strong>{label}</strong>{detail && <span>{detail}</span>}</span>
    {(!toggle || props['aria-pressed']) && <Icon name={toggle ? 'check' : 'chevronRight'} className="iv-tile-mark" />}
  </button>
}

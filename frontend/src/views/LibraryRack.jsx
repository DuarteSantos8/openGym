import { memo, useEffect, useId, useRef } from 'react'
import { t } from '../lib/i18n.js'

// Original silhouettes. Each key is a single catalogue value, just like the Filters sheet.
const equipment = {
  dumbbell: (steel, rubber) => <g transform="rotate(-12 48 28)">
    <rect x="15" y="23" width="66" height="10" rx="4" fill={steel} />
    <path d="M40 24l-4 8m8-8-4 8m8-8-4 8m8-8-4 8m8-8-4 8m8-8-4 8" stroke="#343c3c" />
    {[10, 59].map(x => <g key={x} transform={`translate(${x} 11)`}>
      <path d="M1 9L7 0h16l5 9v16l-6 9H6l-5-9Z" fill={rubber} stroke="#adb6b4" />
      <path d="M12 1l-5 8v16l5 8" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M22 0l6 9v16l-6 9h-5l-6-9V9l6-9Z" fill="#222929" stroke="#858f90" />
      <ellipse cx="20" cy="17" rx="4" ry="7" fill={steel} />
    </g>)}
  </g>,
  barbell: (steel, rubber) => <>
    <rect x="1" y="23" width="94" height="7" rx="2" fill={steel} />
    <path d="M35 23v7m26-7v7" stroke="#262d30" strokeWidth="2" />
    {[0, 1].map(end => <g key={end} transform={end ? 'translate(96 0) scale(-1 1)' : undefined}>
      <rect x="8" y="15" width="6" height="23" rx="1" fill={steel} />
      <rect x="14" y="9" width="7" height="35" rx="2" fill={rubber} stroke="#909e9d" />
      <rect x="21" y="5" width="8" height="43" rx="2" fill={rubber} stroke="#b4c1bf" />
      <rect x="23" y="8" width="3" height="36" rx="1" fill="currentColor" />
    </g>)}
  </>,
  cable: (steel, rubber) => <>
    <path d="M31 48V12q0-6 6-6h24" fill="none" stroke={steel} strokeWidth="6" />
    <path d="M39 43V16a6 6 0 0 1 6-6h12a6 6 0 0 1 6 6v9" stroke="#a2afae" strokeWidth="2" fill="none" />
    <circle cx="57" cy="16" r="6" fill="#313a3b" stroke="#c3cecb" strokeWidth="2" />
    <circle cx="57" cy="16" r="2" fill="currentColor" />
    {[25, 31, 37, 43].map(y => <rect key={y} x="27" y={y} width="22" height="6" rx="1" fill={rubber} stroke="#949e9d" />)}
    <path d="M63 23L51 41h24Z" fill="none" stroke="#aeb8b7" strokeWidth="3" strokeLinejoin="round" />
    <rect x="53" y="38" width="20" height="6" rx="2" fill="currentColor" />
  </>,
  kettlebell: (steel, rubber) => <>
    <path d="M34 27C22-1 74-1 62 27" fill="none" stroke={steel} strokeWidth="8" />
    <path d="M37 49C15 32 34 20 48 20s33 12 11 29Z" fill={rubber} stroke="#a5afac" />
    <path d="M35 29q11-11 26 0" fill="none" stroke="currentColor" strokeWidth="3" />
    <ellipse cx="48" cy="38" rx="8" ry="6" fill="#1c2325" stroke="#7c8985" />
  </>,
  'body weight': steel => <>
    <circle cx="76" cy="12" r="7" fill={steel} />
    <path d="M7 46l6-9 26-12 14-6c8-5 16-4 16 1l-3 8-1 16 6 3v2H59l-1-15-1-7-16 7-23 6-4 9Z"
      stroke="#adbbb8" fill={steel} strokeLinejoin="round" />
    <path d="M32 28l10-5 5 10-13 4Z" fill="currentColor" />
  </>,
  'leverage machine': (steel, rubber) => <>
    <path d="M20 47h56m-20 0L43 19M30 47L41 7l31 10-9 13" fill="none" stroke={steel} strokeWidth="6" strokeLinejoin="round" />
    <rect x="36" y="13" width="8" height="23" rx="3" transform="rotate(-16 36 13)" fill={rubber} stroke="#aab4b1" />
    <rect x="42" y="34" width="21" height="6" rx="2" fill={rubber} stroke="#aab4b1" />
    <circle cx="30" cy="24" r="11" fill={rubber} stroke="#aab4b1" />
    <circle cx="30" cy="24" r="4" fill={steel} />
    <path d="M57 29h11" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
  </>,
}

const RackObject = memo(function RackObject({ name }) {
  const id = useId()
  return <svg className="iv-rack-object" viewBox="0 0 96 54" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id + 'steel'} x2="0" y2="1">
        <stop stopColor="#909e9b" /><stop offset=".26" stopColor="#f2fbf9" />
        <stop offset=".5" stopColor="#6f7b7b" /><stop offset=".8" stopColor="#adb9b8" />
        <stop offset="1" stopColor="#465455" />
      </linearGradient>
      <linearGradient id={id + 'rubber'} x2="0" y2="1">
        <stop stopColor="#788481" /><stop offset=".35" stopColor="#343d40" /><stop offset="1" stopColor="#111618" />
      </linearGradient>
    </defs>
    {equipment[name](`url(#${id}steel)`, `url(#${id}rubber)`)}
  </svg>
})

export default function LibraryRack({ options, active, onChange }) {
  const strip = useRef(null)
  const slots = Object.keys(equipment).filter(name => options.includes(name))
  useEffect(() => {
    // A choice made in Filters can be beyond the visible part of the shelf.
    const rack = strip.current
    const slot = rack?.querySelector('[aria-pressed="true"]')
    if (!slot) return
    // Relative offsets work for RTL's negative scrollLeft too. Never scroll the page.
    const bounds = rack.getBoundingClientRect()
    const item = slot.getBoundingClientRect()
    if (item.left < bounds.left) rack.scrollBy({ left: item.left - bounds.left })
    else if (item.right > bounds.right) rack.scrollBy({ left: item.right - bounds.right })
  }, [active])
  if (!slots.length) return null
  return <div ref={strip} className="iv-rack" role="group" aria-label={t('Equipment')}>
    {slots.map(name => <button type="button" key={name} aria-pressed={active === name}
      onClick={() => onChange(active === name ? '' : name)}>
      <RackObject name={name} />
      <span>{t(name)}</span>
    </button>)}
  </div>
}

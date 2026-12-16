import { useEffect, useRef } from 'react'
import { t } from '../lib/i18n.js'
import { lowMotion } from './motion.js'
import Icon from '../components/Icon.jsx'
import { recordKindsText } from '../components/SetRecord.jsx'

// A transient readout for the same records as the permanent row trophy. Focus
// mode has no visible set rows, so it also needs the spoken announcement.
export default function TrainingRecord({ record, onClear, focus }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    const timer = setTimeout(() => onClear(null), 3000)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let active = true
    let motion
    const stop = () => {
      active = false
      motion?.revert()
    }
    if (!lowMotion()) {
      reduced?.addEventListener?.('change', stop)
      import('gsap').then(({ gsap }) => {
        if (!active || lowMotion()) return
        motion = gsap.context(() => {
          gsap.timeline()
            .from(el, { y: -12, duration: 0.32, ease: 'power3.out' })
            .from('.icn', { scale: 0.7, rotate: -12, duration: 0.42, ease: 'back.out(2)' }, 0)
            .to(el, { y: -6, opacity: 0, duration: 0.25 }, 2.6)
        }, el)
      }).catch(() => { /* The static readout needs no animation chunk. */ })
    }
    return () => {
      clearTimeout(timer)
      reduced?.removeEventListener?.('change', stop)
      stop()
    }
  }, [record, onClear])
  return <div className="training-record" ref={ref} role={focus ? 'status' : undefined} aria-hidden={focus ? undefined : true}>
    <Icon name="trophy" />
    <div><strong>{t('Record!')}</strong><span>{recordKindsText(record.kinds, record.assisted)}</span></div>
  </div>
}

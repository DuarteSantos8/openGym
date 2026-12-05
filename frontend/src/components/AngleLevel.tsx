// A live level for setting the bench, a seat or a plank: the phone's own motion sensor draws a
// hand that rises from flat (0°) to upright (90°), so the incline can be read and matched without
// a separate inclinometer. Opened from the exercise's ⋯ menu (views/Workout.jsx).
//
// The reading is the angle between the screen and the floor (lib/bubble-level.ts), not a compass
// heading: lay the phone on the bench, along the incline, and the number is the bench's angle.
import { useEffect, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { t } from '../lib/i18n.js'
import { useUI } from '../store/useUI.js'
import { checkMotionPermission, isLevelSupported, watchLevel } from '../lib/bubble-level.ts'
import { Button as RawButton } from './ui.jsx'

// ui.jsx is still untyped JavaScript: give the one shape this sheet uses a type, so the
// component can be checked without pulling the whole UI kit into TypeScript first.
const Button = RawButton as ComponentType<{
  variant?: string
  onClick?: () => void
  children?: ReactNode
}>

// A device that never answers, or stops answering: desktop browsers expose the motion API but have
// no sensor behind it, and a sensor that goes quiet must not leave the last angle on screen.
const SILENT_MS = 2500
const TICKS = [0, 15, 30, 45, 60, 75, 90]

interface AngleLevelSheetProps {
  title: string
  close: () => void
}

export function AngleLevelSheet({ title, close }: AngleLevelSheetProps) {
  const supported = isLevelSupported()
  const [angle, setAngle] = useState<number | null>(null)
  const [silent, setSilent] = useState(false)

  useEffect(() => {
    if (!supported) return
    let timer: ReturnType<typeof setTimeout> | undefined
    // No reading for a while: clear the angle and say so. Reset after every usable reading, so a
    // sensor that stops mid-session is reported too, not only one that never answered.
    const silence = () => { setAngle(null); setSilent(true) }
    const heard = () => {
      setSilent(false)
      clearTimeout(timer)
      timer = setTimeout(silence, SILENT_MS)
    }
    const stop = watchLevel(deg => { setAngle(deg); heard() })
    timer = setTimeout(silence, SILENT_MS)
    return () => { stop(); clearTimeout(timer) }
  }, [supported])

  const deg = angle == null ? null : Math.round(angle)
  const flat = deg != null && deg <= 1

  return <>
    <h3>{title}</h3>
    <div className="small muted lvl-sub">{t('Angle and level')}</div>
    {supported
      ? <>
        <div className={'lvl-dial' + (flat ? ' is-flat' : '')} role="img" aria-label={deg == null ? t('Waiting for the sensor...') : `${deg}°`}>
          <div className="lvl-grid" aria-hidden="true">
            {TICKS.map(a => (
              <span key={a} className={'lvl-tick' + (a % 30 === 0 ? ' major' : '')} style={{ transform: `rotate(${-a}deg)` }}>
                <i />
              </span>
            ))}
          </div>
          <span className="lvl-hand" aria-hidden="true" style={{ transform: `rotate(${-(angle || 0)}deg)` }} />
          <span className="lvl-hub" aria-hidden="true" />
          <span className="lvl-zero" aria-hidden="true">0°</span>
          <span className="lvl-ninety" aria-hidden="true">90°</span>
          <div className="lvl-read">
            <span className="lvl-num">{deg == null ? '–' : deg}</span><span className="lvl-deg">°</span>
          </div>
        </div>
        <p className="lvl-hint">{flat ? t('Level') : t('Place the phone on the bench, along the incline.')}</p>
        {silent && <p className="lvl-hint dim">{t('No reading from the sensor. Try again.')}</p>}
      </>
      : <p className="lvl-hint dim">{t('No motion sensor on this device')}</p>}
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
    <div style={{ height: 8 }} />
  </>
}

/** Opens the level in a sheet, after asking for the sensor from the tap that got here. */
export async function angleLevelSheet(title: string): Promise<void> {
  if (!isLevelSupported()) {
    useUI.getState().toast(t('No motion sensor on this device'))
    return
  }
  const granted = await checkMotionPermission()
  if (!granted) {
    useUI.getState().toast(t('Allow motion sensors to use the level'))
    return
  }
  useUI.getState().openSheet((close: () => void) => <AngleLevelSheet title={title} close={close} />)
}

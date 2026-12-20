import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { isOn } from '../lib/modules.js'
import { t, tn } from '../lib/i18n.js'
import { effectiveRoutines } from '../lib/history.js'
import { todayISO } from '../lib/format.js'
import { startPickerSheet } from '../components/StartSheets.jsx'
import RecoveryHint from '../components/RecoveryHint.jsx'
import { stations, allowFilm, filmPosition } from '../lib/forge.js'
import './forge.css'

const labels = {
  '/plan':'Plan', '/library':'Exercise library', '/tools?repbuddy=1':'Video',
  '/stats':'Stats', '/history':'History', '/coach':'Coach', '/muscles':'Muscles',
  '/checkin':'Gym check-in', '/tools':'Tools',
}

function useQuery(query) {
  const [matches, set] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => set(media.matches)
    update()
    media.addListener(update)
    return () => media.removeListener(update)
  }, [query])
  return matches
}

function Film({ base, frame }) {
  const ref = useRef(null)
  const [failed, fail] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let id, last, start
    const move = () => {
      if (!Number.isFinite(el.duration)) return
      const target = filmPosition(frame) * Math.max(0, el.duration - .045)
      start = el.currentTime
      const tick = now => {
        if (!last) last = now
        const p = Math.min(1, (now - last) / 650)
        if (!el.seeking || p === 1) el.currentTime = start + (target - start) * p * p * (3 - 2*p)
        if (p < 1) id = requestAnimationFrame(tick)
      }
      id = requestAnimationFrame(tick)
    }
    if (el.readyState) move()
    else el.addEventListener('loadedmetadata', move)
    return () => {
      cancelAnimationFrame(id)
      el.removeEventListener('loadedmetadata', move)
    }
  }, [frame])
  return failed ? null : <video aria-hidden="true" muted playsInline preload="auto"
    poster={base+'.webp'} ref={ref} src={base+'.mp4'} onError={() => fail(true)} />
}

export default function Forge() {
  const S = useStore(s => s.S)
  const nav = useNavigate()
  const list = stations(isOn(S,'coach'), isOn(S,'checkin'))
  const [name, select] = useState(() => {
    try { return sessionStorage.getItem('iv_forge_station') || list[0].name } catch { return list[0].name }
  })
  const stage = useRef(null)
  function choose(item) {
    select(item.name)
    try { sessionStorage.setItem('iv_forge_station', item.name) } catch { /* optional */ }
    if (station.name === 'Gym floor') stage.current?.focus({preventScroll:true})
    if (stage.current?.getBoundingClientRect().bottom < 160) stage.current.scrollIntoView({block:'center'})
  }
  const station = list.find(x => x.name === name) || list[0]
  const portrait = useQuery('(max-aspect-ratio: 4/5)')
  const reduce = useQuery('(prefers-reduced-motion: reduce)')
  const [disabled, disable] = useState(() => {
    try { return localStorage.getItem('iv_forge_static') === '1' } catch { return false }
  })
  const base = import.meta.env.BASE_URL + 'forge/' + (portrait ? 'tall' : 'wide')
  const save = navigator.connection?.saveData
  const floor = station.name === 'Gym floor'
  const primary = station.frame && !floor ? station.links[0] : null
  const visit = to => nav(to, to.includes('repbuddy') ? {state:{fromRepBuddyLauncher:true}} : undefined)
  const routine = effectiveRoutines(S, todayISO()).map(r => r.name).join(' / ')
  return <section className="iv-forge" aria-label="IronVane Forge">
    <div className="iv-forge-stage" tabIndex={-1} ref={stage}>
      <img alt="" src={base + (station.frame ? '-' + Math.round(station.frame*100) : '') + '.webp'} />
      {allowFilm(S.active, reduce, save, disabled) && <Film key={base} base={base} frame={station.frame} />}
      <header>
        <button type="button" onClick={() => nav('/home',{replace:true})}>{t('Home')}</button>
        {!reduce && !save && !S.active && <button type="button" aria-pressed={!disabled}
          onClick={() => {
            disable(!disabled)
            try { localStorage.setItem('iv_forge_static', disabled ? '0' : '1') } catch { /* optional */ }
          }}>{t('Motion')} {disabled ? t('Off') : t('On')}</button>}
      </header>
      {floor && <div className="iv-forge-map">
        {list.filter(item => item.frame > 0 && item.frame < 1).map(item =>
          <button type="button" key={item.name} onClick={() => choose(item)}>
            <span aria-hidden="true">+</span> {t(item.name)}
          </button>)}
      </div>}
      <div className="iv-forge-caption">
        <strong>IRONVANE / FORGE</strong>
        <h1 aria-live="polite">{t(station.name)}</h1>
        {station.name === 'Overview' && !S.active && routine && <p>{routine}</p>}
        {station.name === 'Progress' && <p>{tn('{0} workout total', '{0} workouts total', S.workouts.length)}</p>}
        {primary ? <button className="iv-forge-start" type="button" data-destination={primary}
          onClick={() => visit(primary)}>{t(labels[primary])} <span aria-hidden="true">&rarr;</span></button> :
        <button className="iv-forge-start" type="button" onClick={() => S.active ? nav('/workout') : startPickerSheet()}>
          {S.active ? (S.active.editingWorkoutId ? t('Edit workout') : t('Resume workout')) : t('Start workout')}
        </button>}
      </div>
    </div>
    <nav aria-label={t('Explore')}>
      {list.map(item => <button key={item.name} type="button" aria-pressed={item === station}
        onClick={() => choose(item)}>{t(item.name)}</button>)}
    </nav>
    <div className="iv-forge-links">
      {station.links.filter(to => to !== primary).map(to => <button key={to} data-destination={to} type="button"
        onClick={() => visit(to)}>
        {t(labels[to])}<span aria-hidden="true"> ↗</span></button>)}
    </div>
    {!S.active && <a className="iv-forge-tour" href={import.meta.env.BASE_URL + 'forge/index.html'}>{t('Take a tour')}</a>}
    {station.name === 'Recovery' && isOn(S,'health') && <RecoveryHint S={S} />}
  </section>
}
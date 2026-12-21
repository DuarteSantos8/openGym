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
import { gsap } from 'gsap'
import { stationCopy, linkCopy } from '../lib/forge-copy.js'
import './forge.css'

// The motion preference of this browser, read live: another tab can turn it off (the storage
// event below) and the browser can turn the data saver on while this page is open.
const staticMotion = () => { try { return localStorage.getItem('iv_forge_static') === '1' } catch { return false } }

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
  // The error state is part of the effect's life: a video that fails takes its watcher and its
  // tween with it, or they keep running against a video that is no longer in the page.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let flight, id, disposed = false
    // The media clock, and the moment it last moved. The clock has to move while the station
    // is on its way: a request that stays pending stops it, and the station would never arrive.
    const stall = 3000
    // The start of the playback has a budget of its own. The media clock is not expected to
    // move before the playback begins: the browser may need a while to begin, and a start
    // that takes a while is not a media that stopped. This budget is the wait for a request
    // that never comes at all.
    const start = 8000
    let clock = -1, since = 0
    // Whether the playback has begun. The stall clock runs only then: the time before the
    // playback begins is the start's own, and it has its own budget.
    let began = false
    // The time the reader spent with the tab in the background. A tab the reader left is not
    // a media that stopped, so that time does not count toward the stall timeout.
    let away = 0
    // The moment the last frame ran. The frames are far apart when the tab is in the
    // background: the frame loop is throttled there, and the event that says so can be missed
    // before the first frame after the return. The gap in the frames themselves is the
    // evidence.
    let last = 0
    const visibility = () => {
      if (document.hidden) { away = performance.now(); return }
      if (!away) return
      // The stall clock starts again when the reader comes back: the time they spent away is
      // not the media's fault.
      since = performance.now()
      away = 0
    }
    document.addEventListener('visibilitychange', visibility)
    // The stall clock does not run while the tab is in the background.
    const ticking = () => {
      if (!document.hidden) return true
      since = performance.now()
      return false
    }
    // The frame that is running now, and the gap since the one before it.
    const frames = () => {
      const now = performance.now()
      const gap = last ? now - last : 0
      last = now
      // The reader is back and the event that says so has not been delivered yet: the tab
      // was in the background, and the time they spent away is not the media's fault. The
      // stall clock starts again.
      if (away && !document.hidden) { since = now; away = 0; return now }
      // The frames are far apart: the frame loop was not running, and the tab was in the
      // background. The event can be missed entirely, so the gap in the frames is what tells.
      // The gap is not stall time.
      if (gap > stall) since = now
      return now
    }
    const move = () => {
      if (!Number.isFinite(el.duration)) return
      const target = filmPosition(frame) * Math.max(0, el.duration - .045)
      const camera = { time: el.currentTime }
      const distance = Math.abs(camera.time - target)
      if (distance < .018) return
      // Reverse playback isn't portable. Seek the short GOP stream for reverse
      // trips and when the browser refuses inline playback.
      const scrub = () => {
        if (disposed) return
        // The seek has to land: a request that stays pending leaves the station on the frame
        // it came from, and the reader waits for ever. The watchdog is the one the forward
        // path has: the media clock has to move.
        clock = el.currentTime
        since = performance.now()
        // The tween is over. Its last write is the one that counts, and a media that was
        // seeking when the tween finished did not take it: the target is asked for again
        // when that seek lands.
        let done = false
        // The target has been asked for once more. A media that lands short of it again is
        // not going anywhere, and the watchdog is the one that says so.
        let asked = false
        const watchSeek = () => {
          if (disposed) return
          // The gap since the last frame is not stall time: the tab may have been in the
          // background.
          frames()
          // The tween is over and its final seek has landed: the media is where it was asked
          // to go, and the station is there. The media has to have finished seeking as well:
          // a currentTime that equals the target while the seek is still in flight means the
          // request was made, not that it was honoured, and the frame under the station is
          // still the one it came from.
          //
          // The tween has to be over first: an intermediate seek can land within the
          // tolerance while the tween is still running, and the tween's own last write is a
          // seek that has to land as well. Stopping here would leave that last write
          // unwatched, and a last write that never lands is the media that is not going
          // anywhere.
          if (done && !el.seeking && Math.abs(el.currentTime - target) < .018) return
          // The seek landed short of the target: the tween finished while the media was
          // seeking, so the target was never written. The final destination is kept, and the
          // rest of the distance is asked for now. The watchdog keeps running while the
          // retry is in flight: a retry that never lands is a media that is not going
          // anywhere, and the station falls back to the still frame.
          if (done && !asked && !el.seeking) {
            asked = true
            el.currentTime = target
          }
          // The seek is still pending, so the watchdog keeps running: a seek that never
          // lands is the media that is not going anywhere, and the station falls back to the
          // still frame.
          if (!ticking()) { id = requestAnimationFrame(watchSeek); return }
          if (el.currentTime !== clock) { clock = el.currentTime; since = performance.now() }
          else if (performance.now() - since > stall) { fail(true); return }
          id = requestAnimationFrame(watchSeek)
        }
        id = requestAnimationFrame(watchSeek)
        flight = gsap.to(camera, {
          time: target,
          duration: Math.min(3.4, .32 + distance * .74),
          ease: 'sine.inOut',
          onUpdate() {
            if (!el.seeking && Math.abs(el.currentTime - camera.time) > .016) el.currentTime = camera.time
          },
          // The last write only counts when the media is taking it: a media that is stuck in
          // a pending seek does not move because the script says so. A media that is still
          // seeking when the tween is over is asked for the target again when the seek
          // lands.
          onComplete() { done = true; if (!el.seeking) el.currentTime = target },
        })
      }
      if (target < camera.time) return scrub()
      // The last seek of the forward path: the media is paused on the frame of the station
      // and the final destination is written, so the frame under the station is the right
      // one. That write is a seek, and it has to land: a seek that never lands leaves the
      // frozen video over the station's still frame for ever, so the watchdog hands over to
      // it rather than stopping here.
      const watchFinal = () => {
        if (disposed) return
        // The gap since the last frame is not stall time: the tab may have been in the
        // background.
        frames()
        // The seek landed: the media is where it was asked to go, and the station is there.
        // The media has to have finished seeking as well: a currentTime that equals the
        // target while the seek is still in flight means the request was made, not that it
        // was honoured.
        if (!el.seeking && Math.abs(el.currentTime - target) < .018) return
        // The seek is still in flight, so the watchdog keeps running: a seek that never
        // lands is a media that is not going anywhere, and the still frame is the answer
        // then, the same one a media error gets.
        if (!ticking()) { id = requestAnimationFrame(watchFinal); return }
        if (el.currentTime !== clock) { clock = el.currentTime; since = performance.now() }
        else if (performance.now() - since > stall) { fail(true); return }
        id = requestAnimationFrame(watchFinal)
      }
      const watch = () => {
        if (disposed) return
        if (el.currentTime >= target - .012 || el.ended) {
          el.pause()
          el.currentTime = target
          clock = el.currentTime
          since = performance.now()
          id = requestAnimationFrame(watchFinal)
          return
        }
        // The gap since the last frame is not stall time: the tab may have been in the
        // background.
        frames()
        // The media clock has to move: a request that stays pending stops it, and the watcher
        // would keep asking for frames against a video that is not going anywhere. The still
        // frame is the answer then, the same one a media error gets. Before the playback
        // begins the clock is not expected to move at all, and the start has its own budget.
        if (!ticking()) { id = requestAnimationFrame(watch); return }
        if (el.currentTime !== clock) {
          // The media clock moved: the playback has begun, whatever the promise says, and the
          // stall clock runs from here.
          clock = el.currentTime
          since = performance.now()
          began = true
        } else if (performance.now() - since > (began ? stall : start)) {
          // The playback never began, or it began and the media stopped: the still frame is
          // the answer then, the same one a media error gets.
          fail(true)
          return
        }
        id = requestAnimationFrame(watch)
      }
      el.playbackRate = Math.max(1, Math.min(2, distance / 3))
      // The watchdog starts when the playback is asked for, not when the promise settles: a
      // play promise that stays pending never settles, and the station would wait over the
      // still frame for ever. The start has its own budget until then, because the media
      // clock is not expected to move before the playback begins.
      clock = el.currentTime
      since = performance.now()
      id = requestAnimationFrame(watch)
      el.play().then(() => {
        // The playback began: the browser says so, and the media clock has to move from now
        // on. A start that took a while is not a media that stopped.
        began = true
        since = performance.now()
      }, () => {
        // The browser refused to play: the scrub is the way back.
        cancelAnimationFrame(id)
        id = null
        scrub()
      })
    }
    if (el.readyState) move()
    else el.addEventListener('loadedmetadata', move)
    return () => {
      disposed = true
      cancelAnimationFrame(id)
      el.pause()
      flight?.kill()
      el.removeEventListener('loadedmetadata', move)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [frame, failed])
  return failed ? null : <video aria-hidden="true" muted playsInline preload="auto"
    poster={base+'.webp'} ref={ref} src={base+'.mp4'} onError={() => fail(true)} />
}

export default function Forge() {
  const S = useStore(s => s.S)
  const nav = useNavigate()
  // The stations are the same for every profile: there is no Coach station, because the Coach
  // is gone from the app and /coach is not a route (lib/forge.js). Only the gym check-in
  // follows a module, the same way it does everywhere else in the app.
  const list = stations(isOn(S,'checkin'))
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
  // The data saver and the motion preference are read live, not once per mount: the browser can
  // turn the data saver on while this page is open, and the motion switch is written to
  // localStorage, which another tab can change. A video that must not play is taken out of the
  // page, so it stops loading and seeking.
  const [save, setSave] = useState(() => !!navigator.connection?.saveData)
  const [disabled, disable] = useState(() => staticMotion())
  useEffect(() => {
    const c = navigator.connection
    if (!c?.addEventListener) return
    const update = () => setSave(!!c.saveData)
    c.addEventListener('change', update)
    return () => c.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    const onStorage = e => { if (e.key === null || e.key === 'iv_forge_static') disable(staticMotion()) }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const base = import.meta.env.BASE_URL + 'forge/' + (portrait ? 'tall' : 'wide')
  const stationNames = stationCopy(), linkLabels = linkCopy()
  const floor = station.name === 'Gym floor'
  const motion = allowFilm(S.active, reduce, save, disabled)
  useEffect(() => {
    if (!motion) return
    const ctx = gsap.context(() => {
      gsap.from('.iv-forge-caption > *', {
        y: 18, opacity: 0, stagger: .055, duration: .47, ease: 'power3.out', clearProps: 'transform,opacity',
      })
      if (floor) gsap.from('.iv-forge-map button', {
        scale: .85, opacity: 0, stagger: .05, duration: .35, delay: .16, clearProps: 'transform,opacity',
      })
    }, stage)
    return () => ctx.revert()
  }, [motion, station.name, floor])
  const primary = station.frame && !floor ? station.links[0] : null
  const visit = to => nav(to, to.includes('repbuddy') ? {state:{fromRepBuddyLauncher:true}} : undefined)
  const routine = effectiveRoutines(S, todayISO()).map(r => r.name).join(' / ')
  return <section className="iv-forge" aria-label={t('IronVane Forge')}>
    <div className="iv-forge-stage" tabIndex={-1} ref={stage}>
      <img alt="" src={base + (station.frame ? '-' + Math.round(station.frame*100) : '') + '.webp'} />
      {motion && <Film key={base} base={base} frame={station.frame} />}
      <header>
        <button type="button" onClick={() => nav('/home',{replace:true})}>{t('Home')}</button>
        {!reduce && !save && !S.active && <button type="button" aria-pressed={!disabled}
          onClick={() => {
            const next = !disabled
            disable(next)
            try { localStorage.setItem('iv_forge_static', next ? '1' : '0') } catch { /* optional */ }
          }}>{t('Motion')} {disabled ? t('Off') : t('On')}</button>}
      </header>
      {floor && <div className="iv-forge-map">
        {list.filter(item => item.frame > 0 && item.frame < 1).map(item =>
          <button type="button" key={item.name} onClick={() => choose(item)}>
            <span aria-hidden="true">+</span> {stationNames[item.name]}
          </button>)}
      </div>}
      <div className="iv-forge-caption">
        <strong>IRONVANE / FORGE</strong>
        <h1 aria-live="polite">{stationNames[station.name]}</h1>
        {station.name === 'Overview' && !S.active && routine && <p>{routine}</p>}
        {station.name === 'Progress' && <p>{tn('{0} workout total', '{0} workouts total', S.workouts.length)}</p>}
        {primary ? <button className="iv-forge-start" type="button" data-destination={primary}
          onClick={() => visit(primary)}>{linkLabels[primary]} <span aria-hidden="true">&rarr;</span></button> :
        <button className="iv-forge-start" type="button" onClick={() => S.active ? nav('/workout') : startPickerSheet()}>
          {S.active ? (S.active.editingWorkoutId ? t('Edit workout') : t('Resume workout')) : t('Start workout')}
        </button>}
      </div>
    </div>
    <nav aria-label={t('Explore')}>
      {list.map(item => <button key={item.name} type="button" aria-pressed={item === station}
        onClick={() => choose(item)}>{stationNames[item.name]}</button>)}
    </nav>
    <div className="iv-forge-links">
      {station.links.filter(to => to !== primary).map(to => <button key={to} data-destination={to} type="button"
        onClick={() => visit(to)}>
        {linkLabels[to]}<span aria-hidden="true"> ↗</span></button>)}
    </div>
    {!S.active && <a className="iv-forge-tour" href={import.meta.env.BASE_URL + 'forge/index.html'}>{t('Take a tour')}</a>}
    {station.name === 'Recovery' && isOn(S,'health') && <RecoveryHint S={S} />}
  </section>
}
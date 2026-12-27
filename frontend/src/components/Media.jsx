import { useEffect, useRef, useState } from 'react'
import { imgSrc, gifSrc, isVideoSrc, isCustomEx, figureOf, mediaSourceOf } from '../lib/exercises.ts'
import { MOBILE } from '../lib/mobile.js'
import { useStore } from '../store/useStore.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { exerciseNameText } from '../lib/format.ts'
import Icon from './Icon.jsx'
import CustomMedia, { CustomThumb, LinkCard } from './CustomMedia.jsx'
import { youtubePart, youtubeLinks } from '../lib/youtube.js'
import { useAnimSources } from './Animations.jsx'
import { OwnMediaFlip } from './OwnExerciseMedia.jsx'
import { exMediaOf } from '../lib/ex-media.js'
import { reducedMotion } from '../lib/seasonal.js'

// Your own photo or video on this built-in exercise (lib/ex-media.js), or null. The raw entry is
// selected, then read, so the store hands back the same value until it changes.
function useOwnMedia(ex) {
  const id = ex && !isCustomEx(ex) ? ex.id : null
  const entry = useStore(s => (id ? s.S.exMedia?.[id] : undefined))
  return id && entry ? exMediaOf({ exMedia: { [id]: entry } }, id) : null
}

// An exercise's picture, wherever one shows. A custom exercise goes to CustomMedia.jsx — its own
// photo, GIF, video or link, from the local media store — and never through imgSrc/gifSrc, which
// name files of the shipped dataset (a stray img/gif on a custom exercise, written by a fork, is
// ignored). The one exception is a copy of a catalogue exercise with no picture of its own: it
// names that exercise in `mediaFrom` and shows the shipped files of that exercise as they are
// (lib/exercises.ts mediaSourceOf). The split is by component, not by branch, so each side keeps its own hooks in order.
// `expand` ({ on, toggle }): a picture that starts small and grows on a tap, where something else on
// the sheet comes first (an exercise's settings).
export default function Media(props) {
  const p = props.expand ? { ...props, compact: !props.expand.on } : props
  const size = useStore(s => s.S.gifSize)
  const custom = isCustomEx(p.ex)
  const own = useOwnMedia(p.ex)
  const links = youtubeLinks(p.notes).filter(url => !custom || youtubePart(url) !== youtubePart(p.ex?.url))
  // Yours or the animation, whichever the exercise shows first, with a switch on the picture.
  const flip = own && p.ex?.gif ? <OwnMediaFlip exId={p.ex.id} showing={own.show} /> : null
  // A custom copy of a catalogue exercise (lib/exercise-copy.ts) shows that exercise's animation.
  const borrowed = custom ? mediaSourceOf(p.ex) : null
  return <>
    {borrowed ? <BuiltinMedia {...p} ex={borrowed} sayAs={p.sayAs || exerciseNameText(p.ex)} />
      : custom ? <CustomMedia {...p} />
      : own && (own.show === 'own' || !p.ex?.gif)
        ? <div className="own-wrap"><CustomMedia {...p} ex={{ ...p.ex, custom: true, media: own.m, url: undefined }} />{flip}</div>
        : own ? <div className="own-wrap"><BuiltinMedia {...p} />{flip}</div> : <BuiltinMedia {...p} />}
    {(!p.minimizable || size !== 'off') && links.map(url => <LinkCard key={url} url={url} compact={props.compact} mini={p.minimizable && size === 'mini'} />)}
  </>
}

// Big autoplaying animation; tap pauses video clips on the current frame or toggles GIFs to the
// still frame. `compact` shrinks it (superset cards).
// `minimizable` (workout view) adds a persistent minimize/expand control so the animation stops
// eating the screen; the chosen size is saved to settings and carries across exercises and
// future workouts (issue #12). Settings can also turn workout media off entirely
// (gifSize 'off') — then nothing renders here and the exercise card closes up, exactly like
// an exercise without media. Any other/legacy value behaves as 'full'.
function BuiltinMedia({ ex, id, compact, minimizable, sayAs, expand }) {
  // Opens on the still when the system asks for reduced motion; a tap still plays it.
  const [playing, setPlaying] = useState(() => !reducedMotion())
  // 'gif' → the animation failed, the still is showing; 'all' → the still failed too. Media is
  // fetched from wherever the build points (a mount, a CDN): a dropped connection, an expired
  // session on a gated instance or a CDN hiccup used to leave the browser's broken-image glyph
  // on a white block. Now the still stands in for the animation, a neutral tile stands in for
  // both, and a tap tries again — no text, so nothing new to translate.
  const [failed, setFailed] = useState(null)
  const gifSize = useStore(s => s.S.gifSize)
  const body = useStore(s => figureOf(s.S))
  const update = useStore(s => s.update)
  // In the store apps the animation may come from a downloaded pack at the chosen quality
  // (Settings → Animation quality, components/Animations.jsx): the sources are the best file
  // first and the built-in one last, and one that will not load hands over to the next before the
  // still is shown. 'Still only' asks for no animation at all. Elsewhere: the built-in file.
  const anim = useAnimSources(ex, body)
  const sourcesKey = anim.sources.join('|')
  const [tried, setTried] = useState({ key: sourcesKey, i: 0 })
  const at = tried.key === sourcesKey ? tried.i : 0
  const gif = anim.sources[Math.min(at, Math.max(0, anim.sources.length - 1))] || gifSrc(ex, body)
  const clip = ex.gif && isVideoSrc(gif) ? gif : null
  const clipSrc = useClipInMemory(clip)
  const mini = minimizable && gifSize === 'mini'
  const small = mini || (!!expand && !expand.on)
  const hidden = !ex.gif || (minimizable && gifSize === 'off')
  const hasClip = !hidden && failed == null && !anim.still && Boolean(clip && clipSrc)
  const videoRef = useRef(null)
  useEffect(() => {
    const el = videoRef.current
    if (!hasClip || !el) return
    if (playing) delete el.dataset.paused   // autoplayClip below starts it, or onTap did
    else {
      el.dataset.paused = '1'
      el.pause?.()
    }
  }, [hasClip, playing, clipSrc])
  useEffect(() => {
    const el = videoRef.current
    if (!hasClip || !el) return
    // A refused autoplay (iOS Low Power Mode, a strict browser) leaves the clip on its first
    // frame: say "tap to play" then, so the next tap starts it inside the gesture (onTap).
    return autoplayClip(el, () => setPlaying(false))
  }, [hasClip, clipSrc])
  if (hidden) return null
  const toggleSize = e => { e.stopPropagation(); if (expand) expand.toggle(); else update(s => { s.gifSize = mini ? 'full' : 'mini' }) }
  const showGif = playing && failed == null && !anim.still
  const showingAnim = failed == null && !anim.still && (hasClip || playing)
  const onError = () => {
    if (showingAnim && at < anim.sources.length - 1) { setTried({ key: sourcesKey, i: at + 1 }); return }
    setFailed(showingAnim ? 'gif' : 'all')
  }
  const onTap = () => {
    if (expand && !expand.on) { expand.toggle(); return }
    if (failed) { setFailed(null); setPlaying(true); setTried({ key: sourcesKey, i: 0 }); return }
    if (anim.still) return
    // Start the clip here, inside the tap: WebKit lets a muted video play from a user gesture even
    // where it refuses autoplay, and the effect above runs after the gesture is over (Discord,
    // "tap to play does nothing on iPhone").
    const el = videoRef.current
    if (!playing && hasClip && el) { delete el.dataset.paused; autoplayMuted(el) }
    setPlaying(p => !p)
  }
  // `cat`: the catalogue's own picture, which Dark animations may draw inverted (index.css).
  return (
    <div className={'exmedia cat' + (compact ? ' compact' : '') + (mini ? ' mini' : '') + (minimizable ? ' wk' : '') + (failed === 'all' ? ' broken' : '')} id={id} onClick={onTap}>
      {failed === 'all'
        ? <div className="exmedia-x"><Icon name="dumbbell" /></div>
        : hasClip
          // No poster: Android's WebView went back to it at every loop and stalled there (the
          // still below stands in while the clip is read, so nothing is lost without it).
          // No autoPlay either: the browser would start clips autoplayClip holds back. An iPhone
          // draws nothing of a clip that never played, so the still is its background till then.
          ? <video ref={videoRef} className="catvid" src={clipSrc} muted loop playsInline disablePictureInPicture
              style={ex.img ? { backgroundImage: `url(${JSON.stringify(imgSrc(ex, body))})` } : undefined}
              aria-label={exerciseNameFor(ex)} onError={onError} />
          : showGif && clip
            // the phone app is still reading the clip into memory: the still holds its place
            ? <img decoding="async" draggable={false} src={imgSrc(ex, body)} alt={exerciseNameFor(ex)} />
          : <img decoding="async" draggable={false} src={showGif ? gif : imgSrc(ex, body)} alt={exerciseNameFor(ex)} onError={onError} />}
      {/* Both on one row, and one above the other when the words do not fit beside each other. */}
      <div className="gifbar">
        {(minimizable || expand) && (
          // "Barbell Curl: Minimize" for a screen reader: the workout's header has a Minimize of its
          // own, and a superset or a list view has one of these per exercise (P4).
          <button className="giftoggle" aria-label={nameIn(sayAs || exerciseNameText(ex), small ? t('Expand') : t('Minimize'))} onClick={toggleSize}>
            <Icon name={small ? 'expand' : 'minimize'} />{small ? t('Expand') : t('Minimize')}
          </button>
        )}
        {!small && !failed && !anim.still && (
          // A button for a screen reader and the keyboard too: the whole media area is the tap target.
          <span className="gifhint" role="button" tabIndex={0} aria-label={playing ? t('Pause animation') : t('Play animation')}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTap() } }}>
            <Icon name={playing ? 'pause' : 'play'} />{playing ? t('tap to pause') : t('tap to play')}
          </span>
        )}
      </div>
    </div>
  )
}

// In the phone app the clips come out of the app package through Capacitor's local server, which
// answers every seek with a fresh, slow read: each loop jumped back to 0 and sat there for one to
// five seconds, and users saw "slow and buggy" animations (the web, with its HTTP cache, never
// did). So the app reads a clip into memory once (20-40 KB) and plays it from there; the last few
// stay, so reopening an exercise is instant. The web keeps its URL and the browser's cache.
const MEMORY_CLIPS = 30
const clipCache = new Map()          // src -> object URL, oldest first
const clipLoads = new Map()          // src -> pending promise
function loadClip(src) {
  if (clipCache.has(src)) {
    const url = clipCache.get(src)
    clipCache.delete(src); clipCache.set(src, url)   // most recently used last
    return Promise.resolve(url)
  }
  if (!clipLoads.has(src)) {
    clipLoads.set(src, fetch(src)
      .then(r => (r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(blob => {
        const url = URL.createObjectURL(blob)
        clipCache.set(src, url)
        while (clipCache.size > MEMORY_CLIPS) {
          const [old, oldUrl] = clipCache.entries().next().value
          clipCache.delete(old); URL.revokeObjectURL(oldUrl)
        }
        return url
      })
      .finally(() => clipLoads.delete(src)))
  }
  return clipLoads.get(src)
}

export function useClipInMemory(src, inApp = MOBILE) {
  const [url, setUrl] = useState(() => (src && inApp ? clipCache.get(src) || null : src))
  useEffect(() => {
    if (!src || !inApp) { setUrl(src); return }
    let alive = true
    setUrl(clipCache.get(src) || null)
    // A read that fails falls back to the URL itself: playing slowly beats not playing.
    loadClip(src).then(u => { if (alive) setUrl(u) }, () => { if (alive) setUrl(src) })
    return () => { alive = false }
  }, [src, inApp])
  return url
}

// React sets `muted` as a property only, never as the attribute, and Android's WebView (the phone
// app) allows autoplay only for a video that carries the attribute: the loop sat on its first frame
// there while every desktop browser played it. Set it before the first frame and start playback
// ourselves; a refusal leaves the still showing, which a tap can still start.
export function autoplayMuted(el) {
  if (!el) return
  el.muted = true
  el.defaultMuted = true
  el.setAttribute('muted', '')
  const p = el.play?.()
  if (p && typeof p.catch === 'function') p.catch(() => {})
  return p
}

// An exercise's clip plays while it is on screen. Each one used to loop for as long as it was
// mounted: in the List layout every exercise of the workout has one, and five clips nobody could
// see decoded ~28 frames a second each (headless Chrome, synthetic clips). One observer for all of
// them pauses a clip that scrolls out of view and starts it again just before it comes back.
// No clip starts while the page scrolls (#2258): a chip tap flies past every exercise in between,
// and each one woke its decoder for a few frames. One that already plays keeps playing.
// Without IntersectionObserver (old browsers, tests) the clips simply loop.
const SCROLL_REST_MS = 120
const clips = new Map()              // video -> { seen, onRefused }
let clipObserver = null
let scrollRest = null                // the timer that runs out once the page is still
const startClip = v => {
  const clip = clips.get(v)
  if (scrollRest || !clip?.seen || v.dataset?.paused || v.paused === false) return
  playOr(v, clip.onRefused)
}
const startWhenStill = () => {
  if (!clips.size) return
  clearTimeout(scrollRest)
  scrollRest = setTimeout(() => { scrollRest = null; for (const v of clips.keys()) startClip(v) }, SCROLL_REST_MS)
}
const clipsInView = () => {
  if (clipObserver) return clipObserver
  window.addEventListener('scroll', startWhenStill, { passive: true, capture: true })
  // Back from the background, where a phone may have paused them.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) startWhenStill() })
  return (clipObserver = new IntersectionObserver(entries => {
    for (const e of entries) {
      const clip = clips.get(e.target)
      if (!clip) continue
      clip.seen = e.isIntersecting
      if (clip.seen) startClip(e.target)
      else e.target.pause?.()
    }
  }, { rootMargin: '100px 0px' }))
}
const playOr = (el, onRefused) => {
  const p = autoplayMuted(el)
  if (p && typeof p.catch === 'function') p.catch(e => { if (e?.name === 'NotAllowedError' && el.paused) onRefused?.() })
}
export function autoplayClip(el, onRefused) {
  if (!el) return
  if (typeof IntersectionObserver === 'undefined') { if (!el.dataset?.paused) playOr(el, onRefused); return }
  const io = clipsInView()
  clips.set(el, { seen: false, onRefused })
  io.observe(el)
  return () => { clips.delete(el); io.unobserve(el) }
}

// A still that will not load (offline and never cached, a lapsed session on a gated instance, a
// CDN hiccup) gets the same neutral tile as an exercise without media, instead of the browser's
// broken-image glyph in a list of them (#281). The failure is remembered per image, so a list
// that re-renders does not ask again; a new exercise in the same slot tries its own.
export function Thumb(p) {
  const own = useOwnMedia(p.ex)
  if (own && own.show === 'own') return <CustomThumb ex={{ custom: true, media: own.m }} />
  if (!isCustomEx(p.ex)) return <BuiltinThumb {...p} />
  const borrowed = mediaSourceOf(p.ex)
  return borrowed ? <BuiltinThumb {...p} ex={borrowed} /> : <CustomThumb {...p} />
}
function BuiltinThumb({ ex }) {
  const body = useStore(s => figureOf(s.S))
  const src = ex.img ? imgSrc(ex, body) : null
  const [broken, setBroken] = useState(null)
  if (!src || broken === src) return <div className="thumb thumb-x"><Icon name="dumbbell" /></div>
  // `cat`: a catalogue picture, which Dark animations may draw inverted (index.css).
  return <img className="thumb cat" loading="lazy" decoding="async" draggable={false} src={src} alt="" onError={() => setBroken(src)} />
}

import { useEffect, useRef, useState } from 'react'
import { imgSrc, gifSrc, isVideoSrc, isCustomEx, figureOf } from '../lib/exercises.js'
import { useStore } from '../store/useStore.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { exerciseNameText } from '../lib/format.js'
import TechniquePlayer from './TechniquePlayer.jsx'
import Icon from './Icon.jsx'
import CustomMedia, { CustomThumb, LinkCard } from './CustomMedia.jsx'
import { youtubeId, youtubeLinks } from '../lib/youtube.js'
import { OwnMediaFlip } from './OwnExerciseMedia.jsx'
import { exMediaOf } from '../lib/ex-media.js'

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
// ignored). The split is by component, not by branch, so each side keeps its own hooks in order.
export default function Media(p) {
  const size = useStore(s => s.S.gifSize)
  const custom = isCustomEx(p.ex)
  const own = useOwnMedia(p.ex)
  const links = youtubeLinks(p.notes).filter(url => !custom || youtubeId(url) !== youtubeId(p.ex?.url))
  // Yours or the animation, whichever the exercise shows first, with a switch on the picture.
  // `noFlip`: the exercise sheet has its own switch above the picture.
  const flip = own && p.ex?.gif && !p.noFlip ? <OwnMediaFlip exId={p.ex.id} showing={own.show} /> : null
  return <>
    {custom ? <CustomMedia {...p} />
      : own && (own.show === 'own' || !p.ex?.gif)
        ? <div className="own-wrap"><CustomMedia {...p} ex={{ ...p.ex, custom: true, media: own.m, url: undefined }} />{flip}</div>
        : own ? <div className="own-wrap"><BuiltinMedia {...p} />{flip}</div> : <BuiltinMedia {...p} />}
    {(!p.minimizable || size !== 'off') && links.map(url => <LinkCard key={url} url={url} compact={p.compact} mini={p.minimizable && size === 'mini'} />)}
  </>
}

// Big autoplaying animation; tap toggles to the still frame. `compact` shrinks it (superset cards).
// `minimizable` (workout view) adds a persistent minimize/expand control so the animation stops
// eating the screen; the chosen size is saved to settings and carries across exercises and
// future workouts (issue #12). Settings can also turn workout media off entirely
// (gifSize 'off') — then nothing renders here and the exercise card closes up, exactly like
// an exercise without media. Any other/legacy value behaves as 'full'.
const prefersStill = () => !!(document.documentElement.classList.contains('reduce-motion') ||
  window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || navigator.connection?.saveData)

function BuiltinMedia({ ex, id, compact, minimizable, sayAs, detail }) {
  const [playing, setPlaying] = useState(() => !prefersStill())
  // 'gif' → the animation failed, the still is showing; 'all' → the still failed too. Media is
  // fetched from wherever the build points (a mount, a CDN): a dropped connection, an expired
  // session on a gated instance or a CDN hiccup used to leave the browser's broken-image glyph
  // on a white block. Now the still stands in for the animation, a neutral tile stands in for
  // both, and a tap tries again — no text, so nothing new to translate.
  const [clipFailed, setClipFailed] = useState(false)
  const [stillFailed, setStillFailed] = useState(false)
  const gifSize = useStore(s => s.S.gifSize)
  const body = useStore(s => figureOf(s.S))
  const update = useStore(s => s.update)
  const gif = gifSrc(ex, body)
  const clip = ex.gif && isVideoSrc(gif) ? gif : null
  const tile = useRef(null)
  const [near, setNear] = useState(() => !minimizable || typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const connection = navigator.connection
    const pauseIfStill = () => { if (prefersStill()) setPlaying(false) }
    media?.addEventListener?.('change', pauseIfStill)
    connection?.addEventListener?.('change', pauseIfStill)
    // The app's own reduce-motion toggle flips a class without firing matchMedia.
    const root = document.documentElement
    const mo = typeof MutationObserver === 'function' && new MutationObserver(pauseIfStill)
    mo?.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => {
      media?.removeEventListener?.('change', pauseIfStill)
      connection?.removeEventListener?.('change', pauseIfStill)
      mo?.disconnect()
    }
  }, [])
  useEffect(() => {
    const target = tile.current
    if (!target || !minimizable || typeof IntersectionObserver !== 'function') return
    const io = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: '100px 0px' })
    io.observe(target)
    return () => io.disconnect()
  }, [minimizable, gifSize, ex.id])
  if (!ex.gif) return null
  if (minimizable && gifSize === 'off') return null
  const mini = minimizable && gifSize === 'mini'
  const toggleSize = e => { e.stopPropagation(); update(s => { s.gifSize = mini ? 'full' : 'mini' }) }
  const showGif = near && playing && !clipFailed
  const failed = !showGif && stillFailed ? 'all' : clipFailed ? 'gif' : null
  const onError = () => showGif ? setClipFailed(true) : setStillFailed(true)
  const onTap = () => {
    if (failed) { setClipFailed(false); setStillFailed(false); setNear(true); setPlaying(true); return }
    if (!near) { setNear(true); setPlaying(true); return }
    setPlaying(p => !p)
  }
  if (detail && clip && !failed) return <TechniquePlayer key={clip} ex={ex} stock src={clip}
    poster={imgSrc(ex, body)} w={180} h={180} onError={() => setClipFailed(true)} />
  return (
    <div ref={tile} className={'exmedia iv-stock' + (compact ? ' compact' : '') + (mini ? ' mini' : '') + (failed === 'all' ? ' broken' : '')} id={id}>
      {failed === 'all'
        ? <div className="exmedia-x"><Icon name="dumbbell" /></div>
        : showGif && clip
          // No poster: Android's WebView went back to it at every loop and stalled there (the
          // still above stands in while the clip loads, so nothing is lost without it).
          ? <video ref={autoplayClip} className="catvid" src={clip} autoPlay muted loop playsInline disablePictureInPicture
              aria-label={exerciseNameFor(ex)} onError={onError} />
          : <img loading="lazy" decoding="async" draggable={false} src={showGif ? gif : imgSrc(ex, body)} alt={exerciseNameFor(ex)} onError={onError} />}
      <button type="button" className="iv-stock-hit" onClick={onTap}
        aria-label={nameIn(sayAs || exerciseNameText(ex), failed ? t('Retry') : near && playing ? t('Pause') : t('Play'))} />
      {minimizable && (
        // "Barbell Curl: Minimize" for a screen reader: the workout's header has a Minimize of its
        // own, and a superset or a list view has one of these per exercise (P4).
        <button className="giftoggle" aria-label={nameIn(sayAs || exerciseNameText(ex), mini ? t('Expand') : t('Minimize'))} onClick={toggleSize}>
          <Icon name={mini ? 'expand' : 'minimize'} />{mini ? t('Expand') : t('Minimize')}
        </button>
      )}
      {failed && <span className="gifhint" aria-hidden="true"><Icon name="reset" />{t('Retry')}</span>}
      {!mini && !failed && near && (
        <span className="gifhint" aria-hidden="true">
          <Icon name={playing ? 'pause' : 'play'} />{playing ? t('tap to pause') : t('tap to play')}
        </span>
      )}
    </div>
  )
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
}

// An exercise's clip plays while it is on screen. Each one used to loop for as long as it was
// mounted: in the List layout every exercise of the workout has one, and five clips nobody could
// see decoded ~28 frames a second each (headless Chrome, synthetic clips). One observer for all of
// them pauses a clip that scrolls out of view and starts it again just before it comes back.
// Without IntersectionObserver (old browsers, tests) the clips simply loop as before.
let clipObserver = null
const clipsInView = () => clipObserver || (clipObserver = new IntersectionObserver(entries => {
  for (const e of entries) {
    const v = e.target
    if (e.isIntersecting) { const p = v.play?.(); if (p && typeof p.catch === 'function') p.catch(() => {}) }
    else v.pause?.()
  }
}, { rootMargin: '100px 0px' }))
export function autoplayClip(el) {
  autoplayMuted(el)
  if (!el || typeof IntersectionObserver === 'undefined') return
  const io = clipsInView()
  io.observe(el)
  return () => io.unobserve(el)
}

// A still that will not load (offline and never cached, a lapsed session on a gated instance, a
// CDN hiccup) gets the same neutral tile as an exercise without media, instead of the browser's
// broken-image glyph in a list of them (#281). The failure is remembered per image, so a list
// that re-renders does not ask again; a new exercise in the same slot tries its own.
export function Thumb(p) {
  const own = useOwnMedia(p.ex)
  if (own && own.show === 'own') return <CustomThumb ex={{ custom: true, media: own.m }} />
  return isCustomEx(p.ex) ? <CustomThumb {...p} /> : <BuiltinThumb {...p} />
}
function BuiltinThumb({ ex }) {
  const body = useStore(s => figureOf(s.S))
  const src = ex.img ? imgSrc(ex, body) : null
  const [broken, setBroken] = useState(null)
  if (!src || broken === src) return <div className="thumb thumb-x"><Icon name="dumbbell" /></div>
  return <img className="thumb" loading="lazy" decoding="async" draggable={false} src={src} alt="" onError={() => setBroken(src)} />
}

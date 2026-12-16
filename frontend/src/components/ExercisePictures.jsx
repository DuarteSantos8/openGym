import { useEffect, useMemo, useState } from 'react'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { isCustomEx } from '../lib/exercises.js'
import { loadPictureIndex, mediaFor, pictureSrc, posterSrc, licenseOf, videoChoices } from '../lib/exercise-pictures.js'
import { pilotClip } from '../lib/visual-pilot.js'
import TechniquePlayer from './TechniquePlayer.jsx'
import Icon from './Icon.jsx'
import './exercise-pictures.css'

// "How to do it" under the animation on the exercise sheet: the best demonstration video when there
// is one, photo sequences of the whole movement, then pictures as numbered steps. Every file is free
// to share and shows its author, licence and source. Shows nothing when the exercise has none, so most
// sheets look exactly as before. `load` is injectable for tests.
const POSE = { start: 'Start position', end: 'End position' }

function Credit({ p }) {
  const lic = licenseOf(p)
  return <>
    {p.author} · <a href={lic.url} target="_blank" rel="noopener noreferrer">{lic.name}</a>
    {' · '}<a href={p.source} target="_blank" rel="noopener noreferrer">{t('source')}</a>
  </>
}

// The exercise's demonstration media, or null while it loads or when it has none. The exercise
// sheet's picture switch (sheets.jsx, ExerciseMediaSwitch) asks for it to know which of Video and
// Steps to offer.
export function useDemoMedia(ex, load = loadPictureIndex, pending = null) {
  const id = ex && !isCustomEx(ex) ? ex.id : null
  const [result, setResult] = useState(null)
  useEffect(() => {
    let live = true
    if (!id) return undefined
    const finish = media => { if (live) setResult({ id, media }) }
    load().then(index => finish(mediaFor(index, id)), () => finish(null))
    return () => { live = false }
  }, [id, load])
  if (!id) return null
  if (result?.id !== id) return pending
  const media = result.media
  return media && (media.video || media.sequences.length || media.steps.length) ? media : null
}

function Demonstration({ ex, media }) {
  const choices = useMemo(() => videoChoices(media), [media])
  const [attempt, setAttempt] = useState(0)
  const [restoreFocus, setRestoreFocus] = useState(false)
  const clip = choices[attempt]
  const current = clip || choices.at(-1) || media.video
  const pilot = pilotClip(ex.id, current)
  return <figure className="expics-video">
    {attempt > 0 && clip && <div className="small" role="status">{t('Could not load')} · {t('Play')} · {clip.w} × {clip.h}</div>}
    {clip ? <TechniquePlayer key={pictureSrc(clip)} ex={ex} src={pictureSrc(clip)} poster={posterSrc(clip)}
      w={clip.w} h={clip.h} fps={pilot ? 30 : undefined} restoreFocus={restoreFocus}
      onError={focused => { setRestoreFocus(focused); setAttempt(attempt + 1) }} />
      : <div className="iv-film-error">
        {current.poster && <img loading="lazy" src={posterSrc(current)} alt={exerciseNameFor(ex)}
          onError={event => { event.currentTarget.hidden = true }} />}
        <span role="status">{t('Could not load')}</span>
        {choices.length > 0 && <button type="button" className="btn sm" aria-label={t('Retry')} autoFocus={restoreFocus} onClick={() => { setRestoreFocus(true); setAttempt(0) }}>
          <Icon name="reset" />{t('Retry')}</button>}
      </div>}
    <figcaption>
      <span><strong>{t('Video')}{pilot && ' · HD'}</strong><Credit p={current} /></span>
      {pilot && <a className="iv-film-lab" href="./kinelab/index.html#home" target="_blank" rel="noopener noreferrer"
        aria-label={t('Open KineLab Motion')}><Icon name="camera" />KineLab Motion</a>}
    </figcaption>
  </figure>
}

// `only`: 'video' or 'steps' shows that part alone, without the heading (the sheet's switch names
// it); without it, everything under "How to do it". `media` skips the load when the caller has it.
export default function ExercisePictures({ ex, load = loadPictureIndex, only = null, media: given }) {
  const loaded = useDemoMedia(given === undefined ? ex : null, load)
  const media = given === undefined ? loaded : given
  if (!media) return null
  const name = exerciseNameFor(ex)
  const video = only && only !== 'video' ? null : media.video
  const sequences = only && only !== 'steps' ? [] : media.sequences
  const steps = only && only !== 'steps' ? [] : media.steps
  if (!video && !sequences.length && !steps.length) return null
  return <section className={'expics' + (only ? ' expics-' + only : '')} aria-label={only ? (only === 'video' ? t('Video') : t('Steps')) : t('How to do it')}>
    {!only && <h4 className="expics-title">{t('How to do it')}</h4>}
    {video && <Demonstration key={ex.id} ex={ex} media={media} />}
    {sequences.map(p => <figure key={p.f} className="expics-seq">
      <img src={pictureSrc(p)} alt={`${name}, ${t('the whole movement, step by step')}`} loading="lazy" decoding="async" />
      <figcaption><strong>{t('Step by step')}</strong>{p.caption && <span className="expics-cap">{p.caption}</span>}<Credit p={p} /></figcaption>
    </figure>)}
    {steps.length > 0 && <ol className="expics-strip">
      {steps.map((p, i) => {
        const pose = POSE[p.pose] ? t(POSE[p.pose]) : null
        return <li key={p.f}>
          <figure>
            <img src={pictureSrc(p)} alt={`${name}, ${t('step')} ${i + 1}${pose ? `: ${pose.toLowerCase()}` : ''}`} loading="lazy" decoding="async" />
            <figcaption>
              <strong>{t('Step')} {i + 1}{pose ? ` · ${pose}` : ''}</strong>
              <Credit p={p} />
            </figcaption>
          </figure>
        </li>
      })}
    </ol>}
  </section>
}

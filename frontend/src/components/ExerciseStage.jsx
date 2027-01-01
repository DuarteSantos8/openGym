// What an exercise is, at the top of its settings: its picture, what it trains and the way to how it
// is done. The picture stands still beside the numbers; a tap on it, or on "How to do it", opens the
// animation with the steps and notes in a sheet of its own. A tap on the muscles opens the body.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, useLang, getLang, descFor, instrFor, instrTranslated, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { capFirst, exerciseNameText } from '../lib/format.ts'
import { muscleShares } from '../lib/muscle-shares.ts'
import { levelsOf } from '../lib/muscles.ts'
import { youtubeSearchUrl } from '../lib/youtube.js'
import { isoRun } from '../lib/bidi.js'
import BodyMap from './BodyMap.jsx'
import Icon from './Icon.jsx'
import Media, { Thumb } from './Media.jsx'
import { openExternal } from './CustomMedia.jsx'
import { FormVideosSection } from './SetVideo.jsx'
import { Button } from './ui.jsx'

// Never so pale that a muscle looks like none.
const tone = s => ({ '--tone': Math.round(Math.max(.32, s.tone) * 100) + '%' })
const label = s => capFirst(t(s.name))
// The heart and lungs are on no body map.
// The stage names this many. Most exercises have fewer; a snatch has twelve, which would push the
// numbers a screen down, so there the last line stands for the rest. The bar has all of them.
const NAMED = 5
const drawn = list => list.filter(s => s.slug !== 'cardiovascular system')
const loadOf = list => Object.fromEntries(drawn(list).map(s => [s.slug, s.tone]))

function Body({ list, className }) {
  const body = useStore(s => s.S.body)
  return <BodyMap className={className} levels={levelsOf(loadOf(list))} body={body} hits={drawn(list).map(s => s.slug)} />
}

/** Every muscle on the body, front and back, with its share of the work. */
function MuscleSheet({ ex }) {
  const list = muscleShares(ex)
  return <>
    <h3>{t('Muscles')}</h3>
    <div className={'small dim ' + exerciseNameClass(ex)} style={{ margin: '-8px 0 14px' }}>{exerciseNameFor(ex)}</div>
    {drawn(list).length > 0 && <Body list={list} className="mus-body" />}
    <ul className="mus-list">
      {list.map(s => <li key={s.slug}>
        <span>{label(s)}</span><b>{s.pct}%</b>
        <i aria-hidden="true"><em style={{ ...tone(s), width: Math.round(s.tone * 100) + '%' }} /></i>
      </li>)}
    </ul>
  </>
}
export const muscleSheet = ex => useUI.getState().openSheet(() => <MuscleSheet ex={ex} />)

/** The animation, or your own picture of it, then the steps, your note and the videos. */
function HowToSheet({ ex, note }) {
  useLang() // the description and the steps arrive in a chunk of their own
  const steps = instrFor(ex), video = youtubeSearchUrl(ex)
  return <>
    <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
    <Media ex={ex} notes={note} />
    {descFor(ex) && <div className="exnote" style={{ marginTop: 12 }}>{descFor(ex)}</div>}
    {steps.length > 0 && <>
      <h4 className="sec">{t('How to')}{getLang() !== 'en' && !instrTranslated(ex) && <span className="dim" style={{ textTransform: 'none', letterSpacing: 0 }}> · {t('instructions in English')}</span>}</h4>
      <ol className="steps-list">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </>}
    {note && <><h4 className="sec">{t('Always for this exercise')}</h4><div className="exnote how-note">{note}</div></>}
    <FormVideosSection exId={ex.id} />
    {video && <Button variant="ghost" icon="play" style={{ marginTop: 6 }} onClick={() => openExternal(video)}>{t('Watch on YouTube')}</Button>}
  </>
}
export const howToSheet = (ex, note) => useUI.getState().openSheet(() => <HowToSheet ex={ex} note={note} />)

/** `note`: the exercise's standing note as it reads on the sheet right now. */
export default function ExerciseStage({ ex, note }) {
  const list = muscleShares(ex), named = list.length > NAMED ? list.slice(0, NAMED - 1) : list, rest = list.slice(named.length), how = () => howToSheet(ex, note), name = exerciseNameText(ex)
  return <div className="cfg-stage">
    {/* The same way in as the words beside it, so a screen reader meets it once. */}
    <button type="button" className="cfg-stage-p" tabIndex={-1} aria-hidden="true" onClick={how}><Thumb ex={ex} /></button>
    <div className="cfg-stage-t">
      {list.length > 0 && <button type="button" className="cfg-mus" aria-label={nameIn(name, t('Muscles') + ': ' + list.map(s => label(s) + ' ' + s.pct + '%').join(', '))} onClick={() => muscleSheet(ex)}>
        <span className="cfg-mus-b">{list.map(s => <i key={s.slug} style={{ ...tone(s), flexGrow: s.pct }} />)}</span>
        {named.map(s => <span key={s.slug} className="cfg-mus-l"><i style={tone(s)} /><span>{label(s)}</span><b>{s.pct}%</b></span>)}
        {rest.length > 0 && <span className="cfg-mus-l more"><i style={tone(rest[0])} /><span>{t('Other')} ({rest.length})</span><b>{rest.reduce((a, s) => a + s.pct, 0)}%</b></span>}
      </button>}
      <button type="button" className="cfg-how" aria-label={nameIn(name, t('How to do it'))} onClick={how}><Icon name="play" />{t('How to do it')}</button>
    </div>
  </div>
}

/**
 * The pinned head: name, equipment and plan. Once the stage is scrolled away the body takes its
 * place beside the name. Its room is there from the start, so nothing in the head moves.
 */
export function ConfigHead({ ex, main, extra, fav }) {
  const ref = useRef(null)
  const [past, setPast] = useState(false)
  const list = muscleShares(ex), body = !ex.missing && drawn(list).length > 0
  useEffect(() => {
    const head = ref.current, sheet = head?.closest('.sheet'), stage = head?.parentElement?.querySelector('.cfg-stage')
    if (!sheet || !stage) return
    const look = () => setPast(stage.getBoundingClientRect().bottom < head.getBoundingClientRect().bottom + 8)
    sheet.addEventListener('scroll', look, { passive: true })
    return () => sheet.removeEventListener('scroll', look)
  }, [])
  return <div ref={ref} className={'row between cfg-head' + (past ? ' past' : '') + (body ? '' : ' no-body')}>
    <div className="cfg-name">
      <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
      <div className="small dim cfg-plan-line">
        {ex.eq && !ex.missing && <span className="cfg-eq">{capFirst(t(ex.eq))}<span aria-hidden="true"> · </span></span>}
        <span className="cfg-plan-main">{isoRun(main)}</span>
      </div>
      <div className="small dim cfg-plan-line cfg-plan-extra">{extra}</div>
    </div>
    {body && <button type="button" className="cfg-fig" tabIndex={past ? 0 : -1} aria-hidden={!past} aria-label={nameIn(exerciseNameText(ex), t('Muscles'))} onClick={() => muscleSheet(ex)}><Body list={list} className="bm-mini" /></button>}
    {fav}
  </div>
}

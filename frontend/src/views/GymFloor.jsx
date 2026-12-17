// Settings → Equipment → Floor map (#1583): draw the active gym once, pin its machines and areas
// to the exercises they are for, and keep the pins right when the equipment changes. The rules
// live in lib/gym-floor.ts; the drawing is components/FloorPlan.jsx; the workout's small map is
// components/FloorGuide.jsx.
//
// A tap on the floor adds a pin (or, after "Move the entrance", puts the entrance there), a tap
// on a pin opens it, a drag moves it. Nothing is tracked: the map is drawn by hand.
import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { nav } from '../lib/nav.js'
import { todayISO, exerciseNameText, fmtDate } from '../lib/format.ts'
import { exOr } from '../lib/exercises.ts'
import { activeGym, gymLabel } from '../lib/gym-inventory.ts'
import { MOBILE, shareExport } from '../lib/mobile.js'
import {
  emptyFloor, floorKey, floorOf, withFloor, addPin, updatePin, removePin, markChecked,
  exportFloor, importFloor, SIZE_MIN, SIZE_MAX, NAME_MAX,
} from '../lib/gym-floor.ts'
import { confirmSheet, exercisePicker } from '../sheets.jsx'
import FloorPlan from '../components/FloorPlan.jsx'
import Icon from '../components/Icon.jsx'
import { Button, Row, Section, Segmented, Stepper, TextField } from '../components/ui.jsx'

const ui = () => useUI.getState()

/** Saves `fn(floor)` as the active gym's floor. */
function useFloor() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const key = floorKey(S)
  const floor = floorOf(S, key)
  const save = fn => update(s => {
    const cur = floorOf(s, key) || emptyFloor()
    const nextFloor = fn(cur)
    s.gymFloors = withFloor(s.gymFloors, key, nextFloor)
  })
  return { S, key, floor, save }
}

const exName = id => exerciseNameText(exOr(id))
const stateWord = st => (st === 'out' ? t('Out of order') : st === 'gone' ? t('Removed') : t('Working'))

function PinSheet({ pinId, close }) {
  const { floor, save } = useFloor()
  const pin = floor?.pins.find(p => p.id === pinId)
  const nameRef = useRef(null)
  if (!pin) return null
  const set = patch => save(f => updatePin(f, pin.id, patch))
  const saveName = () => {
    const v = String(nameRef.current?.value ?? '').trim().slice(0, NAME_MAX)
    if (v !== pin.name) set({ name: v })
  }
  const addExercise = () => {
    const picker = exercisePicker(ex => {
      if (!pin.ex.includes(ex.id)) set({ ex: [...pin.ex, ex.id] })
      picker.close()
    }, { title: t('Add an exercise') })
  }
  const remove = () => confirmSheet({
    title: t('Delete pin?'), message: t('"{0}" comes off the map.', pin.name || t('Unnamed pin')),
    confirmText: t('Delete'), danger: true,
    onConfirm: () => { save(f => removePin(f, pin.id)); close() },
  })
  return <>
    <h3>{pin.kind === 'area' ? t('Area') : t('Machine')}</h3>
    <TextField ref={nameRef} defaultValue={pin.name} placeholder={t('Like "Leg press by the window"')}
      maxLength={NAME_MAX} onBlur={saveName} onKeyDown={ev => { if (ev.key === 'Enter') ev.currentTarget.blur() }} aria-label={t('Name')} />
    <div style={{ height: 12 }} />
    <Segmented value={pin.kind} onChange={kind => set({ kind })}
      options={[{ value: 'machine', label: t('Machine') }, { value: 'area', label: t('Area') }]} />
    <h4 className="sec" style={{ marginTop: 16 }}>{t('Exercises done here')}</h4>
    <div className="sect-b">
      {pin.ex.map(id => (
        <Row key={id} icon="dumbbell" iconTint="var(--blue)" title={exName(id)}>
          <button className="iconbtn" aria-label={t('Remove {0}', exName(id))} onClick={() => set({ ex: pin.ex.filter(x => x !== id) })}><Icon name="xmark" /></button>
        </Row>
      ))}
      <Row icon="plus" iconTint="var(--acc)" title={t('Add an exercise')} accessory="chevron" onClick={addExercise} />
    </div>
    {!pin.ex.length && <p className="dim small" style={{ marginTop: 6 }}>{t('Link the exercises you do here, and a workout shows you the way to it.')}</p>}
    <div style={{ height: 16 }} />
    <Segmented value={pin.state} onChange={state => set({ state })}
      options={[{ value: 'ok', label: t('Working') }, { value: 'out', label: t('Out of order') }, { value: 'gone', label: t('Removed') }]} />
    <p className="dim small" style={{ marginTop: 6 }}>
      {pin.state === 'out' ? t('Still shown, crossed out. A workout points to another machine for the same exercise if there is one.')
        : pin.state === 'gone' ? t('Kept so its exercises say the machine is gone instead of looking unmapped.')
          : t('Tap the floor to add a pin. Drag a pin to move it.')}
    </p>
    <div className="sect-b" style={{ marginTop: 12 }}>
      <Row icon="checkCircle" iconTint="var(--green)" title={t('Checked today')}
        subtitle={pin.checked ? t('Last checked {0}', fmtDate(pin.checked, true)) : null}
        accessory="chevron" onClick={() => save(f => markChecked(f, pin.id, todayISO()))} />
    </div>
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={() => { saveName(); close() }}>{t('Done')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="danger" onClick={remove}>{t('Delete')}</Button>
  </>
}
const pinSheet = id => ui().openSheet(close => <PinSheet pinId={id} close={close} />)

function SizeSheet({ close }) {
  const { floor, save } = useFloor()
  const f = floor || emptyFloor()
  const [w, setW] = useState(f.w)
  const [d, setD] = useState(f.d)
  return <>
    <h3>{t('Room size')}</h3>
    <p className="dim small" style={{ marginTop: 0 }}>{t('Roughly is fine. It sets the shape of the map and how far the next exercise is.')}</p>
    <div className="sect-b">
      <Row title={t('Width')}><Stepper value={w} step={1} min={SIZE_MIN} max={SIZE_MAX} onChange={setW} unit="m" label={t('Width')} /></Row>
      <Row title={t('Depth')}><Stepper value={d} step={1} min={SIZE_MIN} max={SIZE_MAX} onChange={setD} unit="m" label={t('Depth')} /></Row>
    </div>
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={() => { save(cur => ({ ...cur, w, d })); close() }}>{t('Save')}</Button>
  </>
}

export default function GymFloor() {
  const { S, floor, save } = useFloor()
  const update = useStore(s => s.update)
  const key = floorKey(S)
  const gym = activeGym(S)
  const [mode, setMode] = useState('pin')
  const file = useRef(null)
  const gymName = gym ? gymLabel(gym) : t('My gym')
  const back = () => nav('/settings/equipment')

  const onFloor = at => {
    if (mode === 'door') {
      save(f => ({ ...f, entrance: at }))
      setMode('pin')
      return
    }
    let id = null
    save(f => { const r = addPin(f, at); id = r.pin.id; return r.floor })
    if (id) pinSheet(id)
  }
  const doExport = async () => {
    if (!floor) return
    const json = exportFloor(floor, gymName)
    const name = 'opengym-floor-' + todayISO() + '.json'
    if (MOBILE) { try { await shareExport(json, name) } catch { /* dismissed */ } return }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    a.download = name; a.click(); URL.revokeObjectURL(a.href)
  }
  const onFile = async ev => {
    const f = ev.target.files?.[0]
    ev.target.value = ''
    if (!f) return
    const got = importFloor(await f.text())
    if (!got) { ui().toast(t('That file is not a floor map.')); return }
    const put = () => { update(s => { s.gymFloors = withFloor(s.gymFloors, key, got.floor) }); ui().toast(t('Floor map imported')) }
    if (floor?.pins.length) confirmSheet({
      title: t('Replace this map?'), message: t('The map of {0} is replaced by the one in the file.', gymName),
      confirmText: t('Replace'), danger: true, onConfirm: put,
    })
    else put()
  }
  const remove = () => confirmSheet({
    title: t('Delete the floor map?'), message: t('The map of {0} and all its pins are removed.', gymName),
    confirmText: t('Delete'), danger: true,
    onConfirm: () => update(s => { s.gymFloors = withFloor(s.gymFloors, key, null) }),
  })

  return <>
    <div className="hdr"><button className="iconbtn" data-back="/settings/equipment" onClick={back} aria-label={t('Equipment')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Floor map')}</h1>
        <div className="sub">{gym ? t('The floor of {0}', gymName) : t('Draw your gym once, pin its machines, and see where the next exercise is.')}</div></div></div>
    <input ref={file} type="file" accept="application/json,.json" hidden onChange={onFile} />
    {!floor ? <>
      <div className="card floor-empty">
        <Icon name="map" />
        <p>{t('A simple plan of your gym: the room, the entrance and a pin for each machine. During a workout it shows where the next exercise is.')}</p>
        <Button variant="primary" onClick={() => save(f => f)}>{t('Draw the floor')}</Button>
        <div style={{ height: 8 }} />
        <Button variant="plain" onClick={() => file.current?.click()}>{t('Import a map')}</Button>
      </div>
      <p className="sect-f">{t('The map stays in your profile and on your own server. Nothing tracks where you are.')}</p>
    </> : <>
      <div className="floor-tools">
        <Segmented value={mode} onChange={setMode}
          options={[{ value: 'pin', label: t('Add pins') }, { value: 'door', label: t('Move the entrance') }]} />
      </div>
      <div className="card floor-card">
        <FloorPlan floor={floor} faded onFloor={onFloor} onPin={p => pinSheet(p.id)}
          onMove={(p, at) => save(f => updatePin(f, p.id, at))}
          label={t('Floor map of {0}. Tap to add a pin, tap a pin to edit it, drag to move it.', gymName)} />
      </div>
      <p className="sect-f">{mode === 'door' ? t('Tap where the entrance is.') : t('Tap the floor to add a pin. Drag a pin to move it.')}</p>
      <Section title={tn('{0} pin', '{0} pins', floor.pins.length)}>
        {floor.pins.map(p => (
          <Row key={p.id} icon={p.kind === 'area' ? 'grid' : 'machine'} iconTint={p.state === 'ok' ? 'var(--green)' : p.state === 'out' ? 'var(--orange)' : 'var(--grey)'}
            title={p.name || t('Unnamed pin')} accessory="chevron" onClick={() => pinSheet(p.id)}
            subtitle={[
              p.ex.length ? p.ex.slice(0, 3).map(exName).join(' · ') + (p.ex.length > 3 ? ' …' : '') : t('No exercises yet'),
              p.state !== 'ok' ? stateWord(p.state) : null,
              p.checked ? t('Last checked {0}', fmtDate(p.checked, true)) : null,
            ].filter(Boolean).join(' · ')} />
        ))}
      </Section>
      <Section>
        <Row icon="ruler" iconTint="var(--blue)" title={t('Room size')} value={`${floor.w} × ${floor.d} m`} accessory="chevron"
          onClick={() => ui().openSheet(close => <SizeSheet close={close} />)} />
        <Row icon="share" iconTint="var(--indigo)" title={t('Export')} subtitle={t('A file to share the map with a friend at the same gym.')} accessory="chevron" onClick={doExport} />
        <Row icon="download" iconTint="var(--teal)" title={t('Import a map')} accessory="chevron" onClick={() => file.current?.click()} />
        <Row icon="trash" iconTint="var(--red)" title={t('Delete the floor map')} danger onClick={remove} />
      </Section>
    </>}
  </>
}

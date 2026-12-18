// Hydration logging (pack Task 3.1): a water card beside the food diary. Quick-add and custom
// amounts, a daily total, the person's own optional goal, and edit/delete/undo. Events live in
// the registered hydrationEntries collection (lib/nutrition/hydration.js), so they sync, merge and
// isolate like the diary. No fluid targets or medical advice: the goal is the person's choice.
//
// Amounts are shown and typed in mL or US fl oz (S.waterUnit, a synced display setting). Only the
// display changes: every entry and the goal (S.waterGoalMl) are whole mL. Switching the unit writes
// the setting and nothing else, and a field opened on a stored amount and saved unchanged writes
// nothing at all (hydration.js waterEdit), so fl oz rounding never moves what is stored.
import { useRef, useState } from 'react'
import { useStore } from '../../store/useStore.js'
import { t } from '../../lib/i18n.js'
import { formatNutrition } from '../../lib/nutrition/format.js'
import {
  createWater, addWater, changeWater, deleteWater, undoWater, dailyWater, waterDays, normalizeWater,
  waterUnitOf, waterShown, waterFieldText, waterNumber, waterFromInput, waterEdit, waterBounds,
} from '../../lib/nutrition/hydration.js'

// A glass and a bottle in mL; a cup and a pint in US fl oz (stored as 237 and 473 mL).
const QUICK = { ml: [250, 500], floz: [8, 16] }
const unitName = unit => (unit === 'floz' ? 'fl oz' : 'mL')
const amount = (ml, unit) => `${formatNutrition(waterShown(ml, unit))} ${unitName(unit)}`
// A refused amount: nothing is saved, and the field says why (the browser's own message for
// min/max/step, in the person's language). Never a throw from the click.
const refuse = ref => { ref.current?.reportValidity?.() }

// One water row. A synced record this version cannot read (a newer schema, a malformed amount)
// is kept and shown as unsupported, never as a quantity it may not have; it can still be deleted.
// `edit` is the text of an amount open for edit, with the unit it was opened in: a text typed in one
// unit is never read in another, so a unit change (here or from another device) closes the editor.
function WaterRow({ entry, unit, onSave, onDelete }) {
  const { supported } = normalizeWater(entry)
  const [edit, setEdit] = useState(null)
  const ref = useRef(null)
  const editing = edit && edit.unit === unit ? edit : null
  const save = () => {
    const next = waterEdit(entry.ml, editing.text, unit)
    if (next === null) return refuse(ref)
    if (next !== entry.ml) onSave(entry.id, next)
    setEdit(null)
  }
  return <li>
    <div className="nutrition-entry">
      {editing
        ? <label className="nutrition-field"><span>{t('Amount')}</span>
          <input ref={ref} type="number" required {...waterBounds(unit)} name="waterEntry" value={editing.text} onChange={e => setEdit({ unit, text: e.target.value })} />
        </label>
        : <strong>{supported ? amount(entry.ml, unit) : t('Unsupported entry')}</strong>}
      {!supported && <span className="ss">{t('Kept unchanged. Use a compatible app to edit this entry.')}</span>}
    </div>
    <div className="nutrition-actions">
      {editing
        ? <>
          <button className="btn" onClick={save}>{t('Save')}</button>
          <button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button>
        </>
        : <>
          {supported && <button className="btn" onClick={() => setEdit({ unit, text: waterFieldText(entry.ml, unit) })}>{t('Edit')}</button>}
          <button className="btn" onClick={() => onDelete(entry.id)}>{t('Delete')}</button>
        </>}
    </div>
  </li>
}

export default function HydrationCard({ day }) {
  const S = useStore(s => s.S)
  const unit = waterUnitOf(S)
  const [removed, setRemoved] = useState(null)
  // What is being typed, with the unit it was typed in (see WaterRow); null until a key is pressed.
  const [custom, setCustom] = useState(null)
  const [goal, setGoal] = useState(null)
  const customRef = useRef(null)
  const goalRef = useRef(null)
  const total = dailyWater(S, day)
  const days = waterDays(S)
  const rows = days[day] || []
  const undated = days[''] || []
  const goalMl = Number.isInteger(S.waterGoalMl) && S.waterGoalMl > 0 ? S.waterGoalMl : null
  const customText = custom && custom.unit === unit ? custom.text : ''
  // The goal field opens on the saved goal in the unit shown, so saving it as it is changes nothing.
  const goalText = goal && goal.unit === unit ? goal.text : goalMl ? waterFieldText(goalMl, unit) : ''
  const update = fn => useStore.getState().update(fn)
  const add = ml => update(s => addWater(s, createWater({ day, ml })))
  const addCustom = () => {
    const ml = waterFromInput(customText, unit)
    if (ml === null) return refuse(customRef)
    add(ml); setCustom(null)
  }
  // The text that is the goal as shown keeps it exactly; an empty field or zero clears it; any other
  // text that is no amount leaves the saved goal as it is.
  const saveGoal = () => {
    // A number field holding half-typed text ("1e") reads as empty without being empty: say so
    // instead of taking it for the empty field that clears the goal.
    if (goalRef.current?.validity?.badInput) return refuse(goalRef)
    const next = waterEdit(goalMl, goalText, unit)
    if (next !== null) { if (next !== goalMl) update(s => { s.waterGoalMl = next }) }
    else if (goalText.trim() === '' || waterNumber(goalText) === 0) { if (S.waterGoalMl !== undefined) update(s => { delete s.waterGoalMl }) }
    else return refuse(goalRef)
    setGoal(null)
  }
  const setUnit = v => update(s => { s.waterUnit = v === 'floz' ? 'floz' : 'ml' })
  const saveAmount = (id, ml) => update(s => changeWater(s, id, { ml }))
  const remove = id => { update(s => deleteWater(s, id)); setRemoved(id) }
  const bounds = waterBounds(unit)
  return <section className="card">
    <h2>{t('Water')}</h2>
    <p className="ss">{t('Daily totals')}: {amount(total.ml, unit)}{goalMl ? ` / ${amount(goalMl, unit)}` : ''}</p>
    <label className="nutrition-field"><span>{t('Water unit')}</span>
      <select name="waterUnit" value={unit} onChange={e => setUnit(e.target.value)}>
        <option value="ml">mL</option>
        <option value="floz">{t('US fl oz')}</option>
      </select>
    </label>
    <div className="nutrition-suggestions">
      {QUICK[unit].map(n => <button key={n} className="btn" onClick={() => add(waterFromInput(n, unit))}>{`${n} ${unitName(unit)}`}</button>)}
    </div>
    <label className="nutrition-field"><span>{t('Add water')}</span>
      <input ref={customRef} type="number" required {...bounds} name="waterAmount" value={customText} onChange={e => setCustom({ unit, text: e.target.value })} />
    </label>
    <button className="btn" onClick={addCustom}>{t('Add water')}</button>
    <label className="nutrition-field"><span>{t('Goal')}</span>
      <input ref={goalRef} type="number" {...bounds} min={0} name="waterGoal" value={goalText} onChange={e => setGoal({ unit, text: e.target.value })} />
    </label>
    <button className="btn" onClick={saveGoal}>{t('Save')}</button>
    {removed && <div role="status" className="nutrition-header card"><span>{t('Water deleted')}</span>
      <button className="btn" onClick={() => { update(s => undoWater(s, removed)); setRemoved(null) }}>{t('Undo')}</button></div>}
    {!rows.length && <p className="card muted">{t('No water logged for this day.')}</p>}
    <ul className="nutrition-list">
      {rows.map(e => <WaterRow key={e.id} entry={e} unit={unit} onSave={saveAmount} onDelete={remove} />)}
    </ul>
    {undated.length > 0 && <>
      <h3>{t('Undated entries')}</h3>
      <ul className="nutrition-list" data-water-undated>
        {undated.map(e => <WaterRow key={e.id} entry={e} unit={unit} onSave={saveAmount} onDelete={remove} />)}
      </ul>
    </>}
  </section>
}

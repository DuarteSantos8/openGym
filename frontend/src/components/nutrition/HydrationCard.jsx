// Hydration logging (pack Task 3.1): a water card beside the food diary. Quick-add and custom
// amounts in mL, a daily total, the person's own optional goal, and delete/undo. Events live in
// the registered hydrationEntries collection (lib/nutrition/hydration.js), so they sync, merge and
// isolate like the diary. No fluid targets or medical advice: the goal is the person's choice.
import { useRef, useState } from 'react'
import { useStore } from '../../store/useStore.js'
import { t } from '../../lib/i18n.js'
import { formatNutrition } from '../../lib/nutrition/format.js'
import { createWater, addWater, deleteWater, undoWater, dailyWater, waterDays, normalizeWater } from '../../lib/nutrition/hydration.js'

const MAX_ML = 100000   // the model's bound (lib/nutrition/hydration.js), not guidance
const wholeMl = v => Number.isInteger(v) && v > 0 && v <= MAX_ML

// One water row. A synced record this version cannot read (a newer schema, a malformed amount)
// is kept and shown as unsupported, never as a quantity it may not have; it can still be deleted.
function WaterRow({ entry, onDelete }) {
  const { supported } = normalizeWater(entry)
  return <li>
    <div className="nutrition-entry"><strong>{supported ? `${formatNutrition(entry.ml)} mL` : t('Unsupported entry')}</strong>
      {!supported && <span className="ss">{t('Kept unchanged. Use a compatible app to edit this entry.')}</span>}
    </div>
    <div className="nutrition-actions"><button className="btn" onClick={() => onDelete(entry.id)}>{t('Delete')}</button></div>
  </li>
}

export default function HydrationCard({ day }) {
  const S = useStore(s => s.S)
  const [removed, setRemoved] = useState(null)
  const [custom, setCustom] = useState('')
  const [goal, setGoal] = useState('')
  const customRef = useRef(null)
  const goalRef = useRef(null)
  const total = dailyWater(S, day)
  const days = waterDays(S)
  const rows = days[day] || []
  const undated = days[''] || []
  const goalMl = Number.isInteger(S.waterGoalMl) && S.waterGoalMl > 0 ? S.waterGoalMl : null
  const add = ml => useStore.getState().update(s => addWater(s, createWater({ day, ml })))
  // Out of range or not a whole number: nothing is saved, and the field says why (the browser's
  // own message for min/max/step, in the person's language). Never a throw from the click.
  const refuse = ref => { ref.current?.reportValidity?.() }
  const addCustom = () => {
    const ml = Number(custom)
    if (custom.trim() === '' || !wholeMl(ml)) return refuse(customRef)
    add(ml); setCustom('')
  }
  // An empty field or 0 clears the goal; anything else invalid leaves the saved goal as it is.
  const saveGoal = () => {
    const ml = Number(goal)
    if (goal.trim() !== '' && ml !== 0 && !wholeMl(ml)) return refuse(goalRef)
    useStore.getState().update(s => { if (wholeMl(ml)) s.waterGoalMl = ml; else delete s.waterGoalMl })
    setGoal('')
  }
  const remove = id => { useStore.getState().update(s => deleteWater(s, id)); setRemoved(id) }
  return <section className="card">
    <h2>{t('Water')}</h2>
    <p className="ss">{t('Daily totals')}: {formatNutrition(total.ml)} mL{goalMl ? ` / ${formatNutrition(goalMl)} mL` : ''}</p>
    <div className="nutrition-suggestions">
      <button className="btn" onClick={() => add(250)}>250 mL</button>
      <button className="btn" onClick={() => add(500)}>500 mL</button>
    </div>
    <label className="nutrition-field"><span>{t('Add water')}</span>
      <input ref={customRef} type="number" min="1" max={MAX_ML} step="1" inputMode="numeric" name="waterAmount" value={custom} onChange={e => setCustom(e.target.value)} />
    </label>
    <button className="btn" onClick={addCustom}>{t('Add water')}</button>
    <label className="nutrition-field"><span>{t('Goal')}</span>
      <input ref={goalRef} type="number" min="0" max={MAX_ML} step="1" inputMode="numeric" name="waterGoal" value={goal} onChange={e => setGoal(e.target.value)} placeholder={goalMl ? String(goalMl) : ''} />
    </label>
    <button className="btn" onClick={saveGoal}>{t('Save')}</button>
    {removed && <div role="status" className="nutrition-header card"><span>{t('Water deleted')}</span>
      <button className="btn" onClick={() => { useStore.getState().update(s => undoWater(s, removed)); setRemoved(null) }}>{t('Undo')}</button></div>}
    {!rows.length && <p className="card muted">{t('No water logged for this day.')}</p>}
    <ul className="nutrition-list">
      {rows.map(e => <WaterRow key={e.id} entry={e} onDelete={remove} />)}
    </ul>
    {undated.length > 0 && <>
      <h3>{t('Undated entries')}</h3>
      <ul className="nutrition-list" data-water-undated>
        {undated.map(e => <WaterRow key={e.id} entry={e} onDelete={remove} />)}
      </ul>
    </>}
  </section>
}

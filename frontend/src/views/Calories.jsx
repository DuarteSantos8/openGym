import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { fmtNum, todayISO } from '../lib/format.ts'
import { t } from '../lib/i18n.js'
import {
  MEAL_TYPES,
  addMeal,
  compressMealPhoto,
  dayTotals,
  mealsOnDate,
  nutritionGoalsOf,
  removeMeal,
  setNutritionGoals,
} from '../lib/nutrition.js'
import Icon from '../components/Icon.jsx'
import { Button } from '../components/ui.jsx'

const shiftISO = (iso, delta) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

const mealLabel = type => (
  type === 'breakfast' ? t('Breakfast')
    : type === 'lunch' ? t('Lunch')
      : type === 'dinner' ? t('Dinner')
        : t('Snack')
)

export default function Calories() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const config = useStore(s => s.config)
  const user = useStore(s => s.user)
  const update = useStore(s => s.update)
  const toast = msg => useUI.getState().toast(msg)

  const [date, setDate] = useState(todayISO())
  const [mealType, setMealType] = useState('lunch')
  const [desc, setDesc] = useState('')
  const [kcal, setKcal] = useState('')
  const [protein, setProtein] = useState('')
  const [carbs, setCarbs] = useState('')
  const [fat, setFat] = useState('')
  const [photo, setPhoto] = useState(null) // { base64, mimeType, previewUrl }
  const [analyzing, setAnalyzing] = useState(false)
  const [analysis, setAnalysis] = useState(null)
  const [showGoals, setShowGoals] = useState(false)
  const fileRef = useRef(null)

  const goals = useMemo(() => nutritionGoalsOf(S), [S.nutritionGoals])
  const [gKcal, setGKcal] = useState(String(goals.kcal))
  const [gProtein, setGProtein] = useState(String(goals.protein))
  const [gCarbs, setGCarbs] = useState(String(goals.carbs))
  const [gFat, setGFat] = useState(String(goals.fat))

  const meals = useMemo(() => mealsOnDate(S, date), [S.meals, date])
  const totals = useMemo(() => dayTotals(S, date), [S.meals, date])
  const pct = goals.kcal > 0 ? Math.min(100, Math.round((totals.kcal / goals.kcal) * 100)) : 0
  const remaining = Math.max(0, goals.kcal - totals.kcal)
  const aiAvailable = !!user && config?.nutrition_ai !== false

  const onPhotoChange = async e => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const compressed = await compressMealPhoto(file)
      setPhoto(compressed)
      setAnalysis(null)
    } catch (err) {
      toast(err.message || t('Could not read photo'))
    }
  }

  const clearPhoto = () => {
    setPhoto(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  const analyze = async () => {
    if (!desc.trim() && !photo) {
      toast(t('Take a meal photo or describe what you ate first'))
      return
    }
    setAnalyzing(true)
    try {
      const res = await api('/api/nutrition/analyze', {
        method: 'POST',
        body: JSON.stringify({
          text: desc.trim(),
          image_base64: photo?.base64 || null,
          mime_type: photo?.mimeType || 'image/jpeg',
        }),
      })
      setAnalysis(res)
      setKcal(String(Math.round(res.calories || 0)))
      setProtein(String(res.protein_g ?? 0))
      setCarbs(String(res.carbs_g ?? 0))
      setFat(String(res.fat_g ?? 0))
      if (!desc.trim() && Array.isArray(res.items) && res.items.length) {
        setDesc(res.items.map(i => i.name).join(', '))
      }
      toast(t('AI estimate filled in — review and save'))
    } catch (err) {
      toast(err?.message || t('AI analysis failed'))
    } finally {
      setAnalyzing(false)
    }
  }

  const saveMeal = () => {
    const k = Number(kcal)
    if (!Number.isFinite(k) || k < 0 || kcal === '') {
      toast(t('Enter calories or run AI analysis first'))
      return
    }
    const label = desc.trim() || (photo ? t('Photo meal') : mealLabel(mealType))
    update(s => {
      addMeal(s, {
        d: date,
        mealType,
        desc: label,
        kcal: k,
        protein: Number(protein) || 0,
        carbs: Number(carbs) || 0,
        fat: Number(fat) || 0,
        source: analysis ? 'llm' : 'manual',
        items: analysis?.items,
      })
    })
    setDesc('')
    setKcal('')
    setProtein('')
    setCarbs('')
    setFat('')
    setAnalysis(null)
    clearPhoto()
    toast(t('Meal saved'))
  }

  const saveGoals = () => {
    update(s => {
      setNutritionGoals(s, {
        kcal: Number(gKcal),
        protein: Number(gProtein),
        carbs: Number(gCarbs),
        fat: Number(gFat),
      })
    })
    setShowGoals(false)
    toast(t('Goals saved'))
  }

  const inputStyle = {
    width: '100%',
    padding: '9px 10px',
    borderRadius: 10,
    border: '1px solid var(--border, rgba(128,128,128,.25))',
    background: 'var(--bg-2, rgba(128,128,128,.08))',
    color: 'var(--text)',
    font: 'inherit',
    boxSizing: 'border-box',
  }

  return (
    <div className="wrap">
      <div className="row between" style={{ marginBottom: 12, gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" variant="ghost" icon="chevronLeft" onClick={() => nav('/home')} aria-label={t('Back')} />
          <h1 style={{ margin: 0, fontSize: 'var(--fs-title2, 1.35rem)' }}>{t('Calories')}</h1>
        </div>
        <Button size="sm" icon="target" onClick={() => {
          setGKcal(String(goals.kcal))
          setGProtein(String(goals.protein))
          setGCarbs(String(goals.carbs))
          setGFat(String(goals.fat))
          setShowGoals(v => !v)
        }}>{t('Goals')}</Button>
      </div>

      {showGoals && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>{t('Daily nutrition goals')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            <label className="small muted">{t('Target kcal')}<input type="number" min="100" value={gKcal} onChange={e => setGKcal(e.target.value)} style={inputStyle} /></label>
            <label className="small muted">{t('Protein (g)')}<input type="number" min="0" value={gProtein} onChange={e => setGProtein(e.target.value)} style={inputStyle} /></label>
            <label className="small muted">{t('Carbs (g)')}<input type="number" min="0" value={gCarbs} onChange={e => setGCarbs(e.target.value)} style={inputStyle} /></label>
            <label className="small muted">{t('Fat (g)')}<input type="number" min="0" value={gFat} onChange={e => setGFat(e.target.value)} style={inputStyle} /></label>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
            <Button size="sm" variant="ghost" onClick={() => setShowGoals(false)}>{t('Cancel')}</Button>
            <Button size="sm" variant="primary" onClick={saveGoals}>{t('Save')}</Button>
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row between" style={{ gap: 8, marginBottom: 10 }}>
          <Button size="sm" variant="ghost" icon="chevronLeft" onClick={() => setDate(d => shiftISO(d, -1))} aria-label={t('Previous day')} />
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} style={{ ...inputStyle, width: 'auto', textAlign: 'center' }} />
          <Button size="sm" variant="ghost" icon="chevronRight" onClick={() => setDate(d => shiftISO(d, 1))} aria-label={t('Next day')} />
        </div>

        <div className="row between" style={{ alignItems: 'baseline' }}>
          <div className="big">
            {fmtNum(totals.kcal)} <span className="muted" style={{ fontSize: 'var(--fs-callout)' }}>/ {fmtNum(goals.kcal)} kcal</span>
          </div>
          <span className="small muted">{t('{0} kcal left', fmtNum(remaining))}</span>
        </div>

        <div style={{ height: 8, borderRadius: 999, background: 'var(--bg-3, rgba(128,128,128,.2))', overflow: 'hidden', margin: '10px 0' }}>
          <div style={{
            height: '100%',
            width: `${pct}%`,
            borderRadius: 999,
            background: totals.kcal > goals.kcal ? 'var(--orange, #f59e0b)' : 'var(--green, #22c55e)',
            transition: 'width .25s ease',
          }} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center' }}>
          <div style={{ padding: 8, borderRadius: 10, background: 'var(--bg-2, rgba(128,128,128,.08))' }}>
            <div className="small muted">{t('Protein')}</div>
            <div style={{ fontWeight: 700 }}>{fmtNum(totals.protein)}g</div>
            <div className="small dim">/ {fmtNum(goals.protein)}g</div>
          </div>
          <div style={{ padding: 8, borderRadius: 10, background: 'var(--bg-2, rgba(128,128,128,.08))' }}>
            <div className="small muted">{t('Carbs')}</div>
            <div style={{ fontWeight: 700 }}>{fmtNum(totals.carbs)}g</div>
            <div className="small dim">/ {fmtNum(goals.carbs)}g</div>
          </div>
          <div style={{ padding: 8, borderRadius: 10, background: 'var(--bg-2, rgba(128,128,128,.08))' }}>
            <div className="small muted">{t('Fat')}</div>
            <div style={{ fontWeight: 700 }}>{fmtNum(totals.fat)}g</div>
            <div className="small dim">/ {fmtNum(goals.fat)}g</div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {MEAL_TYPES.map(mt => (
            <Button key={mt} size="sm" variant={mealType === mt ? 'primary' : 'ghost'} onClick={() => setMealType(mt)}>
              {mealLabel(mt)}
            </Button>
          ))}
        </div>

        <div style={{ marginBottom: 10 }}>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={onPhotoChange}
            style={{ display: 'none' }}
          />
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" icon="camera" onClick={() => fileRef.current?.click()}>
              {photo ? t('Change photo') : t('Take or pick meal photo')}
            </Button>
            {photo && <Button size="sm" variant="ghost" icon="xmark" onClick={clearPhoto}>{t('Remove photo')}</Button>}
          </div>
          {photo && (
            <img
              src={photo.previewUrl}
              alt={t('Meal photo')}
              style={{ width: '100%', maxHeight: 220, objectFit: 'cover', borderRadius: 10, marginTop: 8 }}
            />
          )}
        </div>

        <textarea
          rows={2}
          value={desc}
          onChange={e => setDesc(e.target.value)}
          placeholder={t('Describe your meal (e.g. 200g chicken breast, 150g rice) or just snap a photo')}
          style={{ ...inputStyle, resize: 'vertical', marginBottom: 10 }}
        />

        {aiAvailable && (
          <div style={{ marginBottom: 10 }}>
            <Button variant="primary" icon="sparkles" disabled={analyzing} onClick={analyze}>
              {analyzing ? t('Analyzing photo & meal…') : t('Analyze with AI')}
            </Button>
          </div>
        )}

        {analysis && (
          <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-2, rgba(128,128,128,.08))', marginBottom: 10 }} className="small">
            {Array.isArray(analysis.items) && analysis.items.map((it, idx) => (
              <div key={idx} className="row between" style={{ gap: 8, padding: '2px 0' }}>
                <span>{it.name} <span className="dim">({it.portion})</span></span>
                <strong>{Math.round(it.calories)} kcal</strong>
              </div>
            ))}
            {analysis.notes && <div className="muted" style={{ marginTop: 6 }}>{analysis.notes}</div>}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 10 }}>
          <label className="small muted">{t('kcal')}<input type="number" min="0" value={kcal} onChange={e => setKcal(e.target.value)} placeholder="0" style={inputStyle} /></label>
          <label className="small muted">{t('P (g)')}<input type="number" min="0" step="0.1" value={protein} onChange={e => setProtein(e.target.value)} placeholder="0" style={inputStyle} /></label>
          <label className="small muted">{t('C (g)')}<input type="number" min="0" step="0.1" value={carbs} onChange={e => setCarbs(e.target.value)} placeholder="0" style={inputStyle} /></label>
          <label className="small muted">{t('F (g)')}<input type="number" min="0" step="0.1" value={fat} onChange={e => setFat(e.target.value)} placeholder="0" style={inputStyle} /></label>
        </div>

        <Button variant="primary" icon="plus" onClick={saveMeal}>{t('Save meal')}</Button>
      </div>

      <div className="card">
        <div style={{ fontWeight: 600, marginBottom: 8 }}>{t('Meals')} ({meals.length})</div>
        {meals.length === 0 ? (
          <div className="muted small">{t('No meals logged for this day yet.')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {meals.map(m => (
              <div key={m.id} className="row between" style={{ gap: 8, padding: '8px 0', borderBottom: '1px solid var(--border, rgba(128,128,128,.15))' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{m.desc}</div>
                  <div className="small muted">
                    {mealLabel(m.mealType)} · <strong>{fmtNum(m.kcal)} kcal</strong> · P {fmtNum(m.protein)}g · C {fmtNum(m.carbs)}g · F {fmtNum(m.fat)}g
                    {m.source === 'llm' && <> · <Icon name="sparkles" style={{ fontSize: '0.85em', verticalAlign: '-1px' }} /> AI</>}
                  </div>
                </div>
                <Button size="sm" variant="ghost" icon="trash" aria-label={t('Delete')} onClick={() => update(s => removeMeal(s, m.id))} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

import React, { useState, useEffect } from 'react'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import { t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { weightIncrement } from '../lib/progression.js'
import {
  PERCENTAGE_TEMPLATES,
  getPercentageTemplate,
  computeSetTargets,
  resolveWeek,
  applyPercentageWeekToRoutine,
} from '../lib/percentage-program.js'

export function PercentageProgramPanel({ routine, unit = 'kg', onApply }) {
  const saved = routine?.percentageProgram || {}
  const [templateId, setTemplateId] = useState(saved.templateId || '531')
  const [weekIndex, setWeekIndex] = useState(saved.weekIndex ?? 0)
  const [baseType, setBaseType] = useState(saved.baseType || 'tm')
  const [tmPercent, setTmPercent] = useState(saved.tmPercent ?? 90)
  const [baseLifts, setBaseLifts] = useState(() => {
    const initial = { ...(saved.baseLifts || {}) }
    for (const e of routine?.ex || []) {
      if (initial[e.id] == null && e.weight > 0) initial[e.id] = e.weight
    }
    return initial
  })
  const [selectedIds, setSelectedIds] = useState(() =>
    Array.isArray(saved.selectedIds) ? saved.selectedIds : (routine?.ex || []).map(e => e.id)
  )
  const [customWeeks, setCustomWeeks] = useState(() =>
    Array.isArray(saved.customWeeks) && saved.customWeeks.length > 0
      ? saved.customWeeks
      : getPercentageTemplate('custom').weeks
  )

  useEffect(() => {
    // Keep selectedIds in sync if new exercises are added to the routine
    const ids = (routine?.ex || []).map(e => e.id)
    setSelectedIds(prev => {
      const valid = prev.filter(id => ids.includes(id))
      return valid.length > 0 ? valid : ids
    })
  }, [routine?.ex?.length])

  const tpl = getPercentageTemplate(templateId)
  const weeks = templateId === 'custom' ? customWeeks : tpl.weeks
  const activeWeek = resolveWeek(templateId, weekIndex, customWeeks)

  const toggleExercise = exId => {
    setSelectedIds(prev =>
      prev.includes(exId) ? prev.filter(id => id !== exId) : [...prev, exId]
    )
  }

  const updateBaseLift = (exId, val) => {
    const num = val === '' ? '' : Number(val)
    setBaseLifts(prev => ({ ...prev, [exId]: num }))
  }

  const updateCustomSet = (setIdx, patch) => {
    setCustomWeeks(prev =>
      prev.map((w, wi) =>
        wi !== 0
          ? w
          : {
              ...w,
              sets: w.sets.map((s, si) => (si === setIdx ? { ...s, ...patch } : s)),
            }
      )
    )
  }

  const addCustomSet = () => {
    setCustomWeeks(prev =>
      prev.map((w, wi) =>
        wi !== 0 ? w : { ...w, sets: [...w.sets, { pct: 75, reps: 5, amrap: false }] }
      )
    )
  }

  const removeCustomSet = setIdx => {
    setCustomWeeks(prev =>
      prev.map((w, wi) =>
        wi !== 0 || w.sets.length <= 1
          ? w
          : { ...w, sets: w.sets.filter((_, si) => si !== setIdx) }
      )
    )
  }

  const handleApply = () => {
    const updated = applyPercentageWeekToRoutine(
      routine,
      {
        templateId,
        weekIndex,
        baseType,
        tmPercent,
        baseLifts,
        selectedIds,
        customWeeks,
      },
      unit
    )
    onApply(updated)
  }

  return (
    <div className="card" data-testid="percentage-program-panel" style={{ marginBottom: 16 }}>
      <div className="row between" style={{ marginBottom: 10, alignItems: 'center' }}>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <Icon name="chartLine" style={{ color: 'var(--accent)' }} />
          <strong style={{ fontSize: 'var(--fs-subhead)' }}>{t('Percentage-Based Program')}</strong>
        </div>
      </div>

      {/* 1. Template selector */}
      <div style={{ marginBottom: 12 }}>
        <label className="small dim" style={{ display: 'block', marginBottom: 4 }}>
          {t('Program template')}
        </label>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {PERCENTAGE_TEMPLATES.map(item => (
            <button
              key={item.id}
              type="button"
              data-testid={`pct-template-${item.id}`}
              className={'pill' + (templateId === item.id ? ' on' : '')}
              onClick={() => {
                setTemplateId(item.id)
                setWeekIndex(0)
              }}
            >
              {t(item.name)}
            </button>
          ))}
        </div>
        <div className="small dim" style={{ marginTop: 4 }}>
          {t(tpl.description)}
        </div>
      </div>

      {/* 2. Week selector (for multi-week templates) */}
      {weeks.length > 1 && (
        <div style={{ marginBottom: 12 }}>
          <label className="small dim" style={{ display: 'block', marginBottom: 4 }}>
            {t('Wave / Week')}
          </label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {weeks.map((w, idx) => (
              <button
                key={w.id}
                type="button"
                data-testid={`pct-week-${idx}`}
                className={'pill' + (weekIndex === idx ? ' on' : '')}
                onClick={() => setWeekIndex(idx)}
              >
                {t(w.label)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Custom percentages editor */}
      {templateId === 'custom' && (
        <div style={{ marginBottom: 12 }}>
          <div className="row between" style={{ marginBottom: 6, alignItems: 'center' }}>
            <span className="small dim">{t('Custom sets')}</span>
            <Button size="sm" variant="tinted" icon="plus" onClick={addCustomSet}>
              {t('Add set')}
            </Button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activeWeek.sets.map((s, si) => (
              <div key={si} className="row" style={{ gap: 8, alignItems: 'center' }}>
                <input
                  type="number"
                  className="input"
                  aria-label={t('Percentage')}
                  value={s.pct}
                  min={1}
                  max={200}
                  style={{ width: 68 }}
                  onChange={e => updateCustomSet(si, { pct: Number(e.target.value) || 0 })}
                />
                <span className="small dim">% ×</span>
                <input
                  type="number"
                  className="input"
                  aria-label={t('Reps')}
                  value={s.reps}
                  min={1}
                  max={100}
                  style={{ width: 60 }}
                  onChange={e => updateCustomSet(si, { reps: Number(e.target.value) || 1 })}
                />
                <label className="row small" style={{ gap: 4, alignItems: 'center', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(s.amrap)}
                    onChange={e => updateCustomSet(si, { amrap: e.target.checked })}
                  />
                  AMRAP
                </label>
                {activeWeek.sets.length > 1 && (
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label={t('Remove set')}
                    onClick={() => removeCustomSet(si)}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Base lift mode (TM vs 1RM) */}
      <div style={{ marginBottom: 12 }}>
        <label className="small dim" style={{ display: 'block', marginBottom: 4 }}>
          {t('Base lift input')}
        </label>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="pct-basetype-tm"
            className={'pill' + (baseType === 'tm' ? ' on' : '')}
            onClick={() => setBaseType('tm')}
          >
            {t('Training Max (TM)')}
          </button>
          <button
            type="button"
            data-testid="pct-basetype-1rm"
            className={'pill' + (baseType === '1rm' ? ' on' : '')}
            onClick={() => setBaseType('1rm')}
          >
            {t('1RM')}
          </button>
          {baseType === '1rm' && (
            <div className="row" style={{ gap: 4, alignItems: 'center' }}>
              <span className="small dim">{t('TM %')}:</span>
              <input
                type="number"
                className="input"
                aria-label={t('TM percentage')}
                value={tmPercent}
                min={50}
                max={100}
                style={{ width: 60 }}
                onChange={e => setTmPercent(Number(e.target.value) || 90)}
              />
            </div>
          )}
        </div>
      </div>

      {/* 4. Exercises & Base Lifts + Live Preview */}
      <div style={{ marginBottom: 12 }}>
        <label className="small dim" style={{ display: 'block', marginBottom: 6 }}>
          {t('Select exercises & enter base weights')} ({unit})
        </label>
        {(routine?.ex || []).length === 0 ? (
          <div className="small dim">{t('Add exercises to this routine first.')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {routine.ex.map(entry => {
              const info = exOr(entry.id)
              const name = info?.name || entry.id
              const checked = selectedIds.includes(entry.id)
              const baseVal = baseLifts[entry.id] ?? ''
              const step = weightIncrement(entry, unit)
              const preview = checked
                ? computeSetTargets({
                    baseWeight: baseVal,
                    baseType,
                    tmPercent,
                    weekSets: activeWeek?.sets || [],
                    step,
                  })
                : []

              return (
                <div
                  key={entry.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-elev, rgba(128,128,128,0.08))',
                  }}
                >
                  <div className="row between" style={{ gap: 8, alignItems: 'center' }}>
                    <label className="row" style={{ gap: 8, alignItems: 'center', flex: 1, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleExercise(entry.id)}
                      />
                      <span style={{ fontWeight: 500 }}>{name}</span>
                    </label>
                    <div className="row" style={{ gap: 4, alignItems: 'center' }}>
                      <input
                        type="number"
                        className="input"
                        data-testid={`pct-lift-${entry.id}`}
                        aria-label={`${name} ${baseType.toUpperCase()}`}
                        placeholder={baseType.toUpperCase()}
                        value={baseVal}
                        min={0}
                        step={step}
                        style={{ width: 84 }}
                        onChange={e => updateBaseLift(entry.id, e.target.value)}
                      />
                      <span className="small dim">{unit}</span>
                    </div>
                  </div>
                  {preview.length > 0 && (
                    <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                      {preview.map((s, idx) => (
                        <span
                          key={idx}
                          className="small"
                          style={{
                            padding: '2px 7px',
                            borderRadius: 6,
                            background: s.amrap ? 'var(--accent-soft, rgba(0,122,255,0.16))' : 'rgba(128,128,128,0.12)',
                            fontWeight: s.amrap ? 600 : 400,
                          }}
                        >
                          {s.weight}{unit} × {s.reps}{s.amrap ? '+' : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 5. Apply button */}
      <Button
        variant="primary"
        data-testid="pct-apply-btn"
        onClick={handleApply}
        disabled={(routine?.ex || []).length === 0}
      >
        {t('Apply to Routine')}
      </Button>
    </div>
  )
}
